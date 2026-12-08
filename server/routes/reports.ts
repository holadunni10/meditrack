import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import PDFDocument from 'pdfkit';
import * as XLSX from 'xlsx';
import { createAuthMiddleware, getClientIp, logAuditEvent, requirePermission } from '../security.ts';

function buildReportDataset(db: DatabaseSync, facilityId: string, type: string): { title: string; columns: string[]; rows: Array<Record<string, unknown>> } {
  switch (type) {
    case 'patients': {
      const rows = db
        .prepare(
          `SELECT patient_number, first_name, last_name, gender, date_of_birth, phone, blood_group, genotype, registration_date
           FROM patients WHERE facility_id = ? AND is_archived = 0 ORDER BY registration_date DESC`
        )
        .all(facilityId) as Array<Record<string, unknown>>;
      return {
        title: 'Registered Patients Directory',
        columns: ['patient_number', 'first_name', 'last_name', 'gender', 'date_of_birth', 'phone', 'blood_group', 'genotype', 'registration_date'],
        rows,
      };
    }
    case 'laboratory': {
      const rows = db
        .prepare(
          `SELECT lo.created_at, p.patient_number, p.first_name || ' ' || p.last_name AS patient_name,
                  lt.name AS test_name, lt.category, lr.result_value, lr.unit, lr.abnormal_flag, lr.status
           FROM lab_order_items loi
           JOIN lab_orders lo ON lo.id = loi.lab_order_id
           JOIN patients p ON p.id = lo.patient_id
           JOIN lab_tests lt ON lt.id = loi.lab_test_id
           LEFT JOIN lab_results lr ON lr.lab_order_item_id = loi.id
           WHERE lo.facility_id = ?
           ORDER BY lo.created_at DESC`
        )
        .all(facilityId) as Array<Record<string, unknown>>;
      return {
        title: 'Daily Laboratory Register',
        columns: ['created_at', 'patient_number', 'patient_name', 'test_name', 'category', 'result_value', 'unit', 'abnormal_flag', 'status'],
        rows,
      };
    }
    case 'financial': {
      const rows = db
        .prepare(
          `SELECT i.invoice_number, i.created_at, p.patient_number, p.first_name || ' ' || p.last_name AS patient_name,
                  i.subtotal, i.discount, i.total_amount, i.amount_paid, i.status
           FROM invoices i
           JOIN patients p ON p.id = i.patient_id
           WHERE i.facility_id = ?
           ORDER BY i.created_at DESC`
        )
        .all(facilityId) as Array<Record<string, unknown>>;
      return {
        title: 'Facility Financial & Billing Report',
        columns: ['invoice_number', 'created_at', 'patient_number', 'patient_name', 'subtotal', 'discount', 'total_amount', 'amount_paid', 'status'],
        rows,
      };
    }
    case 'clinical':
    default: {
      const rows = db
        .prepare(
          `SELECT cn.created_at, p.patient_number, p.first_name || ' ' || p.last_name AS patient_name,
                  cn.chief_complaint, cn.status, u.full_name AS clinician_name
           FROM clinical_notes cn
           JOIN patients p ON p.id = cn.patient_id
           LEFT JOIN users u ON u.id = cn.author_id
           WHERE cn.facility_id = ?
           ORDER BY cn.created_at DESC`
        )
        .all(facilityId) as Array<Record<string, unknown>>;
      return {
        title: 'Clinical Consultations Report',
        columns: ['created_at', 'patient_number', 'patient_name', 'chief_complaint', 'status', 'clinician_name'],
        rows,
      };
    }
  }
}

