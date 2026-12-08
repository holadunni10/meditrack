import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { createAuthMiddleware, getClientIp, logAuditEvent, requirePermission } from '../security.ts';

export function createLabAndDiagnosticsRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  // --- LABORATORY TEST CATALOG & REFERENCE RANGES ---
  router.get('/lab/tests', (req, res) => {
    const tests = db
      .prepare(
        `SELECT lt.*, u.full_name AS approved_by_name
         FROM lab_tests lt
         LEFT JOIN users u ON u.id = lt.range_approved_by
         WHERE lt.facility_id = ? AND lt.is_active = 1
         ORDER BY lt.category, lt.name`
      )
      .all(req.auth!.activeFacilityId);
    res.json({ tests });
  });

  router.post('/lab/tests', requirePermission('lab:configure'), (req, res) => {
    const { code, name, category, unit, price, referenceRangeText, referenceMin, referenceMax } = req.body ?? {};
    if (!code || !name || !category) {
      res.status(400).json({ error: 'Test code, name, and category are required.' });
      return;
    }

    const id = crypto.randomUUID();
    const cleanCode = String(code).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const hasConfiguredRange = Boolean(referenceRangeText || (referenceMin !== undefined && referenceMax !== undefined));

    try {
      db.prepare(
        `INSERT INTO lab_tests (
          id, organization_id, facility_id, code, name, category, unit,
          reference_range_text, reference_min, reference_max, is_range_configured,
          range_approved_by, range_approved_at, price
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        req.auth!.activeOrganizationId,
        req.auth!.activeFacilityId,
        cleanCode,
        String(name).trim(),
        String(category).trim(),
        unit ? String(unit).trim() : null,
        referenceRangeText ? String(referenceRangeText).trim() : null,
        referenceMin !== undefined && referenceMin !== '' ? Number(referenceMin) : null,
        referenceMax !== undefined && referenceMax !== '' ? Number(referenceMax) : null,
        hasConfiguredRange ? 1 : 0,
        hasConfiguredRange ? req.auth!.id : null,
        hasConfiguredRange ? new Date().toISOString() : null,
        Number(price) || 0
      );
      res.status(201).json({ id, code: cleanCode });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Test code already exists.' });
    }
  });

  router.put('/lab/tests/:id/reference-range', requirePermission('lab:configure'), (req, res) => {
    const testId = String(req.params.id);
    const { unit, referenceRangeText, referenceMin, referenceMax, price } = req.body ?? {};
    const existing = db
      .prepare('SELECT id FROM lab_tests WHERE id = ? AND facility_id = ?')
      .get(testId, req.auth!.activeFacilityId);
    if (!existing) {
      res.status(404).json({ error: 'Lab test not found in active facility.' });
      return;
    }

    if (!referenceRangeText && (referenceMin === undefined || referenceMax === undefined)) {
      res.status(400).json({ error: 'Reference range description or min/max bounds are required for approval.' });
      return;
    }

    db.prepare(
      `UPDATE lab_tests
       SET unit = COALESCE(?, unit),
           reference_range_text = ?,
           reference_min = ?,
           reference_max = ?,
           price = COALESCE(?, price),
           is_range_configured = 1,
           range_approved_by = ?,
           range_approved_at = datetime('now')
       WHERE id = ? AND facility_id = ?`
    ).run(
      unit ?? null,
      referenceRangeText ? String(referenceRangeText).trim() : `${referenceMin} - ${referenceMax}`,
      referenceMin !== undefined && referenceMin !== '' ? Number(referenceMin) : null,
      referenceMax !== undefined && referenceMax !== '' ? Number(referenceMax) : null,
      price !== undefined && price !== '' ? Number(price) : null,
      req.auth!.id,
      testId,
      req.auth!.activeFacilityId
    );

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'LAB_REFERENCE_RANGE_APPROVED',
      resourceType: 'LabTest',
      resourceId: testId,
      details: { referenceRangeText, referenceMin, referenceMax },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // --- LAB ORDERS, SAMPLES, RESULTS & VERIFICATION ---
  router.get('/lab/orders', requirePermission('lab:order', 'lab:sample', 'lab:enter_result', 'lab:verify_release', 'lab:read_released'), (req, res) => {
    const patientId = req.query.patientId ? String(req.query.patientId) : null;
    const status = req.query.status ? String(req.query.status) : null;
    const facilityId = req.auth!.activeFacilityId;

    let sql = `
      SELECT lo.*, p.patient_number, p.first_name, p.last_name, u.full_name AS ordered_by_name
      FROM lab_orders lo
      JOIN patients p ON p.id = lo.patient_id
      LEFT JOIN users u ON u.id = lo.ordered_by
      WHERE lo.facility_id = ?
    `;
    const params: Array<string> = [facilityId];
    if (patientId) {
      sql += ' AND lo.patient_id = ?';
      params.push(patientId);
    }
    if (status) {
      sql += ' AND lo.status = ?';
      params.push(status);
    }
    sql += ' ORDER BY lo.created_at DESC LIMIT 80';

    const orders = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    for (const order of orders) {
      order.items = db
        .prepare(
          `SELECT loi.*, lt.code AS test_code, lt.name AS test_name, lt.category, lt.unit,
                  lt.reference_range_text, lt.reference_min, lt.reference_max, lt.is_range_configured,
                  lr.id AS result_id, lr.result_value, lr.abnormal_flag, lr.status AS result_status,
                  lr.reference_used, lr.comments AS result_comments, lr.entered_at,
                  eu.full_name AS entered_by_name,
                  vu.full_name AS verified_by_name, lrv.verified_at
           FROM lab_order_items loi
           JOIN lab_tests lt ON lt.id = loi.lab_test_id
           LEFT JOIN lab_results lr ON lr.lab_order_item_id = loi.id
           LEFT JOIN users eu ON eu.id = lr.entered_by
           LEFT JOIN lab_result_verifications lrv ON lrv.lab_result_id = lr.id AND lrv.action = 'APPROVED'
           LEFT JOIN users vu ON vu.id = lrv.verified_by
           WHERE loi.lab_order_id = ?`
        )
        .all(String(order.id));

      order.samples = db
        .prepare(
          `SELECT ls.*, u.full_name AS collected_by_name
           FROM lab_samples ls
           LEFT JOIN users u ON u.id = ls.collected_by
           WHERE ls.lab_order_id = ?`
        )
        .all(String(order.id));
    }

    res.json({ orders });
  });

  router.post('/lab/orders', requirePermission('lab:order'), (req, res) => {
    const { patientId, encounterId, priority, clinicalNotes, testIds } = req.body ?? {};
    if (!patientId || !Array.isArray(testIds) || testIds.length === 0) {
      res.status(400).json({ error: 'Patient ID and at least one laboratory test are required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const orgId = req.auth!.activeOrganizationId;
    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(String(patientId), facilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    const orderId = crypto.randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO lab_orders (id, organization_id, facility_id, patient_id, encounter_id, ordered_by, priority, status, clinical_notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)`
      ).run(orderId, orgId, facilityId, String(patientId), encounterId ?? null, req.auth!.id, priority || 'ROUTINE', clinicalNotes ?? null);

      for (const testId of testIds) {
        const test = db.prepare('SELECT id FROM lab_tests WHERE id = ? AND facility_id = ?').get(String(testId), facilityId);
        if (!test) throw new Error('Invalid laboratory test selected for this facility.');
        db.prepare(
          `INSERT INTO lab_order_items (id, organization_id, facility_id, lab_order_id, lab_test_id, status)
           VALUES (?, ?, ?, ?, ?, 'PENDING')`
        ).run(crypto.randomUUID(), orgId, facilityId, orderId, String(testId));
      }

      logAuditEvent(db, {
        organizationId: orgId,
        facilityId,
        userId: req.auth!.id,
        action: 'LAB_ORDER_CREATED',
        resourceType: 'LabOrder',
        resourceId: orderId,
        details: { patientId, testCount: testIds.length },
        ipAddress: getClientIp(req),
      });

      db.exec('COMMIT');
      res.status(201).json({ id: orderId });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create lab order.' });
    }
  });

  // Collect specimen & generate unique accession number
  router.post('/lab/orders/:id/sample', requirePermission('lab:sample'), (req, res) => {
    const orderId = String(req.params.id);
    const { specimenType } = req.body ?? {};
    const facilityId = req.auth!.activeFacilityId;

    const order = db
      .prepare('SELECT id, patient_id, facility_id FROM lab_orders WHERE id = ? AND facility_id = ?')
      .get(orderId, facilityId) as { id: string; patient_id: string } | undefined;

    if (!order) {
      res.status(404).json({ error: 'Laboratory order not found in active facility.' });
      return;
    }

    const fac = db.prepare('SELECT code FROM facilities WHERE id = ?').get(facilityId) as { code: string };
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const seqRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM lab_samples WHERE facility_id = ? AND substr(collected_at, 1, 10) = ?`)
      .get(facilityId, new Date().toISOString().slice(0, 10)) as { cnt: number };
    const accessionNumber = `ACC-${fac.code}-${dateStamp}-${String(Number(seqRow.cnt) + 1).padStart(4, '0')}`;

    const sampleId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO lab_samples (id, organization_id, facility_id, lab_order_id, patient_id, accession_number, specimen_type, status, collected_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'COLLECTED', ?)`
    ).run(sampleId, req.auth!.activeOrganizationId, facilityId, orderId, order.patient_id, accessionNumber, specimenType || 'Whole Blood / EDTA', req.auth!.id);

    db.prepare(`UPDATE lab_orders SET status = 'SAMPLE_COLLECTED' WHERE id = ? AND status = 'PENDING'`).run(orderId);

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId,
      userId: req.auth!.id,
      action: 'LAB_SAMPLE_COLLECTED',
      resourceType: 'LabSample',
      resourceId: sampleId,
      details: { accessionNumber, orderId },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ sampleId, accessionNumber });
  });

  // Printable Sample Label JSON + QR
  router.get('/lab/samples/:id/label', requirePermission('lab:sample', 'lab:enter_result'), async (req, res) => {
    const sampleId = String(req.params.id);
    const sample = db
      .prepare(
        `SELECT ls.*, p.patient_number, p.first_name, p.last_name, f.name AS facility_name
         FROM lab_samples ls
         JOIN patients p ON p.id = ls.patient_id
         JOIN facilities f ON f.id = ls.facility_id
         WHERE ls.id = ? AND ls.facility_id = ?`
      )
      .get(sampleId, req.auth!.activeFacilityId) as Record<string, unknown> | undefined;

    if (!sample) {
      res.status(404).json({ error: 'Sample not found in active facility.' });
      return;
    }

    const qrDataUrl = await QRCode.toDataURL(String(sample.accession_number), { width: 140, margin: 1 });
    res.json({ label: { ...sample, qrDataUrl } });
  });

  // Enter Lab Result (Scientist)
  router.post('/lab/results', requirePermission('lab:enter_result'), (req, res) => {
    const { labOrderItemId, labSampleId, resultValue, abnormalFlag, comments } = req.body ?? {};
    if (!labOrderItemId || !labSampleId || resultValue === undefined || String(resultValue).trim() === '') {
      res.status(400).json({ error: 'Order item, collected sample, and result value are required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const item = db
      .prepare(
        `SELECT loi.id, loi.lab_order_id, lo.patient_id, lt.unit, lt.reference_range_text, lt.reference_min, lt.reference_max, lt.is_range_configured
         FROM lab_order_items loi
         JOIN lab_orders lo ON lo.id = loi.lab_order_id
         JOIN lab_tests lt ON lt.id = loi.lab_test_id
         WHERE loi.id = ? AND loi.facility_id = ?`
      )
      .get(String(labOrderItemId), facilityId) as Record<string, unknown> | undefined;

    if (!item) {
      res.status(404).json({ error: 'Laboratory order item not found in active facility.' });
      return;
    }

    const sample = db
      .prepare('SELECT id FROM lab_samples WHERE id = ? AND lab_order_id = ? AND facility_id = ?')
      .get(String(labSampleId), String(item.lab_order_id), facilityId);
    if (!sample) {
      res.status(400).json({ error: 'Selected specimen sample does not belong to this laboratory order.' });
      return;
    }

    let computedFlag = abnormalFlag ? String(abnormalFlag) : 'UNCONFIGURED';
    if (item.is_range_configured && item.reference_min !== null && item.reference_max !== null) {
      const numeric = Number(resultValue);
      if (!Number.isNaN(numeric)) {
        if (numeric < Number(item.reference_min)) computedFlag = 'LOW';
        else if (numeric > Number(item.reference_max)) computedFlag = 'HIGH';
        else computedFlag = 'NORMAL';
      } else if (!abnormalFlag) {
        computedFlag = 'NORMAL';
      }
    }

    const existingResult = db
      .prepare('SELECT id, status FROM lab_results WHERE lab_order_item_id = ?')
      .get(String(labOrderItemId)) as { id: string; status: string } | undefined;

    if (existingResult && existingResult.status === 'RELEASED') {
      res.status(409).json({ error: 'Released laboratory results are locked and cannot be overwritten.' });
      return;
    }

    const resultId = existingResult ? existingResult.id : crypto.randomUUID();
    if (existingResult) {
      db.prepare(
        `UPDATE lab_results
         SET result_value = ?, unit = ?, reference_used = ?, abnormal_flag = ?, status = 'ENTERED',
             entered_by = ?, entered_at = datetime('now'), comments = ?
         WHERE id = ?`
      ).run(
        String(resultValue).trim(),
        item.unit ? String(item.unit) : null,
        item.is_range_configured ? String(item.reference_range_text || '') : 'Reference range not configured',
        computedFlag,
        req.auth!.id,
        comments ? String(comments) : null,
        resultId
      );
    } else {
      db.prepare(
        `INSERT INTO lab_results (
          id, organization_id, facility_id, lab_order_item_id, lab_order_id, lab_sample_id, patient_id,
          result_value, unit, reference_used, abnormal_flag, status, entered_by, comments
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ENTERED', ?, ?)`
      ).run(
        resultId,
        req.auth!.activeOrganizationId,
        facilityId,
        String(labOrderItemId),
        String(item.lab_order_id),
        String(labSampleId),
        String(item.patient_id),
        String(resultValue).trim(),
        item.unit ? String(item.unit) : null,
        item.is_range_configured ? String(item.reference_range_text || '') : 'Reference range not configured',
        computedFlag,
        req.auth!.id,
        comments ? String(comments) : null
      );
    }

    db.prepare(`UPDATE lab_order_items SET status = 'ENTERED' WHERE id = ?`).run(String(labOrderItemId));
    db.prepare(`UPDATE lab_orders SET status = 'RESULTS_ENTERED' WHERE id = ? AND status != 'RELEASED'`).run(String(item.lab_order_id));

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId,
      userId: req.auth!.id,
      action: 'LAB_RESULT_ENTERED',
      resourceType: 'LabResult',
      resourceId: resultId,
      details: { abnormalFlag: computedFlag },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id: resultId, abnormalFlag: computedFlag });
  });

  // Verify & Release Lab Result (Supervisor permission required!)
  router.post('/lab/results/:id/verify', requirePermission('lab:verify_release'), (req, res) => {
    const resultId = String(req.params.id);
    const { action, notes } = req.body ?? {};
    const decision = action === 'REJECTED' ? 'REJECTED' : 'APPROVED';
    const facilityId = req.auth!.activeFacilityId;

    const result = db
      .prepare('SELECT id, lab_order_item_id, lab_order_id FROM lab_results WHERE id = ? AND facility_id = ?')
      .get(resultId, facilityId) as { id: string; lab_order_item_id: string; lab_order_id: string } | undefined;

    if (!result) {
      res.status(404).json({ error: 'Laboratory result not found in active facility.' });
      return;
    }

    const newStatus = decision === 'APPROVED' ? 'RELEASED' : 'REJECTED';

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO lab_result_verifications (id, organization_id, facility_id, lab_result_id, verified_by, action, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), req.auth!.activeOrganizationId, facilityId, resultId, req.auth!.id, decision, notes ?? null);

      db.prepare(`UPDATE lab_results SET status = ? WHERE id = ?`).run(newStatus, resultId);
      db.prepare(`UPDATE lab_order_items SET status = ? WHERE id = ?`).run(newStatus, result.lab_order_item_id);

      const remaining = db
        .prepare(`SELECT COUNT(*) AS cnt FROM lab_order_items WHERE lab_order_id = ? AND status != 'RELEASED'`)
        .get(result.lab_order_id) as { cnt: number };

      if (Number(remaining.cnt) === 0) {
        db.prepare(`UPDATE lab_orders SET status = 'RELEASED' WHERE id = ?`).run(result.lab_order_id);
      }

      logAuditEvent(db, {
        organizationId: req.auth!.activeOrganizationId,
        facilityId,
        userId: req.auth!.id,
        action: decision === 'APPROVED' ? 'LAB_RESULT_RELEASED' : 'LAB_RESULT_REJECTED',
        resourceType: 'LabResult',
        resourceId: resultId,
        details: { notes },
        ipAddress: getClientIp(req),
      });

      db.exec('COMMIT');
      res.json({ ok: true, status: newStatus });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to verify lab result.' });
    }
  });

  // Printable Laboratory Report PDF
  router.get('/lab/orders/:id/report.pdf', requirePermission('lab:read_released', 'lab:verify_release'), (req, res) => {
    const orderId = String(req.params.id);
    const order = db
      .prepare(
        `SELECT lo.*, p.patient_number, p.first_name, p.last_name, p.date_of_birth, p.gender,
                f.name AS facility_name, f.address AS facility_address, f.phone AS facility_phone,
                u.full_name AS ordered_by_name
         FROM lab_orders lo
         JOIN patients p ON p.id = lo.patient_id
         JOIN facilities f ON f.id = lo.facility_id
         LEFT JOIN users u ON u.id = lo.ordered_by
         WHERE lo.id = ? AND lo.facility_id = ?`
      )
      .get(orderId, req.auth!.activeFacilityId) as Record<string, unknown> | undefined;

    if (!order) {
      res.status(404).json({ error: 'Laboratory order not found.' });
      return;
    }

    const items = db
      .prepare(
        `SELECT lt.name AS test_name, lt.category, lr.result_value, lr.unit, lr.reference_used, lr.abnormal_flag, lr.status,
                ls.accession_number, vu.full_name AS verified_by_name
         FROM lab_order_items loi
         JOIN lab_tests lt ON lt.id = loi.lab_test_id
         LEFT JOIN lab_results lr ON lr.lab_order_item_id = loi.id
         LEFT JOIN lab_samples ls ON ls.id = lr.lab_sample_id
         LEFT JOIN lab_result_verifications lrv ON lrv.lab_result_id = lr.id AND lrv.action = 'APPROVED'
         LEFT JOIN users vu ON vu.id = lrv.verified_by
         WHERE loi.lab_order_id = ?`
      )
      .all(orderId) as Array<Record<string, unknown>>;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="lab_report_${order.patient_number}.pdf"`);

    const doc = new PDFDocument({ margin: 40 });
    doc.pipe(res);

    doc.fontSize(15).font('Helvetica-Bold').fillColor('#0F4C81').text(String(order.facility_name));
    doc.fontSize(9).font('Helvetica').fillColor('#475569').text(`${order.facility_address || ''} · ${order.facility_phone || ''}`);
    doc.moveDown(0.5);
    doc.fontSize(13).font('Helvetica-Bold').fillColor('#0F172A').text('Laboratory Investigation Report');
    doc.moveDown(0.4);
    doc.fontSize(10).font('Helvetica').text(`Patient: ${order.first_name} ${order.last_name} (${order.patient_number}) · ${order.gender}`);
    doc.text(`Requested By: ${order.ordered_by_name || 'Clinician'} · Order Date: ${String(order.created_at).slice(0, 16)}`);
    doc.moveDown();

    for (const item of items) {
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F4C81').text(`${item.test_name} [${item.category}]`);
      if (item.result_value) {
        doc.font('Helvetica').fontSize(10).fillColor('#0F172A').text(
          `Result: ${item.result_value} ${item.unit || ''} | Flag: ${item.abnormal_flag} | Ref: ${item.reference_used || 'N/A'} | Status: ${item.status}`
        );
        doc.fontSize(8.5).fillColor('#475569').text(
          `Accession: ${item.accession_number || '-'} | Verified By: ${item.verified_by_name || 'Pending Verification'}`
        );
      } else {
        doc.font('Helvetica').fontSize(9.5).fillColor('#64748B').text('Pending result entry.');
      }
      doc.moveDown(0.6);
    }

    doc.end();
  });

  // --- DIAGNOSTICS & RADIOLOGY ---
  router.get('/diagnostics/orders', requirePermission('radiology:order', 'radiology:report', 'radiology:verify', 'radiology:read_released'), (req, res) => {
    const orders = db
      .prepare(
        `SELECT do.*, p.patient_number, p.first_name, p.last_name, u.full_name AS ordered_by_name,
                dr.id AS report_id, dr.findings, dr.impression, dr.attachment_name, dr.status AS report_status,
                ru.full_name AS reported_by_name, vu.full_name AS verified_by_name, dr.verified_at
         FROM diagnostic_orders do
         JOIN patients p ON p.id = do.patient_id
         LEFT JOIN users u ON u.id = do.ordered_by
         LEFT JOIN diagnostic_reports dr ON dr.diagnostic_order_id = do.id
         LEFT JOIN users ru ON ru.id = dr.reported_by
         LEFT JOIN users vu ON vu.id = dr.verified_by
         WHERE do.facility_id = ?
         ORDER BY do.created_at DESC LIMIT 80`
      )
      .all(req.auth!.activeFacilityId);
    res.json({ orders });
  });

  router.post('/diagnostics/orders', requirePermission('radiology:order'), (req, res) => {
    const { patientId, encounterId, modality, procedureName, clinicalIndication, scheduledAt } = req.body ?? {};
    if (!patientId || !modality || !procedureName) {
      res.status(400).json({ error: 'Patient ID, imaging modality, and procedure name are required.' });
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
      `INSERT INTO diagnostic_orders (id, organization_id, facility_id, patient_id, encounter_id, modality, procedure_name, clinical_indication, scheduled_at, status, ordered_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.activeOrganizationId,
      req.auth!.activeFacilityId,
      String(patientId),
      encounterId ?? null,
      String(modality).trim(),
      String(procedureName).trim(),
      clinicalIndication ?? null,
      scheduledAt ?? null,
      scheduledAt ? 'SCHEDULED' : 'REQUESTED',
      req.auth!.id
    );

    res.status(201).json({ id });
  });

  router.post('/diagnostics/orders/:id/report', requirePermission('radiology:report'), (req, res) => {
    const orderId = String(req.params.id);
    const { findings, impression, attachmentName } = req.body ?? {};
    if (!findings || !impression) {
      res.status(400).json({ error: 'Diagnostic findings and clinical impression are required.' });
      return;
    }

    const order = db
      .prepare('SELECT id, patient_id FROM diagnostic_orders WHERE id = ? AND facility_id = ?')
      .get(orderId, req.auth!.activeFacilityId) as { id: string; patient_id: string } | undefined;

    if (!order) {
      res.status(404).json({ error: 'Diagnostic order not found in active facility.' });
      return;
    }

    const existing = db.prepare('SELECT id, status FROM diagnostic_reports WHERE diagnostic_order_id = ?').get(orderId) as
      | { id: string; status: string }
      | undefined;

    if (existing && existing.status === 'VERIFIED') {
      res.status(409).json({ error: 'Verified diagnostic reports cannot be overwritten.' });
      return;
    }

    const reportId = existing ? existing.id : crypto.randomUUID();
    if (existing) {
      db.prepare(`UPDATE diagnostic_reports SET findings = ?, impression = ?, attachment_name = ? WHERE id = ?`).run(
        String(findings).trim(),
        String(impression).trim(),
        attachmentName ?? null,
        reportId
      );
    } else {
      db.prepare(
        `INSERT INTO diagnostic_reports (id, organization_id, facility_id, diagnostic_order_id, patient_id, findings, impression, attachment_name, status, reported_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?)`
      ).run(
        reportId,
        req.auth!.activeOrganizationId,
        req.auth!.activeFacilityId,
        orderId,
        order.patient_id,
        String(findings).trim(),
        String(impression).trim(),
        attachmentName ?? null,
        req.auth!.id
      );
    }

    db.prepare(`UPDATE diagnostic_orders SET status = 'REPORTED' WHERE id = ?`).run(orderId);
    res.status(201).json({ id: reportId });
  });

  router.post('/diagnostics/reports/:id/verify', requirePermission('radiology:verify'), (req, res) => {
    const reportId = String(req.params.id);
    const report = db
      .prepare('SELECT id, diagnostic_order_id FROM diagnostic_reports WHERE id = ? AND facility_id = ?')
      .get(reportId, req.auth!.activeFacilityId) as { id: string; diagnostic_order_id: string } | undefined;

    if (!report) {
      res.status(404).json({ error: 'Diagnostic report not found.' });
      return;
    }

    db.prepare(`UPDATE diagnostic_reports SET status = 'VERIFIED', verified_by = ?, verified_at = datetime('now') WHERE id = ?`).run(
      req.auth!.id,
      reportId
    );
    db.prepare(`UPDATE diagnostic_orders SET status = 'VERIFIED' WHERE id = ?`).run(report.diagnostic_order_id);

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'DIAGNOSTIC_REPORT_VERIFIED',
      resourceType: 'DiagnosticReport',
      resourceId: reportId,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  return router;
}
