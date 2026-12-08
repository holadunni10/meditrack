import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { seedFacilityCatalogDefaults } from '../db.ts';
import {
  createAuthMiddleware,
  getClientIp,
  hashPassword,
  logAuditEvent,
  requirePermission,
  validatePasswordStrength,
} from '../security.ts';

export function createAdminRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth);

  // Main facility-scoped clinical & administrative dashboard summary
  router.get('/dashboard/summary', (req, res) => {
    const facilityId = req.auth!.activeFacilityId;
    const today = new Date().toISOString().slice(0, 10);

    const totalPatients = db
      .prepare(`SELECT COUNT(*) AS cnt FROM patients WHERE facility_id = ? AND is_archived = 0`)
      .get(facilityId) as { cnt: number };

    const todayAppointments = db
      .prepare(`SELECT COUNT(*) AS cnt FROM appointments WHERE facility_id = ? AND substr(scheduled_at, 1, 10) = ?`)
      .get(facilityId, today) as { cnt: number };

    const todayConsultations = db
      .prepare(`SELECT COUNT(*) AS cnt FROM clinical_notes WHERE facility_id = ? AND substr(created_at, 1, 10) = ?`)
      .get(facilityId, today) as { cnt: number };

    const pendingLabs = db
      .prepare(`SELECT COUNT(*) AS cnt FROM lab_orders WHERE facility_id = ? AND status IN ('PENDING', 'SAMPLE_COLLECTED', 'RESULTS_ENTERED')`)
      .get(facilityId) as { cnt: number };

    const completedLabs = db
      .prepare(`SELECT COUNT(*) AS cnt FROM lab_orders WHERE facility_id = ? AND status = 'RELEASED'`)
      .get(facilityId) as { cnt: number };

    const currentAdmissions = db
      .prepare(`SELECT COUNT(*) AS cnt FROM admissions WHERE facility_id = ? AND status = 'ADMITTED'`)
      .get(facilityId) as { cnt: number };

    const outstandingInvoices = db
      .prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount - amount_paid), 0) AS balance FROM invoices WHERE facility_id = ? AND status IN ('UNPAID', 'PARTIAL')`)
      .get(facilityId) as { cnt: number; balance: number };

    const recentActivities = db
      .prepare(
        `SELECT a.id, a.action, a.resource_type, a.resource_id, a.created_at, u.full_name AS actor_name
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         WHERE a.facility_id = ?
         ORDER BY a.created_at DESC
         LIMIT 12`
      )
      .all(facilityId);

    const waitingQueue = db
      .prepare(
        `SELECT q.id, q.queue_number, q.status, q.created_at, p.patient_number, p.first_name, p.last_name, d.name AS department_name
         FROM queues q
         JOIN patients p ON p.id = q.patient_id
         LEFT JOIN departments d ON d.id = q.department_id
         WHERE q.facility_id = ? AND q.queue_date = ? AND q.status IN ('WAITING', 'IN_CONSULTATION')
         ORDER BY q.created_at ASC
         LIMIT 10`
      )
      .all(facilityId, today);

    res.json({
      metrics: {
        totalPatients: Number(totalPatients.cnt),
        todayAppointments: Number(todayAppointments.cnt),
        todayConsultations: Number(todayConsultations.cnt),
        pendingLabTests: Number(pendingLabs.cnt),
        completedLabTests: Number(completedLabs.cnt),
        currentAdmissions: Number(currentAdmissions.cnt),
        outstandingInvoiceCount: Number(outstandingInvoices.cnt),
        outstandingBalance: Number(outstandingInvoices.balance),
      },
      recentActivities,
      waitingQueue,
    });
  });

  // Organizations
  router.get('/organizations', requirePermission('org:manage', 'facility:manage'), (req, res) => {
    const isSuper = req.auth!.roles.includes('PLATFORM_SUPER_ADMIN');
    const rows = isSuper
      ? db.prepare('SELECT * FROM organizations ORDER BY created_at DESC').all()
      : db.prepare('SELECT * FROM organizations WHERE id = ?').all(req.auth!.activeOrganizationId);
    res.json({ organizations: rows });
  });

  router.post('/organizations', requirePermission('org:manage'), (req, res) => {
    const { code, name, address, phone, email } = req.body ?? {};
    if (!code || !name) {
      res.status(400).json({ error: 'Organization code and name are required.' });
      return;
    }
    const cleanCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const id = crypto.randomUUID();
    try {
      db.prepare(`INSERT INTO organizations (id, code, name, address, phone, email) VALUES (?, ?, ?, ?, ?, ?)`).run(
        id,
        cleanCode,
        String(name).trim(),
        address ? String(address).trim() : null,
        phone ? String(phone).trim() : null,
        email ? String(email).trim() : null
      );
      logAuditEvent(db, {
        organizationId: id,
        facilityId: req.auth!.activeFacilityId,
        userId: req.auth!.id,
        action: 'ORGANIZATION_CREATED',
        resourceType: 'Organization',
        resourceId: id,
        details: { code: cleanCode, name },
        ipAddress: getClientIp(req),
      });
      res.status(201).json({ id, code: cleanCode, name });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Organization code already exists.' });
    }
  });

  // Facilities
  router.get('/facilities', (req, res) => {
    const isSuper = req.auth!.roles.includes('PLATFORM_SUPER_ADMIN');
    const isOrgAdmin = req.auth!.roles.includes('ORGANIZATION_ADMIN');
    let rows;
    if (isSuper) {
      rows = db
        .prepare(
          `SELECT f.*, o.name AS organization_name, fs.currency_code, fs.primary_color, fs.secondary_color, fs.session_timeout_minutes
           FROM facilities f
           JOIN organizations o ON o.id = f.organization_id
           LEFT JOIN facility_settings fs ON fs.facility_id = f.id
           ORDER BY o.name, f.name`
        )
        .all();
    } else if (isOrgAdmin) {
      rows = db
        .prepare(
          `SELECT f.*, o.name AS organization_name, fs.currency_code, fs.primary_color, fs.secondary_color, fs.session_timeout_minutes
           FROM facilities f
           JOIN organizations o ON o.id = f.organization_id
           LEFT JOIN facility_settings fs ON fs.facility_id = f.id
           WHERE f.organization_id = ?
           ORDER BY f.name`
        )
        .all(req.auth!.organizationId);
    } else {
      rows = db
        .prepare(
          `SELECT f.*, o.name AS organization_name, fs.currency_code, fs.primary_color, fs.secondary_color, fs.session_timeout_minutes
           FROM facilities f
           JOIN organizations o ON o.id = f.organization_id
           LEFT JOIN facility_settings fs ON fs.facility_id = f.id
           WHERE f.id = ?`
        )
        .all(req.auth!.activeFacilityId);
    }
    res.json({ facilities: rows });
  });

  router.post('/facilities', requirePermission('facility:manage'), (req, res) => {
    const { organizationId, code, name, category, address, state, lga, phone, email, patientNumberPrefix } = req.body ?? {};
    const targetOrgId = req.auth!.roles.includes('PLATFORM_SUPER_ADMIN') && organizationId
      ? String(organizationId)
      : req.auth!.activeOrganizationId;

    if (!code || !name || !category) {
      res.status(400).json({ error: 'Facility code, name, and category are required.' });
      return;
    }

    const cleanCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const cleanPrefix = String(patientNumberPrefix || 'MTR').trim().toUpperCase().replace(/[^A-Z0-9]/g, '') || 'MTR';
    const facId = crypto.randomUUID();

    try {
      db.exec('BEGIN IMMEDIATE');
      db.prepare(
        `INSERT INTO facilities (id, organization_id, code, name, category, address, state, lga, phone, email, patient_number_prefix)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        facId,
        targetOrgId,
        cleanCode,
        String(name).trim(),
        String(category),
        address ? String(address).trim() : null,
        state ? String(state).trim() : null,
        lga ? String(lga).trim() : null,
        phone ? String(phone).trim() : null,
        email ? String(email).trim() : null,
        cleanPrefix
      );

      db.prepare(`INSERT INTO facility_settings (id, organization_id, facility_id) VALUES (?, ?, ?)`).run(
        crypto.randomUUID(),
        targetOrgId,
        facId
      );
      seedFacilityCatalogDefaults(db, targetOrgId, facId);
      logAuditEvent(db, {
        organizationId: targetOrgId,
        facilityId: facId,
        userId: req.auth!.id,
        action: 'FACILITY_CREATED',
        resourceType: 'Facility',
        resourceId: facId,
        details: { code: cleanCode, name, category },
        ipAddress: getClientIp(req),
      });
      db.exec('COMMIT');
      res.status(201).json({ id: facId, code: cleanCode, name });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create facility.' });
    }
  });

  router.put('/facilities/active/settings', requirePermission('facility:manage'), (req, res) => {
    const facilityId = req.auth!.activeFacilityId;
    const { name, address, phone, email, currencyCode, primaryColor, secondaryColor, sessionTimeoutMinutes, vitalAlertConfig, paymentMethods } = req.body ?? {};

    if (name) {
      db.prepare(
        `UPDATE facilities SET name = ?, address = COALESCE(?, address), phone = COALESCE(?, phone), email = COALESCE(?, email), updated_at = datetime('now') WHERE id = ?`
      ).run(String(name).trim(), address ?? null, phone ?? null, email ?? null, facilityId);
    }

    db.prepare(
      `UPDATE facility_settings
       SET currency_code = COALESCE(?, currency_code),
           primary_color = COALESCE(?, primary_color),
           secondary_color = COALESCE(?, secondary_color),
           session_timeout_minutes = COALESCE(?, session_timeout_minutes),
           vital_alert_config_json = COALESCE(?, vital_alert_config_json),
           payment_methods_json = COALESCE(?, payment_methods_json),
           updated_at = datetime('now')
       WHERE facility_id = ?`
    ).run(
      currencyCode ?? null,
      primaryColor ?? null,
      secondaryColor ?? null,
      sessionTimeoutMinutes ? Number(sessionTimeoutMinutes) : null,
      vitalAlertConfig ? JSON.stringify(vitalAlertConfig) : null,
      paymentMethods ? JSON.stringify(paymentMethods) : null,
      facilityId
    );

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId,
      userId: req.auth!.id,
      action: 'FACILITY_SETTINGS_UPDATED',
      resourceType: 'FacilitySetting',
      resourceId: facilityId,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // Departments
  router.get('/departments', (req, res) => {
    const rows = db
      .prepare('SELECT * FROM departments WHERE facility_id = ? ORDER BY name ASC')
      .all(req.auth!.activeFacilityId);
    res.json({ departments: rows });
  });

  router.post('/departments', requirePermission('facility:manage'), (req, res) => {
    const { code, name, description } = req.body ?? {};
    if (!code || !name) {
      res.status(400).json({ error: 'Department code and name are required.' });
      return;
    }
    const id = crypto.randomUUID();
    const cleanCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    try {
      db.prepare(
        `INSERT INTO departments (id, organization_id, facility_id, code, name, description) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(id, req.auth!.activeOrganizationId, req.auth!.activeFacilityId, cleanCode, String(name).trim(), description ?? null);
      res.status(201).json({ id, code: cleanCode, name });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Department code already exists.' });
    }
  });

  // Services
  router.get('/services', (req, res) => {
    const rows = db
      .prepare(
        `SELECT s.*, d.name AS department_name
         FROM services s LEFT JOIN departments d ON d.id = s.department_id
         WHERE s.facility_id = ? ORDER BY s.category, s.name`
      )
      .all(req.auth!.activeFacilityId);
    res.json({ services: rows });
  });

  router.post('/services', requirePermission('facility:manage', 'billing:invoice'), (req, res) => {
    const { code, name, category, price, departmentId } = req.body ?? {};
    if (!code || !name || !category || price === undefined) {
      res.status(400).json({ error: 'Service code, name, category, and price are required.' });
      return;
    }
    const id = crypto.randomUUID();
    const cleanCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    try {
      db.prepare(
        `INSERT INTO services (id, organization_id, facility_id, department_id, code, name, category, price)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        req.auth!.activeOrganizationId,
        req.auth!.activeFacilityId,
        departmentId || null,
        cleanCode,
        String(name).trim(),
        String(category).trim(),
        Number(price)
      );
      res.status(201).json({ id, code: cleanCode, name });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Service code already exists.' });
    }
  });

  // Roles & Staff Users
  router.get('/roles', (_req, res) => {
    const roles = db.prepare('SELECT id, code, name, description FROM roles ORDER BY name').all();
    res.json({ roles });
  });

  router.get('/users', requirePermission('user:manage', 'appointment:manage', 'appointment:read'), (req, res) => {
    const users = db
      .prepare(
        `SELECT u.id, u.email, u.full_name, u.staff_code, u.license_number, u.department_id,
                u.is_active, u.locked_until, u.must_reset_password, u.last_login_at, u.created_at,
                d.name AS department_name,
                GROUP_CONCAT(r.code) AS role_codes
         FROM users u
         LEFT JOIN departments d ON d.id = u.department_id
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         LEFT JOIN roles r ON r.id = ur.role_id
         WHERE u.facility_id = ?
         GROUP BY u.id
         ORDER BY u.full_name`
      )
      .all(req.auth!.activeFacilityId) as Array<Record<string, unknown>>;

    res.json({
      users: users.map((u) => ({
        ...u,
        roles: u.role_codes ? String(u.role_codes).split(',') : [],
      })),
    });
  });

  router.post('/users', requirePermission('user:manage'), (req, res) => {
    const { email, fullName, password, roleCodes, departmentId, staffCode, licenseNumber } = req.body ?? {};
    if (!email || !fullName || !password || !Array.isArray(roleCodes) || roleCodes.length === 0) {
      res.status(400).json({ error: 'Email, full name, password, and at least one role are required.' });
      return;
    }

    const strengthErr = validatePasswordStrength(String(password));
    if (strengthErr) {
      res.status(400).json({ error: strengthErr });
      return;
    }

    // Prevent non-SuperAdmin from assigning PLATFORM_SUPER_ADMIN
    if (roleCodes.includes('PLATFORM_SUPER_ADMIN') && !req.auth!.roles.includes('PLATFORM_SUPER_ADMIN')) {
      res.status(403).json({ error: 'Only Platform Super Administrators can assign the Super Admin role.' });
      return;
    }

    const userId = crypto.randomUUID();
    const normalizedEmail = String(email).trim().toLowerCase();

    try {
      db.exec('BEGIN IMMEDIATE');
      db.prepare(
        `INSERT INTO users (id, organization_id, facility_id, department_id, email, full_name, staff_code, license_number, password_hash, must_reset_password)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        userId,
        req.auth!.activeOrganizationId,
        req.auth!.activeFacilityId,
        departmentId || null,
        normalizedEmail,
        String(fullName).trim(),
        staffCode ? String(staffCode).trim() : null,
        licenseNumber ? String(licenseNumber).trim() : null,
        hashPassword(String(password))
      );

      for (const roleCode of roleCodes) {
        const roleRow = db.prepare('SELECT id FROM roles WHERE code = ?').get(String(roleCode)) as { id: string } | undefined;
        if (!roleRow) {
          throw new Error(`Invalid role code: ${roleCode}`);
        }
        db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(userId, roleRow.id);
      }

      logAuditEvent(db, {
        organizationId: req.auth!.activeOrganizationId,
        facilityId: req.auth!.activeFacilityId,
        userId: req.auth!.id,
        action: 'USER_REGISTERED',
        resourceType: 'User',
        resourceId: userId,
        details: { email: normalizedEmail, roleCodes },
        ipAddress: getClientIp(req),
      });

      db.exec('COMMIT');
      res.status(201).json({ id: userId, email: normalizedEmail });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to register user.' });
    }
  });

  router.patch('/users/:id/status', requirePermission('user:manage'), (req, res) => {
    const userId = String(req.params.id);
    const { isActive, unlock, resetPassword } = req.body ?? {};
    const target = db
      .prepare('SELECT id, email FROM users WHERE id = ? AND facility_id = ?')
      .get(userId, req.auth!.activeFacilityId) as { id: string; email: string } | undefined;

    if (!target) {
      res.status(404).json({ error: 'User not found in active facility.' });
      return;
    }

    if (typeof isActive === 'boolean') {
      db.prepare(`UPDATE users SET is_active = ?, updated_at = datetime('now') WHERE id = ?`).run(isActive ? 1 : 0, userId);
      if (!isActive) {
        db.prepare(`UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).run(userId);
      }
    }

    if (unlock) {
      db.prepare(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?`).run(userId);
    }

    if (resetPassword) {
      const strengthErr = validatePasswordStrength(String(resetPassword));
      if (strengthErr) {
        res.status(400).json({ error: strengthErr });
        return;
      }
      db.prepare(
        `UPDATE users SET password_hash = ?, must_reset_password = 1, failed_login_attempts = 0, locked_until = NULL WHERE id = ?`
      ).run(hashPassword(String(resetPassword)), userId);
      db.prepare(`UPDATE user_sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`).run(userId);
    }

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'USER_ACCOUNT_UPDATED',
      resourceType: 'User',
      resourceId: userId,
      details: { isActive, unlock: Boolean(unlock), passwordReset: Boolean(resetPassword) },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // Audit logs
  router.get('/audit-logs', requirePermission('audit:read'), (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 100, 500);
    const logs = db
      .prepare(
        `SELECT a.*, u.full_name AS actor_name, u.email AS actor_email
         FROM audit_logs a
         LEFT JOIN users u ON u.id = a.user_id
         WHERE a.facility_id = ? OR (a.facility_id IS NULL AND ? = 1)
         ORDER BY a.created_at DESC
         LIMIT ?`
      )
      .all(req.auth!.activeFacilityId, req.auth!.roles.includes('PLATFORM_SUPER_ADMIN') ? 1 : 0, limit);
    res.json({ logs });
  });

  // Encrypted local backup creation and verification
  router.get('/backups', requirePermission('backup:manage'), (req, res) => {
    const logs = db
      .prepare(
        `SELECT b.*, u.full_name AS performed_by_name
         FROM backup_logs b
         LEFT JOIN users u ON u.id = b.performed_by
         ORDER BY b.created_at DESC
         LIMIT 50`
      )
      .all();
    res.json({ backups: logs });
  });

  router.post('/backups/create', requirePermission('backup:manage'), (req, res) => {
    const passphrase = String(req.body?.passphrase || process.env.BACKUP_PASSPHRASE || '');
    if (passphrase.length < 12) {
      res.status(400).json({ error: 'A backup encryption passphrase of at least 12 characters is required.' });
      return;
    }

    const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(process.cwd(), 'data');
    const backupsDir = path.join(dataDir, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });

    const tables = [
      'organizations', 'facilities', 'facility_settings', 'departments', 'services',
      'users', 'user_roles', 'patients', 'patient_addresses', 'patient_contacts',
      'patient_allergies', 'patient_conditions', 'patient_medical_history', 'encounters',
      'clinical_notes', 'diagnoses', 'vital_signs', 'prescriptions', 'prescription_items',
      'medication_administrations', 'admissions', 'discharge_summaries', 'lab_tests',
      'lab_orders', 'lab_order_items', 'lab_samples', 'lab_results', 'lab_result_verifications',
      'diagnostic_orders', 'diagnostic_reports', 'appointments', 'queues', 'invoices',
      'invoice_items', 'payments', 'receipts', 'pharmacy_items', 'inventory_batches',
      'dispensing_records', 'medical_record_amendments', 'audit_logs',
    ];

    const snapshot: Record<string, unknown> = {
      exportedAt: new Date().toISOString(),
      facilityId: req.auth!.activeFacilityId,
      tables: {} as Record<string, unknown[]>,
    };

    for (const tbl of tables) {
      (snapshot.tables as Record<string, unknown[]>)[tbl] = db.prepare(`SELECT * FROM ${tbl}`).all();
    }

    const plaintext = Buffer.from(JSON.stringify(snapshot), 'utf8');
    const salt = crypto.randomBytes(16);
    const key = crypto.scryptSync(passphrase, salt, 32);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const envelope = Buffer.concat([Buffer.from('MTBK01'), salt, iv, authTag, encrypted]);
    const checksum = crypto.createHash('sha256').update(envelope).digest('hex');
    const fileName = `meditrack_backup_${new Date().toISOString().replace(/[:.]/g, '-')}.mtbak`;
    const filePath = path.resolve(backupsDir, fileName);

    fs.writeFileSync(filePath, envelope, { mode: 0o600 });

    const backupId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO backup_logs (id, organization_id, facility_id, file_name, checksum_sha256, size_bytes, encrypted, action, performed_by)
       VALUES (?, ?, ?, ?, ?, ?, 1, 'BACKUP_CREATED', ?)`
    ).run(backupId, req.auth!.activeOrganizationId, req.auth!.activeFacilityId, fileName, checksum, envelope.length, req.auth!.id);

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'ENCRYPTED_BACKUP_CREATED',
      resourceType: 'Backup',
      resourceId: backupId,
      details: { fileName, checksum, sizeBytes: envelope.length },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: backupId, fileName, checksumSha256: checksum, sizeBytes: envelope.length });
  });

  router.post('/backups/verify', requirePermission('backup:manage'), (req, res) => {
    const { fileName, passphrase } = req.body ?? {};
    if (!fileName || !passphrase) {
      res.status(400).json({ error: 'Backup file name and passphrase are required.' });
      return;
    }

    const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(process.cwd(), 'data');
    const backupsDir = path.resolve(dataDir, 'backups');
    const safeName = path.basename(String(fileName));
    const targetPath = path.resolve(backupsDir, safeName);

    if (!targetPath.startsWith(backupsDir + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Backup file not found.' });
      return;
    }

    const envelope = fs.readFileSync(targetPath);
    if (envelope.subarray(0, 6).toString('utf8') !== 'MTBK01') {
      res.status(400).json({ error: 'Invalid backup archive format.' });
      return;
    }

    const salt = envelope.subarray(6, 22);
    const iv = envelope.subarray(22, 34);
    const authTag = envelope.subarray(34, 50);
    const ciphertext = envelope.subarray(50);

    try {
      const key = crypto.scryptSync(String(passphrase), salt, 32);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      const parsed = JSON.parse(plaintext.toString('utf8')) as { exportedAt: string; tables: Record<string, unknown[]> };
      const checksum = crypto.createHash('sha256').update(envelope).digest('hex');

      logAuditEvent(db, {
        organizationId: req.auth!.activeOrganizationId,
        facilityId: req.auth!.activeFacilityId,
        userId: req.auth!.id,
        action: 'BACKUP_INTEGRITY_VERIFIED',
        resourceType: 'Backup',
        details: { fileName: safeName, checksum },
        ipAddress: getClientIp(req),
      });

      res.json({
        verified: true,
        fileName: safeName,
        checksumSha256: checksum,
        exportedAt: parsed.exportedAt,
        patientCount: Array.isArray(parsed.tables.patients) ? parsed.tables.patients.length : 0,
      });
    } catch {
      res.status(400).json({ error: 'Decryption failed: invalid passphrase or corrupted backup archive.' });
    }
  });

  return router;
}
