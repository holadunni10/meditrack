import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { PermissionCode, RoleCode } from './rbac.ts';

export interface AuthenticatedUser {
  id: string;
  organizationId: string;
  facilityId: string;
  activeOrganizationId: string;
  activeFacilityId: string;
  departmentId: string | null;
  email: string;
  fullName: string;
  staffCode: string | null;
  roles: RoleCode[];
  permissions: PermissionCode[];
  sessionId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedUser;
    }
  }
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, original);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string' || password.length < 10) {
    return 'Password must be at least 10 characters long.';
  }
  if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include uppercase, lowercase, and numeric characters.';
  }
  return null;
}

// Simple in-memory sliding window rate limiter for login attempts
const loginAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSeconds?: number } {
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxAttempts = 25;
  const entry = loginAttemptsByIp.get(ip);
  if (!entry || entry.resetAt <= now) {
    loginAttemptsByIp.set(ip, { count: 1, resetAt: now + windowMs });
    return { allowed: true };
  }
  if (entry.count >= maxAttempts) {
    return { allowed: false, retryAfterSeconds: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count += 1;
  return { allowed: true };
}

export function logAuditEvent(
  db: DatabaseSync,
  params: {
    organizationId?: string | null;
    facilityId?: string | null;
    userId?: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    details?: Record<string, unknown> | null;
    ipAddress?: string | null;
  }
): void {
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO audit_logs (id, organization_id, facility_id, user_id, action, resource_type, resource_id, details_json, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.organizationId ?? null,
    params.facilityId ?? null,
    params.userId ?? null,
    params.action,
    params.resourceType,
    params.resourceId ?? null,
    params.details ? JSON.stringify(params.details) : null,
    params.ipAddress ?? null
  );
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

export function createAuthMiddleware(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const rawToken = authHeader.slice(7).trim();
    if (!rawToken) {
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const sessionRow = db
      .prepare(
        `SELECT s.id AS session_id, s.user_id, s.expires_at, s.revoked_at,
                u.organization_id, u.facility_id, u.department_id, u.email, u.full_name, u.staff_code, u.is_active
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as Record<string, unknown> | undefined;

    if (!sessionRow) {
      res.status(401).json({ error: 'Session not found or expired.' });
      return;
    }
    if (sessionRow.revoked_at) {
      res.status(401).json({ error: 'Session has been revoked.' });
      return;
    }
    if (!sessionRow.is_active) {
      res.status(403).json({ error: 'User account is deactivated.' });
      return;
    }

    const expiresAt = new Date(String(sessionRow.expires_at)).getTime();
    if (Number.isNaN(expiresAt) || expiresAt < Date.now()) {
      res.status(401).json({ error: 'Session has expired. Please sign in again.' });
      return;
    }

    const rolesRows = db
      .prepare(
        `SELECT r.code
         FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id
         WHERE ur.user_id = ?`
      )
      .all(String(sessionRow.user_id)) as Array<{ code: RoleCode }>;

    const roleCodes = rolesRows.map((r) => r.code);

    const permRows = db
      .prepare(
        `SELECT DISTINCT p.code
         FROM user_roles ur
         JOIN role_permissions rp ON rp.role_id = ur.role_id
         JOIN permissions p ON p.id = rp.permission_id
         WHERE ur.user_id = ?`
      )
      .all(String(sessionRow.user_id)) as Array<{ code: PermissionCode }>;

    const permissions = permRows.map((p) => p.code);

    // Facility isolation enforcement:
    // Regular facility staff are strictly pinned to their assigned facility_id.
    // PLATFORM_SUPER_ADMIN or ORGANIZATION_ADMIN may switch active facility via X-Facility-Id only within authorized scope.
    let activeOrganizationId = String(sessionRow.organization_id);
    let activeFacilityId = String(sessionRow.facility_id);

    const requestedFacilityId = typeof req.headers['x-facility-id'] === 'string' ? req.headers['x-facility-id'].trim() : '';
    if (requestedFacilityId && requestedFacilityId !== activeFacilityId) {
      const isSuperAdmin = roleCodes.includes('PLATFORM_SUPER_ADMIN');
      const isOrgAdmin = roleCodes.includes('ORGANIZATION_ADMIN');

      if (!isSuperAdmin && !isOrgAdmin) {
        logAuditEvent(db, {
          organizationId: activeOrganizationId,
          facilityId: activeFacilityId,
          userId: String(sessionRow.user_id),
          action: 'CROSS_FACILITY_ACCESS_DENIED',
          resourceType: 'Facility',
          resourceId: requestedFacilityId,
          details: { attemptedFacilityId: requestedFacilityId, path: req.originalUrl },
          ipAddress: getClientIp(req),
        });
        res.status(403).json({ error: 'Cross-facility access is prohibited.' });
        return;
      }

      const targetFacility = db
        .prepare('SELECT id, organization_id, is_active FROM facilities WHERE id = ?')
        .get(requestedFacilityId) as { id: string; organization_id: string; is_active: number } | undefined;

      if (!targetFacility || !targetFacility.is_active) {
        res.status(404).json({ error: 'Requested facility not found or inactive.' });
        return;
      }

      if (isOrgAdmin && !isSuperAdmin && targetFacility.organization_id !== activeOrganizationId) {
        logAuditEvent(db, {
          organizationId: activeOrganizationId,
          facilityId: activeFacilityId,
          userId: String(sessionRow.user_id),
          action: 'CROSS_ORG_ACCESS_DENIED',
          resourceType: 'Facility',
          resourceId: requestedFacilityId,
          details: { attemptedFacilityId: requestedFacilityId, path: req.originalUrl },
          ipAddress: getClientIp(req),
        });
        res.status(403).json({ error: 'Access across organizations is prohibited.' });
        return;
      }

      activeOrganizationId = targetFacility.organization_id;
      activeFacilityId = targetFacility.id;
    }

    req.auth = {
      id: String(sessionRow.user_id),
      organizationId: String(sessionRow.organization_id),
      facilityId: String(sessionRow.facility_id),
      activeOrganizationId,
      activeFacilityId,
      departmentId: sessionRow.department_id ? String(sessionRow.department_id) : null,
      email: String(sessionRow.email),
      fullName: String(sessionRow.full_name),
      staffCode: sessionRow.staff_code ? String(sessionRow.staff_code) : null,
      roles: roleCodes,
      permissions,
      sessionId: String(sessionRow.session_id),
    };

    next();
  };
}

export function requirePermission(...required: PermissionCode[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const hasAll = required.some((perm) => req.auth!.permissions.includes(perm));
    if (!hasAll) {
      res.status(403).json({
        error: `Insufficient permissions. Required one of: ${required.join(', ')}`,
      });
      return;
    }
    next();
  };
}

export function requireAnyRole(...roles: RoleCode[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!req.auth.roles.some((r) => roles.includes(r))) {
      res.status(403).json({ error: 'Access restricted to authorized clinical or administrative roles.' });
      return;
    }
    next();
  };
}
