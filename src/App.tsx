import { useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  BarChart3,
  Building2,
  CalendarClock,
  FlaskConical,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Pill,
  Search,
  Stethoscope,
  Users,
  X,
} from 'lucide-react';
import { AdminModule } from './components/AdminModule';
import { AuthViews } from './components/AuthViews';
import { ClinicalModule } from './components/ClinicalModule';
import { DashboardOverview } from './components/DashboardOverview';
import { LabAndRadiologyModule } from './components/LabAndRadiologyModule';
import { NursingModule } from './components/NursingModule';
import { OperationsModule } from './components/OperationsModule';
import { PatientsModule } from './components/PatientsModule';
import { PharmacyModule } from './components/PharmacyModule';
import { ReportsModule } from './components/ReportsModule';
import { apiRequest, getAuthToken, setActiveFacilityId, setAuthToken } from './lib/api';
import type { AccessibleFacility, AuthUser, FacilitySummary, PatientRecord } from './types/meditrack';

interface MeResponse {
  user: AuthUser;
  activeFacility: FacilitySummary | null;
  accessibleFacilities: AccessibleFacility[];
}

export default function App() {
  const [checkingBoot, setCheckingBoot] = useState(true);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [facility, setFacility] = useState<FacilitySummary | null>(null);
  const [accessibleFacilities, setAccessibleFacilities] = useState<AccessibleFacility[]>([]);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Top-bar global patient ID search
  const [quickSearch, setQuickSearch] = useState('');
  const [quickResults, setQuickResults] = useState<PatientRecord[]>([]);
  const [searchFocused, setSearchFocused] = useState(false);

  // Change password modal
  const [showPwdModal, setShowPwdModal] = useState(false);
  const [curPwd, setCurPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [pwdError, setPwdError] = useState<string | null>(null);

  async function loadSession() {
    const me = await apiRequest<MeResponse>('/api/auth/me');
    setUser(me.user);
    setFacility(me.activeFacility);
    setAccessibleFacilities(me.accessibleFacilities);
    if (me.user.mustResetPassword) {
      setShowPwdModal(true);
    }
  }

  useEffect(() => {
    apiRequest<{ needsBootstrap: boolean }>('/api/auth/bootstrap-status')
      .then((res) => {
        setNeedsBootstrap(res.needsBootstrap);
      })
      .catch(() => {
        setNeedsBootstrap(false);
      })
      .finally(() => {
        setCheckingBoot(false);
      });
  }, []);

  useEffect(() => {
    if (!user || !quickSearch.trim() || !user.permissions.includes('patient:read')) {
      setQuickResults([]);
      return;
    }
    const timer = setTimeout(() => {
      apiRequest<{ patients: PatientRecord[] }>(`/api/patients?q=${encodeURIComponent(quickSearch.trim())}`)
        .then((res) => setQuickResults(res.patients.slice(0, 6)))
        .catch(() => setQuickResults([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [quickSearch, user, facility?.id]);

  async function handleSignOut() {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch { /* ignore */ }
    setAuthToken(null);
    setActiveFacilityId(null);
    setUser(null);
    setFacility(null);
    setSelectedPatientId(null);
    setActiveTab('dashboard');
  }

  async function handleFacilitySwitch(facilityId: string) {
    setActiveFacilityId(facilityId);
    setSelectedPatientId(null);
    await loadSession();
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwdError(null);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword: curPwd, newPassword: newPwd },
      });
      setCurPwd('');
      setNewPwd('');
      setShowPwdModal(false);
      await loadSession();
    } catch (err) {
      setPwdError(err instanceof Error ? err.message : 'Unable to update password.');
    }
  }

  if (checkingBoot) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Loading MediTrack clinical system...
      </div>
    );
  }

  if (!user || !facility || !getAuthToken()) {
    return (
      <AuthViews
        needsBootstrap={needsBootstrap}
        onAuthenticated={async () => {
          setNeedsBootstrap(false);
          await loadSession();
        }}
      />
    );
  }

  const perms = user.permissions;
  const navItems = [
    { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, visible: true },
    { id: 'patients', label: 'Patients & EMR', icon: Users, visible: perms.includes('patient:read') || perms.includes('patient:create') },
    {
      id: 'operations',
      label: 'Appointments & Billing',
      icon: CalendarClock,
      visible: perms.includes('appointment:read') || perms.includes('appointment:manage') || perms.includes('billing:read') || perms.includes('queue:manage'),
    },
    {
      id: 'clinical',
      label: 'Doctor Consultation',
      icon: Stethoscope,
      visible: perms.includes('consultation:write') || perms.includes('emr:read') || perms.includes('prescription:write'),
    },
    {
      id: 'nursing',
      label: 'Nursing & Vitals',
      icon: Activity,
      visible: perms.includes('vitals:read') || perms.includes('vitals:write') || perms.includes('mar:write'),
    },
    {
      id: 'lab',
      label: 'Lab & Diagnostics',
      icon: FlaskConical,
      visible:
        perms.includes('lab:order') ||
        perms.includes('lab:sample') ||
        perms.includes('lab:enter_result') ||
        perms.includes('lab:verify_release') ||
        perms.includes('radiology:report') ||
        perms.includes('radiology:verify'),
    },
    {
      id: 'pharmacy',
      label: 'Pharmacy & Stock',
      icon: Pill,
      visible: perms.includes('pharmacy:inventory') || perms.includes('pharmacy:dispense'),
    },
    {
      id: 'reports',
      label: 'Reports & Analytics',
      icon: BarChart3,
      visible: perms.includes('reports:clinical') || perms.includes('reports:lab') || perms.includes('reports:financial') || perms.includes('reports:admin'),
    },
    {
      id: 'admin',
      label: 'Administration',
      icon: Building2,
      visible: perms.includes('user:manage') || perms.includes('facility:manage') || perms.includes('audit:read') || perms.includes('backup:manage'),
    },
  ].filter((item) => item.visible);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 w-64 bg-white border-r border-slate-200 flex flex-col transition-transform lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src="/src/assets/images/meditrack_emblem_1796763324032.jpg"
              alt="MediTrack logo"
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-md object-cover"
            />
            <span className="text-lg font-bold text-[#0F4C81] tracking-tight">MediTrack</span>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden text-slate-500 hover:text-slate-900"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active ? 'bg-[#0F4C81] text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2 text-xs">
          <div className="font-semibold text-slate-900 truncate">{user.fullName}</div>
          <div className="text-slate-500 truncate">{user.roles.join(', ').replace(/_/g, ' ')}</div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setShowPwdModal(true)}
              className="flex-1 py-1.5 px-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 flex items-center justify-center gap-1"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Password
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="flex-1 py-1.5 px-2 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 flex items-center justify-center gap-1"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print h-16 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 flex-1 max-w-xl">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>

            {perms.includes('patient:read') && (
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={quickSearch}
                  onFocus={() => setSearchFocused(true)}
                  onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  placeholder="Lookup Patient ID (MTR-...), name, or phone..."
                  className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                />
                {searchFocused && quickResults.length > 0 && (
                  <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg divide-y divide-slate-100 z-50">
                    {quickResults.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onMouseDown={() => {
                          setSelectedPatientId(p.id);
                          setActiveTab('patients');
                          setQuickSearch('');
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center justify-between text-xs"
                      >
                        <span className="font-medium text-slate-900">
                          {p.first_name} {p.last_name}
                        </span>
                        <span className="font-mono text-[#0F4C81] font-semibold">{p.patient_number}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {accessibleFacilities.length > 1 ? (
              <select
                value={facility.id}
                onChange={(e) => handleFacilitySwitch(e.target.value)}
                aria-label="Switch active facility"
                className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
              >
                {accessibleFacilities.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.code})
                  </option>
                ))}
              </select>
            ) : (
              <div className="text-xs font-medium text-slate-700 whitespace-nowrap">
                {facility.name} · <span className="font-mono text-[#0D9488]">{facility.code}</span>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && <DashboardOverview facility={facility} onNavigate={setActiveTab} />}
          {activeTab === 'patients' && (
            <PatientsModule
              user={user}
              facility={facility}
              selectedPatientId={selectedPatientId}
              onSelectPatient={setSelectedPatientId}
            />
          )}
          {activeTab === 'operations' && <OperationsModule user={user} facility={facility} />}
          {activeTab === 'clinical' && (
            <ClinicalModule
              user={user}
              facility={facility}
              selectedPatientId={selectedPatientId}
              onSelectPatient={setSelectedPatientId}
            />
          )}
          {activeTab === 'nursing' && (
            <NursingModule
              user={user}
              facility={facility}
              selectedPatientId={selectedPatientId}
              onSelectPatient={setSelectedPatientId}
            />
          )}
          {activeTab === 'lab' && <LabAndRadiologyModule user={user} facility={facility} />}
          {activeTab === 'pharmacy' && <PharmacyModule user={user} facility={facility} />}
          {activeTab === 'reports' && <ReportsModule user={user} facility={facility} />}
          {activeTab === 'admin' && <AdminModule user={user} facility={facility} onRefreshSession={loadSession} />}
        </main>
      </div>

      {showPwdModal && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleChangePassword} className="bg-white rounded-xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              {user.mustResetPassword ? 'Password Reset Required' : 'Change Account Password'}
            </h3>
            {pwdError && <div className="p-2.5 rounded bg-red-50 border border-red-200 text-xs text-red-800">{pwdError}</div>}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Current Password *</label>
              <input required type="password" value={curPwd} onChange={(e) => setCurPwd(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">New Password * (min 10 chars, upper/lower/digit)</label>
              <input required type="password" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              {!user.mustResetPassword && (
                <button type="button" onClick={() => setShowPwdModal(false)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">
                  Cancel
                </button>
              )}
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
                Update Password
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
