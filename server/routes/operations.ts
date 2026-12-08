import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import PDFDocument from 'pdfkit';
import { createAuthMiddleware, getClientIp, logAuditEvent, requirePermission } from '../security.ts';

function generateQueueNumber(db: DatabaseSync, facilityId: string, departmentId: string | null, queueDate: string): string {
  let deptCode = 'GEN';
  if (departmentId) {
    const dept = db.prepare('SELECT code FROM departments WHERE id = ? AND facility_id = ?').get(departmentId, facilityId) as
      | { code: string }
      | undefined;
    if (dept) deptCode = dept.code;
  }
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM queues WHERE facility_id = ? AND queue_date = ?')
    .get(facilityId, queueDate) as { cnt: number };
  return `${deptCode}-${String(Number(row.cnt) + 1).padStart(3, '0')}`;
}

export function createOperationsRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  // --- APPOINTMENTS & DEPARTMENT QUEUES ---
  router.get('/appointments', requirePermission('appointment:read', 'appointment:manage'), (req, res) => {
    const facilityId = req.auth!.activeFacilityId;
    const assignedOnly = req.query.assignedOnly === 'true';

    let sql = `
      SELECT a.*, p.patient_number, p.first_name, p.last_name, p.phone,
             d.name AS department_name, u.full_name AS doctor_name
      FROM appointments a
      JOIN patients p ON p.id = a.patient_id
      LEFT JOIN departments d ON d.id = a.department_id
      LEFT JOIN users u ON u.id = a.doctor_id
      WHERE a.facility_id = ?
    `;
    const params: Array<string> = [facilityId];
    if (assignedOnly) {
      sql += ' AND a.doctor_id = ?';
      params.push(req.auth!.id);
    }
    sql += ' ORDER BY a.scheduled_at DESC LIMIT 100';

    const appointments = db.prepare(sql).all(...params);
    res.json({ appointments });
  });

  router.post('/appointments', requirePermission('appointment:manage'), (req, res) => {
    const { patientId, departmentId, doctorId, visitType, scheduledAt, reason, addToQueue } = req.body ?? {};
    if (!patientId || !scheduledAt) {
      res.status(400).json({ error: 'Patient ID and appointment date/time are required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const orgId = req.auth!.activeOrganizationId;
    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(String(patientId), facilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    const appointmentId = crypto.randomUUID();
    const isWalkIn = visitType === 'WALK_IN';
    let queueNumber: string | null = null;

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO appointments (id, organization_id, facility_id, patient_id, department_id, doctor_id, visit_type, scheduled_at, status, reason, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        appointmentId,
        orgId,
        facilityId,
        String(patientId),
        departmentId || null,
        doctorId || null,
        isWalkIn ? 'WALK_IN' : 'SCHEDULED',
        String(scheduledAt),
        isWalkIn || addToQueue ? 'CHECKED_IN' : 'SCHEDULED',
        reason ?? null,
        req.auth!.id
      );

      if (isWalkIn || addToQueue) {
        const queueDate = String(scheduledAt).slice(0, 10);
        queueNumber = generateQueueNumber(db, facilityId, departmentId || null, queueDate);
        db.prepare(
          `INSERT INTO queues (id, organization_id, facility_id, department_id, patient_id, appointment_id, queue_number, queue_date, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'WAITING')`
        ).run(crypto.randomUUID(), orgId, facilityId, departmentId || null, String(patientId), appointmentId, queueNumber, queueDate);
      }

      db.exec('COMMIT');
      res.status(201).json({ id: appointmentId, queueNumber });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create appointment.' });
    }
  });

  router.patch('/appointments/:id/status', requirePermission('appointment:manage', 'appointment:read', 'queue:manage'), (req, res) => {
    const id = String(req.params.id);
    const { status } = req.body ?? {};
    const valid = ['SCHEDULED', 'CHECKED_IN', 'COMPLETED', 'MISSED', 'CANCELLED'];
    if (!valid.includes(String(status))) {
      res.status(400).json({ error: 'Invalid appointment status.' });
      return;
    }

    const appt = db
      .prepare('SELECT * FROM appointments WHERE id = ? AND facility_id = ?')
      .get(id, req.auth!.activeFacilityId) as Record<string, unknown> | undefined;
    if (!appt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(String(status), id);

    let queueNumber: string | null = null;
    if (status === 'CHECKED_IN') {
      const existingQueue = db.prepare('SELECT queue_number FROM queues WHERE appointment_id = ?').get(id) as
        | { queue_number: string }
        | undefined;
      if (!existingQueue) {
        const queueDate = new Date().toISOString().slice(0, 10);
        queueNumber = generateQueueNumber(db, req.auth!.activeFacilityId, appt.department_id ? String(appt.department_id) : null, queueDate);
        db.prepare(
          `INSERT INTO queues (id, organization_id, facility_id, department_id, patient_id, appointment_id, queue_number, queue_date, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'WAITING')`
        ).run(
          crypto.randomUUID(),
          req.auth!.activeOrganizationId,
          req.auth!.activeFacilityId,
          appt.department_id ? String(appt.department_id) : null,
          String(appt.patient_id),
          id,
          queueNumber,
          queueDate
        );
      } else {
        queueNumber = existingQueue.queue_number;
      }
    }

    res.json({ ok: true, queueNumber });
  });

  router.get('/queues', requirePermission('queue:manage', 'appointment:read'), (req, res) => {
    const date = req.query.date ? String(req.query.date) : new Date().toISOString().slice(0, 10);
    const rows = db
      .prepare(
        `SELECT q.*, p.patient_number, p.first_name, p.last_name, d.name AS department_name
         FROM queues q
         JOIN patients p ON p.id = q.patient_id
         LEFT JOIN departments d ON d.id = q.department_id
         WHERE q.facility_id = ? AND q.queue_date = ?
         ORDER BY q.created_at ASC`
      )
      .all(req.auth!.activeFacilityId, date);
    res.json({ queues: rows });
  });

  router.patch('/queues/:id/status', requirePermission('queue:manage'), (req, res) => {
    const queueId = String(req.params.id);
    const { status } = req.body ?? {};
    const valid = ['WAITING', 'IN_CONSULTATION', 'COMPLETED', 'CANCELLED'];
    if (!valid.includes(String(status))) {
      res.status(400).json({ error: 'Invalid queue status.' });
      return;
    }

    const row = db.prepare('SELECT id FROM queues WHERE id = ? AND facility_id = ?').get(queueId, req.auth!.activeFacilityId);
    if (!row) {
      res.status(404).json({ error: 'Queue entry not found.' });
      return;
    }

    if (status === 'IN_CONSULTATION') {
      db.prepare(`UPDATE queues SET status = ?, called_at = datetime('now') WHERE id = ?`).run(String(status), queueId);
    } else if (status === 'COMPLETED') {
      db.prepare(`UPDATE queues SET status = ?, completed_at = datetime('now') WHERE id = ?`).run(String(status), queueId);
    } else {
      db.prepare(`UPDATE queues SET status = ? WHERE id = ?`).run(String(status), queueId);
    }

    res.json({ ok: true });
  });

  // --- BILLING, INVOICES, PAYMENTS & RECEIPTS ---
  router.get('/billing/invoices', requirePermission('billing:read', 'billing:invoice', 'billing:payment'), (req, res) => {
    const facilityId = req.auth!.activeFacilityId;
    const invoices = db
      .prepare(
        `SELECT i.*, p.patient_number, p.first_name, p.last_name, u.full_name AS created_by_name
         FROM invoices i
         JOIN patients p ON p.id = i.patient_id
         LEFT JOIN users u ON u.id = i.created_by
         WHERE i.facility_id = ?
         ORDER BY i.created_at DESC LIMIT 100`
      )
      .all(facilityId) as Array<Record<string, unknown>>;

    for (const inv of invoices) {
      inv.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(String(inv.id));
      inv.payments = db
        .prepare(
          `SELECT pay.*, r.receipt_number, u.full_name AS recorded_by_name
           FROM payments pay
           LEFT JOIN receipts r ON r.payment_id = pay.id
           LEFT JOIN users u ON u.id = pay.recorded_by
           WHERE pay.invoice_id = ?
           ORDER BY pay.paid_at DESC`
        )
        .all(String(inv.id));
    }

    res.json({ invoices });
  });

  router.post('/billing/invoices', requirePermission('billing:invoice'), (req, res) => {
    const { patientId, encounterId, discount, items } = req.body ?? {};
    if (!patientId || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({ error: 'Patient ID and at least one billable item are required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const orgId = req.auth!.activeOrganizationId;
    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(String(patientId), facilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    const fac = db.prepare('SELECT code FROM facilities WHERE id = ?').get(facilityId) as { code: string };
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM invoices WHERE facility_id = ?').get(facilityId) as { cnt: number };
    const year = new Date().getFullYear();
    const invoiceNumber = `INV-${fac.code}-${year}-${String(Number(countRow.cnt) + 1).padStart(5, '0')}`;

    let subtotal = 0;
    for (const item of items) {
      const qty = Math.max(1, Number(item.quantity) || 1);
      const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
      subtotal += qty * unitPrice;
    }
    const cleanDiscount = Math.min(Math.max(0, Number(discount) || 0), subtotal);
    const totalAmount = Math.max(0, subtotal - cleanDiscount);
    const invoiceId = crypto.randomUUID();

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO invoices (id, organization_id, facility_id, patient_id, encounter_id, invoice_number, subtotal, discount, total_amount, amount_paid, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'UNPAID', ?)`
      ).run(invoiceId, orgId, facilityId, String(patientId), encounterId ?? null, invoiceNumber, subtotal, cleanDiscount, totalAmount, req.auth!.id);

      for (const item of items) {
        const qty = Math.max(1, Number(item.quantity) || 1);
        const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
        db.prepare(
          `INSERT INTO invoice_items (id, organization_id, facility_id, invoice_id, service_id, category, description, quantity, unit_price, line_total)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          orgId,
          facilityId,
          invoiceId,
          item.serviceId ?? null,
          String(item.category || 'Service'),
          String(item.description || 'Clinical Service'),
          qty,
          unitPrice,
          qty * unitPrice
        );
      }

      logAuditEvent(db, {
        organizationId: orgId,
        facilityId,
        userId: req.auth!.id,
        action: 'INVOICE_CREATED',
        resourceType: 'Invoice',
        resourceId: invoiceId,
        details: { invoiceNumber, totalAmount },
        ipAddress: getClientIp(req),
      });

      db.exec('COMMIT');
      res.status(201).json({ id: invoiceId, invoiceNumber, totalAmount });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create invoice.' });
    }
  });

  router.post('/billing/invoices/:id/payments', requirePermission('billing:payment'), (req, res) => {
    const invoiceId = String(req.params.id);
    const { amount, paymentMethod, reference } = req.body ?? {};
    const payAmount = Number(amount);

    if (!payAmount || payAmount <= 0 || !paymentMethod) {
      res.status(400).json({ error: 'Positive payment amount and payment method are required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const orgId = req.auth!.activeOrganizationId;
    const inv = db
      .prepare('SELECT * FROM invoices WHERE id = ? AND facility_id = ?')
      .get(invoiceId, facilityId) as Record<string, unknown> | undefined;

    if (!inv) {
      res.status(404).json({ error: 'Invoice not found in active facility.' });
      return;
    }

    const outstanding = Number(inv.total_amount) - Number(inv.amount_paid);
    if (outstanding <= 0) {
      res.status(409).json({ error: 'Invoice is already fully settled.' });
      return;
    }
    if (payAmount > outstanding + 0.01) {
      res.status(400).json({ error: `Payment exceeds outstanding balance (${outstanding.toFixed(2)}).` });
      return;
    }

    const fac = db.prepare('SELECT code FROM facilities WHERE id = ?').get(facilityId) as { code: string };
    const rcpCount = db.prepare('SELECT COUNT(*) AS cnt FROM receipts WHERE facility_id = ?').get(facilityId) as { cnt: number };
    const receiptNumber = `RCP-${fac.code}-${new Date().getFullYear()}-${String(Number(rcpCount.cnt) + 1).padStart(5, '0')}`;

    const paymentId = crypto.randomUUID();
    const receiptId = crypto.randomUUID();
    const newPaid = Number(inv.amount_paid) + payAmount;
    const newStatus = newPaid >= Number(inv.total_amount) - 0.01 ? 'PAID' : 'PARTIAL';

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `INSERT INTO payments (id, organization_id, facility_id, invoice_id, patient_id, amount, payment_method, reference, status, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?)`
      ).run(paymentId, orgId, facilityId, invoiceId, String(inv.patient_id), payAmount, String(paymentMethod), reference ?? null, req.auth!.id);

      db.prepare(
        `INSERT INTO receipts (id, organization_id, facility_id, payment_id, invoice_id, receipt_number)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(receiptId, orgId, facilityId, paymentId, invoiceId, receiptNumber);

      db.prepare('UPDATE invoices SET amount_paid = ?, status = ? WHERE id = ?').run(newPaid, newStatus, invoiceId);

      logAuditEvent(db, {
        organizationId: orgId,
        facilityId,
        userId: req.auth!.id,
        action: 'PAYMENT_CONFIRMED',
        resourceType: 'Payment',
        resourceId: paymentId,
        details: { invoiceNumber: inv.invoice_number, receiptNumber, amount: payAmount, paymentMethod },
        ipAddress: getClientIp(req),
      });

      db.exec('COMMIT');
      res.status(201).json({ paymentId, receiptNumber, invoiceStatus: newStatus, amountPaid: newPaid });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to record payment.' });
    }
  });

  router.get('/billing/invoices/:id/pdf', requirePermission('billing:read'), (req, res) => {
    const invoiceId = String(req.params.id);
    const inv = db
      .prepare(
        `SELECT i.*, p.patient_number, p.first_name, p.last_name, p.phone,
                f.name AS facility_name, f.address AS facility_address, f.phone AS facility_phone,
                fs.currency_code
         FROM invoices i
         JOIN patients p ON p.id = i.patient_id
         JOIN facilities f ON f.id = i.facility_id
         LEFT JOIN facility_settings fs ON fs.facility_id = f.id
         WHERE i.id = ? AND i.facility_id = ?`
      )
      .get(invoiceId, req.auth!.activeFacilityId) as Record<string, unknown> | undefined;

    if (!inv) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }

    const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(invoiceId) as Array<Record<string, unknown>>;
    const payments = db
      .prepare('SELECT pay.*, r.receipt_number FROM payments pay LEFT JOIN receipts r ON r.payment_id = pay.id WHERE pay.invoice_id = ?')
      .all(invoiceId) as Array<Record<string, unknown>>;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${inv.invoice_number}.pdf"`);

    const currency = String(inv.currency_code || 'NGN');
    const doc = new PDFDocument({ margin: 40 });
    doc.pipe(res);

    doc.fontSize(15).font('Helvetica-Bold').fillColor('#0F4C81').text(String(inv.facility_name));
    doc.fontSize(9).font('Helvetica').fillColor('#475569').text(`${inv.facility_address || ''} · ${inv.facility_phone || ''}`);
    doc.moveDown(0.5);
    doc.fontSize(13).font('Helvetica-Bold').fillColor('#0F172A').text(`Invoice & Payment Receipt: ${inv.invoice_number}`);
    doc.fontSize(10).font('Helvetica').text(`Patient: ${inv.first_name} ${inv.last_name} (${inv.patient_number}) · ${inv.phone}`);
    doc.text(`Date: ${String(inv.created_at).slice(0, 16)} · Status: ${inv.status}`);
    doc.moveDown();

    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0F4C81').text('Line Items');
    for (const item of items) {
      doc.font('Helvetica').fontSize(10).fillColor('#0F172A').text(
        `${item.description} (${item.category}) x ${item.quantity} @ ${currency} ${Number(item.unit_price).toFixed(2)} = ${currency} ${Number(item.line_total).toFixed(2)}`
      );
    }

    doc.moveDown(0.5);
    doc.font('Helvetica-Bold').text(`Total: ${currency} ${Number(inv.total_amount).toFixed(2)} | Paid: ${currency} ${Number(inv.amount_paid).toFixed(2)} | Balance: ${currency} ${(Number(inv.total_amount) - Number(inv.amount_paid)).toFixed(2)}`);

    if (payments.length > 0) {
      doc.moveDown();
      doc.font('Helvetica-Bold').fillColor('#0F4C81').text('Confirmed Payments');
      for (const p of payments) {
        doc.font('Helvetica').fillColor('#0F172A').text(
          `${p.receipt_number || 'Receipt'} · ${p.payment_method} · ${currency} ${Number(p.amount).toFixed(2)} · ${String(p.paid_at).slice(0, 16)}`
        );
      }
    }

    doc.end();
  });

  return router;
}
