import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PERMISSIONS, ROLE_PERMISSION_MAP, ROLES } from './rbac.ts';

export function initDatabase(dbPathOverride?: string): DatabaseSync {
  const dataDir = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(process.cwd(), 'data');
  const dbPath = dbPathOverride ?? process.env.MEDITRACK_DB_PATH ?? path.join(dataDir, 'meditrack.db');

  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
    fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }

  createSchema(db);
  seedStaticRbac(db);
  return db;
}

function createSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      address TEXT,
      phone TEXT,
      email TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS facilities (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      address TEXT,
      state TEXT,
      lga TEXT,
      phone TEXT,
      email TEXT,
      logo_url TEXT,
      patient_number_prefix TEXT NOT NULL DEFAULT 'MTR',
      patient_seq INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(organization_id, code)
    );

    CREATE TABLE IF NOT EXISTS facility_settings (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL UNIQUE REFERENCES facilities(id) ON DELETE CASCADE,
      currency_code TEXT NOT NULL DEFAULT 'NGN',
      primary_color TEXT NOT NULL DEFAULT '#0F4C81',
      secondary_color TEXT NOT NULL DEFAULT '#0D9488',
      session_timeout_minutes INTEGER NOT NULL DEFAULT 30,
      require_2fa_for_admins INTEGER NOT NULL DEFAULT 0,
      vital_alert_config_json TEXT NOT NULL DEFAULT '{"systolicHigh":140,"systolicLow":90,"diastolicHigh":90,"tempHighC":38.0,"spo2Low":92,"pulseHigh":110,"pulseLow":50}',
      payment_methods_json TEXT NOT NULL DEFAULT '["Cash","Bank Transfer","POS"]',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(facility_id, code)
    );

    CREATE TABLE IF NOT EXISTS services (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
      department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      price REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(facility_id, code)
    );

    CREATE TABLE IF NOT EXISTS roles (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      is_system INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS permissions (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      module TEXT NOT NULL,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      permission_id TEXT NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
      PRIMARY KEY (role_id, permission_id)
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
      facility_id TEXT NOT NULL REFERENCES facilities(id) ON DELETE RESTRICT,
      department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      staff_code TEXT,
      license_number TEXT,
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      must_reset_password INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_roles (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, role_id)
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL REFERENCES facilities(id) ON DELETE RESTRICT,
      patient_number TEXT NOT NULL,
      first_name TEXT NOT NULL,
      middle_name TEXT,
      last_name TEXT NOT NULL,
      date_of_birth TEXT NOT NULL,
      gender TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      nationality TEXT,
      marital_status TEXT,
      occupation TEXT,
      blood_group TEXT,
      genotype TEXT,
      photo_data_url TEXT,
      qr_token TEXT NOT NULL UNIQUE,
      is_archived INTEGER NOT NULL DEFAULT 0,
      registered_by TEXT NOT NULL,
      registration_date TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(facility_id, patient_number)
    );

    CREATE TABLE IF NOT EXISTS patient_addresses (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      street_address TEXT NOT NULL,
      lga TEXT,
      state TEXT,
      country TEXT NOT NULL DEFAULT 'Nigeria',
      is_primary INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS patient_contacts (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      contact_type TEXT NOT NULL,
      full_name TEXT NOT NULL,
      relationship TEXT,
      phone TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS patient_identifiers (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      id_type TEXT NOT NULL,
      id_value TEXT NOT NULL,
      UNIQUE(facility_id, id_type, id_value)
    );

    CREATE TABLE IF NOT EXISTS patient_allergies (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      allergen TEXT NOT NULL,
      reaction TEXT,
      severity TEXT NOT NULL DEFAULT 'MODERATE',
      source_type TEXT NOT NULL DEFAULT 'PATIENT_REPORTED',
      recorded_by TEXT NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patient_conditions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      condition_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      is_chronic INTEGER NOT NULL DEFAULT 0,
      diagnosed_date TEXT,
      notes TEXT,
      recorded_by TEXT NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patient_medical_history (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      details TEXT NOT NULL,
      event_date TEXT,
      verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
      author_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patient_documents (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      uploaded_by TEXT NOT NULL,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS encounters (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      department_id TEXT,
      clinician_id TEXT,
      encounter_type TEXT NOT NULL DEFAULT 'OUTPATIENT',
      status TEXT NOT NULL DEFAULT 'OPEN',
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS clinical_notes (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      encounter_id TEXT NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      author_id TEXT NOT NULL,
      template_name TEXT,
      chief_complaint TEXT NOT NULL,
      history_of_illness TEXT,
      physical_exam TEXT,
      treatment_plan TEXT,
      follow_up_date TEXT,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      signed_by TEXT,
      signed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS diagnoses (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      encounter_id TEXT NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      icd_code TEXT,
      description TEXT NOT NULL,
      diagnosis_type TEXT NOT NULL DEFAULT 'PROVISIONAL',
      recorded_by TEXT NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS vital_signs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      encounter_id TEXT,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      systolic_bp INTEGER,
      diastolic_bp INTEGER,
      pulse_rate INTEGER,
      temperature_c REAL,
      respiratory_rate INTEGER,
      oxygen_saturation INTEGER,
      height_cm REAL,
      weight_kg REAL,
      bmi REAL,
      blood_glucose_mmol REAL,
      source_classification TEXT NOT NULL DEFAULT 'MANUALLY_MEASURED',
      alert_flagged INTEGER NOT NULL DEFAULT 0,
      alert_summary TEXT,
      nursing_notes TEXT,
      recorded_by TEXT NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS prescriptions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      encounter_id TEXT NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      prescriber_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS prescription_items (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      prescription_id TEXT NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
      medication_name TEXT NOT NULL,
      generic_name TEXT,
      dosage TEXT NOT NULL,
      frequency TEXT NOT NULL,
      route TEXT NOT NULL DEFAULT 'Oral',
      duration_days INTEGER NOT NULL DEFAULT 5,
      quantity_prescribed INTEGER NOT NULL,
      quantity_dispensed INTEGER NOT NULL DEFAULT 0,
      instructions TEXT
    );

    CREATE TABLE IF NOT EXISTS medication_administrations (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      prescription_item_id TEXT,
      medication_name TEXT NOT NULL,
      dose_given TEXT NOT NULL,
      route TEXT NOT NULL,
      administered_by TEXT NOT NULL,
      administered_at TEXT NOT NULL DEFAULT (datetime('now')),
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS admissions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      encounter_id TEXT,
      ward_name TEXT NOT NULL,
      bed_number TEXT NOT NULL,
      admitting_doctor_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ADMITTED',
      admitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      discharged_at TEXT
    );

    CREATE TABLE IF NOT EXISTS discharge_summaries (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      admission_id TEXT NOT NULL UNIQUE REFERENCES admissions(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      discharge_diagnosis TEXT NOT NULL,
      hospital_course TEXT NOT NULL,
      discharge_medications TEXT,
      follow_up_instructions TEXT,
      signed_by TEXT NOT NULL,
      signed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lab_tests (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit TEXT,
      reference_range_text TEXT,
      reference_min REAL,
      reference_max REAL,
      is_range_configured INTEGER NOT NULL DEFAULT 0,
      range_approved_by TEXT,
      range_approved_at TEXT,
      price REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(facility_id, code)
    );

    CREATE TABLE IF NOT EXISTS lab_orders (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      encounter_id TEXT,
      ordered_by TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'ROUTINE',
      status TEXT NOT NULL DEFAULT 'PENDING',
      clinical_notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lab_order_items (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      lab_order_id TEXT NOT NULL REFERENCES lab_orders(id) ON DELETE CASCADE,
      lab_test_id TEXT NOT NULL REFERENCES lab_tests(id) ON DELETE RESTRICT,
      status TEXT NOT NULL DEFAULT 'PENDING'
    );

    CREATE TABLE IF NOT EXISTS lab_samples (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      lab_order_id TEXT NOT NULL REFERENCES lab_orders(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      accession_number TEXT NOT NULL,
      specimen_type TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'COLLECTED',
      collected_by TEXT NOT NULL,
      collected_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(facility_id, accession_number)
    );

    CREATE TABLE IF NOT EXISTS lab_results (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      lab_order_item_id TEXT NOT NULL REFERENCES lab_order_items(id) ON DELETE CASCADE,
      lab_order_id TEXT NOT NULL REFERENCES lab_orders(id) ON DELETE CASCADE,
      lab_sample_id TEXT NOT NULL REFERENCES lab_samples(id) ON DELETE RESTRICT,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      result_value TEXT NOT NULL,
      unit TEXT,
      reference_used TEXT,
      abnormal_flag TEXT NOT NULL DEFAULT 'UNCONFIGURED',
      status TEXT NOT NULL DEFAULT 'ENTERED',
      entered_by TEXT NOT NULL,
      entered_at TEXT NOT NULL DEFAULT (datetime('now')),
      comments TEXT
    );

    CREATE TABLE IF NOT EXISTS lab_result_verifications (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      lab_result_id TEXT NOT NULL REFERENCES lab_results(id) ON DELETE CASCADE,
      verified_by TEXT NOT NULL,
      action TEXT NOT NULL,
      notes TEXT,
      verified_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS diagnostic_orders (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      encounter_id TEXT,
      modality TEXT NOT NULL,
      procedure_name TEXT NOT NULL,
      clinical_indication TEXT,
      scheduled_at TEXT,
      status TEXT NOT NULL DEFAULT 'REQUESTED',
      ordered_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS diagnostic_reports (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      diagnostic_order_id TEXT NOT NULL UNIQUE REFERENCES diagnostic_orders(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      findings TEXT NOT NULL,
      impression TEXT NOT NULL,
      attachment_name TEXT,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      reported_by TEXT NOT NULL,
      verified_by TEXT,
      verified_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      department_id TEXT,
      doctor_id TEXT,
      visit_type TEXT NOT NULL DEFAULT 'SCHEDULED',
      scheduled_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SCHEDULED',
      reason TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS queues (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      department_id TEXT,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      appointment_id TEXT,
      queue_number TEXT NOT NULL,
      queue_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'WAITING',
      called_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(facility_id, queue_date, queue_number)
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      encounter_id TEXT,
      invoice_number TEXT NOT NULL,
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      amount_paid REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'UNPAID',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(facility_id, invoice_number)
    );

    CREATE TABLE IF NOT EXISTS invoice_items (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      service_id TEXT,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      reference TEXT,
      status TEXT NOT NULL DEFAULT 'CONFIRMED',
      recorded_by TEXT NOT NULL,
      paid_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS receipts (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id) ON DELETE RESTRICT,
      invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
      receipt_number TEXT NOT NULL,
      issued_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(facility_id, receipt_number)
    );

    CREATE TABLE IF NOT EXISTS pharmacy_items (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      brand_name TEXT NOT NULL,
      generic_name TEXT NOT NULL,
      category TEXT NOT NULL,
      strength TEXT NOT NULL,
      dosage_form TEXT NOT NULL,
      reorder_level INTEGER NOT NULL DEFAULT 20,
      unit_price REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      UNIQUE(facility_id, sku)
    );

    CREATE TABLE IF NOT EXISTS inventory_batches (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      pharmacy_item_id TEXT NOT NULL REFERENCES pharmacy_items(id) ON DELETE CASCADE,
      batch_number TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      quantity_on_hand INTEGER NOT NULL DEFAULT 0,
      received_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS dispensing_records (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      prescription_id TEXT,
      prescription_item_id TEXT,
      pharmacy_item_id TEXT NOT NULL REFERENCES pharmacy_items(id) ON DELETE RESTRICT,
      batch_id TEXT NOT NULL REFERENCES inventory_batches(id) ON DELETE RESTRICT,
      quantity_dispensed INTEGER NOT NULL,
      unit_price REAL NOT NULL,
      dispensed_by TEXT NOT NULL,
      dispensed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patient_consents (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      consent_type TEXT NOT NULL,
      granted INTEGER NOT NULL,
      recorded_by TEXT NOT NULL,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      organization_id TEXT,
      facility_id TEXT,
      user_id TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      details_json TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      user_id TEXT,
      severity TEXT NOT NULL DEFAULT 'INFO',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS medical_record_amendments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
      record_type TEXT NOT NULL,
      record_id TEXT NOT NULL,
      previous_content TEXT NOT NULL,
      amended_content TEXT NOT NULL,
      reason TEXT NOT NULL,
      amended_by TEXT NOT NULL,
      amended_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS emergency_access_grants (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      justification TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      granted_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS backup_logs (
      id TEXT PRIMARY KEY,
      organization_id TEXT,
      facility_id TEXT,
      file_name TEXT NOT NULL,
      checksum_sha256 TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      encrypted INTEGER NOT NULL DEFAULT 1,
      action TEXT NOT NULL,
      performed_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_patients_facility_name ON patients(facility_id, last_name, first_name);
    CREATE INDEX IF NOT EXISTS idx_patients_facility_phone ON patients(facility_id, phone);
    CREATE INDEX IF NOT EXISTS idx_encounters_facility_patient ON encounters(facility_id, patient_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_vitals_facility_patient ON vital_signs(facility_id, patient_id, recorded_at);
    CREATE INDEX IF NOT EXISTS idx_lab_orders_facility_status ON lab_orders(facility_id, status, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_facility_created ON audit_logs(facility_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_appointments_facility_date ON appointments(facility_id, scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_invoices_facility_status ON invoices(facility_id, status);
  `);
}

function seedStaticRbac(db: DatabaseSync): void {
  const insertRole = db.prepare(
    `INSERT OR IGNORE INTO roles (id, code, name, description, is_system) VALUES (?, ?, ?, ?, 1)`
  );
  const insertPerm = db.prepare(
    `INSERT OR IGNORE INTO permissions (id, code, module, description) VALUES (?, ?, ?, ?)`
  );
  const insertRolePerm = db.prepare(
    `INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`
  );

  for (const role of ROLES) {
    insertRole.run(crypto.randomUUID(), role.code, role.name, role.description);
  }
  for (const perm of PERMISSIONS) {
    insertPerm.run(crypto.randomUUID(), perm.code, perm.module, perm.description);
  }

  const rolesInDb = db.prepare('SELECT id, code FROM roles').all() as Array<{ id: string; code: string }>;
  const permsInDb = db.prepare('SELECT id, code FROM permissions').all() as Array<{ id: string; code: string }>;
  const roleMap = new Map(rolesInDb.map((r) => [r.code, r.id]));
  const permMap = new Map(permsInDb.map((p) => [p.code, p.id]));

  for (const [roleCode, permCodes] of Object.entries(ROLE_PERMISSION_MAP)) {
    const roleId = roleMap.get(roleCode);
    if (!roleId) continue;
    for (const permCode of permCodes) {
      const permId = permMap.get(permCode);
      if (permId) {
        insertRolePerm.run(roleId, permId);
      }
    }
  }
}

export function seedFacilityCatalogDefaults(db: DatabaseSync, organizationId: string, facilityId: string): void {
  const depts = [
    { code: 'OPD', name: 'General Outpatient Department', description: 'Primary consultations and triage' },
    { code: 'NUR', name: 'Nursing & Monitoring', description: 'Vital signs, triage, and ward monitoring' },
    { code: 'LAB', name: 'Clinical Laboratory', description: 'Haematology, chemical pathology, and microbiology' },
    { code: 'RAD', name: 'Diagnostic Imaging', description: 'X-Ray, ultrasound, and ECG diagnostics' },
    { code: 'PHM', name: 'Pharmacy', description: 'Medication dispensing and inventory control' },
  ];

  const insertDept = db.prepare(
    `INSERT OR IGNORE INTO departments (id, organization_id, facility_id, code, name, description) VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const d of depts) {
    insertDept.run(crypto.randomUUID(), organizationId, facilityId, d.code, d.name, d.description);
  }

  const services = [
    { code: 'SRV-CONS-GEN', name: 'General Consultation', category: 'Consultation', price: 5000 },
    { code: 'SRV-CONS-SPEC', name: 'Specialist Consultation', category: 'Consultation', price: 15000 },
    { code: 'SRV-REG-CARD', name: 'Patient Registration & Medical Card', category: 'Administration', price: 1500 },
    { code: 'SRV-RAD-CXR', name: 'Chest X-Ray (PA/AP)', category: 'Diagnostics', price: 12000 },
    { code: 'SRV-RAD-USS', name: 'Abdominal Ultrasound Scan', category: 'Diagnostics', price: 18000 },
    { code: 'SRV-RAD-ECG', name: '12-Lead Resting ECG', category: 'Diagnostics', price: 10000 },
  ];

  const insertService = db.prepare(
    `INSERT OR IGNORE INTO services (id, organization_id, facility_id, code, name, category, price) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const s of services) {
    insertService.run(crypto.randomUUID(), organizationId, facilityId, s.code, s.name, s.category, s.price);
  }

  // Laboratory test catalog: reference ranges start UNCONFIGURED until approved by qualified Laboratory Supervisor.
  const labTests = [
    { code: 'LAB-CBC', name: 'Complete Blood Count (FBC)', category: 'Haematology', unit: 'x10^9/L', price: 6500 },
    { code: 'LAB-HB', name: 'Haemoglobin Concentration', category: 'Haematology', unit: 'g/dL', price: 2500 },
    { code: 'LAB-FBS', name: 'Fasting Blood Glucose', category: 'Chemical Pathology', unit: 'mmol/L', price: 3000 },
    { code: 'LAB-LFT', name: 'Liver Function Panel (ALT/AST)', category: 'Chemical Pathology', unit: 'U/L', price: 12000 },
    { code: 'LAB-MP', name: 'Malaria Parasite Microscopy', category: 'Parasitology', unit: 'HPF', price: 2500 },
    { code: 'LAB-MCS', name: 'Urine Microscopy, Culture & Sensitivity', category: 'Microbiology', unit: 'CFU/mL', price: 7500 },
    { code: 'LAB-UA', name: 'Routine Urinalysis', category: 'Urinalysis', unit: 'Qualitative', price: 2500 },
    { code: 'LAB-CRP', name: 'C-Reactive Protein (Quantitative)', category: 'Immunology', unit: 'mg/L', price: 8500 },
    { code: 'LAB-HBSAG', name: 'Hepatitis B Surface Antigen', category: 'Serology', unit: 'Qualitative', price: 4500 },
    { code: 'LAB-BX', name: 'Histopathology Tissue Biopsy', category: 'Histopathology', unit: 'Descriptive', price: 25000 },
  ];

  const insertLab = db.prepare(
    `INSERT OR IGNORE INTO lab_tests (id, organization_id, facility_id, code, name, category, unit, price, is_range_configured)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`
  );
  for (const t of labTests) {
    insertLab.run(crypto.randomUUID(), organizationId, facilityId, t.code, t.name, t.category, t.unit, t.price);
  }
}

export function generateFacilityPatientNumber(db: DatabaseSync, facilityId: string): string {
  const facility = db
    .prepare('SELECT code, patient_number_prefix, patient_seq FROM facilities WHERE id = ?')
    .get(facilityId) as { code: string; patient_number_prefix: string; patient_seq: number } | undefined;

  if (!facility) {
    throw new Error('Facility not found during patient ID generation.');
  }

  const nextSeq = Number(facility.patient_seq) + 1;
  db.prepare('UPDATE facilities SET patient_seq = ?, updated_at = datetime(\'now\') WHERE id = ?').run(nextSeq, facilityId);

  const year = new Date().getFullYear();
  const paddedSeq = String(nextSeq).padStart(6, '0');
  return `${facility.patient_number_prefix}-${facility.code}-${year}-${paddedSeq}`;
}
