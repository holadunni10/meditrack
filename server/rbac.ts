export const ROLES = [
  { code: 'PLATFORM_SUPER_ADMIN', name: 'Platform Super Administrator', description: 'Manages organizations, facilities, platform configuration, and cross-organization governance.' },
  { code: 'ORGANIZATION_ADMIN', name: 'Organization Administrator', description: 'Manages facilities, departments, services, and staff within an organization.' },
  { code: 'FACILITY_ADMIN', name: 'Facility Administrator', description: 'Manages facility settings, departments, staff roles, and backups for a single facility.' },
  { code: 'RECEPTIONIST', name: 'Receptionist', description: 'Registers patients, issues medical cards, manages appointments, and runs department queues.' },
  { code: 'DOCTOR', name: 'Doctor', description: 'Conducts consultations, documents diagnoses, orders investigations, prescribes medications, and signs clinical reports.' },
  { code: 'NURSE', name: 'Nurse', description: 'Records vital signs, monitors patient observations, and documents medication administration.' },
  { code: 'MEDICAL_RECORDS_OFFICER', name: 'Medical Records Officer', description: 'Maintains longitudinal EMR completeness, patient archival, documents, and medical record amendments.' },
  { code: 'LAB_SCIENTIST', name: 'Laboratory Scientist', description: 'Receives test requests, collects specimens, generates accession numbers, and enters laboratory results.' },
  { code: 'LAB_SUPERVISOR', name: 'Laboratory Supervisor', description: 'Configures and approves laboratory reference ranges, verifies and releases final laboratory reports.' },
  { code: 'RADIOLOGIST', name: 'Radiologist', description: 'Schedules imaging, documents diagnostic findings and impressions, and verifies radiology reports.' },
  { code: 'PHARMACIST', name: 'Pharmacist', description: 'Manages pharmacy stock batches, reviews authorized prescriptions, and dispenses medications.' },
  { code: 'ACCOUNTANT', name: 'Accountant', description: 'Manages service pricing, invoices, payment recording, receipts, and financial reports.' },
  { code: 'AUDITOR', name: 'Auditor', description: 'Reviews immutable audit trails, emergency access logs, and compliance reports.' },
  { code: 'PATIENT', name: 'Patient', description: 'Views personal profile, medical card, appointments, and released clinical/lab summaries.' },
] as const;

export type RoleCode = (typeof ROLES)[number]['code'];

export const PERMISSIONS = [
  { code: 'org:manage', module: 'Administration', description: 'Create and manage organizations' },
  { code: 'facility:manage', module: 'Administration', description: 'Create and configure healthcare facilities, departments, and services' },
  { code: 'user:manage', module: 'Administration', description: 'Register staff, assign roles, unlock or deactivate accounts' },
  { code: 'patient:create', module: 'Patients', description: 'Register new patients' },
  { code: 'patient:read', module: 'Patients', description: 'Search and view patient demographics and identifiers' },
  { code: 'patient:update', module: 'Patients', description: 'Update permitted patient demographic fields' },
  { code: 'patient:archive', module: 'Patients', description: 'Archive or restore patient records' },
  { code: 'patient:card_print', module: 'Patients', description: 'Generate and print patient identification cards' },
  { code: 'emr:read', module: 'EMR', description: 'View longitudinal medical history and encounters' },
  { code: 'emr:write_history', module: 'EMR', description: 'Add allergies, chronic conditions, and medical history entries' },
  { code: 'emr:amend', module: 'EMR', description: 'Create traceable amendments to signed medical documentation' },
  { code: 'consultation:write', module: 'Clinical', description: 'Create and save draft consultation notes and treatment plans' },
  { code: 'consultation:sign', module: 'Clinical', description: 'Sign and finalize consultation notes and discharge summaries' },
  { code: 'diagnosis:write', module: 'Clinical', description: 'Enter provisional and final diagnoses' },
  { code: 'prescription:write', module: 'Clinical', description: 'Authorize and issue medication prescriptions' },
  { code: 'vitals:read', module: 'Nursing', description: 'View vital signs and monitoring charts' },
  { code: 'vitals:write', module: 'Nursing', description: 'Record vital signs and nursing observations' },
  { code: 'mar:write', module: 'Nursing', description: 'Document medication administration records' },
  { code: 'admission:manage', module: 'Clinical', description: 'Admit and discharge patients' },
  { code: 'lab:order', module: 'Laboratory', description: 'Request laboratory investigations' },
  { code: 'lab:sample', module: 'Laboratory', description: 'Register specimens and generate accession numbers' },
  { code: 'lab:enter_result', module: 'Laboratory', description: 'Enter laboratory test results' },
  { code: 'lab:verify_release', module: 'Laboratory', description: 'Verify, approve, and release laboratory reports' },
  { code: 'lab:configure', module: 'Laboratory', description: 'Configure laboratory tests and approve clinical reference ranges' },
  { code: 'lab:read_released', module: 'Laboratory', description: 'View released laboratory reports' },
  { code: 'radiology:order', module: 'Diagnostics', description: 'Request diagnostic imaging and procedures' },
  { code: 'radiology:report', module: 'Diagnostics', description: 'Record imaging findings and impressions' },
  { code: 'radiology:verify', module: 'Diagnostics', description: 'Verify and release diagnostic reports' },
  { code: 'radiology:read_released', module: 'Diagnostics', description: 'View released diagnostic reports' },
  { code: 'pharmacy:inventory', module: 'Pharmacy', description: 'Manage drug catalog, batches, and stock adjustments' },
  { code: 'pharmacy:dispense', module: 'Pharmacy', description: 'Dispense authorized prescriptions and record sales' },
  { code: 'appointment:manage', module: 'Appointments', description: 'Create and update patient appointments' },
  { code: 'appointment:read', module: 'Appointments', description: 'View assigned and department appointments' },
  { code: 'queue:manage', module: 'Appointments', description: 'Generate and advance department queue numbers' },
  { code: 'billing:invoice', module: 'Billing', description: 'Create invoices and configure service charges' },
  { code: 'billing:payment', module: 'Billing', description: 'Record confirmed payments and issue receipts' },
  { code: 'billing:read', module: 'Billing', description: 'View invoices, balances, and payment history' },
  { code: 'reports:clinical', module: 'Reports', description: 'Generate clinical and patient reports' },
  { code: 'reports:lab', module: 'Reports', description: 'Generate laboratory registers and productivity reports' },
  { code: 'reports:financial', module: 'Reports', description: 'Generate daily and monthly financial reports' },
  { code: 'reports:admin', module: 'Reports', description: 'Generate administrative and staff activity reports' },
  { code: 'audit:read', module: 'Security', description: 'Inspect audit logs and emergency access events' },
  { code: 'backup:manage', module: 'Security', description: 'Create and verify encrypted database backups' },
  { code: 'emergency:break_glass', module: 'Security', description: 'Request audited emergency access to restricted clinical records' },
] as const;

