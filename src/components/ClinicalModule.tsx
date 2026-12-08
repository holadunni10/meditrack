import { useEffect, useState, type FormEvent } from 'react';
import { FileCheck2, FileEdit, Pill, FlaskConical, Scan, BedDouble, Printer } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import type { AuthUser, FacilitySummary, PatientRecord } from '../types/meditrack';

interface ClinicalModuleProps {
  user: AuthUser;
  facility: FacilitySummary;
  selectedPatientId: string | null;
  onSelectPatient: (id: string | null) => void;
}

export function ClinicalModule({ user, facility, selectedPatientId, onSelectPatient }: ClinicalModuleProps) {
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [consultations, setConsultations] = useState<Array<Record<string, unknown>>>([]);
  const [templates, setTemplates] = useState<Array<{ id: string; name: string; chiefComplaintPrompt: string; physicalExamPrompt: string }>>([]);
  const [labTests, setLabTests] = useState<Array<Record<string, unknown>>>([]);
  const [admissions, setAdmissions] = useState<Array<Record<string, unknown>>>([]);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'consultations' | 'prescriptions' | 'orders' | 'admissions'>('consultations');

  // Consultation form
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState('General Outpatient Consultation');
  const [chiefComplaint, setChiefComplaint] = useState('');
  const [historyOfIllness, setHistoryOfIllness] = useState('');
  const [physicalExam, setPhysicalExam] = useState('');
  const [treatmentPlan, setTreatmentPlan] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [diagnosisDesc, setDiagnosisDesc] = useState('');
  const [diagnosisIcd, setDiagnosisIcd] = useState('');
  const [diagnosisType, setDiagnosisType] = useState('PROVISIONAL');

  // Amendment modal
  const [amendingNoteId, setAmendingNoteId] = useState<string | null>(null);
  const [amendReason, setAmendReason] = useState('');
  const [amendContent, setAmendContent] = useState('');

  // Prescription builder
  const [rxMedication, setRxMedication] = useState('');
  const [rxGeneric, setRxGeneric] = useState('');
  const [rxDosage, setRxDosage] = useState('');
  const [rxFrequency, setRxFrequency] = useState('');
  const [rxDuration, setRxDuration] = useState(5);
  const [rxQty, setRxQty] = useState(10);
  const [rxNotes, setRxNotes] = useState('');

  // Lab & Radiology order
  const [selectedTestIds, setSelectedTestIds] = useState<string[]>([]);
  const [labPriority, setLabPriority] = useState('ROUTINE');
  const [labNotes, setLabNotes] = useState('');
  const [radModality, setRadModality] = useState('X-Ray');
  const [radProcedure, setRadProcedure] = useState('');
  const [radIndication, setRadIndication] = useState('');

  // Admission & Discharge
  const [wardName, setWardName] = useState('');
  const [bedNumber, setBedNumber] = useState('');
  const [admReason, setAdmReason] = useState('');
  const [dischargingId, setDischargingId] = useState<string | null>(null);
  const [dischargeDx, setDischargeDx] = useState('');
  const [hospitalCourse, setHospitalCourse] = useState('');

  const canWriteConsult = user.permissions.includes('consultation:write');
  const canSignConsult = user.permissions.includes('consultation:sign');
  const canPrescribe = user.permissions.includes('prescription:write');
  const canOrderLab = user.permissions.includes('lab:order');
  const canOrderRad = user.permissions.includes('radiology:order');
  const canAdmit = user.permissions.includes('admission:manage');

  async function loadAll() {
    try {
      const [patRes, tplRes, testRes, admRes] = await Promise.all([
        apiRequest<{ patients: PatientRecord[] }>('/api/patients'),
        apiRequest<{ templates: Array<{ id: string; name: string; chiefComplaintPrompt: string; physicalExamPrompt: string }> }>('/api/clinical/templates'),
        apiRequest<{ tests: Array<Record<string, unknown>> }>('/api/lab/tests'),
        apiRequest<{ admissions: Array<Record<string, unknown>> }>('/api/clinical/admissions'),
      ]);
      setPatients(patRes.patients);
      setTemplates(tplRes.templates);
      setLabTests(testRes.tests);
      setAdmissions(admRes.admissions);

      const url = selectedPatientId
        ? `/api/clinical/consultations?patientId=${selectedPatientId}`
        : '/api/clinical/consultations';
      const conRes = await apiRequest<{ consultations: Array<Record<string, unknown>> }>(url);
      setConsultations(conRes.consultations);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load clinical records.' });
    }
  }

  useEffect(() => {
    loadAll();
  }, [facility.id, selectedPatientId]);

  async function saveConsultation(signImmediately: boolean) {
    if (!selectedPatientId) {
      setMessage({ type: 'error', text: 'Select a patient before documenting a consultation.' });
      return;
    }
    setMessage(null);
    try {
      if (editingNoteId) {
        await apiRequest(`/api/clinical/consultations/${editingNoteId}`, {
          method: 'PUT',
          body: { chiefComplaint, historyOfIllness, physicalExam, treatmentPlan, followUpDate: followUpDate || null },
        });
        if (signImmediately) {
          await apiRequest(`/api/clinical/consultations/${editingNoteId}/sign`, { method: 'POST' });
        }
        setMessage({ type: 'success', text: signImmediately ? 'Consultation signed and finalized.' : 'Draft updated.' });
      } else {
        await apiRequest('/api/clinical/consultations', {
          method: 'POST',
          body: {
            patientId: selectedPatientId,
            templateName,
            chiefComplaint,
            historyOfIllness,
            physicalExam,
            treatmentPlan,
            followUpDate: followUpDate || null,
            signImmediately,
            diagnoses: diagnosisDesc.trim()
              ? [{ icdCode: diagnosisIcd || null, description: diagnosisDesc, diagnosisType }]
              : [],
          },
        });
        setMessage({ type: 'success', text: signImmediately ? 'Consultation signed and locked.' : 'Consultation draft saved.' });
      }
      setEditingNoteId(null);
      setChiefComplaint('');
      setHistoryOfIllness('');
      setPhysicalExam('');
      setTreatmentPlan('');
      setFollowUpDate('');
      setDiagnosisDesc('');
      setDiagnosisIcd('');
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to save consultation.' });
    }
  }

  async function handleSignExisting(id: string) {
    try {
      await apiRequest(`/api/clinical/consultations/${id}/sign`, { method: 'POST' });
      setMessage({ type: 'success', text: 'Consultation signed and finalized.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to sign consultation.' });
    }
  }

  async function handleAmendSubmit(e: FormEvent) {
    e.preventDefault();
    if (!amendingNoteId) return;
    try {
      await apiRequest(`/api/clinical/consultations/${amendingNoteId}/amend`, {
        method: 'POST',
        body: { reason: amendReason, amendedContent: amendContent },
      });
      setAmendingNoteId(null);
      setAmendReason('');
      setAmendContent('');
      setMessage({ type: 'success', text: 'Formal amendment recorded with full audit trail.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to submit amendment.' });
    }
  }

  async function handlePrescribe(e: FormEvent) {
    e.preventDefault();
    if (!selectedPatientId) {
      setMessage({ type: 'error', text: 'Select a patient first.' });
      return;
    }
    try {
      await apiRequest('/api/clinical/prescriptions', {
        method: 'POST',
        body: {
          patientId: selectedPatientId,
          notes: rxNotes,
          items: [
            {
              medicationName: rxMedication,
              genericName: rxGeneric,
              dosage: rxDosage,
              frequency: rxFrequency,
              durationDays: rxDuration,
              quantityPrescribed: rxQty,
            },
          ],
        },
      });
      setRxMedication('');
      setRxGeneric('');
      setRxDosage('');
      setRxFrequency('');
      setRxNotes('');
      setMessage({ type: 'success', text: 'Prescription authorized and queued for pharmacy review.' });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to authorize prescription.' });
    }
  }

  async function handleOrderLabs(e: FormEvent) {
    e.preventDefault();
    if (!selectedPatientId || selectedTestIds.length === 0) {
      setMessage({ type: 'error', text: 'Select a patient and at least one laboratory test.' });
      return;
    }
    try {
      await apiRequest('/api/lab/orders', {
        method: 'POST',
        body: { patientId: selectedPatientId, testIds: selectedTestIds, priority: labPriority, clinicalNotes: labNotes },
      });
      setSelectedTestIds([]);
      setLabNotes('');
      setMessage({ type: 'success', text: 'Laboratory investigation request submitted.' });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to order lab tests.' });
    }
  }

  async function handleOrderRadiology(e: FormEvent) {
    e.preventDefault();
    if (!selectedPatientId) {
      setMessage({ type: 'error', text: 'Select a patient first.' });
      return;
    }
    try {
      await apiRequest('/api/diagnostics/orders', {
        method: 'POST',
        body: { patientId: selectedPatientId, modality: radModality, procedureName: radProcedure, clinicalIndication: radIndication },
      });
      setRadProcedure('');
      setRadIndication('');
      setMessage({ type: 'success', text: 'Diagnostic imaging request submitted.' });
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to request imaging.' });
    }
  }

  async function handleAdmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedPatientId) {
      setMessage({ type: 'error', text: 'Select a patient first.' });
      return;
    }
    try {
      await apiRequest('/api/clinical/admissions', {
        method: 'POST',
        body: { patientId: selectedPatientId, wardName, bedNumber, reason: admReason },
      });
      setWardName('');
      setBedNumber('');
      setAdmReason('');
      setMessage({ type: 'success', text: 'Patient admitted to inpatient ward.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to admit patient.' });
    }
  }

  async function handleDischargeSubmit(e: FormEvent) {
    e.preventDefault();
    if (!dischargingId) return;
    try {
      await apiRequest(`/api/clinical/admissions/${dischargingId}/discharge`, {
        method: 'POST',
        body: { dischargeDiagnosis: dischargeDx, hospitalCourse },
      });
      setDischargingId(null);
      setDischargeDx('');
      setHospitalCourse('');
      setMessage({ type: 'success', text: 'Patient discharged with signed summary.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to discharge patient.' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Doctor Consultation &amp; Clinical Workspace</h1>
          <p className="text-sm text-slate-500">Clinical documentation, signed notes, traceable amendments, prescriptions, and orders.</p>
        </div>
        <div className="w-full sm:w-80">
          <select
            value={selectedPatientId || ''}
            onChange={(e) => onSelectPatient(e.target.value || null)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
          >
            <option value="">All Facility Patients (Select Patient)...</option>
            {patients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.patient_number} — {p.first_name} {p.last_name}
              </option>
            ))}
          </select>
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

      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        {[
          { id: 'consultations', label: 'Consultations & Notes', icon: FileEdit },
          { id: 'prescriptions', label: 'Prescriptions', icon: Pill },
          { id: 'orders', label: 'Lab & Imaging Orders', icon: FlaskConical },
          { id: 'admissions', label: 'Admissions & Discharge', icon: BedDouble },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id as typeof activeSubTab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                activeSubTab === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeSubTab === 'consultations' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canWriteConsult && (
            <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 className="text-base font-semibold text-slate-900">
                  {editingNoteId ? 'Edit Draft Consultation' : 'New Consultation Note'}
                </h2>
                <select
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {templates.map((t) => (
                    <option key={t.id} value={t.name}>{t.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Presenting Complaint *</label>
                <input
                  value={chiefComplaint}
                  onChange={(e) => setChiefComplaint(e.target.value)}
                  placeholder="Primary symptom and duration..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">History of Presenting Illness</label>
                <textarea rows={2} value={historyOfIllness} onChange={(e) => setHistoryOfIllness(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Physical Examination Findings</label>
                <textarea rows={2} value={physicalExam} onChange={(e) => setPhysicalExam(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>

              {!editingNoteId && (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">Diagnosis</label>
                    <input value={diagnosisDesc} onChange={(e) => setDiagnosisDesc(e.target.value)} placeholder="Clinical diagnosis..." className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">ICD Code</label>
                    <input value={diagnosisIcd} onChange={(e) => setDiagnosisIcd(e.target.value)} placeholder="e.g. J06.9" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Certainty</label>
                    <select value={diagnosisType} onChange={(e) => setDiagnosisType(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="PROVISIONAL">Provisional</option>
                      <option value="FINAL">Final</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Treatment Plan</label>
                  <textarea rows={2} value={treatmentPlan} onChange={(e) => setTreatmentPlan(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Follow-up Date</label>
                  <input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => saveConsultation(false)}
                  className="px-4 py-2 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50"
                >
                  Save Draft
                </button>
                {canSignConsult && (
                  <button
                    type="button"
                    onClick={() => saveConsultation(true)}
                    className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg hover:bg-[#0c3d68] flex items-center gap-1.5"
                  >
                    <FileCheck2 className="w-4 h-4" />
                    Sign &amp; Finalize Note
                  </button>
                )}
              </div>
            </div>
          )}

          <div className={`${canWriteConsult ? 'lg:col-span-6' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl p-5 space-y-3`}>
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Consultation Records</h2>
            {consultations.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">No consultations recorded yet.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {consultations.map((c) => (
                  <div key={String(c.id)} className="py-3.5 space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-mono font-semibold text-[#0F4C81]">
                        {String(c.patient_number)} · {String(c.first_name)} {String(c.last_name)}
                      </span>
                      <span className="font-mono tabular-nums">{String(c.created_at).slice(0, 16)}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900">{String(c.chief_complaint)}</div>
                    {Boolean(c.treatment_plan) && <div className="text-xs text-slate-600">Plan: {String(c.treatment_plan)}</div>}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <span className={`text-xs font-semibold ${c.status === 'SIGNED' ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {c.status === 'SIGNED' ? `Signed by ${c.signer_name || 'Clinician'}` : 'Draft (Editable)'}
                      </span>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => downloadAuthenticatedFile(`/api/clinical/consultations/${c.id}/pdf`, `consultation_${c.patient_number}.pdf`)}
                          className="text-xs font-medium text-[#0F4C81] hover:underline flex items-center gap-1"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          PDF
                        </button>
                        {c.status === 'DRAFT' && canWriteConsult && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNoteId(String(c.id));
                                setChiefComplaint(String(c.chief_complaint));
                                setHistoryOfIllness(c.history_of_illness ? String(c.history_of_illness) : '');
                                setPhysicalExam(c.physical_exam ? String(c.physical_exam) : '');
                                setTreatmentPlan(c.treatment_plan ? String(c.treatment_plan) : '');
                              }}
                              className="text-xs font-medium text-slate-700 hover:underline"
                            >
                              Edit Draft
                            </button>
                            {canSignConsult && (
                              <button
                                type="button"
                                onClick={() => handleSignExisting(String(c.id))}
                                className="text-xs font-medium text-emerald-700 hover:underline"
                              >
                                Sign Now
                              </button>
                            )}
                          </>
                        )}
                        {c.status === 'SIGNED' && user.permissions.includes('emr:amend') && (
                          <button
                            type="button"
                            onClick={() => setAmendingNoteId(String(c.id))}
                            className="text-xs font-medium text-amber-700 hover:underline"
                          >
                            Submit Amendment
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeSubTab === 'prescriptions' && (
        <form onSubmit={handlePrescribe} className="bg-white border border-slate-200 rounded-xl p-6 max-w-3xl space-y-4">
          <h2 className="text-base font-semibold text-slate-900">Authorize Patient Prescription</h2>
          {!canPrescribe ? (
            <div className="text-sm text-slate-500">Only authorized prescribers can issue prescriptions.</div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Medication Name (Brand) *</label>
                  <input required value={rxMedication} onChange={(e) => setRxMedication(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Generic Name</label>
                  <input value={rxGeneric} onChange={(e) => setRxGeneric(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Dosage *</label>
                  <input required value={rxDosage} onChange={(e) => setRxDosage(e.target.value)} placeholder="500 mg" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Frequency *</label>
                  <input required value={rxFrequency} onChange={(e) => setRxFrequency(e.target.value)} placeholder="BD (Twice daily)" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Duration (Days)</label>
                  <input type="number" min={1} value={rxDuration} onChange={(e) => setRxDuration(Number(e.target.value))} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Quantity *</label>
                  <input type="number" min={1} value={rxQty} onChange={(e) => setRxQty(Number(e.target.value))} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Clinical Notes</label>
                <input value={rxNotes} onChange={(e) => setRxNotes(e.target.value)} placeholder="Take after meals..." className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" className="px-5 py-2 text-sm font-medium bg-[#0F4C81] text-white rounded-lg">
                Authorize Prescription
              </button>
            </>
          )}
        </form>
      )}

      {activeSubTab === 'orders' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleOrderLabs} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-[#0D9488]" />
              Request Laboratory Investigations
            </h2>
            {!canOrderLab ? (
              <div className="text-sm text-slate-500">Lab ordering requires clinician permissions.</div>
            ) : (
              <>
                <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {labTests.map((t) => {
                    const id = String(t.id);
                    const checked = selectedTestIds.includes(id);
                    return (
                      <label key={id} className="flex items-center justify-between px-3 py-2 text-xs cursor-pointer hover:bg-slate-50">
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedTestIds((prev) => (e.target.checked ? [...prev, id] : prev.filter((x) => x !== id)));
                            }}
                          />
                          <span className="font-medium text-slate-800">{String(t.name)}</span>
                          <span className="text-slate-500">({String(t.category)})</span>
                        </span>
                        <span className="font-mono text-slate-600 tabular-nums">{facility.currencyCode} {Number(t.price).toFixed(0)}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                    <select value={labPriority} onChange={(e) => setLabPriority(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="ROUTINE">Routine</option>
                      <option value="URGENT">Urgent / STAT</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Clinical Notes</label>
                    <input value={labNotes} onChange={(e) => setLabNotes(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                </div>
                <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0D9488] text-white rounded-lg">
                  Submit Laboratory Request
                </button>
              </>
            )}
          </form>

          <form onSubmit={handleOrderRadiology} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Scan className="w-4 h-4 text-[#0F4C81]" />
              Request Diagnostic / Radiology Investigation
            </h2>
            {!canOrderRad ? (
              <div className="text-sm text-slate-500">Diagnostic ordering requires clinician permissions.</div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Modality</label>
                    <select value={radModality} onChange={(e) => setRadModality(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                      <option value="X-Ray">X-Ray</option>
                      <option value="Ultrasound">Ultrasound</option>
                      <option value="ECG">12-Lead ECG</option>
                      <option value="CT Scan">CT Scan</option>
                      <option value="MRI">MRI</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Procedure Name *</label>
                    <input required value={radProcedure} onChange={(e) => setRadProcedure(e.target.value)} placeholder="e.g. Chest PA View" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Clinical Indication</label>
                  <textarea rows={3} value={radIndication} onChange={(e) => setRadIndication(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
                  Submit Diagnostic Request
                </button>
              </>
            )}
          </form>
        </div>
      )}

      {activeSubTab === 'admissions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canAdmit && (
            <form onSubmit={handleAdmit} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">Admit Selected Patient</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Ward Name *</label>
                  <input required value={wardName} onChange={(e) => setWardName(e.target.value)} placeholder="Medical Ward A" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Bed Number *</label>
                  <input required value={bedNumber} onChange={(e) => setBedNumber(e.target.value)} placeholder="B-04" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admission Reason *</label>
                <textarea required rows={3} value={admReason} onChange={(e) => setAdmReason(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
                Confirm Inpatient Admission
              </button>
            </form>
          )}

          <div className={`${canAdmit ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl p-5 space-y-3`}>
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Inpatient Admissions</h2>
            {admissions.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">No admissions recorded.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {admissions.map((a) => (
                  <div key={String(a.id)} className="py-3 flex items-center justify-between gap-4 text-sm">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {String(a.first_name)} {String(a.last_name)} ({String(a.patient_number)})
                      </div>
                      <div className="text-xs text-slate-500">
                        {String(a.ward_name)} · Bed {String(a.bed_number)} · {String(a.reason)}
                      </div>
                      {Boolean(a.discharge_diagnosis) && (
                        <div className="text-xs text-emerald-700 mt-0.5">Discharged: {String(a.discharge_diagnosis)}</div>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="text-xs font-semibold text-slate-700">{String(a.status)}</div>
                      {a.status === 'ADMITTED' && canSignConsult && (
                        <button
                          type="button"
                          onClick={() => setDischargingId(String(a.id))}
                          className="mt-1 text-xs font-medium text-[#0F4C81] hover:underline"
                        >
                          Discharge Summary
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {amendingNoteId && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleAmendSubmit} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">Amend Signed Consultation Note</h3>
            <p className="text-xs text-slate-500">Original signed content remains permanently preserved; this creates an immutable addendum.</p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason for Amendment *</label>
              <input required minLength={5} value={amendReason} onChange={(e) => setAmendReason(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Addendum Content *</label>
              <textarea required rows={3} value={amendContent} onChange={(e) => setAmendContent(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAmendingNoteId(null)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">Record Amendment</button>
            </div>
          </form>
        </div>
      )}

      {dischargingId && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleDischargeSubmit} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-slate-900">Sign Discharge Summary</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Final Discharge Diagnosis *</label>
              <input required value={dischargeDx} onChange={(e) => setDischargeDx(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Hospital Course &amp; Follow-up *</label>
              <textarea required rows={3} value={hospitalCourse} onChange={(e) => setHospitalCourse(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDischargingId(null)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0D9488] text-white rounded-lg">Sign &amp; Discharge</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