export function createReportsRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  router.get('/summary', requirePermission('reports:clinical', 'reports:lab', 'reports:financial', 'reports:admin'), (req, res) => {
    const facilityId = req.auth!.activeFacilityId;

    const patientsByGender = db
      .prepare(`SELECT gender, COUNT(*) AS count FROM patients WHERE facility_id = ? AND is_archived = 0 GROUP BY gender`)
      .all(facilityId);

    const labByCategory = db
      .prepare(
        `SELECT lt.category, COUNT(*) AS count
         FROM lab_order_items loi
         JOIN lab_tests lt ON lt.id = loi.lab_test_id
         WHERE loi.facility_id = ?
         GROUP BY lt.category`
      )
      .all(facilityId);

    const revenueByCategory = db
      .prepare(
        `SELECT ii.category, COALESCE(SUM(ii.line_total), 0) AS billed
         FROM invoice_items ii
         WHERE ii.facility_id = ?
         GROUP BY ii.category`
      )
      .all(facilityId);

    const dailyRevenue = db
      .prepare(
        `SELECT substr(paid_at, 1, 10) AS date, COALESCE(SUM(amount), 0) AS collected
         FROM payments
         WHERE facility_id = ? AND status = 'CONFIRMED'
         GROUP BY substr(paid_at, 1, 10)
         ORDER BY date ASC
         LIMIT 30`
      )
      .all(facilityId);

    const appointmentStats = db
      .prepare(`SELECT status, COUNT(*) AS count FROM appointments WHERE facility_id = ? GROUP BY status`)
      .all(facilityId);

    const staffActivity = db
      .prepare(
        `SELECT u.full_name, COUNT(a.id) AS actions
         FROM audit_logs a
         JOIN users u ON u.id = a.user_id
         WHERE a.facility_id = ?
         GROUP BY u.id
         ORDER BY actions DESC
         LIMIT 10`
      )
      .all(facilityId);

    res.json({
      patientsByGender,
      labByCategory,
      revenueByCategory,
      dailyRevenue,
      appointmentStats,
      staffActivity,
    });
  });

  function checkReportPermission(type: string, permissions: string[]): boolean {
    if (type === 'financial') return permissions.includes('reports:financial');
    if (type === 'laboratory') return permissions.includes('reports:lab');
    if (type === 'patients' || type === 'clinical') return permissions.includes('reports:clinical') || permissions.includes('reports:admin');
    return permissions.includes('reports:admin');
  }

  router.get('/export.csv', (req, res) => {
    const type = String(req.query.type || 'clinical');
    if (!checkReportPermission(type, req.auth!.permissions)) {
      res.status(403).json({ error: 'Insufficient permissions to export this report.' });
      return;
    }

    const dataset = buildReportDataset(db, req.auth!.activeFacilityId, type);
    const escapeCsv = (val: unknown) => {
      const s = val === null || val === undefined ? '' : String(val);
      return `"${s.replace(/"/g, '""')}"`;
    };
    const lines = [dataset.columns.join(',')];
    for (const row of dataset.rows) {
      lines.push(dataset.columns.map((c) => escapeCsv(row[c])).join(','));
    }

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'REPORT_EXPORTED_CSV',
      resourceType: 'Report',
      details: { type, rowCount: dataset.rows.length },
      ipAddress: getClientIp(req),
    });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="meditrack_${type}_report.csv"`);
    res.send(lines.join('\n'));
  });

  router.get('/export.xlsx', (req, res) => {
    const type = String(req.query.type || 'clinical');
    if (!checkReportPermission(type, req.auth!.permissions)) {
      res.status(403).json({ error: 'Insufficient permissions to export this report.' });
      return;
    }

    const dataset = buildReportDataset(db, req.auth!.activeFacilityId, type);
    const worksheet = XLSX.utils.json_to_sheet(dataset.rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, type.toUpperCase().slice(0, 31));
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'REPORT_EXPORTED_XLSX',
      resourceType: 'Report',
      details: { type, rowCount: dataset.rows.length },
      ipAddress: getClientIp(req),
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="meditrack_${type}_report.xlsx"`);
    res.send(buffer);
  });

  router.get('/export.pdf', (req, res) => {
    const type = String(req.query.type || 'clinical');
    if (!checkReportPermission(type, req.auth!.permissions)) {
      res.status(403).json({ error: 'Insufficient permissions to export this report.' });
      return;
    }

    const facility = db
      .prepare('SELECT name, address, phone FROM facilities WHERE id = ?')
      .get(req.auth!.activeFacilityId) as { name: string; address?: string; phone?: string };
    const dataset = buildReportDataset(db, req.auth!.activeFacilityId, type);

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'REPORT_EXPORTED_PDF',
      resourceType: 'Report',
      details: { type, rowCount: dataset.rows.length },
      ipAddress: getClientIp(req),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="meditrack_${type}_report.pdf"`);

    const doc = new PDFDocument({ margin: 36, layout: 'landscape' });
    doc.pipe(res);

    doc.fontSize(14).font('Helvetica-Bold').fillColor('#0F4C81').text(facility.name);
    doc.fontSize(9).font('Helvetica').fillColor('#475569').text(`${dataset.title} · Generated ${new Date().toISOString().slice(0, 16)}`);
    doc.moveDown();

    if (dataset.rows.length === 0) {
      doc.fontSize(10).fillColor('#334155').text('No records available for the selected report.');
    } else {
      for (const row of dataset.rows.slice(0, 60)) {
        const line = dataset.columns.map((c) => `${c}: ${row[c] ?? '-'}`).join(' | ');
        doc.fontSize(8.5).fillColor('#0F172A').text(line);
        doc.moveDown(0.25);
      }
    }

    doc.end();
  });

  return router;
}
