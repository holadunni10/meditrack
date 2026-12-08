export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  staffCode: string | null;
  licenseNumber: string | null;
  departmentId: string | null;
  mustResetPassword: boolean;
  roles: string[];
  permissions: string[];
}

export interface FacilitySummary {
  id: string;
  code: string;
  name: string;
  category: string;
  address?: string;
  phone?: string;
  email?: string;
  patientNumberPrefix: string;
  organizationId: string;
  organizationName: string;
  currencyCode: string;
  primaryColor: string;
  secondaryColor: string;
  vitalAlertConfig: Record<string, number>;
  paymentMethods: string[];
}

export interface AccessibleFacility {
  id: string;
  code: string;
  name: string;
  category: string;
  organization_id: string;
  organization_name: string;
}

export interface PatientRecord {
  id: string;
  patient_number: string;
  first_name: string;
  middle_name?: string | null;
  last_name: string;
  date_of_birth: string;
  age: number;
  gender: string;
  phone: string;
  email?: string | null;
  nationality?: string | null;
  marital_status?: string | null;
  occupation?: string | null;
  blood_group?: string | null;
  genotype?: string | null;
  photo_data_url?: string | null;
  qr_token: string;
  is_archived: number;
  registration_date: string;
  street_address?: string | null;
  lga?: string | null;
  state?: string | null;
  country?: string | null;
}

export interface DashboardSummary {
  metrics: {
    totalPatients: number;
    todayAppointments: number;
    todayConsultations: number;
    pendingLabTests: number;
    completedLabTests: number;
    currentAdmissions: number;
    outstandingInvoiceCount: number;
    outstandingBalance: number;
  };
  recentActivities: Array<{
    id: string;
    action: string;
    resource_type: string;
    resource_id?: string;
    created_at: string;
    actor_name?: string;
  }>;
  waitingQueue: Array<{
    id: string;
    queue_number: string;
    status: string;
    created_at: string;
    patient_number: string;
    first_name: string;
    last_name: string;
    department_name?: string;
  }>;
}
