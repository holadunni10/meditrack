import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { UserPlus, Search, CreditCard, FileText, Printer, QrCode, ShieldAlert, Archive, RefreshCw } from 'lucide-react';
import { ApiError, apiRequest, downloadAuthenticatedFile } from '../lib/api';
import type { AuthUser, FacilitySummary, PatientRecord } from '../types/meditrack';

interface PatientsModuleProps {
  user: AuthUser;
  facility: FacilitySummary;
  selectedPatientId: string | null;
  onSelectPatient: (id: string | null) => void;
}

interface EmrPayload {
  patient: PatientRecord;
  allergies: Array<Record<string, unknown>>;
  conditions: Array<Record<string, unknown>>;
  history: Array<Record<string, unknown>>;
  amendments: Array<Record<string, unknown>>;
  timeline: Array<{
    id: string;
    timestamp: string;
    facilityName: string;
    authorName: string;
    category: string;
    title: string;
    details: string;
    verificationStatus: string;
  }>;
}

interface CardPayload {
  patientId: string;
  patientNumber: string;
  fullName: string;
  dateOfBirth: string;
  age: number;
  gender: string;
  bloodGroup?: string;
  phone: string;
  photoDataUrl?: string;
  issueDate: string;
  facilityName: string;
  facilityAddress?: string;
  facilityPhone?: string;
  qrDataUrl: string;
  qrToken: string;
}

