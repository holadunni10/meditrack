import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import PDFDocument from 'pdfkit';
import { createAuthMiddleware, getClientIp, logAuditEvent, requirePermission } from '../security.ts';

const CONSULTATION_TEMPLATES = [
  {
    id: 'general-opd',
    name: 'General Outpatient Consultation',
    chiefComplaintPrompt: 'Primary reason for visit and duration',
    physicalExamPrompt: 'General appearance, HEENT, cardiovascular, respiratory, abdominal, neurological findings',
  },
  {
    id: 'antenatal',
    name: 'Antenatal Follow-Up',
    chiefComplaintPrompt: 'Gestational age, fetal movements, maternal symptoms',
    physicalExamPrompt: 'Fundal height, fetal heart rate, edema assessment, BP check',
  },
  {
    id: 'chronic-care',
    name: 'Chronic Disease Review',
    chiefComplaintPrompt: 'Medication adherence, symptom control, home monitoring readings',
    physicalExamPrompt: 'Target organ examination, foot/neurovascular check where applicable',
  },
  {
    id: 'pediatric',
    name: 'Pediatric Assessment',
    chiefComplaintPrompt: 'Fever, feeding, activity level, immunization status',
    physicalExamPrompt: 'Hydration status, ENT, chest auscultation, developmental observations',
  },
];