export type PermissionCode = (typeof PERMISSIONS)[number]['code'];

const ALL_PERMS: PermissionCode[] = PERMISSIONS.map((p) => p.code);

export const ROLE_PERMISSION_MAP: Record<RoleCode, PermissionCode[]> = {
  PLATFORM_SUPER_ADMIN: ALL_PERMS,
  ORGANIZATION_ADMIN: ALL_PERMS.filter((p) => p !== 'org:manage'),
  FACILITY_ADMIN: [
    'facility:manage', 'user:manage', 'patient:read', 'patient:archive', 'patient:card_print',
    'appointment:read', 'billing:read', 'reports:clinical', 'reports:lab', 'reports:financial',
    'reports:admin', 'audit:read', 'backup:manage', 'lab:configure', 'pharmacy:inventory',
  ],
  RECEPTIONIST: [
    'patient:create', 'patient:read', 'patient:update', 'patient:card_print',
    'appointment:manage', 'appointment:read', 'queue:manage', 'billing:read',
  ],
  DOCTOR: [
    'patient:read', 'emr:read', 'emr:write_history', 'emr:amend',
    'consultation:write', 'consultation:sign', 'diagnosis:write', 'prescription:write',
    'vitals:read', 'admission:manage', 'lab:order', 'lab:read_released',
    'radiology:order', 'radiology:read_released', 'appointment:read', 'queue:manage',
    'reports:clinical', 'emergency:break_glass',
  ],
  NURSE: [
    'patient:read', 'emr:read', 'vitals:read', 'vitals:write', 'mar:write',
    'lab:read_released', 'radiology:read_released', 'appointment:read', 'queue:manage',
    'emergency:break_glass',
  ],
  MEDICAL_RECORDS_OFFICER: [
    'patient:create', 'patient:read', 'patient:update', 'patient:archive', 'patient:card_print',
    'emr:read', 'emr:write_history', 'emr:amend', 'lab:read_released', 'radiology:read_released',
    'reports:clinical', 'reports:admin',
  ],
  LAB_SCIENTIST: [
    'patient:read', 'lab:sample', 'lab:enter_result', 'lab:read_released', 'reports:lab',
  ],
  LAB_SUPERVISOR: [
    'patient:read', 'lab:sample', 'lab:enter_result', 'lab:verify_release',
    'lab:configure', 'lab:read_released', 'reports:lab',
  ],
  RADIOLOGIST: [
    'patient:read', 'emr:read', 'radiology:report', 'radiology:verify',
    'radiology:read_released', 'reports:clinical',
  ],
  PHARMACIST: [
    'patient:read', 'pharmacy:inventory', 'pharmacy:dispense', 'reports:clinical',
  ],
  ACCOUNTANT: [
    'patient:read', 'billing:invoice', 'billing:payment', 'billing:read', 'reports:financial',
  ],
  AUDITOR: [
    'patient:read', 'audit:read', 'reports:admin', 'reports:financial', 'reports:clinical', 'reports:lab',
  ],
  PATIENT: [
    'patient:read', 'emr:read', 'lab:read_released', 'radiology:read_released', 'appointment:read', 'billing:read',
  ],
};
