-- MediTrack PostgreSQL Migration 0001: Row-Level Security & Tenant Isolation Policies
-- Executed after Prisma schema creation on PostgreSQL 16+

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Enable Row-Level Security on all facility-scoped clinical and financial tables
ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE services ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_identifiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_allergies ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_conditions ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_medical_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE encounters ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinical_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagnoses ENABLE ROW LEVEL SECURITY;
ALTER TABLE vital_signs ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE prescription_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE medication_administrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE admissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE discharge_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE lab_result_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagnostic_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE diagnostic_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE queues ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE pharmacy_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE dispensing_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE patient_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE medical_record_amendments ENABLE ROW LEVEL SECURITY;

-- Enforce strict facility_id matching via session GUC app.current_facility_id
-- Platform Super Admin bypasses only when app.bypass_rls = 'true' inside audited admin actions.
DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'departments', 'services', 'users', 'patients', 'patient_addresses',
    'patient_contacts', 'patient_identifiers', 'patient_allergies', 'patient_conditions',
    'patient_medical_history', 'patient_documents', 'encounters', 'clinical_notes',
    'diagnoses', 'vital_signs', 'prescriptions', 'prescription_items',
    'medication_administrations', 'admissions', 'discharge_summaries', 'lab_tests',
    'lab_orders', 'lab_order_items', 'lab_samples', 'lab_results',
    'lab_result_verifications', 'diagnostic_orders', 'diagnostic_reports',
    'appointments', 'queues', 'invoices', 'invoice_items', 'payments',
    'receipts', 'pharmacy_items', 'inventory_batches', 'dispensing_records',
    'patient_consents', 'notifications', 'medical_record_amendments'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS facility_isolation_policy ON %I;', tbl);
    EXECUTE format(
      'CREATE POLICY facility_isolation_policy ON %I USING (
        current_setting(''app.bypass_rls'', true) = ''true''
        OR facility_id = NULLIF(current_setting(''app.current_facility_id'', true), '''')::uuid
      ) WITH CHECK (
        current_setting(''app.bypass_rls'', true) = ''true''
        OR facility_id = NULLIF(current_setting(''app.current_facility_id'', true), '''')::uuid
      );',
      tbl
    );
  END LOOP;
END $$;