export function createClinicalRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  router.get('/templates', (_req, res) => {
    res.json({ templates: CONSULTATION_TEMPLATES });
  });

  // Encounters
  router.get('/encounters', requirePermission('emr:read', 'consultation:write', 'vitals:read'), (req, res) => {
    const patientId = req.query.patientId ? String(req.query.patientId) : null;
    const rows = patientId
      ? db
          .prepare(
            `SELECT e.*, p.patient_number, p.first_name, p.last_name, u.full_name AS clinician_name, d.name AS department_name
             FROM encounters e
             JOIN patients p ON p.id = e.patient_id
             LEFT JOIN users u ON u.id = e.clinician_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE e.facility_id = ? AND e.patient_id = ?
             ORDER BY e.started_at DESC`
          )
          .all(req.auth!.activeFacilityId, patientId)
      : db
          .prepare(
            `SELECT e.*, p.patient_number, p.first_name, p.last_name, u.full_name AS clinician_name, d.name AS department_name
             FROM encounters e
             JOIN patients p ON p.id = e.patient_id
             LEFT JOIN users u ON u.id = e.clinician_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE e.facility_id = ?
             ORDER BY e.started_at DESC LIMIT 50`
          )
          .all(req.auth!.activeFacilityId);

    res.json({ encounters: rows });
  });

  router.post('/encounters', requirePermission('consultation:write', 'vitals:write', 'appointment:manage'), (req, res) => {
    const { patientId, departmentId, clinicianId, encounterType } = req.body ?? {};
    if (!patientId) {
      res.status(400).json({ error: 'Patient ID is required.' });
      return;
    }

    const patient = db
      .prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?')
      .get(String(patientId), req.auth!.activeFacilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO encounters (id, organization_id, facility_id, patient_id, department_id, clinician_id, encounter_type, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'OPEN')`
    ).run(
      id,
      req.auth!.activeOrganizationId,
      req.auth!.activeFacilityId,
      String(patientId),
      departmentId || null,
      clinicianId || req.auth!.id,
      encounterType || 'OUTPATIENT'
    );

    res.status(201).json({ id });
  });

  // Consultations (Doctor Notes with Draft -> Sign -> Immutable Amendment workflow)
  router.get('/consultations', requirePermission('emr:read', 'consultation:write'), (req, res) => {
    const patientId = req.query.patientId ? String(req.query.patientId) : null;
    const sql = patientId
      ? `SELECT cn.*, p.patient_number, p.first_name, p.last_name, u.full_name AS author_name, s.full_name AS signer_name
         FROM clinical_notes cn
         JOIN patients p ON p.id = cn.patient_id
         LEFT JOIN users u ON u.id = cn.author_id
         LEFT JOIN users s ON s.id = cn.signed_by
         WHERE cn.facility_id = ? AND cn.patient_id = ?
         ORDER BY cn.created_at DESC`
      : `SELECT cn.*, p.patient_number, p.first_name, p.last_name, u.full_name AS author_name, s.full_name AS signer_name
         FROM clinical_notes cn
         JOIN patients p ON p.id = cn.patient_id
         LEFT JOIN users u ON u.id = cn.author_id
         LEFT JOIN users s ON s.id = cn.signed_by
         WHERE cn.facility_id = ?
         ORDER BY cn.created_at DESC LIMIT 50`;

    const rows = patientId
      ? db.prepare(sql).all(req.auth!.activeFacilityId, patientId)
      : db.prepare(sql).all(req.auth!.activeFacilityId);
    res.json({ consultations: rows });
  });

  router.post('/consultations', requirePermission('consultation:write'), (req, res) => {
    const {
      patientId,
      encounterId,
      templateName,
      chiefComplaint,
      historyOfIllness,
      physicalExam,
      treatmentPlan,
      followUpDate,
      signImmediately,
      diagnoses,
    } = req.body ?? {};

    if (!patientId || !chiefComplaint) {
      res.status(400).json({ error: 'Patient ID and presenting complaint are required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const orgId = req.auth!.activeOrganizationId;

    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(String(patientId), facilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    let resolvedEncounterId = encounterId ? String(encounterId) : null;
    if (!resolvedEncounterId) {
      resolvedEncounterId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO encounters (id, organization_id, facility_id, patient_id, clinician_id, encounter_type, status)
         VALUES (?, ?, ?, ?, ?, 'OUTPATIENT', 'OPEN')`
      ).run(resolvedEncounterId, orgId, facilityId, String(patientId), req.auth!.id);
    }

    const canSign = Boolean(signImmediately) && req.auth!.permissions.includes('consultation:sign');
    const noteId = crypto.randomUUID();

    db.prepare(
      `INSERT INTO clinical_notes (
        id, organization_id, facility_id, encounter_id, patient_id, author_id, template_name,
        chief_complaint, history_of_illness, physical_exam, treatment_plan, follow_up_date,
        status, signed_by, signed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      noteId,
      orgId,
      facilityId,
      resolvedEncounterId,
      String(patientId),
      req.auth!.id,
      templateName ?? null,
      String(chiefComplaint).trim(),
      historyOfIllness ?? null,
      physicalExam ?? null,
      treatmentPlan ?? null,
      followUpDate ?? null,
      canSign ? 'SIGNED' : 'DRAFT',
      canSign ? req.auth!.id : null,
      canSign ? new Date().toISOString() : null
    );

    if (Array.isArray(diagnoses)) {
      for (const dx of diagnoses) {
        if (dx?.description) {
          db.prepare(
            `INSERT INTO diagnoses (id, organization_id, facility_id, encounter_id, patient_id, icd_code, description, diagnosis_type, recorded_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            crypto.randomUUID(),
            orgId,
            facilityId,
            resolvedEncounterId,
            String(patientId),
            dx.icdCode ?? null,
            String(dx.description).trim(),
            dx.diagnosisType || 'PROVISIONAL',
            req.auth!.id
          );
        }
      }
    }

    logAuditEvent(db, {
      organizationId: orgId,
      facilityId,
      userId: req.auth!.id,
      action: canSign ? 'CONSULTATION_CREATED_AND_SIGNED' : 'CONSULTATION_DRAFT_SAVED',
      resourceType: 'ClinicalNote',
      resourceId: noteId,
      details: { patientId, encounterId: resolvedEncounterId },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: noteId, encounterId: resolvedEncounterId, status: canSign ? 'SIGNED' : 'DRAFT' });
  });

  router.put('/consultations/:id', requirePermission('consultation:write'), (req, res) => {
    const noteId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, status, facility_id FROM clinical_notes WHERE id = ?')
      .get(noteId) as { id: string; status: string; facility_id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Consultation note not found.' });
      return;
    }
    if (existing.facility_id !== req.auth!.activeFacilityId) {
      res.status(403).json({ error: 'Cross-facility access prohibited.' });
      return;
    }
    if (existing.status === 'SIGNED') {
      res.status(409).json({
        error: 'Signed clinical documentation is immutable and cannot be overwritten. Submit a formal amendment instead.',
      });
      return;
    }

    const b = req.body ?? {};
    db.prepare(
      `UPDATE clinical_notes
       SET chief_complaint = COALESCE(?, chief_complaint),
           history_of_illness = COALESCE(?, history_of_illness),
           physical_exam = COALESCE(?, physical_exam),
           treatment_plan = COALESCE(?, treatment_plan),
           follow_up_date = COALESCE(?, follow_up_date),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      b.chiefComplaint ?? null,
      b.historyOfIllness ?? null,
      b.physicalExam ?? null,
      b.treatmentPlan ?? null,
      b.followUpDate ?? null,
      noteId
    );

    res.json({ ok: true });
  });

  router.post('/consultations/:id/sign', requirePermission('consultation:sign'), (req, res) => {
    const noteId = String(req.params.id);
    const existing = db
      .prepare('SELECT id, status, facility_id, encounter_id FROM clinical_notes WHERE id = ?')
      .get(noteId) as { id: string; status: string; facility_id: string; encounter_id: string } | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Consultation note not found.' });
      return;
    }
    if (existing.facility_id !== req.auth!.activeFacilityId) {
      res.status(403).json({ error: 'Cross-facility access prohibited.' });
      return;
    }
    if (existing.status === 'SIGNED') {
      res.status(409).json({ error: 'Consultation note is already signed.' });
      return;
    }

    db.prepare(
      `UPDATE clinical_notes SET status = 'SIGNED', signed_by = ?, signed_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ).run(req.auth!.id, noteId);

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'CONSULTATION_SIGNED',
      resourceType: 'ClinicalNote',
      resourceId: noteId,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, status: 'SIGNED' });
  });

  router.post('/consultations/:id/amend', requirePermission('emr:amend', 'consultation:sign'), (req, res) => {
    const noteId = String(req.params.id);
    const { amendedContent, reason } = req.body ?? {};
    if (!amendedContent || !reason || String(reason).trim().length < 5) {
      res.status(400).json({ error: 'Amended clinical addendum and clinical reason are required.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM clinical_notes WHERE id = ? AND facility_id = ?')
      .get(noteId, req.auth!.activeFacilityId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Consultation note not found in active facility.' });
      return;
    }

    const amendmentId = crypto.randomUUID();
    const previousSnapshot = JSON.stringify({
      chiefComplaint: existing.chief_complaint,
      historyOfIllness: existing.history_of_illness,
      physicalExam: existing.physical_exam,
      treatmentPlan: existing.treatment_plan,
    });

    db.prepare(
      `INSERT INTO medical_record_amendments (id, organization_id, facility_id, patient_id, record_type, record_id, previous_content, amended_content, reason, amended_by)
       VALUES (?, ?, ?, ?, 'CONSULTATION_NOTE', ?, ?, ?, ?, ?)`
    ).run(
      amendmentId,
      req.auth!.activeOrganizationId,
      req.auth!.activeFacilityId,
      String(existing.patient_id),
      noteId,
      previousSnapshot,
      String(amendedContent).trim(),
      String(reason).trim(),
      req.auth!.id
    );

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'SIGNED_NOTE_AMENDED',
      resourceType: 'ClinicalNote',
      resourceId: noteId,
      details: { amendmentId, reason: String(reason).trim() },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ amendmentId });
  });

  router.get('/consultations/:id/pdf', requirePermission('emr:read', 'reports:clinical'), (req, res) => {
    const noteId = String(req.params.id);
    const note = db
      .prepare(
        `SELECT cn.*, p.patient_number, p.first_name, p.last_name, p.date_of_birth, p.gender,
                f.name AS facility_name, f.address AS facility_address, f.phone AS facility_phone,
                u.full_name AS author_name, s.full_name AS signer_name
         FROM clinical_notes cn
         JOIN patients p ON p.id = cn.patient_id
         JOIN facilities f ON f.id = cn.facility_id
         LEFT JOIN users u ON u.id = cn.author_id
         LEFT JOIN users s ON s.id = cn.signed_by
         WHERE cn.id = ? AND cn.facility_id = ?`
      )
      .get(noteId, req.auth!.activeFacilityId) as Record<string, unknown> | undefined;

    if (!note) {
      res.status(404).json({ error: 'Consultation report not found.' });
      return;
    }

    const dxs = db
      .prepare('SELECT * FROM diagnoses WHERE encounter_id = ? AND facility_id = ?')
      .all(String(note.encounter_id), req.auth!.activeFacilityId) as Array<Record<string, unknown>>;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="consultation_${note.patient_number}.pdf"`);

    const doc = new PDFDocument({ margin: 40 });
    doc.pipe(res);

    doc.fontSize(15).font('Helvetica-Bold').fillColor('#0F4C81').text(String(note.facility_name));
    doc.fontSize(9).font('Helvetica').fillColor('#475569').text(`${note.facility_address || ''} · ${note.facility_phone || ''}`);
    doc.moveDown(0.6);
    doc.fontSize(13).font('Helvetica-Bold').fillColor('#0F172A').text('Clinical Consultation Report');
    doc.moveDown(0.4);
    doc.fontSize(10).font('Helvetica').text(`Patient: ${note.first_name} ${note.last_name} (${note.patient_number}) · ${note.gender} · DOB: ${note.date_of_birth}`);
    doc.text(`Status: ${note.status}${note.signer_name ? ` · Signed by ${note.signer_name}` : ''} · Date: ${String(note.created_at).slice(0, 16)}`);
    doc.moveDown();

    const sections: Array<[string, unknown]> = [
      ['Presenting Complaint', note.chief_complaint],
      ['History of Presenting Illness', note.history_of_illness],
      ['Physical Examination', note.physical_exam],
      ['Treatment Plan', note.treatment_plan],
    ];
    for (const [label, val] of sections) {
      if (val) {
        doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F4C81').text(label);
        doc.font('Helvetica').fontSize(10).fillColor('#0F172A').text(String(val));
        doc.moveDown(0.5);
      }
    }

    if (dxs.length > 0) {
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F4C81').text('Diagnoses');
      for (const dx of dxs) {
        doc.font('Helvetica').fontSize(10).fillColor('#0F172A').text(`- [${dx.diagnosis_type}] ${dx.icd_code ? `${dx.icd_code}: ` : ''}${dx.description}`);
      }
    }

    doc.end();
  });

  // Diagnoses
  router.post('/diagnoses', requirePermission('diagnosis:write'), (req, res) => {
    const { patientId, encounterId, icdCode, description, diagnosisType } = req.body ?? {};
    if (!patientId || !encounterId || !description) {
      res.status(400).json({ error: 'Patient ID, encounter ID, and diagnosis description are required.' });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO diagnoses (id, organization_id, facility_id, encounter_id, patient_id, icd_code, description, diagnosis_type, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.activeOrganizationId,
      req.auth!.activeFacilityId,
      String(encounterId),
      String(patientId),
      icdCode ?? null,
      String(description).trim(),
      diagnosisType || 'PROVISIONAL',
      req.auth!.id
    );
    res.status(201).json({ id });
  });

  // Prescriptions (Doctor authorizes; Pharmacist dispenses separately)
  router.get('/prescriptions', requirePermission('emr:read', 'prescription:write', 'pharmacy:dispense'), (req, res) => {
    const patientId = req.query.patientId ? String(req.query.patientId) : null;
    const rows = patientId
      ? db
          .prepare(
            `SELECT pr.*, p.patient_number, p.first_name, p.last_name, u.full_name AS prescriber_name
             FROM prescriptions pr
             JOIN patients p ON p.id = pr.patient_id
             LEFT JOIN users u ON u.id = pr.prescriber_id
             WHERE pr.facility_id = ? AND pr.patient_id = ?
             ORDER BY pr.created_at DESC`
          )
          .all(req.auth!.activeFacilityId, patientId)
      : db
          .prepare(
            `SELECT pr.*, p.patient_number, p.first_name, p.last_name, u.full_name AS prescriber_name
             FROM prescriptions pr
             JOIN patients p ON p.id = pr.patient_id
             LEFT JOIN users u ON u.id = pr.prescriber_id
             WHERE pr.facility_id = ?
             ORDER BY pr.created_at DESC LIMIT 60`
          )
          .all(req.auth!.activeFacilityId);

    for (const r of rows as Array<Record<string, unknown>>) {
      r.items = db.prepare('SELECT * FROM prescription_items WHERE prescription_id = ?').all(String(r.id));
    }
    res.json({ prescriptions: rows });
  });

  router.post('/prescriptions', requirePermission('prescription:write'), (req, res) => {
    const { patientId, encounterId, notes, items } = req.body ?? {};
    if (!patientId || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Patient ID and at least one medication item are required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const orgId = req.auth!.activeOrganizationId;
    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(String(patientId), facilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    let resolvedEncounterId = encounterId ? String(encounterId) : null;
    if (!resolvedEncounterId) {
      resolvedEncounterId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO encounters (id, organization_id, facility_id, patient_id, clinician_id, encounter_type, status)
         VALUES (?, ?, ?, ?, ?, 'OUTPATIENT', 'OPEN')`
      ).run(resolvedEncounterId, orgId, facilityId, String(patientId), req.auth!.id);
    }

    const prescriptionId = crypto.randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO prescriptions (id, organization_id, facility_id, encounter_id, patient_id, prescriber_id, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`
      ).run(prescriptionId, orgId, facilityId, resolvedEncounterId, String(patientId), req.auth!.id, notes ?? null);

      for (const item of items) {
        if (!item?.medicationName || !item?.dosage || !item?.frequency || !item?.quantityPrescribed) {
          throw new Error('Each medication requires name, dosage, frequency, and quantity.');
        }
        db.prepare(
          `INSERT INTO prescription_items (
            id, organization_id, facility_id, prescription_id, medication_name, generic_name,
            dosage, frequency, route, duration_days, quantity_prescribed, instructions
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          orgId,
          facilityId,
          prescriptionId,
          String(item.medicationName).trim(),
          item.genericName ? String(item.genericName).trim() : null,
          String(item.dosage).trim(),
          String(item.frequency).trim(),
          item.route || 'Oral',
          Number(item.durationDays) || 5,
          Number(item.quantityPrescribed),
          item.instructions ?? null
        );
      }

      logAuditEvent(db, {
        organizationId: orgId,
        facilityId,
        userId: req.auth!.id,
        action: 'PRESCRIPTION_AUTHORIZED',
        resourceType: 'Prescription',
        resourceId: prescriptionId,
        details: { patientId, itemCount: items.length },
        ipAddress: getClientIp(req),
      });

      db.exec('COMMIT');
      res.status(201).json({ id: prescriptionId, encounterId: resolvedEncounterId });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create prescription.' });
    }
  });

  // Nursing Vital Signs & Alert Threshold Evaluation (never auto-diagnoses)
  router.get('/vitals', requirePermission('vitals:read', 'emr:read'), (req, res) => {
    const patientId = req.query.patientId ? String(req.query.patientId) : null;
    const rows = patientId
      ? db
          .prepare(
            `SELECT v.*, u.full_name AS recorded_by_name, p.patient_number, p.first_name, p.last_name
             FROM vital_signs v
             JOIN patients p ON p.id = v.patient_id
             LEFT JOIN users u ON u.id = v.recorded_by
             WHERE v.facility_id = ? AND v.patient_id = ?
             ORDER BY v.recorded_at DESC`
          )
          .all(req.auth!.activeFacilityId, patientId)
      : db
          .prepare(
            `SELECT v.*, u.full_name AS recorded_by_name, p.patient_number, p.first_name, p.last_name
             FROM vital_signs v
             JOIN patients p ON p.id = v.patient_id
             LEFT JOIN users u ON u.id = v.recorded_by
             WHERE v.facility_id = ?
             ORDER BY v.recorded_at DESC LIMIT 50`
          )
          .all(req.auth!.activeFacilityId);
    res.json({ vitals: rows });
  });

  router.post('/vitals', requirePermission('vitals:write'), (req, res) => {
    const b = req.body ?? {};
    if (!b.patientId) {
      res.status(400).json({ error: 'Patient ID is required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(String(b.patientId), facilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    const heightCm = b.heightCm ? Number(b.heightCm) : null;
    const weightKg = b.weightKg ? Number(b.weightKg) : null;
    const bmi = heightCm && weightKg && heightCm > 0 ? Number((weightKg / Math.pow(heightCm / 100, 2)).toFixed(1)) : null;

    const settingRow = db
      .prepare('SELECT vital_alert_config_json FROM facility_settings WHERE facility_id = ?')
      .get(facilityId) as { vital_alert_config_json: string } | undefined;
    const thresholds = settingRow?.vital_alert_config_json
      ? (JSON.parse(settingRow.vital_alert_config_json) as Record<string, number>)
      : { systolicHigh: 140, systolicLow: 90, diastolicHigh: 90, tempHighC: 38.0, spo2Low: 92, pulseHigh: 110, pulseLow: 50 };

    const alerts: string[] = [];
    const sbp = b.systolicBp ? Number(b.systolicBp) : null;
    const dbp = b.diastolicBp ? Number(b.diastolicBp) : null;
    const pulse = b.pulseRate ? Number(b.pulseRate) : null;
    const temp = b.temperatureC ? Number(b.temperatureC) : null;
    const spo2 = b.oxygenSaturation ? Number(b.oxygenSaturation) : null;

    if (sbp !== null && sbp >= (thresholds.systolicHigh ?? 140)) alerts.push(`Elevated systolic BP (${sbp} mmHg)`);
    if (sbp !== null && sbp <= (thresholds.systolicLow ?? 90)) alerts.push(`Low systolic BP (${sbp} mmHg)`);
    if (dbp !== null && dbp >= (thresholds.diastolicHigh ?? 90)) alerts.push(`Elevated diastolic BP (${dbp} mmHg)`);
    if (temp !== null && temp >= (thresholds.tempHighC ?? 38.0)) alerts.push(`Elevated temperature (${temp} °C)`);
    if (spo2 !== null && spo2 <= (thresholds.spo2Low ?? 92)) alerts.push(`Low oxygen saturation (${spo2}%)`);
    if (pulse !== null && (pulse >= (thresholds.pulseHigh ?? 110) || pulse <= (thresholds.pulseLow ?? 50))) {
      alerts.push(`Out-of-range pulse rate (${pulse} bpm)`);
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO vital_signs (
        id, organization_id, facility_id, encounter_id, patient_id,
        systolic_bp, diastolic_bp, pulse_rate, temperature_c, respiratory_rate, oxygen_saturation,
        height_cm, weight_kg, bmi, blood_glucose_mmol, source_classification, alert_flagged, alert_summary, nursing_notes, recorded_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.activeOrganizationId,
      facilityId,
      b.encounterId || null,
      String(b.patientId),
      sbp,
      dbp,
      pulse,
      temp,
      b.respiratoryRate ? Number(b.respiratoryRate) : null,
      spo2,
      heightCm,
      weightKg,
      bmi,
      b.bloodGlucoseMmol ? Number(b.bloodGlucoseMmol) : null,
      b.sourceClassification || 'MANUALLY_MEASURED',
      alerts.length > 0 ? 1 : 0,
      alerts.length > 0 ? `Clinical review recommended: ${alerts.join('; ')}` : null,
      b.nursingNotes ?? null,
      req.auth!.id
    );

    res.status(201).json({
      id,
      bmi,
      alertFlagged: alerts.length > 0,
      alertSummary: alerts.length > 0 ? `Clinical review recommended: ${alerts.join('; ')}` : null,
    });
  });

  // Medication Administration Record (MAR)
  router.get('/medication-administrations', requirePermission('vitals:read', 'emr:read', 'mar:write'), (req, res) => {
    const patientId = req.query.patientId ? String(req.query.patientId) : null;
    const rows = patientId
      ? db
          .prepare(
            `SELECT m.*, u.full_name AS nurse_name, p.patient_number, p.first_name, p.last_name
             FROM medication_administrations m
             JOIN patients p ON p.id = m.patient_id
             LEFT JOIN users u ON u.id = m.administered_by
             WHERE m.facility_id = ? AND m.patient_id = ?
             ORDER BY m.administered_at DESC`
          )
          .all(req.auth!.activeFacilityId, patientId)
      : db
          .prepare(
            `SELECT m.*, u.full_name AS nurse_name, p.patient_number, p.first_name, p.last_name
             FROM medication_administrations m
             JOIN patients p ON p.id = m.patient_id
             LEFT JOIN users u ON u.id = m.administered_by
             WHERE m.facility_id = ?
             ORDER BY m.administered_at DESC LIMIT 50`
          )
          .all(req.auth!.activeFacilityId);
    res.json({ administrations: rows });
  });

  router.post('/medication-administrations', requirePermission('mar:write'), (req, res) => {
    const { patientId, prescriptionItemId, medicationName, doseGiven, route, notes } = req.body ?? {};
    if (!patientId || !medicationName || !doseGiven) {
      res.status(400).json({ error: 'Patient ID, medication name, and dose given are required.' });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO medication_administrations (id, organization_id, facility_id, patient_id, prescription_item_id, medication_name, dose_given, route, administered_by, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.activeOrganizationId,
      req.auth!.activeFacilityId,
      String(patientId),
      prescriptionItemId ?? null,
      String(medicationName).trim(),
      String(doseGiven).trim(),
      route || 'Oral',
      req.auth!.id,
      notes ?? null
    );
    res.status(201).json({ id });
  });

  // Admissions & Discharge Summaries
  router.get('/admissions', requirePermission('emr:read', 'admission:manage', 'vitals:read'), (req, res) => {
    const rows = db
      .prepare(
        `SELECT a.*, p.patient_number, p.first_name, p.last_name, u.full_name AS doctor_name,
                ds.discharge_diagnosis, ds.hospital_course, ds.signed_at AS discharge_signed_at
         FROM admissions a
         JOIN patients p ON p.id = a.patient_id
         LEFT JOIN users u ON u.id = a.admitting_doctor_id
         LEFT JOIN discharge_summaries ds ON ds.admission_id = a.id
         WHERE a.facility_id = ?
         ORDER BY a.admitted_at DESC`
      )
      .all(req.auth!.activeFacilityId);
    res.json({ admissions: rows });
  });

  router.post('/admissions', requirePermission('admission:manage'), (req, res) => {
    const { patientId, wardName, bedNumber, reason, encounterId } = req.body ?? {};
    if (!patientId || !wardName || !bedNumber || !reason) {
      res.status(400).json({ error: 'Patient, ward name, bed number, and admission reason are required.' });
      return;
    }
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO admissions (id, organization_id, facility_id, patient_id, encounter_id, ward_name, bed_number, admitting_doctor_id, reason, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ADMITTED')`
    ).run(
      id,
      req.auth!.activeOrganizationId,
      req.auth!.activeFacilityId,
      String(patientId),
      encounterId ?? null,
      String(wardName).trim(),
      String(bedNumber).trim(),
      req.auth!.id,
      String(reason).trim()
    );
    res.status(201).json({ id });
  });

  router.post('/admissions/:id/discharge', requirePermission('admission:manage', 'consultation:sign'), (req, res) => {
    const admissionId = String(req.params.id);
    const { dischargeDiagnosis, hospitalCourse, dischargeMedications, followUpInstructions } = req.body ?? {};
    if (!dischargeDiagnosis || !hospitalCourse) {
      res.status(400).json({ error: 'Discharge diagnosis and hospital course summary are required.' });
      return;
    }
    const adm = db
      .prepare('SELECT id, patient_id, status FROM admissions WHERE id = ? AND facility_id = ?')
      .get(admissionId, req.auth!.activeFacilityId) as { id: string; patient_id: string; status: string } | undefined;

    if (!adm) {
      res.status(404).json({ error: 'Admission record not found.' });
      return;
    }
    if (adm.status === 'DISCHARGED') {
      res.status(409).json({ error: 'Patient is already discharged for this admission.' });
      return;
    }

    const summaryId = crypto.randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`UPDATE admissions SET status = 'DISCHARGED', discharged_at = datetime('now') WHERE id = ?`).run(admissionId);
      db.prepare(
        `INSERT INTO discharge_summaries (id, organization_id, facility_id, admission_id, patient_id, discharge_diagnosis, hospital_course, discharge_medications, follow_up_instructions, signed_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        summaryId,
        req.auth!.activeOrganizationId,
        req.auth!.activeFacilityId,
        admissionId,
        adm.patient_id,
        String(dischargeDiagnosis).trim(),
        String(hospitalCourse).trim(),
        dischargeMedications ?? null,
        followUpInstructions ?? null,
        req.auth!.id
      );
      db.exec('COMMIT');
      res.status(201).json({ summaryId });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to discharge patient.' });
    }
  });

  return router;
}
