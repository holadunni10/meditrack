import { useEffect, useState, type FormEvent } from 'react';
import { Activity, AlertTriangle, Syringe } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest } from '../lib/api';
import type { AuthUser, FacilitySummary, PatientRecord } from '../types/meditrack';

interface NursingModuleProps {
  user: AuthUser;
  facility: FacilitySummary;
  selectedPatientId: string | null;
  onSelectPatient: (id: string | null) => void;
}

export function NursingModule({ user, facility, selectedPatientId, onSelectPatient }: NursingModuleProps) {
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [vitals, setVitals] = useState<Array<Record<string, unknown>>>([]);
  const [marRecords, setMarRecords] = useState<Array<Record<string, unknown>>>([]);
  const [message, setMessage] = useState<{ type: 'success' | 'error' | 'alert'; text: string } | null>(null);

  // Vitals form
  const [systolicBp, setSystolicBp] = useState('');
  const [diastolicBp, setDiastolicBp] = useState('');
  const [pulseRate, setPulseRate] = useState('');
  const [temperatureC, setTemperatureC] = useState('');
  const [respiratoryRate, setRespiratoryRate] = useState('');
  const [oxygenSaturation, setOxygenSaturation] = useState('');
  const [heightCm, setHeightCm] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [bloodGlucoseMmol, setBloodGlucoseMmol] = useState('');
  const [sourceClassification, setSourceClassification] = useState('MANUALLY_MEASURED');
  const [nursingNotes, setNursingNotes] = useState('');

  // MAR form
  const [marMedication, setMarMedication] = useState('');
  const [marDose, setMarDose] = useState('');
  const [marRoute, setMarRoute] = useState('Oral');
  const [marNotes, setMarNotes] = useState('');

  const canWriteVitals = user.permissions.includes('vitals:write');
  const canWriteMar = user.permissions.includes('mar:write');

  async function loadData() {
    try {
      const [patRes, vitRes, marRes] = await Promise.all([
        apiRequest<{ patients: PatientRecord[] }>('/api/patients'),
        apiRequest<{ vitals: Array<Record<string, unknown>> }>(
          selectedPatientId ? `/api/clinical/vitals?patientId=${selectedPatientId}` : '/api/clinical/vitals'
        ),
        apiRequest<{ administrations: Array<Record<string, unknown>> }>(
          selectedPatientId ? `/api/clinical/medication-administrations?patientId=${selectedPatientId}` : '/api/clinical/medication-administrations'
        ),
      ]);
      setPatients(patRes.patients);
      setVitals(vitRes.vitals);
      setMarRecords(marRes.administrations);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load monitoring records.' });
    }
  }

  useEffect(() => {
    loadData();
  }, [facility.id, selectedPatientId]);

  const computedBmi =
    Number(heightCm) > 0 && Number(weightKg) > 0
      ? (Number(weightKg) / Math.pow(Number(heightCm) / 100, 2)).toFixed(1)
      : '-';

  async function handleRecordVitals(e: FormEvent) {
    e.preventDefault();
    if (!selectedPatientId) {
      setMessage({ type: 'error', text: 'Select a patient first.' });
      return;
    }
    try {
      const res = await apiRequest<{ alertFlagged: boolean; alertSummary: string | null }>('/api/clinical/vitals', {
        method: 'POST',
        body: {
          patientId: selectedPatientId,
          systolicBp: systolicBp || null,
          diastolicBp: diastolicBp || null,
          pulseRate: pulseRate || null,
          temperatureC: temperatureC || null,
          respiratoryRate: respiratoryRate || null,
          oxygenSaturation: oxygenSaturation || null,
          heightCm: heightCm || null,
          weightKg: weightKg || null,
          bloodGlucoseMmol: bloodGlucoseMmol || null,
          sourceClassification,
          nursingNotes,
        },
      });
      setSystolicBp('');
      setDiastolicBp('');
      setPulseRate('');
      setTemperatureC('');
      setRespiratoryRate('');
      setOxygenSaturation('');
      setBloodGlucoseMmol('');
      setNursingNotes('');
      if (res.alertFlagged && res.alertSummary) {
        setMessage({ type: 'alert', text: res.alertSummary });
      } else {
        setMessage({ type: 'success', text: 'Vital signs recorded.' });
      }
      await loadData();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to record vital signs.' });
    }
  }

  async function handleRecordMar(e: FormEvent) {
    e.preventDefault();
    if (!selectedPatientId) {
      setMessage({ type: 'error', text: 'Select a patient first.' });
      return;
    }
    try {
      await apiRequest('/api/clinical/medication-administrations', {
        method: 'POST',
        body: {
          patientId: selectedPatientId,
          medicationName: marMedication,
          doseGiven: marDose,
          route: marRoute,
          notes: marNotes,
        },
      });
      setMarMedication('');
      setMarDose('');
      setMarNotes('');
      setMessage({ type: 'success', text: 'Medication administration documented.' });
      await loadData();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to document administration.' });
    }
  }

  const chartData = [...vitals]
    .reverse()
    .map((v) => ({
      time: String(v.recorded_at).slice(5, 16),
      systolic: v.systolic_bp ? Number(v.systolic_bp) : null,
      diastolic: v.diastolic_bp ? Number(v.diastolic_bp) : null,
      pulse: v.pulse_rate ? Number(v.pulse_rate) : null,
      spo2: v.oxygen_saturation ? Number(v.oxygen_saturation) : null,
    }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Nursing &amp; Patient Monitoring</h1>
          <p className="text-sm text-slate-500">Vital signs, configurable clinical review thresholds, monitoring trends, and medication administration.</p>
        </div>
        <select
          value={selectedPatientId || ''}
          onChange={(e) => onSelectPatient(e.target.value || null)}
          className="w-full sm:w-80 px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="">All Facility Patients (Select Patient)...</option>
          {patients.map((p) => (
            <option key={p.id} value={p.id}>
              {p.patient_number} — {p.first_name} {p.last_name}
            </option>
          ))}
        </select>
      </div>

      {message && (
        <div
          className={`p-3 rounded-lg border text-sm flex items-center gap-2 ${
            message.type === 'alert'
              ? 'bg-amber-50 border-amber-300 text-amber-900 font-medium'
              : message.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {message.type === 'alert' && <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{message.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {canWriteVitals && (
          <form onSubmit={handleRecordVitals} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#0D9488]" />
                Record Vital Signs
              </h2>
              <span className="text-xs font-mono text-slate-500">BMI: {computedBmi}</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Systolic BP</label>
                <input type="number" value={systolicBp} onChange={(e) => setSystolicBp(e.target.value)} placeholder="mmHg" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Diastolic BP</label>
                <input type="number" value={diastolicBp} onChange={(e) => setDiastolicBp(e.target.value)} placeholder="mmHg" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Pulse Rate</label>
                <input type="number" value={pulseRate} onChange={(e) => setPulseRate(e.target.value)} placeholder="bpm" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Temp (°C)</label>
                <input type="number" step="0.1" value={temperatureC} onChange={(e) => setTemperatureC(e.target.value)} placeholder="36.8" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Resp. Rate</label>
                <input type="number" value={respiratoryRate} onChange={(e) => setRespiratoryRate(e.target.value)} placeholder="/min" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">SpO2 (%)</label>
                <input type="number" value={oxygenSaturation} onChange={(e) => setOxygenSaturation(e.target.value)} placeholder="98" className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Height (cm)</label>
                <input type="number" step="0.1" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Weight (kg)</label>
                <input type="number" step="0.1" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Glucose (mmol/L)</label>
                <input type="number" step="0.1" value={bloodGlucoseMmol} onChange={(e) => setBloodGlucoseMmol(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Observation Source Classification</label>
              <select value={sourceClassification} onChange={(e) => setSourceClassification(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                <option value="MANUALLY_MEASURED">Manually Measured at Facility</option>
                <option value="PATIENT_REPORTED">Patient-Reported Home Reading</option>
                <option value="CLINICIAN_VERIFIED">Clinician-Verified Measurement</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nursing Observations &amp; Progress Notes</label>
              <textarea rows={2} value={nursingNotes} onChange={(e) => setNursingNotes(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>

            <button type="submit" className="w-full py-2 px-4 text-sm font-medium bg-[#0D9488] hover:bg-[#0b7a6f] text-white rounded-lg">
              Save Vital Signs
            </button>
          </form>
        )}

        <div className={`${canWriteVitals ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl p-5 space-y-4`}>
          <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Vital Signs Trend Chart</h2>
          {chartData.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">Record vital signs to visualize hemodynamic and oxygenation trends.</div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="systolic" stroke="#0F4C81" name="Systolic BP" strokeWidth={2} />
                  <Line type="monotone" dataKey="diastolic" stroke="#64748B" name="Diastolic BP" strokeWidth={1.5} />
                  <Line type="monotone" dataKey="pulse" stroke="#0D9488" name="Pulse" strokeWidth={2} />
                  <Line type="monotone" dataKey="spo2" stroke="#16A34A" name="SpO2 %" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="overflow-x-auto pt-2">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2">Time</th>
                  <th className="py-2 px-2">Patient</th>
                  <th className="py-2 px-2">BP</th>
                  <th className="py-2 px-2">Pulse</th>
                  <th className="py-2 px-2">Temp</th>
                  <th className="py-2 px-2">SpO2</th>
                  <th className="py-2 px-2">Source</th>
                  <th className="py-2 px-2">Alert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                {vitals.slice(0, 12).map((v) => (
                  <tr key={String(v.id)}>
                    <td className="py-2 px-2 text-slate-500">{String(v.recorded_at).slice(5, 16)}</td>
                    <td className="py-2 px-2 font-sans text-slate-900">{String(v.patient_number)}</td>
                    <td className="py-2 px-2">{String(v.systolic_bp ?? '-')}/{String(v.diastolic_bp ?? '-')}</td>
                    <td className="py-2 px-2">{String(v.pulse_rate ?? '-')}</td>
                    <td className="py-2 px-2">{String(v.temperature_c ?? '-')}°C</td>
                    <td className="py-2 px-2">{String(v.oxygen_saturation ?? '-')}%</td>
                    <td className="py-2 px-2 font-sans text-slate-600">{String(v.source_classification).replace(/_/g, ' ')}</td>
                    <td className="py-2 px-2 font-sans">
                      {v.alert_flagged ? (
                        <span className="text-amber-800 font-semibold">{String(v.alert_summary)}</span>
                      ) : (
                        <span className="text-slate-400">Nominal</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {canWriteMar && (
          <form onSubmit={handleRecordMar} className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Syringe className="w-4 h-4 text-[#0F4C81]" />
              Document Medication Administration
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Medication *</label>
                <input required value={marMedication} onChange={(e) => setMarMedication(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Dose Given *</label>
                <input required value={marDose} onChange={(e) => setMarDose(e.target.value)} placeholder="500 mg" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Route</label>
                <select value={marRoute} onChange={(e) => setMarRoute(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="Oral">Oral</option>
                  <option value="IV">Intravenous (IV)</option>
                  <option value="IM">Intramuscular (IM)</option>
                  <option value="SC">Subcutaneous (SC)</option>
                  <option value="Topical">Topical</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Administration Notes</label>
                <input value={marNotes} onChange={(e) => setMarNotes(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
            </div>
            <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
              Record Administration
            </button>
          </form>
        )}

        <div className={`${canWriteMar ? 'lg:col-span-7' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl p-5 space-y-3`}>
          <h2 className="text-base font-semibold text-slate-900 pb-2 border-b border-slate-100">Medication Administration History</h2>
          {marRecords.length === 0 ? (
            <div className="py-6 text-center text-sm text-slate-500">No medication administrations logged yet.</div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {marRecords.slice(0, 10).map((m) => (
                <div key={String(m.id)} className="py-2.5 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {String(m.medication_name)} — {String(m.dose_given)} ({String(m.route)})
                    </div>
                    <div className="text-slate-500">
                      {String(m.patient_number)} · Administered by {String(m.nurse_name || 'Nurse')}
                    </div>
                  </div>
                  <div className="font-mono text-slate-500 tabular-nums">{String(m.administered_at).slice(0, 16)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
