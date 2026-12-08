import crypto from 'node:crypto';
import { Router } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { createAuthMiddleware, getClientIp, logAuditEvent, requirePermission } from '../security.ts';

export function createPharmacyRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  router.use(requireAuth);

  // List inventory items with live batch totals, low-stock and expiry flags
  router.get('/items', requirePermission('pharmacy:inventory', 'pharmacy:dispense', 'prescription:write'), (req, res) => {
    const facilityId = req.auth!.activeFacilityId;
    const items = db
      .prepare(
        `SELECT pi.*,
                COALESCE((SELECT SUM(ib.quantity_on_hand) FROM inventory_batches ib WHERE ib.pharmacy_item_id = pi.id), 0) AS total_stock,
                (SELECT MIN(ib.expiry_date) FROM inventory_batches ib WHERE ib.pharmacy_item_id = pi.id AND ib.quantity_on_hand > 0) AS earliest_expiry
         FROM pharmacy_items pi
         WHERE pi.facility_id = ? AND pi.is_active = 1
         ORDER BY pi.generic_name, pi.brand_name`
      )
      .all(facilityId) as Array<Record<string, unknown>>;

    const ninetyDaysFromNow = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);

    for (const item of items) {
      item.batches = db
        .prepare('SELECT * FROM inventory_batches WHERE pharmacy_item_id = ? ORDER BY expiry_date ASC')
        .all(String(item.id));
      item.isLowStock = Number(item.total_stock) <= Number(item.reorder_level);
      item.isExpiringSoon = Boolean(item.earliest_expiry && String(item.earliest_expiry) <= ninetyDaysFromNow);
      item.isExpired = Boolean(item.earliest_expiry && String(item.earliest_expiry) < today);
    }

    res.json({ items });
  });

  router.post('/items', requirePermission('pharmacy:inventory'), (req, res) => {
    const { sku, brandName, genericName, category, strength, dosageForm, reorderLevel, unitPrice } = req.body ?? {};
    if (!sku || !brandName || !genericName || !category || !strength || !dosageForm) {
      res.status(400).json({ error: 'SKU, brand name, generic name, category, strength, and dosage form are required.' });
      return;
    }

    const id = crypto.randomUUID();
    const cleanSku = String(sku).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    try {
      db.prepare(
        `INSERT INTO pharmacy_items (id, organization_id, facility_id, sku, brand_name, generic_name, category, strength, dosage_form, reorder_level, unit_price)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        req.auth!.activeOrganizationId,
        req.auth!.activeFacilityId,
        cleanSku,
        String(brandName).trim(),
        String(genericName).trim(),
        String(category).trim(),
        String(strength).trim(),
        String(dosageForm).trim(),
        Number(reorderLevel) || 20,
        Number(unitPrice) || 0
      );
      res.status(201).json({ id, sku: cleanSku });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Medication SKU already exists.' });
    }
  });

  router.post('/batches', requirePermission('pharmacy:inventory'), (req, res) => {
    const { pharmacyItemId, batchNumber, expiryDate, quantityOnHand } = req.body ?? {};
    if (!pharmacyItemId || !batchNumber || !expiryDate || quantityOnHand === undefined) {
      res.status(400).json({ error: 'Medication item, batch number, expiry date, and quantity are required.' });
      return;
    }

    const item = db
      .prepare('SELECT id FROM pharmacy_items WHERE id = ? AND facility_id = ?')
      .get(String(pharmacyItemId), req.auth!.activeFacilityId);
    if (!item) {
      res.status(404).json({ error: 'Medication item not found in active facility.' });
      return;
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO inventory_batches (id, organization_id, facility_id, pharmacy_item_id, batch_number, expiry_date, quantity_on_hand)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      req.auth!.activeOrganizationId,
      req.auth!.activeFacilityId,
      String(pharmacyItemId),
      String(batchNumber).trim(),
      String(expiryDate).slice(0, 10),
      Math.max(0, Number(quantityOnHand))
    );

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'PHARMACY_BATCH_RECEIVED',
      resourceType: 'InventoryBatch',
      resourceId: id,
      details: { batchNumber, quantityOnHand, expiryDate },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({ id });
  });

  router.post('/batches/:id/adjust', requirePermission('pharmacy:inventory'), (req, res) => {
    const batchId = String(req.params.id);
    const { delta, reason } = req.body ?? {};
    if (delta === undefined || !reason) {
      res.status(400).json({ error: 'Quantity adjustment delta and reason are required.' });
      return;
    }

    const batch = db
      .prepare('SELECT id, quantity_on_hand FROM inventory_batches WHERE id = ? AND facility_id = ?')
      .get(batchId, req.auth!.activeFacilityId) as { id: string; quantity_on_hand: number } | undefined;

    if (!batch) {
      res.status(404).json({ error: 'Inventory batch not found.' });
      return;
    }

    const updated = Number(batch.quantity_on_hand) + Number(delta);
    if (updated < 0) {
      res.status(400).json({ error: 'Stock quantity cannot drop below zero.' });
      return;
    }

    db.prepare('UPDATE inventory_batches SET quantity_on_hand = ? WHERE id = ?').run(updated, batchId);

    logAuditEvent(db, {
      organizationId: req.auth!.activeOrganizationId,
      facilityId: req.auth!.activeFacilityId,
      userId: req.auth!.id,
      action: 'PHARMACY_STOCK_ADJUSTED',
      resourceType: 'InventoryBatch',
      resourceId: batchId,
      details: { delta, updated, reason },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, quantityOnHand: updated });
  });

  // Dispense Medication (Pharmacist manually dispenses from verified batch for authorized prescription)
  router.get('/dispensing-records', requirePermission('pharmacy:dispense', 'pharmacy:inventory', 'reports:clinical'), (req, res) => {
    const rows = db
      .prepare(
        `SELECT dr.*, p.patient_number, p.first_name, p.last_name,
                pi.brand_name, pi.generic_name, pi.strength, ib.batch_number, u.full_name AS dispensed_by_name
         FROM dispensing_records dr
         JOIN patients p ON p.id = dr.patient_id
         JOIN pharmacy_items pi ON pi.id = dr.pharmacy_item_id
         JOIN inventory_batches ib ON ib.id = dr.batch_id
         LEFT JOIN users u ON u.id = dr.dispensed_by
         WHERE dr.facility_id = ?
         ORDER BY dr.dispensed_at DESC LIMIT 80`
      )
      .all(req.auth!.activeFacilityId);
    res.json({ records: rows });
  });

  router.post('/dispense', requirePermission('pharmacy:dispense'), (req, res) => {
    const { patientId, prescriptionId, prescriptionItemId, pharmacyItemId, batchId, quantityDispensed } = req.body ?? {};
    const qty = Number(quantityDispensed);
    if (!patientId || !pharmacyItemId || !batchId || !qty || qty <= 0) {
      res.status(400).json({ error: 'Patient, medication, batch, and positive quantity are required.' });
      return;
    }

    const facilityId = req.auth!.activeFacilityId;
    const orgId = req.auth!.activeOrganizationId;

    const patient = db.prepare('SELECT id FROM patients WHERE id = ? AND facility_id = ?').get(String(patientId), facilityId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found in active facility.' });
      return;
    }

    const batch = db
      .prepare(
        `SELECT ib.id, ib.quantity_on_hand, ib.expiry_date, pi.unit_price
         FROM inventory_batches ib
         JOIN pharmacy_items pi ON pi.id = ib.pharmacy_item_id
         WHERE ib.id = ? AND ib.pharmacy_item_id = ? AND ib.facility_id = ?`
      )
      .get(String(batchId), String(pharmacyItemId), facilityId) as
      | { id: string; quantity_on_hand: number; expiry_date: string; unit_price: number }
      | undefined;

    if (!batch) {
      res.status(404).json({ error: 'Inventory batch not found for this medication.' });
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    if (batch.expiry_date < today) {
      res.status(409).json({ error: 'Cannot dispense from an expired medication batch.' });
      return;
    }
    if (Number(batch.quantity_on_hand) < qty) {
      res.status(409).json({ error: `Insufficient batch stock (${batch.quantity_on_hand} remaining).` });
      return;
    }

    const recordId = crypto.randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE inventory_batches SET quantity_on_hand = quantity_on_hand - ? WHERE id = ?').run(qty, batch.id);

      if (prescriptionItemId) {
        db.prepare('UPDATE prescription_items SET quantity_dispensed = quantity_dispensed + ? WHERE id = ? AND facility_id = ?').run(
          qty,
          String(prescriptionItemId),
          facilityId
        );
      }

      db.prepare(
        `INSERT INTO dispensing_records (
          id, organization_id, facility_id, patient_id, prescription_id, prescription_item_id,
          pharmacy_item_id, batch_id, quantity_dispensed, unit_price, dispensed_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        recordId,
        orgId,
        facilityId,
        String(patientId),
        prescriptionId ?? null,
        prescriptionItemId ?? null,
        String(pharmacyItemId),
        batch.id,
        qty,
        Number(batch.unit_price),
        req.auth!.id
      );

      logAuditEvent(db, {
        organizationId: orgId,
        facilityId,
        userId: req.auth!.id,
        action: 'MEDICATION_DISPENSED',
        resourceType: 'DispensingRecord',
        resourceId: recordId,
        details: { patientId, pharmacyItemId, qty },
        ipAddress: getClientIp(req),
      });

      db.exec('COMMIT');
      res.status(201).json({ id: recordId, unitPrice: batch.unit_price });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Dispensing failed.' });
    }
  });

  return router;
}
