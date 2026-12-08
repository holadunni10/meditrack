import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { seedFacilityCatalogDefaults } from '../db.ts';
import {
  checkLoginRateLimit,
  createAuthMiddleware,
  generateSessionToken,
  getClientIp,
  hashPassword,
  hashToken,
  logAuditEvent,
  requirePermission,
  validatePasswordStrength,
  verifyPassword,
} from '../security.ts';

export function createAuthRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.get('/bootstrap-status', (_req, res) => {
    const row = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    res.json({ needsBootstrap: Number(row.cnt) === 0 });
  });

  router.post('/bootstrap', (req, res) => {
    const existingCount = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    if (Number(existingCount.cnt) > 0) {
      res.status(403).json({ error: 'System has already been initialized. Please sign in.' });
      return;
    }

    const {
      organizationName,
      organizationCode,
      facilityName,
      facilityCode,
      facilityCategory,
      facilityAddress,
      facilityPhone,
      facilityEmail,
      patientNumberPrefix,
      adminFullName,
      adminEmail,
      adminPassword,
    } = req.body ?? {};

    if (!organizationName || !facilityName || !adminFullName || !adminEmail || !adminPassword) {
      res.status(400).json({ error: 'Organization name, facility name, administrator name, email, and password are required.' });
      return;
    }

    const strengthErr = validatePasswordStrength(String(adminPassword));
    if (strengthErr) {
      res.status(400).json({ error: strengthErr });
      return;
    }

    const cleanOrgCode = String(organizationCode || 'ORG001').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const cleanFacCode = String(facilityCode || 'FAC001').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const cleanPrefix = String(patientNumberPrefix || 'MTR').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'MTR';
    const normalizedEmail = String(adminEmail).trim().toLowerCase();

    const orgId = crypto.randomUUID();
    const facId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const settingsId = crypto.randomUUID();

    try {
      db.exec('BEGIN IMMEDIATE');
      const recheck = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
      if (Number(recheck.cnt) > 0) {
        db.exec('ROLLBACK');
        res.status(403).json({ error: 'System already initialized.' });
        return;
      }

      db.prepare(
        `INSERT INTO organizations (id, code, name, email, phone) VALUES (?, ?, ?, ?, ?)`
      ).run(orgId, cleanOrgCode, String(organizationName).trim(), facilityEmail ? String(facilityEmail).trim() : null, facilityPhone ? String(facilityPhone).trim() : null);

      db.prepare(
        `INSERT INTO facilities (id, organization_id, code, name, category, address, phone, email, patient_number_prefix)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        facId,
        orgId,
        cleanFacCode,
        String(facilityName).trim(),
        String(facilityCategory || 'GENERAL_HOSPITAL'),
        facilityAddress ? String(facilityAddress).trim() : null,
        facilityPhone ? String(facilityPhone).trim() : null,
        facilityEmail ? String(facilityEmail).trim() : null,
        cleanPrefix
      );

      db.prepare(
        `INSERT INTO facility_settings (id, organization_id, facility_id) VALUES (?, ?, ?)`
      ).run(settingsId, orgId, facId);

      seedFacilityCatalogDefaults(db, orgId, facId);

      const passwordHash = hashPassword(String(adminPassword));
      db.prepare(
        `INSERT INTO users (id, organization_id, facility_id, email, full_name, staff_code, password_hash, is_active)
         VALUES (?, ?, ?, ?, ?, 'ADM-001', ?, 1)`
      ).run(userId, orgId, facId, normalizedEmail, String(adminFullName).trim(), passwordHash);

      const superRole = db.prepare(`SELECT id FROM roles WHERE code = 'PLATFORM_SUPER_ADMIN'`).get() as { id: string } | undefined;
      if (!superRole) {
        throw new Error('RBAC roles not initialized.');
      }

      db.prepare(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`).run(userId, superRole.id);

      const rawToken = generateSessionToken();
      const tokenHash = hashToken(rawToken);
      const sessionId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();

      db.prepare(
        `INSERT INTO user_sessions (id, user_id, organization_id, facility_id, token_hash, ip_address, user_agent, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(sessionId, userId, orgId, facId, tokenHash, getClientIp(req), req.headers['user-agent'] ?? null, expiresAt);

      logAuditEvent(db, {
        organizationId: orgId,
        facilityId: facId,
        userId,
        action: 'SYSTEM_BOOTSTRAP_COMPLETED',
        resourceType: 'Organization',
        resourceId: orgId,
        details: { facilityCode: cleanFacCode, adminEmail: normalizedEmail },
        ipAddress: getClientIp(req),
      });

      db.exec('COMMIT');

      res.status(201).json({
        token: rawToken,
        expiresAt,
        organizationId: orgId,
        facilityId: facId,
      });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to initialize system.' });
    }
  });

  router.post('/login', (req, res) => {
    const ip = getClientIp(req);
    const rate = checkLoginRateLimit(ip);
    if (!rate.allowed) {
      res.status(429).json({ error: `Too many login attempts. Retry after ${rate.retryAfterSeconds}s.` });
      return;
    }

    const { email, password } = req.body ?? {};
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const user = db
      .prepare(
        `SELECT u.*, f.is_active AS facility_active, o.is_active AS org_active
         FROM users u
         JOIN facilities f ON f.id = u.facility_id
         JOIN organizations o ON o.id = u.organization_id
         WHERE u.email = ?`
      )
      .get(normalizedEmail) as Record<string, unknown> | undefined;

    if (!user) {
      logAuditEvent(db, {
        action: 'LOGIN_FAILED_UNKNOWN_USER',
        resourceType: 'User',
        details: { email: normalizedEmail },
        ipAddress: ip,
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (!user.is_active || !user.facility_active || !user.org_active) {
      res.status(403).json({ error: 'This account or facility is currently deactivated.' });
      return;
    }

    if (user.locked_until && new Date(String(user.locked_until)).getTime() > Date.now()) {
      res.status(423).json({ error: 'Account temporarily locked due to repeated failed sign-in attempts.' });
      return;
    }

    const valid = verifyPassword(String(password), String(user.password_hash));
    if (!valid) {
      const attempts = Number(user.failed_login_attempts || 0) + 1;
      const lockedUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      db.prepare(`UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?`).run(
        attempts,
        lockedUntil,
        String(user.id)
      );
      logAuditEvent(db, {
        organizationId: String(user.organization_id),
        facilityId: String(user.facility_id),
        userId: String(user.id),
        action: lockedUntil ? 'ACCOUNT_LOCKED_BRUTE_FORCE' : 'LOGIN_FAILED_BAD_PASSWORD',
        resourceType: 'User',
        resourceId: String(user.id),
        details: { attempts },
        ipAddress: ip,
      });
      res.status(401).json({ error: lockedUntil ? 'Account locked for 15 minutes after 5 failed attempts.' : 'Invalid email or password.' });
      return;
    }

    const settingRow = db
      .prepare('SELECT session_timeout_minutes FROM facility_settings WHERE facility_id = ?')
      .get(String(user.facility_id)) as { session_timeout_minutes: number } | undefined;
    const timeoutMinutes = settingRow?.session_timeout_minutes ?? 30;
    const expiresAt = new Date(Date.now() + Math.max(timeoutMinutes, 15) * 60 * 1000).toISOString();

    const rawToken = generateSessionToken();
    const tokenHash = hashToken(rawToken);
    const sessionId = crypto.randomUUID();

    db.prepare(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login_at = datetime('now') WHERE id = ?`).run(
      String(user.id)
    );
    db.prepare(
      `INSERT INTO user_sessions (id, user_id, organization_id, facility_id, token_hash, ip_address, user_agent, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      sessionId,
      String(user.id),
      String(user.organization_id),
      String(user.facility_id),
      tokenHash,
      ip,
      req.headers['user-agent'] ?? null,
      expiresAt
    );

    logAuditEvent(db, {
      organizationId: String(user.organization_id),
      facilityId: String(user.facility_id),
      userId: String(user.id),
      action: 'LOGIN_SUCCESS',
      resourceType: 'UserSession',
      resourceId: sessionId,
      ipAddress: ip,
    });

    res.json({
      token: rawToken,
      expiresAt,
      mustResetPassword: Boolean(user.must_reset_password),
    });
  });

  router.post('/logout', requireAuth, (req, res) => {
    db.prepare(`UPDATE user_sessions SET revoked_at = datetime('now') WHERE id = ?`).run(req.auth!.sessionId);
    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'LOGOUT',
      resourceType: 'UserSession',
      resourceId: req.auth!.sessionId,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    const userRow = db
      .prepare(
        `SELECT id, organization_id, facility_id, department_id, email, full_name, staff_code, license_number, must_reset_password
         FROM users WHERE id = ?`
      )
      .get(req.auth!.id) as Record<string, unknown>;

    const facility = db
      .prepare(
        `SELECT f.*, o.name AS organization_name, o.code AS organization_code,
                fs.currency_code, fs.primary_color, fs.secondary_color, fs.session_timeout_minutes,
                fs.vital_alert_config_json, fs.payment_methods_json
         FROM facilities f
         JOIN organizations o ON o.id = f.organization_id
         LEFT JOIN facility_settings fs ON fs.facility_id = f.id
         WHERE f.id = ?`
      )
      .get(req.auth!.activeFacilityId) as Record<string, unknown> | undefined;

    let accessibleFacilities: Array<Record<string, unknown>> = [];
    if (req.auth!.roles.includes('PLATFORM_SUPER_ADMIN')) {
      accessibleFacilities = db
        .prepare(
          `SELECT f.id, f.code, f.name, f.category, f.organization_id, o.name AS organization_name
           FROM facilities f JOIN organizations o ON o.id = f.organization_id
           WHERE f.is_active = 1 ORDER BY o.name, f.name`
        )
        .all() as Array<Record<string, unknown>>;
    } else if (req.auth!.roles.includes('ORGANIZATION_ADMIN')) {
      accessibleFacilities = db
        .prepare(
          `SELECT f.id, f.code, f.name, f.category, f.organization_id, o.name AS organization_name
           FROM facilities f JOIN organizations o ON o.id = f.organization_id
           WHERE f.organization_id = ? AND f.is_active = 1 ORDER BY f.name`
        )
        .all(req.auth!.organizationId) as Array<Record<string, unknown>>;
    } else if (facility) {
      accessibleFacilities = [
        {
          id: facility.id,
          code: facility.code,
          name: facility.name,
          category: facility.category,
          organization_id: facility.organization_id,
          organization_name: facility.organization_name,
        },
      ];
    }

    res.json({
      user: {
        id: userRow.id,
        email: userRow.email,
        fullName: userRow.full_name,
        staffCode: userRow.staff_code,
        licenseNumber: userRow.license_number,
        departmentId: userRow.department_id,
        mustResetPassword: Boolean(userRow.must_reset_password),
        roles: req.auth!.roles,
        permissions: req.auth!.permissions,
      },
      activeFacility: facility
        ? {
            id: facility.id,
            code: facility.code,
            name: facility.name,
            category: facility.category,
            address: facility.address,
            phone: facility.phone,
            email: facility.email,
            patientNumberPrefix: facility.patient_number_prefix,
            organizationId: facility.organization_id,
            organizationName: facility.organization_name,
            currencyCode: facility.currency_code || 'NGN',
            primaryColor: facility.primary_color || '#0F4C81',
            secondaryColor: facility.secondary_color || '#0D9488',
            vitalAlertConfig: facility.vital_alert_config_json ? JSON.parse(String(facility.vital_alert_config_json)) : {},
            paymentMethods: facility.payment_methods_json ? JSON.parse(String(facility.payment_methods_json)) : ['Cash', 'Bank Transfer', 'POS'],
          }
        : null,
      accessibleFacilities,
    });
  });

  router.post('/change-password', requireAuth, (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (!currentPassword || !newPassword) {
      res.status(400).json({ error: 'Current password and new password are required.' });
      return;
    }

    const strengthErr = validatePasswordStrength(String(newPassword));
    if (strengthErr) {
      res.status(400).json({ error: strengthErr });
      return;
    }

    const user = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.auth!.id) as { password_hash: string };
    if (!verifyPassword(String(currentPassword), user.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    db.prepare(`UPDATE users SET password_hash = ?, must_reset_password = 0, updated_at = datetime('now') WHERE id = ?`).run(
      hashPassword(String(newPassword)),
      req.auth!.id
    );

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'PASSWORD_CHANGED',
      resourceType: 'User',
      resourceId: req.auth!.id,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  router.post('/emergency-access', requireAuth, requirePermission('emergency:break_glass'), (req, res) => {
    const { patientId, justification, durationMinutes } = req.body ?? {};
    if (!patientId || !justification || String(justification).trim().length < 10) {
      res.status(400).json({ error: 'Patient ID and clinical justification (minimum 10 characters) are required.' });
      return;
    }

    const patient = db
      .prepare('SELECT id, patient_number, facility_id FROM patients WHERE id = ? AND facility_id = ?')
      .get(String(patientId), req.auth!.activeFacilityId) as { id: string; patient_number: string } | undefined;

    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    const minutes = Math.min(Math.max(Number(durationMinutes) || 30, 5), 120);
    const expiresAt = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    const grantId = crypto.randomUUID();

    db.prepare(
      `INSERT INTO emergency_access_grants (id, organization_id, facility_id, user_id, patient_id, justification, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      grantId,
      req.auth!.activeOrganizationId,
      req.auth!.activeFacilityId,
      req.auth!.id,
      patient.id,
      String(justification).trim(),
      expiresAt
    );

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'EMERGENCY_BREAK_GLASS_GRANTED',
      resourceType: 'Patient',
      resourceId: patient.id,
      details: { patientNumber: patient.patient_number, justification: String(justification).trim(), expiresAt },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ grantId, patientId: patient.id, expiresAt });
  });

  return router;
}
