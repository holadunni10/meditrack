import { useEffect, useState, type FormEvent } from 'react';
import { Building2, Users, Shield, HardDriveDownload, CheckCircle2 } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AuthUser, FacilitySummary } from '../types/meditrack';

interface AdminModuleProps {
  user: AuthUser;
  facility: FacilitySummary;
  onRefreshSession: () => Promise<void>;
}

export function AdminModule({ user, facility, onRefreshSession }: AdminModuleProps) {
  const [tab, setTab] = useState<'facilities' | 'staff' | 'audit' | 'backups'>('staff');
  const [organizations, setOrganizations] = useState<Array<Record<string, unknown>>>([]);
  const [facilities, setFacilities] = useState<Array<Record<string, unknown>>>([]);
  const [departments, setDepartments] = useState<Array<Record<string, unknown>>>([]);
  const [roles, setRoles] = useState<Array<Record<string, unknown>>>([]);
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [backups, setBackups] = useState<Array<Record<string, unknown>>>([]);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Staff registration
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffCode, setStaffCode] = useState('');
  const [staffRole, setStaffRole] = useState('DOCTOR');
  const [staffDeptId, setStaffDeptId] = useState('');

  // Facility registration
  const [facOrgId, setFacOrgId] = useState(facility.organizationId);
  const [facCode, setFacCode] = useState('');
  const [facName, setFacName] = useState('');
  const [facCategory, setFacCategory] = useState('PRIVATE_CLINIC');
  const [facPrefix, setFacPrefix] = useState('MTR');

  // Organization registration
  const [orgCode, setOrgCode] = useState('');
  const [orgName, setOrgName] = useState('');

  // Department registration
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');

  // Backup passphrase
  const [backupPassphrase, setBackupPassphrase] = useState('');

  const canManageOrg = user.permissions.includes('org:manage');
  const canManageFacility = user.permissions.includes('facility:manage');
  const canManageUsers = user.permissions.includes('user:manage');
  const canAudit = user.permissions.includes('audit:read');
  const canBackup = user.permissions.includes('backup:manage');

  async function loadAll() {
    try {
      const [facRes, deptRes, roleRes] = await Promise.all([
        apiRequest<{ facilities: Array<Record<string, unknown>> }>('/api/facilities'),
        apiRequest<{ departments: Array<Record<string, unknown>> }>('/api/departments'),
        apiRequest<{ roles: Array<Record<string, unknown>> }>('/api/roles'),
      ]);
      setFacilities(facRes.facilities);
      setDepartments(deptRes.departments);
      setRoles(roleRes.roles);

      if (canManageOrg || canManageFacility) {
        const orgRes = await apiRequest<{ organizations: Array<Record<string, unknown>> }>('/api/organizations').catch(() => ({ organizations: [] }));
        setOrganizations(orgRes.organizations);
      }
      if (canManageUsers) {
        const usrRes = await apiRequest<{ users: Array<Record<string, unknown>> }>('/api/users');
        setUsers(usrRes.users);
      }
      if (canAudit) {
        const audRes = await apiRequest<{ logs: Array<Record<string, unknown>> }>('/api/audit-logs?limit=100');
        setAuditLogs(audRes.logs);
      }
      if (canBackup) {
        const bakRes = await apiRequest<{ backups: Array<Record<string, unknown>> }>('/api/backups');
        setBackups(bakRes.backups);
      }
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load administration data.' });
    }
  }

  useEffect(() => {
    loadAll();
  }, [facility.id]);

  async function handleRegisterStaff(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/users', {
        method: 'POST',
        body: {
          fullName: staffName,
          email: staffEmail,
          password: staffPassword,
          staffCode,
          roleCodes: [staffRole],
          departmentId: staffDeptId || null,
        },
      });
      setStaffName('');
      setStaffEmail('');
      setStaffPassword('');
      setStaffCode('');
      setMessage({ type: 'success', text: 'Staff user registered with assigned role permissions.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to register staff.' });
    }
  }

  async function handleToggleUser(u: Record<string, unknown>) {
    try {
      await apiRequest(`/api/users/${u.id}/status`, {
        method: 'PATCH',
        body: { isActive: !u.is_active, unlock: true },
      });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Action failed.' });
    }
  }

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/organizations', { method: 'POST', body: { code: orgCode, name: orgName } });
      setOrgCode('');
      setOrgName('');
      setMessage({ type: 'success', text: 'Organization registered.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to create organization.' });
    }
  }

  async function handleCreateFacility(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/facilities', {
        method: 'POST',
        body: { organizationId: facOrgId, code: facCode, name: facName, category: facCategory, patientNumberPrefix: facPrefix },
      });
      setFacCode('');
      setFacName('');
      setMessage({ type: 'success', text: 'Healthcare facility created with isolated catalogs and settings.' });
      await loadAll();
      await onRefreshSession();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to create facility.' });
    }
  }

  async function handleCreateDept(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/departments', { method: 'POST', body: { code: deptCode, name: deptName } });
      setDeptCode('');
      setDeptName('');
      setMessage({ type: 'success', text: 'Department added to active facility.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to create department.' });
    }
  }

  async function handleCreateBackup(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ fileName: string; checksumSha256: string }>('/api/backups/create', {
        method: 'POST',
        body: { passphrase: backupPassphrase },
      });
      setMessage({ type: 'success', text: `Encrypted backup created: ${res.fileName}` });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Backup creation failed.' });
    }
  }

  async function handleVerifyBackup(fileName: string) {
    if (!backupPassphrase) {
      setMessage({ type: 'error', text: 'Enter the backup encryption passphrase above to verify integrity.' });
      return;
    }
    try {
      const res = await apiRequest<{ patientCount: number; exportedAt: string }>('/api/backups/verify', {
        method: 'POST',
        body: { fileName, passphrase: backupPassphrase },
      });
      setMessage({ type: 'success', text: `Verified ${fileName} (${res.patientCount} patient records, exported ${res.exportedAt.slice(0, 16)}).` });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Verification failed.' });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Administration, Security &amp; Governance</h1>
        <p className="text-sm text-slate-500">Multi-organization setup, facility configuration, RBAC staff accounts, audit trail, and encrypted backups.</p>
      </div>

      {message && (
        <div
          className={`p-3 rounded-lg border text-sm ${
            message.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {message.text}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {canManageUsers && (
          <button
            type="button"
            onClick={() => setTab('staff')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 ${tab === 'staff' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
          >
            <Users className="w-3.5 h-3.5" />
            Staff &amp; Roles
          </button>
        )}
        {canManageFacility && (
          <button
            type="button"
            onClick={() => setTab('facilities')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 ${tab === 'facilities' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
          >
            <Building2 className="w-3.5 h-3.5" />
            Organizations &amp; Facilities
          </button>
        )}
        {canAudit && (
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 ${tab === 'audit' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
          >
            <Shield className="w-3.5 h-3.5" />
            Audit Trail
          </button>
        )}
        {canBackup && (
          <button
            type="button"
            onClick={() => setTab('backups')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 ${tab === 'backups' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            Encrypted Backups
          </button>
        )}
      </div>

      {tab === 'staff' && canManageUsers && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleRegisterStaff} className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit">
            <h2 className="text-base font-semibold text-slate-900">Register Staff Account</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input required value={staffName} onChange={(e) => setStaffName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
              <input required type="email" value={staffEmail} onChange={(e) => setStaffEmail(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Staff Code</label>
                <input value={staffCode} onChange={(e) => setStaffCode(e.target.value)} placeholder="DOC-01" className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                <select value={staffDeptId} onChange={(e) => setStaffDeptId(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="">Facility-wide</option>
                  {departments.map((d) => (
                    <option key={String(d.id)} value={String(d.id)}>{String(d.name)}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Role *</label>
              <select value={staffRole} onChange={(e) => setStaffRole(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                {roles.map((r) => (
                  <option key={String(r.code)} value={String(r.code)}>{String(r.name)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Temporary Password * (min 10 chars, upper/lower/digit)</label>
              <input required type="password" value={staffPassword} onChange={(e) => setStaffPassword(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <button type="submit" className="w-full py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
              Create Staff Account
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 overflow-x-auto">
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Facility Staff Directory</h2>
            <table className="w-full text-left border-collapse text-xs mt-2">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2">Name</th>
                  <th className="py-2 px-2">Email</th>
                  <th className="py-2 px-2">Role</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={String(u.id)}>
                    <td className="py-2.5 px-2 font-medium text-slate-900">{String(u.full_name)}</td>
                    <td className="py-2.5 px-2 text-slate-600">{String(u.email)}</td>
                    <td className="py-2.5 px-2 font-mono text-[#0F4C81]">{(u.roles as string[]).join(', ')}</td>
                    <td className="py-2.5 px-2">
                      {u.is_active ? <span className="text-emerald-700 font-semibold">Active</span> : <span className="text-red-700 font-semibold">Deactivated</span>}
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      {u.id !== user.id && (
                        <button type="button" onClick={() => handleToggleUser(u)} className="text-[#0F4C81] hover:underline">
                          {u.is_active ? 'Deactivate' : 'Reactivate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'facilities' && canManageFacility && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-5">
            {canManageOrg && (
              <form onSubmit={handleCreateOrg} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h2 className="text-base font-semibold text-slate-900">Create Organization</h2>
                <div className="grid grid-cols-3 gap-3">
                  <input required value={orgCode} onChange={(e) => setOrgCode(e.target.value)} placeholder="ORG002" className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                  <input required value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Organization Name" className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">Create Organization</button>
              </form>
            )}

            <form onSubmit={handleCreateFacility} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="text-base font-semibold text-slate-900">Register Healthcare Facility</h2>
              {organizations.length > 0 && (
                <select value={facOrgId} onChange={(e) => setFacOrgId(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  {organizations.map((o) => (
                    <option key={String(o.id)} value={String(o.id)}>{String(o.name)} ({String(o.code)})</option>
                  ))}
                </select>
              )}
              <div className="grid grid-cols-3 gap-3">
                <input required value={facCode} onChange={(e) => setFacCode(e.target.value)} placeholder="FAC002" className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input required value={facName} onChange={(e) => setFacName(e.target.value)} placeholder="Facility Name" className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select value={facCategory} onChange={(e) => setFacCategory(e.target.value)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="GENERAL_HOSPITAL">General Hospital</option>
                  <option value="SPECIALIST_HOSPITAL">Specialist Hospital</option>
                  <option value="PRIMARY_HEALTHCARE_CLINIC">Primary Healthcare Clinic</option>
                  <option value="PRIVATE_CLINIC">Private Clinic</option>
                  <option value="DIAGNOSTIC_CENTRE">Diagnostic Centre</option>
                  <option value="MEDICAL_LABORATORY">Medical Laboratory</option>
                </select>
                <input value={facPrefix} onChange={(e) => setFacPrefix(e.target.value)} placeholder="ID Prefix (MTR)" className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0D9488] text-white rounded-lg">Register Facility</button>
            </form>

            <form onSubmit={handleCreateDept} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="text-base font-semibold text-slate-900">Add Department ({facility.code})</h2>
              <div className="grid grid-cols-3 gap-3">
                <input required value={deptCode} onChange={(e) => setDeptCode(e.target.value)} placeholder="PED" className="px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input required value={deptName} onChange={(e) => setDeptName(e.target.value)} placeholder="Pediatrics" className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">Add Department</button>
            </form>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 pb-2 border-b border-slate-100">Registered Facilities</h2>
            <div className="divide-y divide-slate-100 text-sm">
              {facilities.map((f) => (
                <div key={String(f.id)} className="py-3 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold text-slate-900">{String(f.name)}</div>
                    <div className="text-xs text-slate-500">
                      {String(f.organization_name)} · {String(f.category).replace(/_/g, ' ')} · Code {String(f.code)}
                    </div>
                  </div>
                  <div className="font-mono text-xs text-[#0D9488]">Prefix: {String(f.patient_number_prefix)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'audit' && canAudit && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 overflow-x-auto">
          <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Immutable Security &amp; Clinical Audit Trail</h2>
          <table className="w-full text-left border-collapse text-xs mt-2">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 px-2">Timestamp</th>
                <th className="py-2 px-2">Actor</th>
                <th className="py-2 px-2">Action</th>
                <th className="py-2 px-2">Resource</th>
                <th className="py-2 px-2">IP Address</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((l) => (
                <tr key={String(l.id)}>
                  <td className="py-2 px-2 font-mono text-slate-500 tabular-nums">{String(l.created_at).replace('T', ' ').slice(0, 19)}</td>
                  <td className="py-2 px-2">{String(l.actor_name || l.actor_email || 'System')}</td>
                  <td className="py-2 px-2 font-semibold text-slate-800">{String(l.action)}</td>
                  <td className="py-2 px-2 font-mono text-slate-600">{String(l.resource_type)} {l.resource_id ? `(${String(l.resource_id).slice(0, 8)})` : ''}</td>
                  <td className="py-2 px-2 font-mono text-slate-500">{String(l.ip_address || '-')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'backups' && canBackup && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form onSubmit={handleCreateBackup} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
            <h2 className="text-base font-semibold text-slate-900">Create AES-256-GCM Encrypted Backup</h2>
            <p className="text-xs text-slate-500">
              Archives are encrypted locally with scrypt key derivation and SHA-256 integrity verification.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Encryption Passphrase (min 12 chars) *</label>
              <input required type="password" minLength={12} value={backupPassphrase} onChange={(e) => setBackupPassphrase(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <button type="submit" className="w-full py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
              Create Encrypted Backup Archive
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900 pb-2 border-b border-slate-100">Backup Archive History</h2>
            {backups.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">No encrypted backups created yet.</div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {backups.map((b) => (
                  <div key={String(b.id)} className="py-3 flex items-center justify-between gap-4">
                    <div>
                      <div className="font-mono font-semibold text-slate-900">{String(b.file_name)}</div>
                      <div className="text-slate-500 font-mono">
                        SHA-256: {String(b.checksum_sha256).slice(0, 20)}... · {(Number(b.size_bytes) / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleVerifyBackup(String(b.file_name))}
                      className="px-3 py-1.5 text-xs font-medium bg-[#0D9488] text-white rounded-md flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Verify Integrity
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
