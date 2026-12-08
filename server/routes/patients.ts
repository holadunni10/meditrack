import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { generateFacilityPatientNumber } from '../db.ts';
import { createAuthMiddleware, getClientIp, logAuditEvent, requirePermission } from '../security.ts';

function computeAge(dob: string): number {
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return 0;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const m = now.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < birth.getDate())) {
    age -= 1;
  }
  return Math.max(0, age);
}

function validateSafeImageDataUrl(val: unknown): string | null {
  if (!val || typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return null;
  }
  if (trimmed.length > 2_000_000) {
    return null;
  }
  return trimmed;
}

export function createPatientsRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  // Search patients in active facility ONLY
  router.get('/', requirePermission('patient:read'), (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const includeArchived = req.query.includeArchived === 'true';
    const facilityId = req.auth!.activeFacilityId;

    let sql = `
      SELECT p.*, pa.street_address, pa.lga, pa.state, pa.country
      FROM patients p
      LEFT JOIN patient_addresses pa ON pa.patient_id = p.id AND pa.is_primary = 1
      WHERE p.facility_id = ?
    `;
    const params: Array<string | number> = [facilityId];

    if (!includeArchived) {
      sql += ' AND p.is_archived = 0';
    }
    if (q) {
      const like = `%${q}%`;
      sql += ` AND (p.patient_number LIKE ? OR p.first_name LIKE ? OR p.last_name LIKE ? OR p.phone LIKE ? OR (p.first_name || ' ' || p.last_name) LIKE ?)`;
      params.push(like, like, like, like, like);
    }
    sql += ' ORDER BY p.registration_date DESC LIMIT 100';

    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    res.json({
      patients: rows.map((p) => ({
        ...p,
        age: computeAge(String(p.date_of_birth)),
      })),
    });
  });

  // Duplicate check before registration
  router.post('/check-duplicates', requirePermission('patient:create', 'patient:read'), (req, res) => {
    const { firstName, lastName, dateOfBirth, phone } = req.body ?? {};
    const facilityId = req.auth!.activeFacilityId;

    const matches = db
      .prepare(
        `SELECT id, patient_number, first_name, middle_name, last_name, date_of_birth, gender, phone
         FROM patients
         WHERE facility_id = ? AND (
           (phone = ? AND ? != '')
           OR (LOWER(first_name) = LOWER(?) AND LOWER(last_name) = LOWER(?) AND date_of_birth = ?)
         )
         LIMIT 10`
      )
      .all(
        facilityId,
        String(phone || '').trim(),
        String(phone || '').trim(),
        String(firstName || '').trim(),
        String(lastName || '').trim(),
        String(dateOfBirth || '').trim()
      );

    res.json({ duplicates: matches });
  });

  // Secure QR scan verification (returns identifier + confirmation info only; requires staff auth)
  router.get('/qr/:qrToken', requirePermission('patient:read'), (req, res) => {
    const token = String(req.params.qrToken);
    const patient = db
      .prepare(
        `SELECT id, facility_id, patient_number, first_name, middle_name, last_name, date_of_birth, gender, phone
         FROM patients WHERE qr_token = ?`
      )
      .get(token) as Record<string, unknown> | undefined;

    if (!patient) {
      res.status(404).json({ error: 'Patient identification QR token not recognized.' });
      return;
    }

    if (String(patient.facility_id) !== req.auth!.activeFacilityId) {
      logAuditEvent(db, {
        organizationId: req.auth!.activeOrganizationId,
        facilityId: req.auth!.activeFacilityId,
        userId: req.auth!.id,
        action: 'CROSS_FACILITY_QR_ACCESS_DENIED',
        resourceType: 'Patient',
        resourceId: String(patient.id),
        ipAddress: getClientIp(req),
      });
      res.status(403).json({ error: 'Cross-facility patient record access is prohibited.' });
      return;
    }

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'PATIENT_QR_VERIFIED',
      resourceType: 'Patient',
      resourceId: String(patient.id),
      details: { patientNumber: patient.patient_number },
      ipAddress: getClientIp(req),
    });

    res.json({
      patient: {
        id: patient.id,
        patientNumber: patient.patient_number,
        firstName: patient.first_name,
        middleName: patient.middle_name,
        lastName: patient.last_name,
        dateOfBirth: patient.date_of_birth,
        age: computeAge(String(patient.date_of_birth)),
        gender: patient.gender,
        phone: patient.phone,
      },
    });
  });

  // Register new patient
  router.post('/', requirePermission('patient:create'), (req, res) => {
    const body = req.body ?? {};
    const {
      firstName,
      middleName,
      lastName,
      dateOfBirth,
      gender,
      phone,
      email,
      streetAddress,
      state,
      lga,
      country,
      nationality,
      maritalStatus,
      occupation,
      nextOfKinName,
      nextOfKinRelationship,
      nextOfKinPhone,
      emergencyContactName,
      emergencyContactPhone,
      bloodGroup,
      genotype,
      knownAllergies,
      medicalConditions,
      photoDataUrl,
      confirmNotDuplicate,
    } = body;

    if (!firstName || !lastName || !dateOfBirth || !gender || !phone || !streetAddress) {
      res.status(400).json({ error: 'First name, last name, date of birth, gender, phone, and residential address are required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const orgId = req.auth!.activeOrganizationId;

    if (!confirmNotDuplicate) {
      const potentialDupes = db
        .prepare(
          `SELECT id, patient_number, first_name, last_name, date_of_birth, phone
           FROM patients
           WHERE facility_id = ? AND (
             phone = ?
             OR (LOWER(first_name) = LOWER(?) AND LOWER(last_name) = LOWER(?) AND date_of_birth = ?)
           )`
        )
        .all(facilityId, String(phone).trim(), String(firstName).trim(), String(lastName).trim(), String(dateOfBirth).trim());

      if (potentialDupes.length > 0) {
        res.status(409).json({
          error: 'Potential duplicate patient detected. Confirm distinct identity before registering.',
          duplicates: potentialDupes,
        });
        return;
      }
    }

    const safePhoto = validateSafeImageDataUrl(photoDataUrl);
    if (photoDataUrl && !safePhoto) {
      res.status(400).json({ error: 'Patient photo must be a valid PNG, JPEG, or WebP image under 1.5 MB.' });
      return;
    }

    const patientId = crypto.randomUUID();
    const qrToken = crypto.randomUUID();

    try {
      db.exec('BEGIN IMMEDIATE');
      const patientNumber = generateFacilityPatientNumber(db, facilityId);

      db.prepare(
        `INSERT INTO patients (
          id, organization_id, facility_id, patient_number, first_name, middle_name, last_name,
          date_of_birth, gender, phone, email, nationality, marital_status, occupation,
          blood_group, genotype, photo_data_url, qr_token, registered_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        patientId,
        orgId,
        facilityId,
        patientNumber,
        String(firstName).trim(),
        middleName ? String(middleName).trim() : null,
        String(lastName).trim(),
        String(dateOfBirth).trim(),
        String(gender).trim(),
        String(phone).trim(),
        email ? String(email).trim() : null,
        nationality ? String(nationality).trim() : null,
        maritalStatus ? String(maritalStatus).trim() : null,
        occupation ? String(occupation).trim() : null,
        bloodGroup ? String(bloodGroup).trim() : null,
        genotype ? String(genotype).trim() : null,
        safePhoto,
        qrToken,
        req.auth!.id
      );

      db.prepare(
        `INSERT INTO patient_addresses (id, organization_id, facility_id, patient_id, street_address, lga, state, country, is_primary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`
      ).run(
        crypto.randomUUID(),
        orgId,
        facilityId,
        patientId,
        String(streetAddress).trim(),
        lga ? String(lga).trim() : null,
        state ? String(state).trim() : null,
        country ? String(country).trim() : 'Nigeria'
      );

      if (nextOfKinName && nextOfKinPhone) {
        db.prepare(
          `INSERT INTO patient_contacts (id, organization_id, facility_id, patient_id, contact_type, full_name, relationship, phone)
           VALUES (?, ?, ?, ?, 'NEXT_OF_KIN', ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          orgId,
          facilityId,
          patientId,
          String(nextOfKinName).trim(),
          nextOfKinRelationship ? String(nextOfKinRelationship).trim() : null,
          String(nextOfKinPhone).trim()
        );
      }

      if (emergencyContactName && emergencyContactPhone) {
        db.prepare(
          `INSERT INTO patient_contacts (id, organization_id, facility_id, patient_id, contact_type, full_name, relationship, phone)
           VALUES (?, ?, ?, ?, 'EMERGENCY', ?, 'Emergency Contact', ?)`
        ).run(
          crypto.randomUUID(),
          orgId,
          facilityId,
          patientId,
          String(emergencyContactName).trim(),
          String(emergencyContactPhone).trim()
        );
      }

      if (Array.isArray(knownAllergies)) {
        for (const a of knownAllergies) {
          const text = typeof a === 'string' ? a.trim() : String(a?.allergen || '').trim();
          if (text) {
            db.prepare(
              `INSERT INTO patient_allergies (id, organization_id, facility_id, patient_id, allergen, reaction, severity, source_type, recorded_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'PATIENT_REPORTED', ?)`
            ).run(
              crypto.randomUUID(),
              orgId,
              facilityId,
              patientId,
              text,
              typeof a === 'object' && a?.reaction ? String(a.reaction) : null,
              typeof a === 'object' && a?.severity ? String(a.severity) : 'MODERATE',
              req.auth!.id
            );
          }
        }
      }

      if (Array.isArray(medicalConditions)) {
        for (const c of medicalConditions) {
          const name = typeof c === 'string' ? c.trim() : String(c?.conditionName || '').trim();
          if (name) {
            db.prepare(
              `INSERT INTO patient_conditions (id, organization_id, facility_id, patient_id, condition_name, is_chronic, recorded_by)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            ).run(
              crypto.randomUUID(),
              orgId,
              facilityId,
              patientId,
              name,
              typeof c === 'object' && c?.isChronic ? 1 : 0,
              req.auth!.id
            );
          }
        }
      }

      logAuditEvent(db, {
        organizationId: orgId,
        facilityId,
        userId: req.auth!.id,
        action: 'PATIENT_REGISTERED',
        resourceType: 'Patient',
        resourceId: patientId,
        details: { patientNumber },
        ipAddress: getClientIp(req),
      });

      db.exec('COMMIT');
      res.status(201).json({ id: patientId, patientNumber, qrToken });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to register patient.' });
    }
  });

  // Get full patient profile (strict facility check)
  router.get('/:id', requirePermission('patient:read'), (req, res) => {
    const patientId = String(req.params.id);
    const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(patientId) as Record<string, unknown> | undefined;

    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    if (String(patient.facility_id) !== req.auth!.activeFacilityId) {
      logAuditEvent(db, {
        organizationId: req.auth!.activeOrganizationId,
        facilityId: req.auth!.activeFacilityId,
        userId: req.auth!.id,
        action: 'CROSS_FACILITY_PATIENT_VIEW_DENIED',
        resourceType: 'Patient',
        resourceId: patientId,
        ipAddress: getClientIp(req),
      });
      res.status(403).json({ error: 'Access denied: patient belongs to a different facility.' });
      return;
    }

    const addresses = db.prepare('SELECT * FROM patient_addresses WHERE patient_id = ?').all(patientId);
    const contacts = db.prepare('SELECT * FROM patient_contacts WHERE patient_id = ?').all(patientId);
    const allergies = db.prepare('SELECT * FROM patient_allergies WHERE patient_id = ? ORDER BY recorded_at DESC').all(patientId);
    const conditions = db.prepare('SELECT * FROM patient_conditions WHERE patient_id = ? ORDER BY recorded_at DESC').all(patientId);

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'PATIENT_PROFILE_VIEWED',
      resourceType: 'Patient',
      resourceId: patientId,
      details: { patientNumber: patient.patient_number },
      ipAddress: getClientIp(req),
    });

    res.json({
      patient: { ...patient, age: computeAge(String(patient.date_of_birth)) },
      addresses,
      contacts,
      allergies,
      conditions,
    });
  });

  // Update patient demographics
  router.put('/:id', requirePermission('patient:update'), (req, res) => {
    const patientId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, facility_id, patient_number FROM patients WHERE id = ?')
      .get(patientId) as { id: string; facility_id: string; patient_number: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }
    if (existing.facility_id !== req.auth!.activeFacilityId) {
      res.status(403).json({ error: 'Cross-facility modification prohibited.' });
      return;
    }

    const b = req.body ?? {};
    const safePhoto = b.photoDataUrl !== undefined ? validateSafeImageDataUrl(b.photoDataUrl) : undefined;
    if (b.photoDataUrl && !safePhoto) {
      res.status(400).json({ error: 'Invalid photo format.' });
      return;
    }

    db.prepare(
      `UPDATE patients
       SET first_name = COALESCE(?, first_name),
           middle_name = COALESCE(?, middle_name),
           last_name = COALESCE(?, last_name),
           phone = COALESCE(?, phone),
           email = COALESCE(?, email),
           marital_status = COALESCE(?, marital_status),
           occupation = COALESCE(?, occupation),
           blood_group = COALESCE(?, blood_group),
           genotype = COALESCE(?, genotype),
           photo_data_url = COALESCE(?, photo_data_url),
           updated_at = datetime('now')
       WHERE id = ? AND facility_id = ?`
    ).run(
      b.firstName ?? null,
      b.middleName ?? null,
      b.lastName ?? null,
      b.phone ?? null,
      b.email ?? null,
      b.maritalStatus ?? null,
      b.occupation ?? null,
      b.bloodGroup ?? null,
      b.genotype ?? null,
      safePhoto ?? null,
      patientId,
      req.auth!.activeFacilityId
    );

    if (b.streetAddress || b.state || b.lga) {
      db.prepare(
        `UPDATE patient_addresses
         SET street_address = COALESCE(?, street_address),
             state = COALESCE(?, state),
             lga = COALESCE(?, lga)
         WHERE patient_id = ? AND is_primary = 1`
      ).run(b.streetAddress ?? null, b.state ?? null, b.lga ?? null, patientId);
    }

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'PATIENT_DEMOGRAPHICS_UPDATED',
      resourceType: 'Patient',
      resourceId: patientId,
      details: { patientNumber: existing.patient_number },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // Archive / Restore patient
  router.patch('/:id/archive', requirePermission('patient:archive'), (req, res) => {
    const patientId = String(req.params.id);
    const archived = Boolean(req.body?.archived);
    const existing = db
      .prepare('SELECT id, facility_id, patient_number FROM patients WHERE id = ?')
      .get(patientId) as { id: string; facility_id: string; patient_number: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }
    if (existing.facility_id !== req.auth!.activeFacilityId) {
      res.status(403).json({ error: 'Cross-facility archival prohibited.' });
      return;
    }

    db.prepare(`UPDATE patients SET is_archived = ?, updated_at = datetime('now') WHERE id = ?`).run(archived ? 1 : 0, patientId);

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: archived ? 'PATIENT_ARCHIVED' : 'PATIENT_RESTORED',
      resourceType: 'Patient',
      resourceId: patientId,
      details: { patientNumber: existing.patient_number },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, isArchived: archived });
  });

  // Patient Medical Card Data + QR Code (reprinting never creates a new patient ID)
  router.get('/:id/card', requirePermission('patient:card_print', 'patient:read'), async (req, res) => {
    const patientId = String(req.params.id);
    const patient = db
      .prepare(
        `SELECT p.*, f.name AS facility_name, f.code AS facility_code, f.phone AS facility_phone, f.address AS facility_address
         FROM patients p
         JOIN facilities f ON f.id = p.facility_id
         WHERE p.id = ? AND p.facility_id = ?`
      )
      .get(patientId, req.auth!.activeFacilityId) as Record<string, unknown> | undefined;

    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    // QR payload holds ONLY opaque verification token + facility code — never exposes sensitive clinical data
    const qrPayload = JSON.stringify({
      mt: 'MEDITRACK_ID',
      fac: patient.facility_code,
      token: patient.qr_token,
    });
    const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 220, margin: 1 });

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'PATIENT_CARD_VIEWED',
      resourceType: 'Patient',
      resourceId: patientId,
      details: { patientNumber: patient.patient_number },
      ipAddress: getClientIp(req),
    });

    res.json({
      card: {
        patientId: patient.id,
        patientNumber: patient.patient_number,
        fullName: [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' '),
        dateOfBirth: patient.date_of_birth,
        age: computeAge(String(patient.date_of_birth)),
        gender: patient.gender,
        bloodGroup: patient.blood_group,
        phone: patient.phone,
        photoDataUrl: patient.photo_data_url,
        issueDate: patient.registration_date,
        facilityName: patient.facility_name,
        facilityAddress: patient.facility_address,
        facilityPhone: patient.facility_phone,
        qrDataUrl,
        qrToken: patient.qr_token,
      },
    });
  });

  // Printable PDF Patient Identification Card
  router.get('/:id/card.pdf', requirePermission('patient:card_print'), async (req, res) => {
    const patientId = String(req.params.id);
    const patient = db
      .prepare(
        `SELECT p.*, f.name AS facility_name, f.code AS facility_code, f.phone AS facility_phone, f.address AS facility_address
         FROM patients p
         JOIN facilities f ON f.id = p.facility_id
         WHERE p.id = ? AND p.facility_id = ?`
      )
      .get(patientId, req.auth!.activeFacilityId) as Record<string, unknown> | undefined;

    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    const qrPayload = JSON.stringify({ mt: 'MEDITRACK_ID', fac: patient.facility_code, token: patient.qr_token });
    const qrBuffer = await QRCode.toBuffer(qrPayload, { width: 160, margin: 1 });

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'PATIENT_CARD_PDF_PRINTED',
      resourceType: 'Patient',
      resourceId: patientId,
      details: { patientNumber: patient.patient_number },
      ipAddress: getClientIp(req),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${patient.patient_number}_card.pdf"`);

    const doc = new PDFDocument({ size: [340, 215], margin: 14 });
    doc.pipe(res);

    doc.rect(0, 0, 340, 46).fill('#0F4C81');
    doc.fillColor('#FFFFFF').fontSize(11).font('Helvetica-Bold').text(String(patient.facility_name), 14, 10, { width: 250 });
    doc.fontSize(7.5).font('Helvetica').text(String(patient.facility_phone || 'Healthcare Identification Card'), 14, 26);

    doc.fillColor('#0F172A').fontSize(8).font('Helvetica-Bold').text('PATIENT ID', 14, 58);
    doc.fontSize(11).fillColor('#0D9488').text(String(patient.patient_number), 14, 69);

    const fullName = [patient.first_name, patient.middle_name, patient.last_name].filter(Boolean).join(' ');
    doc.fillColor('#0F172A').fontSize(10).font('Helvetica-Bold').text(fullName, 14, 90, { width: 210 });
    doc.fontSize(8).font('Helvetica').fillColor('#334155');
    doc.text(`DOB: ${patient.date_of_birth} (${computeAge(String(patient.date_of_birth))} yrs) · ${patient.gender}`, 14, 110);
    doc.text(`Phone: ${patient.phone}`, 14, 124);
    if (patient.blood_group) {
      doc.text(`Blood Group: ${patient.blood_group}`, 14, 138);
    }
    doc.fontSize(7).fillColor('#64748B').text(`Issued: ${String(patient.registration_date).slice(0, 10)}`, 14, 184);

    doc.image(qrBuffer, 240, 58, { width: 84, height: 84 });
    doc.fontSize(6.5).fillColor('#64748B').text('Scan to verify identity', 240, 146, { width: 84, align: 'center' });

    doc.end();
  });

  // Longitudinal Electronic Medical Record (EMR) Timeline
  router.get('/:id/emr', requirePermission('emr:read'), (req, res) => {
    const patientId = String(req.params.id);
    const patient = db
      .prepare('SELECT * FROM patients WHERE id = ? AND facility_id = ?')
      .get(patientId, req.auth!.activeFacilityId) as Record<string, unknown> | undefined;

    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;

    const allergies = db
      .prepare(`SELECT a.*, u.full_name AS author_name FROM patient_allergies a LEFT JOIN users u ON u.id = a.recorded_by WHERE a.patient_id = ? AND a.facility_id = ? ORDER BY a.recorded_at DESC`)
      .all(patientId, facilityId);

    const conditions = db
      .prepare(`SELECT c.*, u.full_name AS author_name FROM patient_conditions c LEFT JOIN users u ON u.id = c.recorded_by WHERE c.patient_id = ? AND c.facility_id = ? ORDER BY c.recorded_at DESC`)
      .all(patientId, facilityId);

    const history = db
      .prepare(
        `SELECT h.*, u.full_name AS author_name, f.name AS facility_name
         FROM patient_medical_history h
         LEFT JOIN users u ON u.id = h.author_id
         JOIN facilities f ON f.id = h.facility_id
         WHERE h.patient_id = ? AND h.facility_id = ?
         ORDER BY h.created_at DESC`
      )
      .all(patientId, facilityId) as Array<Record<string, unknown>>;

    const consultations = db
      .prepare(
        `SELECT cn.*, u.full_name AS author_name, s.full_name AS signer_name, f.name AS facility_name
         FROM clinical_notes cn
         LEFT JOIN users u ON u.id = cn.author_id
         LEFT JOIN users s ON s.id = cn.signed_by
         JOIN facilities f ON f.id = cn.facility_id
         WHERE cn.patient_id = ? AND cn.facility_id = ?
         ORDER BY cn.created_at DESC`
      )
      .all(patientId, facilityId) as Array<Record<string, unknown>>;

    const diagnoses = db
      .prepare(
        `SELECT d.*, u.full_name AS author_name, f.name AS facility_name
         FROM diagnoses d
         LEFT JOIN users u ON u.id = d.recorded_by
         JOIN facilities f ON f.id = d.facility_id
         WHERE d.patient_id = ? AND d.facility_id = ?
         ORDER BY d.recorded_at DESC`
      )
      .all(patientId, facilityId) as Array<Record<string, unknown>>;

    const vitals = db
      .prepare(
        `SELECT v.*, u.full_name AS author_name, f.name AS facility_name
         FROM vital_signs v
         LEFT JOIN users u ON u.id = v.recorded_by
         JOIN facilities f ON f.id = v.facility_id
         WHERE v.patient_id = ? AND v.facility_id = ?
         ORDER BY v.recorded_at DESC`
      )
      .all(patientId, facilityId) as Array<Record<string, unknown>>;

    const prescriptions = db
      .prepare(
        `SELECT p.*, u.full_name AS prescriber_name, f.name AS facility_name
         FROM prescriptions p
         LEFT JOIN users u ON u.id = p.prescriber_id
         JOIN facilities f ON f.id = p.facility_id
         WHERE p.patient_id = ? AND p.facility_id = ?
         ORDER BY p.created_at DESC`
      )
      .all(patientId, facilityId) as Array<Record<string, unknown>>;

    for (const rx of prescriptions) {
      rx.items = db.prepare('SELECT * FROM prescription_items WHERE prescription_id = ?').all(String(rx.id));
    }

    const labResults = db
      .prepare(
        `SELECT lr.*, lt.name AS test_name, lt.category AS test_category, ls.accession_number,
                u.full_name AS entered_by_name, f.name AS facility_name
         FROM lab_results lr
         JOIN lab_order_items loi ON loi.id = lr.lab_order_item_id
         JOIN lab_tests lt ON lt.id = loi.lab_test_id
         JOIN lab_samples ls ON ls.id = lr.lab_sample_id
         LEFT JOIN users u ON u.id = lr.entered_by
         JOIN facilities f ON f.id = lr.facility_id
         WHERE lr.patient_id = ? AND lr.facility_id = ? AND lr.status = 'RELEASED'
         ORDER BY lr.entered_at DESC`
      )
      .all(patientId, facilityId) as Array<Record<string, unknown>>;

    const diagnosticReports = db
      .prepare(
        `SELECT dr.*, do.modality, do.procedure_name, u.full_name AS radiologist_name, f.name AS facility_name
         FROM diagnostic_reports dr
         JOIN diagnostic_orders do ON do.id = dr.diagnostic_order_id
         LEFT JOIN users u ON u.id = dr.reported_by
         JOIN facilities f ON f.id = dr.facility_id
         WHERE dr.patient_id = ? AND dr.facility_id = ? AND dr.status = 'VERIFIED'
         ORDER BY dr.created_at DESC`
      )
      .all(patientId, facilityId) as Array<Record<string, unknown>>;

    const admissions = db
      .prepare(
        `SELECT a.*, ds.discharge_diagnosis, ds.hospital_course, ds.follow_up_instructions, ds.signed_at AS discharge_signed_at,
                u.full_name AS doctor_name, f.name AS facility_name
         FROM admissions a
         LEFT JOIN discharge_summaries ds ON ds.admission_id = a.id
         LEFT JOIN users u ON u.id = a.admitting_doctor_id
         JOIN facilities f ON f.id = a.facility_id
         WHERE a.patient_id = ? AND a.facility_id = ?
         ORDER BY a.admitted_at DESC`
      )
      .all(patientId, facilityId) as Array<Record<string, unknown>>;

    const amendments = db
      .prepare(
        `SELECT m.*, u.full_name AS amended_by_name
         FROM medical_record_amendments m
         LEFT JOIN users u ON u.id = m.amended_by
         WHERE m.patient_id = ? AND m.facility_id = ?
         ORDER BY m.amended_at DESC`
      )
      .all(patientId, facilityId);

    // Build chronological unified timeline
    const timeline: Array<{
      id: string;
      timestamp: string;
      facilityName: string;
      authorName: string;
      category: string;
      title: string;
      details: string;
      verificationStatus: string;
    }> = [];

    for (const h of history) {
      timeline.push({
        id: String(h.id),
        timestamp: String(h.event_date || h.created_at),
        facilityName: String(h.facility_name),
        authorName: String(h.author_name || 'Clinical Staff'),
        category: String(h.category),
        title: String(h.title),
        details: String(h.details),
        verificationStatus: String(h.verification_status),
      });
    }

    for (const cn of consultations) {
      timeline.push({
        id: String(cn.id),
        timestamp: String(cn.created_at),
        facilityName: String(cn.facility_name),
        authorName: String(cn.author_name || 'Doctor'),
        category: 'CONSULTATION',
        title: cn.template_name ? `Consultation (${cn.template_name})` : 'Clinical Consultation',
        details: `Complaint: ${cn.chief_complaint}${cn.treatment_plan ? ` | Plan: ${cn.treatment_plan}` : ''}`,
        verificationStatus: cn.status === 'SIGNED' ? `SIGNED (${cn.signer_name || 'Clinician'})` : 'DRAFT',
      });
    }

    for (const dx of diagnoses) {
      timeline.push({
        id: String(dx.id),
        timestamp: String(dx.recorded_at),
        facilityName: String(dx.facility_name),
        authorName: String(dx.author_name || 'Doctor'),
        category: 'DIAGNOSIS',
        title: `${dx.diagnosis_type} Diagnosis${dx.icd_code ? ` (${dx.icd_code})` : ''}`,
        details: String(dx.description),
        verificationStatus: 'VERIFIED',
      });
    }

    for (const v of vitals) {
      timeline.push({
        id: String(v.id),
        timestamp: String(v.recorded_at),
        facilityName: String(v.facility_name),
        authorName: String(v.author_name || 'Nurse'),
        category: 'VITAL_SIGNS',
        title: v.alert_flagged ? 'Vital Signs (Alert Flagged)' : 'Vital Signs',
        details: `BP ${v.systolic_bp ?? '-'}/${v.diastolic_bp ?? '-'} mmHg · Pulse ${v.pulse_rate ?? '-'} bpm · Temp ${v.temperature_c ?? '-'} °C · SpO2 ${v.oxygenSaturation ?? v.oxygen_saturation ?? '-'}%`,
        verificationStatus: String(v.source_classification),
      });
    }

    for (const lr of labResults) {
      timeline.push({
        id: String(lr.id),
        timestamp: String(lr.entered_at),
        facilityName: String(lr.facility_name),
        authorName: String(lr.entered_by_name || 'Laboratory'),
        category: 'LABORATORY',
        title: `${lr.test_name} (${lr.accession_number})`,
        details: `Result: ${lr.result_value} ${lr.unit || ''} (${lr.abnormal_flag})`,
        verificationStatus: 'RELEASED',
      });
    }

    for (const dr of diagnosticReports) {
      timeline.push({
        id: String(dr.id),
        timestamp: String(dr.created_at),
        facilityName: String(dr.facility_name),
        authorName: String(dr.radiologist_name || 'Radiologist'),
        category: 'DIAGNOSTIC_IMAGING',
        title: `${dr.modality}: ${dr.procedure_name}`,
        details: `Impression: ${dr.impression}`,
        verificationStatus: 'VERIFIED',
      });
    }

    for (const adm of admissions) {
      timeline.push({
        id: String(adm.id),
        timestamp: String(adm.admitted_at),
        facilityName: String(adm.facility_name),
        authorName: String(adm.doctor_name || 'Doctor'),
        category: 'ADMISSION',
        title: `Inpatient Admission — ${adm.ward_name} (Bed ${adm.bed_number})`,
        details: adm.discharge_diagnosis ? `Reason: ${adm.reason} | Discharged: ${adm.discharge_diagnosis}` : String(adm.reason),
        verificationStatus: String(adm.status),
      });
    }

    timeline.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId,
      userId: req.auth!.id,
      action: 'PATIENT_EMR_ACCESSED',
      resourceType: 'Patient',
      resourceId: patientId,
      ipAddress: getClientIp(req),
    });

    res.json({
      patient: { ...patient, age: computeAge(String(patient.date_of_birth)) },
      allergies,
      conditions,
      history,
      consultations,
      diagnoses,
      vitals,
      prescriptions,
      labResults,
      diagnosticReports,
      admissions,
      amendments,
      timeline,
    });
  });

  router.post('/:id/allergies', requirePermission('emr:write_history', 'patient:update'), (req, res) => {
    const patientId = String(req.params.id);
    const { allergen, reaction, severity, sourceType } = req.body ?? {};
    if (!allergen) {
      res.status(400).json({ error: 'Allergen name is required.' });
      return;
    }
    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(patientId, req.auth!.activeFacilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO patient_allergies (id, organization_id, facility_id, patient_id, allergen, reaction, severity, source_type, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, req.auth!.activeOrganizationId, req.auth!.activeFacilityId, patientId, String(allergen).trim(), reaction ?? null, severity || 'MODERATE', sourceType || 'CLINICIAN_VERIFIED', req.auth!.id);
    res.status(201).json({ id });
  });

  router.post('/:id/conditions', requirePermission('emr:write_history', 'diagnosis:write'), (req, res) => {
    const patientId = String(req.params.id);
    const { conditionName, isChronic, diagnosedDate, notes } = req.body ?? {};
    if (!conditionName) {
      res.status(400).json({ error: 'Condition name is required.' });
      return;
    }
    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(patientId, req.auth!.activeFacilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO patient_conditions (id, organization_id, facility_id, patient_id, condition_name, is_chronic, diagnosed_date, notes, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, req.auth!.activeOrganizationId, req.auth!.activeFacilityId, patientId, String(conditionName).trim(), isChronic ? 1 : 0, diagnosedDate ?? null, notes ?? null, req.auth!.id);
    res.status(201).json({ id });
  });

  router.post('/:id/history', requirePermission('emr:write_history'), (req, res) => {
    const patientId = String(req.params.id);
    const { category, title, details, eventDate, verificationStatus } = req.body ?? {};
    if (!category || !title || !details) {
      res.status(400).json({ error: 'Category, title, and clinical details are required.' });
      return;
    }
    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(patientId, req.auth!.activeFacilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO patient_medical_history (id, organization_id, facility_id, patient_id, category, title, details, event_date, verification_status, author_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.activeOrganizationId,
      req.auth!.activeFacilityId,
      patientId,
      String(category).trim(),
      String(title).trim(),
      String(details).trim(),
      eventDate ?? null,
      verificationStatus || 'CLINICIAN_VERIFIED',
      req.auth!.id
    );
    res.status(201).json({ id });
  });

  return router;
}
