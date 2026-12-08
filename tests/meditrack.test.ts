import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMediTrackApp } from '../server.ts';
import { initDatabase } from '../server/db.ts';

let server: http.Server;
let baseUrl: string;

async function api(path: string, options: { method?: string; token?: string; facilityId?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.facilityId) headers['X-Facility-Id'] = options.facilityId;

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, data, headers: res.headers };
}

beforeAll(async () => {
  const db = initDatabase(':memory:');
  const { app } = createMediTrackApp(db);
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('MediTrack End-to-End Integration, RBAC & Facility Isolation Tests', () => {
  let adminToken = '';
  let fac1Id = '';
  let fac2Id = '';
  let doctorToken = '';
  let nurseToken = '';
  let scientistToken = '';
  let supervisorToken = '';
  let pharmacistToken = '';
  let accountantToken = '';
  let fac2ReceptionistToken = '';
  let patientId = '';
  let patientQrToken = '';
  let consultationId = '';

  it('1. Requires initial bootstrap and locks bootstrap permanently after first admin', async () => {
    const status1 = await api('/api/auth/bootstrap-status');
    expect(status1.status).toBe(200);
    expect((status1.data as { needsBootstrap: boolean }).needsBootstrap).toBe(true);

    // Reject weak password
    const weak = await api('/api/auth/bootstrap', {
      method: 'POST',
      body: {
        organizationName: 'Care Network',
        organizationCode: 'CARE1',
        facilityName: 'Central Hospital',
        facilityCode: 'FAC001',
        adminFullName: 'System Admin',
        adminEmail: 'admin@care.local',
        adminPassword: 'short',
      },
    });
    expect(weak.status).toBe(400);

    // Valid bootstrap
    const boot = await api('/api/auth/bootstrap', {
      method: 'POST',
      body: {
        organizationName: 'Care Network',
        organizationCode: 'CARE1',
        facilityName: 'Central Hospital',
        facilityCode: 'FAC001',
        facilityCategory: 'GENERAL_HOSPITAL',
        patientNumberPrefix: 'MTR',
        adminFullName: 'Platform Admin',
        adminEmail: 'admin@care.local',
        adminPassword: 'StrongPassword123',
      },
    });
    expect(boot.status).toBe(201);
    const bootData = boot.data as { token: string; facilityId: string };
    adminToken = bootData.token;
    fac1Id = bootData.facilityId;

    // Second bootstrap must be blocked
    const secondBoot = await api('/api/auth/bootstrap', {
      method: 'POST',
      body: {
        organizationName: 'Evil Org',
        facilityName: 'Evil Fac',
        adminFullName: 'Attacker',
        adminEmail: 'evil@care.local',
        adminPassword: 'StrongPassword123',
      },
    });
    expect(secondBoot.status).toBe(403);
  });

  it('2. Creates second isolated facility and role-specific staff users', async () => {
    const fac2 = await api('/api/facilities', {
      method: 'POST',
      token: adminToken,
      body: { code: 'FAC002', name: 'Annex Clinic', category: 'PRIVATE_CLINIC', patientNumberPrefix: 'ANX' },
    });
    expect(fac2.status).toBe(201);
    fac2Id = (fac2.data as { id: string }).id;

    // Create Facility 1 staff
    const staffSpecs = [
      { email: 'doc@care.local', name: 'Dr. Ade', role: 'DOCTOR', fac: fac1Id },
      { email: 'nurse@care.local', name: 'Nurse Bola', role: 'NURSE', fac: fac1Id },
      { email: 'sci@care.local', name: 'Lab Sci Chidi', role: 'LAB_SCIENTIST', fac: fac1Id },
      { email: 'sup@care.local', name: 'Lab Sup Damilola', role: 'LAB_SUPERVISOR', fac: fac1Id },
      { email: 'pharm@care.local', name: 'Pharm Efe', role: 'PHARMACIST', fac: fac1Id },
      { email: 'acct@care.local', name: 'Acct Femi', role: 'ACCOUNTANT', fac: fac1Id },
      { email: 'rec2@care.local', name: 'Rec Facility2', role: 'RECEPTIONIST', fac: fac2Id },
    ];

    for (const s of staffSpecs) {
      const res = await api('/api/users', {
        method: 'POST',
        token: adminToken,
        facilityId: s.fac,
        body: { email: s.email, fullName: s.name, password: 'StaffPassword123', roleCodes: [s.role] },
      });
      expect(res.status).toBe(201);
    }

    const login = async (email: string) => {
      const r = await api('/api/auth/login', { method: 'POST', body: { email, password: 'StaffPassword123' } });
      expect(r.status).toBe(200);
      return (r.data as { token: string }).token;
    };

    doctorToken = await login('doc@care.local');
    nurseToken = await login('nurse@care.local');
    scientistToken = await login('sci@care.local');
    supervisorToken = await login('sup@care.local');
    pharmacistToken = await login('pharm@care.local');
    accountantToken = await login('acct@care.local');
    fac2ReceptionistToken = await login('rec2@care.local');
  });

  it('3. Registers patient with unique MRN, duplicate detection, QR verification & card PDF', async () => {
    const reg = await api('/api/patients', {
      method: 'POST',
      token: adminToken,
      body: {
        firstName: 'Amina',
        lastName: 'Yusuf',
        dateOfBirth: '1992-05-14',
        gender: 'Female',
        phone: '08030001111',
        streetAddress: '12 Marina Road',
        bloodGroup: 'O+',
        genotype: 'AA',
        knownAllergies: ['Penicillin'],
      },
    });
    expect(reg.status).toBe(201);
    const regData = reg.data as { id: string; patientNumber: string; qrToken: string };
    expect(regData.patientNumber).toMatch(/^MTR-FAC001-\d{4}-000001$/);
    patientId = regData.id;
    patientQrToken = regData.qrToken;

    // Duplicate detection should trigger 409
    const dupe = await api('/api/patients', {
      method: 'POST',
      token: adminToken,
      body: {
        firstName: 'Amina',
        lastName: 'Yusuf',
        dateOfBirth: '1992-05-14',
        gender: 'Female',
        phone: '08030001111',
        streetAddress: '12 Marina Road',
      },
    });
    expect(dupe.status).toBe(409);

    // QR verification returns verified ID
    const qrRes = await api(`/api/patients/qr/${patientQrToken}`, { token: doctorToken });
    expect(qrRes.status).toBe(200);
    expect((qrRes.data as { patient: { patientNumber: string } }).patient.patientNumber).toBe(regData.patientNumber);

    // Card reprint does not alter MRN
    const cardRes = await api(`/api/patients/${patientId}/card`, { token: adminToken });
    expect(cardRes.status).toBe(200);
    expect((cardRes.data as { card: { patientNumber: string } }).card.patientNumber).toBe(regData.patientNumber);
  });

  it('4. Strictly enforces facility isolation against direct cross-facility API access', async () => {
    // Facility 2 receptionist tries to read Facility 1 patient by UUID -> 403
    const crossRead = await api(`/api/patients/${patientId}`, { token: fac2ReceptionistToken });
    expect(crossRead.status).toBe(403);

    // Facility 2 receptionist tries to spoof X-Facility-Id header -> 403
    const headerSpoof = await api(`/api/patients/${patientId}`, { token: fac2ReceptionistToken, facilityId: fac1Id });
    expect(headerSpoof.status).toBe(403);

    // Facility 2 patient search returns 0 Facility 1 patients
    const listFac2 = await api('/api/patients', { token: fac2ReceptionistToken });
    expect(listFac2.status).toBe(200);
    expect((listFac2.data as { patients: unknown[] }).patients.length).toBe(0);
  });

  it('5. Enforces Consultation Draft -> Sign -> Immutable Lock -> Traceable Amendment & Nursing Vitals Alerts', async () => {
    // Nurse records elevated vitals -> triggers alert flag without diagnosing
    const vit = await api('/api/clinical/vitals', {
      method: 'POST',
      token: nurseToken,
      body: {
        patientId,
        systolicBp: 165,
        diastolicBp: 102,
        pulseRate: 96,
        temperatureC: 37.1,
        oxygenSaturation: 98,
        heightCm: 165,
        weightKg: 68,
        sourceClassification: 'MANUALLY_MEASURED',
      },
    });
    expect(vit.status).toBe(201);
    expect((vit.data as { alertFlagged: boolean; bmi: number }).alertFlagged).toBe(true);
    expect((vit.data as { bmi: number }).bmi).toBe(25);

    // Doctor creates draft, signs it, cannot overwrite, must amend
    const draft = await api('/api/clinical/consultations', {
      method: 'POST',
      token: doctorToken,
      body: {
        patientId,
        chiefComplaint: 'Persistent headache for 3 days',
        treatmentPlan: 'Monitor BP and review labs',
        signImmediately: false,
      },
    });
    expect(draft.status).toBe(201);
    consultationId = (draft.data as { id: string }).id;

    const sign = await api(`/api/clinical/consultations/${consultationId}/sign`, {
      method: 'POST',
      token: doctorToken,
    });
    expect(sign.status).toBe(200);

    // Attempting to silently overwrite signed note must fail (409)
    const overwrite = await api(`/api/clinical/consultations/${consultationId}`, {
      method: 'PUT',
      token: doctorToken,
      body: { chiefComplaint: 'Altered silently' },
    });
    expect(overwrite.status).toBe(409);

    // Formal amendment succeeds
    const amend = await api(`/api/clinical/consultations/${consultationId}/amend`, {
      method: 'POST',
      token: doctorToken,
      body: { reason: 'Clarified onset duration after family interview', amendedContent: 'Headache began 5 days ago.' },
    });
    expect(amend.status).toBe(201);
  });

  it('6. Enforces Laboratory workflow & separate verification permissions', async () => {
    const testsRes = await api('/api/lab/tests', { token: supervisorToken });
    const tests = (testsRes.data as { tests: Array<{ id: string; code: string }> }).tests;
    const fbs = tests.find((t) => t.code === 'LAB-FBS')!;

    // Supervisor configures & approves reference range
    const approveRange = await api(`/api/lab/tests/${fbs.id}/reference-range`, {
      method: 'PUT',
      token: supervisorToken,
      body: { unit: 'mmol/L', referenceRangeText: '3.9 - 5.8 mmol/L', referenceMin: 3.9, referenceMax: 5.8 },
    });
    expect(approveRange.status).toBe(200);

    // Doctor orders FBS
    const order = await api('/api/lab/orders', {
      method: 'POST',
      token: doctorToken,
      body: { patientId, testIds: [fbs.id], priority: 'ROUTINE' },
    });
    expect(order.status).toBe(201);
    const orderId = (order.data as { id: string }).id;

    // Scientist collects sample
    const sample = await api(`/api/lab/orders/${orderId}/sample`, {
      method: 'POST',
      token: scientistToken,
      body: { specimenType: 'Fluoride Oxalate Plasma' },
    });
    expect(sample.status).toBe(201);
    const sampleId = (sample.data as { sampleId: string }).sampleId;

    const ordersList = await api('/api/lab/orders', { token: scientistToken });
    const itemId = ((ordersList.data as { orders: Array<{ id: string; items: Array<{ id: string }> }> }).orders.find(
      (o) => o.id === orderId
    ))!.items[0].id;

    // Scientist enters high glucose result (7.4 mmol/L -> HIGH)
    const entry = await api('/api/lab/results', {
      method: 'POST',
      token: scientistToken,
      body: { labOrderItemId: itemId, labSampleId: sampleId, resultValue: '7.4' },
    });
    expect(entry.status).toBe(201);
    expect((entry.data as { abnormalFlag: string }).abnormalFlag).toBe('HIGH');
    const resultId = (entry.data as { id: string }).id;

    // Scientist CANNOT verify & release own result (403)
    const unauthVerify = await api(`/api/lab/results/${resultId}/verify`, {
      method: 'POST',
      token: scientistToken,
      body: { action: 'APPROVED' },
    });
    expect(unauthVerify.status).toBe(403);

    // Supervisor verifies & releases
    const supVerify = await api(`/api/lab/results/${resultId}/verify`, {
      method: 'POST',
      token: supervisorToken,
      body: { action: 'APPROVED' },
    });
    expect(supVerify.status).toBe(200);
  });

  it('7. Enforces Pharmacy dispensing, Billing payments, Reports, Audit Logs & Encrypted Backup', async () => {
    // Pharmacy setup & dispensing
    const med = await api('/api/pharmacy/items', {
      method: 'POST',
      token: pharmacistToken,
      body: {
        sku: 'MED-AML-5',
        brandName: 'Norvasc',
        genericName: 'Amlodipine',
        category: 'Antihypertensive',
        strength: '5mg',
        dosageForm: 'Tablet',
        unitPrice: 250,
      },
    });
    expect(med.status).toBe(201);
    const medId = (med.data as { id: string }).id;

    const batch = await api('/api/pharmacy/batches', {
      method: 'POST',
      token: pharmacistToken,
      body: { pharmacyItemId: medId, batchNumber: 'BATCH-2027A', expiryDate: '2028-12-31', quantityOnHand: 50 },
    });
    expect(batch.status).toBe(201);
    const batchId = (batch.data as { id: string }).id;

    const disp = await api('/api/pharmacy/dispense', {
      method: 'POST',
      token: pharmacistToken,
      body: { patientId, pharmacyItemId: medId, batchId, quantityDispensed: 14 },
    });
    expect(disp.status).toBe(201);

    // Billing & confirmed payment
    const inv = await api('/api/billing/invoices', {
      method: 'POST',
      token: accountantToken,
      body: {
        patientId,
        items: [{ category: 'Consultation', description: 'General Consultation', quantity: 1, unitPrice: 5000 }],
      },
    });
    expect(inv.status).toBe(201);
    const invoiceId = (inv.data as { id: string }).id;

    const pay = await api(`/api/billing/invoices/${invoiceId}/payments`, {
      method: 'POST',
      token: accountantToken,
      body: { amount: 5000, paymentMethod: 'POS', reference: 'POS-99182' },
    });
    expect(pay.status).toBe(201);
    expect((pay.data as { invoiceStatus: string }).invoiceStatus).toBe('PAID');

    // Excel export & Audit logs
    const xlsxRes = await api('/api/reports/export.xlsx?type=financial', { token: accountantToken });
    expect(xlsxRes.status).toBe(200);

    const auditRes = await api('/api/audit-logs', { token: adminToken });
    expect(auditRes.status).toBe(200);
    expect((auditRes.data as { logs: unknown[] }).logs.length).toBeGreaterThan(5);

    // Encrypted backup creation & verification
    const bak = await api('/api/backups/create', {
      method: 'POST',
      token: adminToken,
      body: { passphrase: 'BackupVaultPassphrase2026' },
    });
    expect(bak.status).toBe(201);
    const fileName = (bak.data as { fileName: string }).fileName;

    const ver = await api('/api/backups/verify', {
      method: 'POST',
      token: adminToken,
      body: { fileName, passphrase: 'BackupVaultPassphrase2026' },
    });
    expect(ver.status).toBe(200);
    expect((ver.data as { verified: boolean; patientCount: number }).verified).toBe(true);
    expect((ver.data as { patientCount: number }).patientCount).toBe(1);
  });

  it('8. Locks account after 5 consecutive failed logins', async () => {
    for (let i = 0; i < 5; i++) {
      await api('/api/auth/login', {
        method: 'POST',
        body: { email: 'doc@care.local', password: 'WrongPassword000' },
      });
    }
    const locked = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'doc@care.local', password: 'StaffPassword123' },
    });
    expect(locked.status).toBe(423);
  });
});
