import { useState, type FormEvent } from 'react';
import { ShieldCheck, Lock, Building2, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';

interface AuthViewsProps {
  needsBootstrap: boolean;
  onAuthenticated: () => Promise<void>;
}

const FACILITY_CATEGORIES = [
  { value: 'GENERAL_HOSPITAL', label: 'General Hospital' },
  { value: 'SPECIALIST_HOSPITAL', label: 'Specialist Hospital' },
  { value: 'PRIMARY_HEALTHCARE_CLINIC', label: 'Primary Healthcare Clinic' },
  { value: 'PRIVATE_CLINIC', label: 'Private Clinic' },
  { value: 'DIAGNOSTIC_CENTRE', label: 'Diagnostic Centre' },
  { value: 'MEDICAL_LABORATORY', label: 'Medical Laboratory' },
];

export function AuthViews({ needsBootstrap, onAuthenticated }: AuthViewsProps) {
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // First-run bootstrap state
  const [organizationName, setOrganizationName] = useState('');
  const [organizationCode, setOrganizationCode] = useState('ORG001');
  const [facilityName, setFacilityName] = useState('');
  const [facilityCode, setFacilityCode] = useState('FAC001');
  const [facilityCategory, setFacilityCategory] = useState('GENERAL_HOSPITAL');
  const [facilityAddress, setFacilityAddress] = useState('');
  const [facilityPhone, setFacilityPhone] = useState('');
  const [patientNumberPrefix, setPatientNumberPrefix] = useState('MTR');
  const [adminFullName, setAdminFullName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      setAuthToken(res.token);
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  }

  async function handleBootstrap(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string }>('/api/auth/bootstrap', {
        method: 'POST',
        body: {
          organizationName,
          organizationCode,
          facilityName,
          facilityCode,
          facilityCategory,
          facilityAddress,
          facilityPhone,
          patientNumberPrefix,
          adminFullName,
          adminEmail,
          adminPassword,
        },
      });
      setAuthToken(res.token);
      await onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize facility.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 grid grid-cols-1 lg:grid-cols-12 items-stretch">
      <div className="hidden lg:flex lg:col-span-5 relative bg-[#0F4C81] overflow-hidden flex-col justify-between p-10 text-white">
        <img
          src="/src/assets/images/meditrack_facility_hero_1796763324506.jpg"
          alt="Modern outpatient clinical atrium"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-25"
        />
        <div className="relative z-10 flex items-center gap-3">
          <img
            src="/src/assets/images/meditrack_emblem_1796763324032.jpg"
            alt="MediTrack emblem"
            referrerPolicy="no-referrer"
            className="w-10 h-10 rounded-lg object-cover bg-white p-1"
          />
          <span className="text-xl font-bold tracking-tight">MediTrack</span>
        </div>

        <div className="relative z-10 space-y-5 max-w-md">
          <h1 className="text-3xl font-bold leading-tight text-balance">
            Local-First Clinical Records &amp; Facility Operations
          </h1>
          <p className="text-slate-100 text-sm leading-relaxed">
            Designed for hospitals, clinics, diagnostic centres, and medical laboratories operating on secure local networks with strict facility-level record isolation.
          </p>
          <div className="pt-4 border-t border-white/20 grid grid-cols-2 gap-4 text-xs text-slate-100">
            <div>
              <div className="font-semibold text-white">Facility Isolation</div>
              <div className="text-slate-200 mt-0.5">Role &amp; tenant boundary enforcement</div>
            </div>
            <div>
              <div className="font-semibold text-white">Full Audit Trail</div>
              <div className="text-slate-200 mt-0.5">Immutable clinical &amp; billing logs</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-slate-200">
          On-Premises Healthcare Information Management System
        </div>
      </div>

      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-center justify-between mb-6 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#0F4C81]/10 text-[#0F4C81] flex items-center justify-center">
                {needsBootstrap ? <Building2 className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
              </div>
              <div>
                <h2 className="text-xl font-bold text-slate-900">
                  {needsBootstrap ? 'Initial Facility & Administrator Setup' : 'Staff Sign In'}
                </h2>
                <p className="text-xs text-slate-500">
                  {needsBootstrap
                    ? 'Configure your primary healthcare organization and Platform Super Administrator.'
                    : 'Authenticate with your facility credentials to access MediTrack.'}
                </p>
              </div>
            </div>
          </div>

          {error && (
            <div className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800" role="alert">
              {error}
            </div>
          )}

          {needsBootstrap ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Organization Name *</label>
                  <input
                    required
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    placeholder="e.g. St. Luke Medical Group"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Organization Code *</label>
                  <input
                    required
                    value={organizationCode}
                    onChange={(e) => setOrganizationCode(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Primary Facility Name *</label>
                  <input
                    required
                    value={facilityName}
                    onChange={(e) => setFacilityName(e.target.value)}
                    placeholder="e.g. Central General Hospital"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Facility Code *</label>
                  <input
                    required
                    value={facilityCode}
                    onChange={(e) => setFacilityCode(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Facility Category *</label>
                  <select
                    value={facilityCategory}
                    onChange={(e) => setFacilityCategory(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  >
                    {FACILITY_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Patient ID Prefix</label>
                  <input
                    value={patientNumberPrefix}
                    onChange={(e) => setPatientNumberPrefix(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Facility Address</label>
                  <input
                    value={facilityAddress}
                    onChange={(e) => setFacilityAddress(e.target.value)}
                    placeholder="Street address, City, State"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Facility Phone</label>
                  <input
                    value={facilityPhone}
                    onChange={(e) => setFacilityPhone(e.target.value)}
                    placeholder="+234..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <div className="text-xs font-semibold text-slate-800 mb-3 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#0D9488]" />
                  Platform Super Administrator Account
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Administrator Full Name *</label>
                    <input
                      required
                      value={adminFullName}
                      onChange={(e) => setAdminFullName(e.target.value)}
                      placeholder="Full name"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Administrator Email *</label>
                    <input
                      required
                      type="email"
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder="admin@hospital.local"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                    />
                  </div>
                </div>
                <div className="mt-3">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Administrator Password * (min 10 chars, upper, lower &amp; digit)
                  </label>
                  <div className="relative">
                    <input
                      required
                      type={showPassword ? 'text' : 'password'}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      className="w-full px-3 py-2 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600"
                      aria-label="Toggle password visibility"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#0F4C81] hover:bg-[#0c3d68] text-white text-sm font-medium rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {loading ? 'Initializing System...' : 'Initialize Organization & Sign In'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Staff Email Address</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="staff@facility.local"
                  className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                <div className="relative">
                  <input
                    required
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3 py-2.5 pr-10 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#0F4C81] hover:bg-[#0c3d68] text-white text-sm font-medium rounded-lg flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {loading ? 'Verifying Credentials...' : 'Sign In to Facility Workspace'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