export function PatientsModule({ user, facility, selectedPatientId, onSelectPatient }: PatientsModuleProps) {
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [query, setQuery] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<'directory' | 'register' | 'profile'>(selectedPatientId ? 'profile' : 'directory');
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Selected patient EMR & card
  const [emr, setEmr] = useState<EmrPayload | null>(null);
  const [card, setCard] = useState<CardPayload | null>(null);
  const [profileTab, setProfileTab] = useState<'timeline' | 'demographics' | 'card'>('timeline');

  // QR lookup input
  const [qrInput, setQrInput] = useState('');

  // Registration state
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [lastName, setLastName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState('Female');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [streetAddress, setStreetAddress] = useState('');
  const [stateVal, setStateVal] = useState('');
  const [lga, setLga] = useState('');
  const [nationality, setNationality] = useState('Nigerian');
  const [maritalStatus, setMaritalStatus] = useState('Single');
  const [occupation, setOccupation] = useState('');
  const [nextOfKinName, setNextOfKinName] = useState('');
  const [nextOfKinRelationship, setNextOfKinRelationship] = useState('');
  const [nextOfKinPhone, setNextOfKinPhone] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [genotype, setGenotype] = useState('');
  const [allergiesText, setAllergiesText] = useState('');
  const [conditionsText, setConditionsText] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [duplicatesFound, setDuplicatesFound] = useState<Array<Record<string, unknown>>>([]);

  // History/Allergy quick add
  const [historyCategory, setHistoryCategory] = useState('SURGERY');
  const [historyTitle, setHistoryTitle] = useState('');
  const [historyDetails, setHistoryDetails] = useState('');
  const [historyDate, setHistoryDate] = useState('');
  const [newAllergen, setNewAllergen] = useState('');

  // Break-glass emergency modal
  const [showEmergencyModal, setShowEmergencyModal] = useState(false);
  const [emergencyReason, setEmergencyReason] = useState('');

  const canCreate = user.permissions.includes('patient:create');
  const canEmr = user.permissions.includes('emr:read');
  const canWriteHistory = user.permissions.includes('emr:write_history');
  const canArchive = user.permissions.includes('patient:archive');

  async function loadPatients() {
    setLoading(true);
    try {
      const res = await apiRequest<{ patients: PatientRecord[] }>(
        `/api/patients?q=${encodeURIComponent(query)}&includeArchived=${includeArchived}`
      );
      setPatients(res.patients);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to fetch patients.' });
    } finally {
      setLoading(false);
    }
  }

  async function loadPatientDetail(id: string) {
    try {
      const cardRes = await apiRequest<{ card: CardPayload }>(`/api/patients/${id}/card`);
      setCard(cardRes.card);
      if (canEmr) {
        const emrRes = await apiRequest<EmrPayload>(`/api/patients/${id}/emr`);
        setEmr(emrRes);
      } else {
        const profRes = await apiRequest<{ patient: PatientRecord; allergies: Array<Record<string, unknown>>; conditions: Array<Record<string, unknown>> }>(
          `/api/patients/${id}`
        );
        setEmr({
          patient: profRes.patient,
          allergies: profRes.allergies,
          conditions: profRes.conditions,
          history: [],
          amendments: [],
          timeline: [],
        });
      }
      setView('profile');
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load patient profile.' });
    }
  }

  useEffect(() => {
    loadPatients();
  }, [facility.id, includeArchived]);

  useEffect(() => {
    if (selectedPatientId) {
      loadPatientDetail(selectedPatientId);
    }
  }, [selectedPatientId]);

  function handlePhotoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_200_000) {
      setMessage({ type: 'error', text: 'Photograph must be smaller than 1.2 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPhotoDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function submitRegistration(e: FormEvent, confirmNotDuplicate = false) {
    e.preventDefault();
    setMessage(null);
    try {
      const res = await apiRequest<{ id: string; patientNumber: string }>('/api/patients', {
        method: 'POST',
        body: {
          firstName,
          middleName,
          lastName,
          dateOfBirth,
          gender,
          phone,
          email,
          streetAddress,
          state: stateVal,
          lga,
          nationality,
          maritalStatus,
          occupation,
          nextOfKinName,
          nextOfKinRelationship,
          nextOfKinPhone,
          emergencyContactName,
          emergencyContactPhone,
          bloodGroup,
          genotype,
          knownAllergies: allergiesText.split(',').map((s) => s.trim()).filter(Boolean),
          medicalConditions: conditionsText.split(',').map((s) => s.trim()).filter(Boolean),
          photoDataUrl,
          confirmNotDuplicate,
        },
      });
      setDuplicatesFound([]);
      setMessage({ type: 'success', text: `Patient registered with permanent ID ${res.patientNumber}.` });
      await loadPatients();
      onSelectPatient(res.id);
      setFirstName('');
      setMiddleName('');
      setLastName('');
      setPhone('');
      setStreetAddress('');
      setPhotoDataUrl(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && Array.isArray(err.data?.duplicates)) {
        setDuplicatesFound(err.data.duplicates as Array<Record<string, unknown>>);
        setMessage({ type: 'error', text: err.message });
      } else {
        setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Registration failed.' });
      }
    }
  }

  async function handleQrLookup(e: FormEvent) {
    e.preventDefault();
    if (!qrInput.trim()) return;
    let token = qrInput.trim();
    try {
      const parsed = JSON.parse(token) as { token?: string };
      if (parsed.token) token = parsed.token;
    } catch { /* raw token */ }

    try {
      const res = await apiRequest<{ patient: { id: string; patientNumber: string; firstName: string; lastName: string } }>(
        `/api/patients/qr/${encodeURIComponent(token)}`
      );
      setMessage({ type: 'success', text: `Identity verified: ${res.patient.firstName} ${res.patient.lastName} (${res.patient.patientNumber}).` });
      onSelectPatient(res.patient.id);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'QR verification failed.' });
    }
  }

  async function handleAddHistory(e: FormEvent) {
    e.preventDefault();
    if (!emr) return;
    try {
      await apiRequest(`/api/patients/${emr.patient.id}/history`, {
        method: 'POST',
        body: { category: historyCategory, title: historyTitle, details: historyDetails, eventDate: historyDate || null },
      });
      setHistoryTitle('');
      setHistoryDetails('');
      setHistoryDate('');
      await loadPatientDetail(emr.patient.id);
      setMessage({ type: 'success', text: 'Medical history entry recorded.' });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to record history.' });
    }
  }

  async function handleAddAllergy(e: FormEvent) {
    e.preventDefault();
    if (!emr || !newAllergen.trim()) return;
    try {
      await apiRequest(`/api/patients/${emr.patient.id}/allergies`, {
        method: 'POST',
        body: { allergen: newAllergen.trim() },
      });
      setNewAllergen('');
      await loadPatientDetail(emr.patient.id);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to add allergy.' });
    }
  }

  async function handleArchiveToggle(patient: PatientRecord) {
    try {
      await apiRequest(`/api/patients/${patient.id}/archive`, {
        method: 'PATCH',
        body: { archived: !patient.is_archived },
      });
      setMessage({ type: 'success', text: patient.is_archived ? 'Patient record restored.' : 'Patient record archived.' });
      await loadPatients();
      if (emr?.patient.id === patient.id) {
        await loadPatientDetail(patient.id);
      }
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Action failed.' });
    }
  }

  async function handleEmergencyAccess(e: FormEvent) {
    e.preventDefault();
    if (!emr) return;
    try {
      const res = await apiRequest<{ expiresAt: string }>('/api/auth/emergency-access', {
        method: 'POST',
        body: { patientId: emr.patient.id, justification: emergencyReason, durationMinutes: 30 },
      });
      setShowEmergencyModal(false);
      setEmergencyReason('');
      setMessage({ type: 'success', text: `Audited emergency access granted until ${res.expiresAt.slice(11, 16)} UTC.` });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Emergency access request failed.' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Patients &amp; Electronic Medical Records</h1>
          <p className="text-sm text-slate-500">Permanent facility-scoped identification, medical cards, and longitudinal EMR.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => { setView('directory'); onSelectPatient(null); }}
            className={`px-3.5 py-2 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap ${
              view === 'directory' ? 'bg-[#0F4C81] text-white border-[#0F4C81]' : 'bg-white text-slate-700 border-slate-300'
            }`}
          >
            Patient Directory
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={() => setView('register')}
              className={`px-3.5 py-2 text-sm font-medium rounded-lg border flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                view === 'register' ? 'bg-[#0D9488] text-white border-[#0D9488]' : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              New Registration
            </button>
          )}
        </div>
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

      {view === 'directory' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <form
              onSubmit={(e) => { e.preventDefault(); loadPatients(); }}
              className="lg:col-span-6 flex items-center gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by Patient ID (MTR-...), name, or phone..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F4C81]"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium bg-[#0F4C81] text-white rounded-lg hover:bg-[#0c3d68] whitespace-nowrap"
              >
                Search
              </button>
            </form>

            <form onSubmit={handleQrLookup} className="lg:col-span-4 flex items-center gap-2">
              <div className="relative flex-1">
                <QrCode className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={qrInput}
                  onChange={(e) => setQrInput(e.target.value)}
                  placeholder="Scan or paste QR token..."
                  className="w-full pl-9 pr-3 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0D9488]"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-2 text-sm font-medium bg-[#0D9488] text-white rounded-lg hover:bg-[#0b7a6f] whitespace-nowrap"
              >
                Verify QR
              </button>
            </form>

            <label className="lg:col-span-2 flex items-center justify-end gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
                className="rounded border-slate-300"
              />
              Show Archived
            </label>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                  <th className="py-2.5 px-3">Patient ID</th>
                  <th className="py-2.5 px-3">Full Name</th>
                  <th className="py-2.5 px-3">Age / Gender</th>
                  <th className="py-2.5 px-3">Phone</th>
                  <th className="py-2.5 px-3">Blood / Genotype</th>
                  <th className="py-2.5 px-3">Registered</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">Loading patient directory...</td>
                  </tr>
                ) : patients.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      No registered patients match your search in this facility.
                    </td>
                  </tr>
                ) : (
                  patients.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono text-xs font-semibold text-[#0F4C81] tabular-nums">
                        {p.patient_number}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">
                        {[p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ')}
                        {p.is_archived ? <span className="ml-2 text-xs text-amber-700">(Archived)</span> : null}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 tabular-nums">
                        {p.age} yrs · {p.gender}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-600 tabular-nums">{p.phone}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-600">
                        {p.blood_group || '-'} / {p.genotype || '-'}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-500 tabular-nums">
                        {String(p.registration_date).slice(0, 10)}
                      </td>
                      <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onSelectPatient(p.id)}
                          className="text-xs font-medium text-[#0F4C81] hover:underline"
                        >
                          Open Profile
                        </button>
                        {canArchive && (
                          <button
                            type="button"
                            onClick={() => handleArchiveToggle(p)}
                            className="text-xs font-medium text-slate-500 hover:text-slate-800"
                          >
                            {p.is_archived ? 'Restore' : 'Archive'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {view === 'register' && canCreate && (
        <form onSubmit={(e) => submitRegistration(e, false)} className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Patient Registration</h2>
              <p className="text-xs text-slate-500">
                Permanent ID format: {facility.patientNumberPrefix}-{facility.code}-{new Date().getFullYear()}-XXXXXX
              </p>
            </div>
            <div>
              <label className="text-xs font-medium text-slate-700 block mb-1">Patient Photograph</label>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhotoUpload} className="text-xs" />
            </div>
          </div>

          {duplicatesFound.length > 0 && (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
              <div className="text-sm font-semibold text-amber-900">Potential Duplicate Records Found</div>
              <ul className="text-xs text-amber-800 space-y-1">
                {duplicatesFound.map((d) => (
                  <li key={String(d.id)} className="font-mono">
                    {String(d.patient_number)} — {String(d.first_name)} {String(d.last_name)} (DOB {String(d.date_of_birth)} · {String(d.phone)})
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={(e) => submitRegistration(e, true)}
                className="mt-2 px-3 py-1.5 text-xs font-medium bg-amber-700 text-white rounded-lg hover:bg-amber-800"
              >
                Confirm Distinct Patient &amp; Register Anyway
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">First Name *</label>
              <input required value={firstName} onChange={(e) => setFirstName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Middle Name</label>
              <input value={middleName} onChange={(e) => setMiddleName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Last Name *</label>
              <input required value={lastName} onChange={(e) => setLastName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth *</label>
              <input required type="date" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Gender *</label>
              <select value={gender} onChange={(e) => setGender(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone Number *</label>
              <input required value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Residential Address *</label>
              <input required value={streetAddress} onChange={(e) => setStreetAddress(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
              <input value={stateVal} onChange={(e) => setStateVal(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Local Government Area</label>
              <input value={lga} onChange={(e) => setLga(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nationality</label>
              <input value={nationality} onChange={(e) => setNationality(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Marital Status</label>
              <select value={maritalStatus} onChange={(e) => setMaritalStatus(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="Single">Single</option>
                <option value="Married">Married</option>
                <option value="Widowed">Widowed</option>
                <option value="Divorced">Divorced</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Occupation</label>
              <input value={occupation} onChange={(e) => setOccupation(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 pt-3 border-t border-slate-100">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Next of Kin</label>
              <input value={nextOfKinName} onChange={(e) => setNextOfKinName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Relationship</label>
              <input value={nextOfKinRelationship} onChange={(e) => setNextOfKinRelationship(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Next of Kin Phone</label>
              <input value={nextOfKinPhone} onChange={(e) => setNextOfKinPhone(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Emergency Contact Name</label>
              <input value={emergencyContactName} onChange={(e) => setEmergencyContactName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Emergency Contact Phone</label>
              <input value={emergencyContactPhone} onChange={(e) => setEmergencyContactPhone(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
              <select value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="">Unknown</option>
                {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                  <option key={bg} value={bg}>{bg}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Genotype</label>
              <select value={genotype} onChange={(e) => setGenotype(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                <option value="">Unknown</option>
                {['AA', 'AS', 'AC', 'SS', 'SC'].map((gt) => (
                  <option key={gt} value={gt}>{gt}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Known Allergies (comma-separated)</label>
              <input value={allergiesText} onChange={(e) => setAllergiesText(e.target.value)} placeholder="e.g. Penicillin, Sulfa drugs" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Relevant Medical Conditions (comma-separated)</label>
              <input value={conditionsText} onChange={(e) => setConditionsText(e.target.value)} placeholder="e.g. Hypertension, Asthma" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setView('directory')} className="px-4 py-2 text-sm text-slate-700 border border-slate-300 rounded-lg">
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-medium bg-[#0F4C81] text-white rounded-lg hover:bg-[#0c3d68]">
              Complete Patient Registration
            </button>
          </div>
        </form>
      )}

      {view === 'profile' && emr && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {emr.patient.photo_data_url ? (
                <img
                  src={emr.patient.photo_data_url}
                  alt={emr.patient.first_name}
                  className="w-16 h-16 rounded-xl object-cover border border-slate-200"
                />
              ) : (
                <div className="w-16 h-16 rounded-xl bg-[#0F4C81]/10 text-[#0F4C81] flex items-center justify-center text-lg font-bold">
                  {emr.patient.first_name[0]}
                  {emr.patient.last_name[0]}
                </div>
              )}
              <div>
                <div className="flex items-center gap-3">
                  <h2 className="text-xl font-bold text-slate-900">
                    {[emr.patient.first_name, emr.patient.middle_name, emr.patient.last_name].filter(Boolean).join(' ')}
                  </h2>
                  <span className="font-mono text-sm font-semibold text-[#0D9488] tabular-nums">
                    {emr.patient.patient_number}
                  </span>
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {emr.patient.age} yrs · {emr.patient.gender} · DOB {emr.patient.date_of_birth} · Blood {emr.patient.blood_group || 'N/A'} · Genotype {emr.patient.genotype || 'N/A'} · {emr.patient.phone}
                </div>
                {emr.allergies.length > 0 && (
                  <div className="text-xs font-semibold text-red-700 mt-1">
                    Allergies: {emr.allergies.map((a) => String(a.allergen)).join(', ')}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {user.permissions.includes('emergency:break_glass') && (
                <button
                  type="button"
                  onClick={() => setShowEmergencyModal(true)}
                  className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-1.5"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  Emergency Access
                </button>
              )}
              <button
                type="button"
                onClick={() => downloadAuthenticatedFile(`/api/patients/${emr.patient.id}/card.pdf`, `${emr.patient.patient_number}_card.pdf`)}
                className="px-3 py-1.5 text-xs font-medium text-white bg-[#0F4C81] rounded-lg flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                Print Medical Card PDF
              </button>
              {canArchive && (
                <button
                  type="button"
                  onClick={() => handleArchiveToggle(emr.patient)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg flex items-center gap-1.5"
                >
                  {emr.patient.is_archived ? <RefreshCw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                  {emr.patient.is_archived ? 'Restore' : 'Archive'}
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            {[
              { id: 'timeline', label: 'Longitudinal EMR Timeline', icon: FileText },
              { id: 'demographics', label: 'Demographics & History', icon: UserPlus },
              { id: 'card', label: 'Medical ID Card & QR', icon: CreditCard },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setProfileTab(tab.id as typeof profileTab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors ${
                    profileTab === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {profileTab === 'timeline' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="text-base font-semibold text-slate-900">Chronological Clinical Record</h3>
                <span className="text-xs text-slate-500">{emr.timeline.length} documented entries</span>
              </div>
              {emr.timeline.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  No clinical consultations, vital signs, or investigation reports recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {emr.timeline.map((item) => (
                    <div key={item.id} className="py-3.5 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-[#0F4C81]">{item.category.replace(/_/g, ' ')}</span>
                        <span className="font-mono tabular-nums">
                          {item.timestamp.replace('T', ' ').slice(0, 16)} · {item.facilityName} · {item.authorName} · {item.verificationStatus}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-slate-900">{item.title}</div>
                      <div className="text-sm text-slate-700">{item.details}</div>
                    </div>
                  ))}
                </div>
              )}

              {emr.amendments.length > 0 && (
                <div className="pt-4 border-t border-slate-200 space-y-2">
                  <h4 className="text-sm font-semibold text-slate-900">Traceable Medical Record Amendments</h4>
                  {emr.amendments.map((am) => (
                    <div key={String(am.id)} className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                      <div className="font-medium text-slate-800">
                        Amended by {String(am.amended_by_name)} on {String(am.amended_at).slice(0, 16)} · Reason: {String(am.reason)}
                      </div>
                      <div className="text-slate-700">Addendum: {String(am.amended_content)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {profileTab === 'demographics' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <h3 className="text-base font-semibold text-slate-900">Allergies &amp; Chronic Conditions</h3>
                <div className="space-y-2 text-sm">
                  <div className="font-medium text-slate-700">Known Allergies</div>
                  {emr.allergies.length === 0 ? (
                    <div className="text-xs text-slate-500">No allergies documented.</div>
                  ) : (
                    <ul className="space-y-1 text-xs text-red-800">
                      {emr.allergies.map((a) => (
                        <li key={String(a.id)}>
                          {String(a.allergen)} · {String(a.severity)} ({String(a.source_type)})
                        </li>
                      ))}
                    </ul>
                  )}
                  {canWriteHistory && (
                    <form onSubmit={handleAddAllergy} className="flex gap-2 pt-2">
                      <input
                        value={newAllergen}
                        onChange={(e) => setNewAllergen(e.target.value)}
                        placeholder="Add allergen..."
                        className="flex-1 px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
                      />
                      <button type="submit" className="px-3 py-1.5 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
                        Add
                      </button>
                    </form>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <div className="text-sm font-medium text-slate-700">Documented Conditions</div>
                  {emr.conditions.length === 0 ? (
                    <div className="text-xs text-slate-500">No chronic conditions documented.</div>
                  ) : (
                    <ul className="space-y-1 text-xs text-slate-700">
                      {emr.conditions.map((c) => (
                        <li key={String(c.id)}>
                          {String(c.condition_name)} · {c.is_chronic ? 'Chronic' : 'Acute'} · {String(c.status)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {canWriteHistory && (
                <form onSubmit={handleAddHistory} className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <h3 className="text-base font-semibold text-slate-900">Add Historical Medical Entry</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                      <select
                        value={historyCategory}
                        onChange={(e) => setHistoryCategory(e.target.value)}
                        className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="SURGERY">Previous Surgery</option>
                        <option value="FAMILY_HISTORY">Family Medical History</option>
                        <option value="IMMUNIZATION">Immunization History</option>
                        <option value="CHRONIC_ILLNESS">Chronic Illness</option>
                        <option value="MEDICATION_HISTORY">Past Medication History</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Event Date</label>
                      <input type="date" value={historyDate} onChange={(e) => setHistoryDate(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Title *</label>
                    <input required value={historyTitle} onChange={(e) => setHistoryTitle(e.target.value)} placeholder="e.g. Appendectomy, Tetanus Toxoid" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Clinical Details *</label>
                    <textarea required rows={3} value={historyDetails} onChange={(e) => setHistoryDetails(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                  </div>
                  <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0D9488] text-white rounded-lg hover:bg-[#0b7a6f]">
                    Save History Record
                  </button>
                </form>
              )}
            </div>
          )}

          {profileTab === 'card' && card && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900">Printable Patient Medical Identification Card</h3>
                <button
                  type="button"
                  onClick={() => downloadAuthenticatedFile(`/api/patients/${card.patientId}/card.pdf`, `${card.patientNumber}_card.pdf`)}
                  className="px-3.5 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  Download / Reprint Card PDF
                </button>
              </div>
              <div className="max-w-md border border-slate-300 rounded-xl overflow-hidden bg-white">
                <div className="bg-[#0F4C81] text-white px-5 py-3 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold">{card.facilityName}</div>
                    <div className="text-xs text-slate-200">{card.facilityPhone || card.facilityAddress || 'Medical Identification Card'}</div>
                  </div>
                  <img
                    src="/src/assets/images/meditrack_emblem_1796763324032.jpg"
                    alt="Facility emblem"
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 rounded bg-white p-0.5 object-cover"
                  />
                </div>
                <div className="p-5 flex items-center justify-between gap-4">
                  <div className="space-y-1.5 text-xs text-slate-700">
                    <div className="font-mono text-sm font-bold text-[#0D9488]">{card.patientNumber}</div>
                    <div className="text-base font-bold text-slate-900">{card.fullName}</div>
                    <div>DOB: {card.dateOfBirth} ({card.age} yrs) · {card.gender}</div>
                    <div>Phone: {card.phone}</div>
                    {card.bloodGroup && <div>Blood Group: {card.bloodGroup}</div>}
                    <div className="text-slate-400 pt-1">Issued: {card.issueDate.slice(0, 10)}</div>
                  </div>
                  <div className="text-center shrink-0">
                    <img src={card.qrDataUrl} alt="Patient QR Verification" className="w-24 h-24 border border-slate-200 rounded-lg" />
                    <div className="text-[10px] text-slate-500 mt-1">Secure ID Token</div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {showEmergencyModal && emr && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleEmergencyAccess} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">Controlled Emergency Break-Glass Access</h3>
            <p className="text-xs text-slate-600">
              Emergency access to <strong>{emr.patient.first_name} {emr.patient.last_name}</strong> ({emr.patient.patient_number}) is time-limited to 30 minutes and permanently audited.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Clinical Justification (min 10 characters) *</label>
              <textarea
                required
                minLength={10}
                rows={3}
                value={emergencyReason}
                onChange={(e) => setEmergencyReason(e.target.value)}
                placeholder="State emergency clinical necessity..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowEmergencyModal(false)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-amber-700 text-white rounded-lg">
                Confirm Emergency Access
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
