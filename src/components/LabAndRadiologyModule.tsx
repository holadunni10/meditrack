import { useEffect, useState, type FormEvent } from 'react';
import { FlaskConical, Printer, CheckCircle2, Scan, SlidersHorizontal, TestTube } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import type { AuthUser, FacilitySummary } from '../types/meditrack';

interface LabAndRadiologyModuleProps {
  user: AuthUser;
  facility: FacilitySummary;
}

export function LabAndRadiologyModule({ user, facility }: LabAndRadiologyModuleProps) {
  const [tab, setTab] = useState<'lab-queue' | 'lab-catalog' | 'radiology'>('lab-queue');
  const [labOrders, setLabOrders] = useState<Array<Record<string, unknown>>>([]);
  const [labTests, setLabTests] = useState<Array<Record<string, unknown>>>([]);
  const [diagOrders, setDiagOrders] = useState<Array<Record<string, unknown>>>([]);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Sample & result entry modals
  const [sampleOrderId, setSampleOrderId] = useState<string | null>(null);
  const [specimenType, setSpecimenType] = useState('Whole Blood / EDTA');
  const [labelPreview, setLabelPreview] = useState<Record<string, unknown> | null>(null);

  const [resultEntry, setResultEntry] = useState<{ orderItemId: string; testName: string; samples: Array<Record<string, unknown>> } | null>(null);
  const [selectedSampleId, setSelectedSampleId] = useState('');
  const [resultValue, setResultValue] = useState('');
  const [manualFlag, setManualFlag] = useState('NORMAL');
  const [resultComments, setResultComments] = useState('');

  // Test catalog / reference range approval
  const [newTestCode, setNewTestCode] = useState('');
  const [newTestName, setNewTestName] = useState('');
  const [newTestCategory, setNewTestCategory] = useState('Haematology');
  const [newTestUnit, setNewTestUnit] = useState('');
  const [newTestPrice, setNewTestPrice] = useState(0);

  const [editingRangeTest, setEditingRangeTest] = useState<Record<string, unknown> | null>(null);
  const [rangeText, setRangeText] = useState('');
  const [rangeMin, setRangeMin] = useState('');
  const [rangeMax, setRangeMax] = useState('');
  const [rangeUnit, setRangeUnit] = useState('');

  // Radiology reporting modal
  const [reportingOrder, setReportingOrder] = useState<Record<string, unknown> | null>(null);
  const [radFindings, setRadFindings] = useState('');
  const [radImpression, setRadImpression] = useState('');
  const [radAttachment, setRadAttachment] = useState('');

  const canSample = user.permissions.includes('lab:sample');
  const canEnterResult = user.permissions.includes('lab:enter_result');
  const canVerifyLab = user.permissions.includes('lab:verify_release');
  const canConfigureLab = user.permissions.includes('lab:configure');
  const canReportRad = user.permissions.includes('radiology:report');
  const canVerifyRad = user.permissions.includes('radiology:verify');

  async function loadAll() {
    try {
      const [testsRes, ordersRes, diagRes] = await Promise.all([
        apiRequest<{ tests: Array<Record<string, unknown>> }>('/api/lab/tests'),
        apiRequest<{ orders: Array<Record<string, unknown>> }>('/api/lab/orders').catch(() => ({ orders: [] })),
        apiRequest<{ orders: Array<Record<string, unknown>> }>('/api/diagnostics/orders').catch(() => ({ orders: [] })),
      ]);
      setLabTests(testsRes.tests);
      setLabOrders(ordersRes.orders);
      setDiagOrders(diagRes.orders);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load laboratory data.' });
    }
  }

  useEffect(() => {
    loadAll();
  }, [facility.id]);

  async function handleCollectSample(e: FormEvent) {
    e.preventDefault();
    if (!sampleOrderId) return;
    try {
      const res = await apiRequest<{ sampleId: string; accessionNumber: string }>(`/api/lab/orders/${sampleOrderId}/sample`, {
        method: 'POST',
        body: { specimenType },
      });
      setSampleOrderId(null);
      setMessage({ type: 'success', text: `Specimen registered with accession ${res.accessionNumber}.` });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Sample registration failed.' });
    }
  }

  async function openLabel(sampleId: string) {
    try {
      const res = await apiRequest<{ label: Record<string, unknown> }>(`/api/lab/samples/${sampleId}/label`);
      setLabelPreview(res.label);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to generate label.' });
    }
  }

  async function handleEnterResult(e: FormEvent) {
    e.preventDefault();
    if (!resultEntry) return;
    try {
      const res = await apiRequest<{ abnormalFlag: string }>('/api/lab/results', {
        method: 'POST',
        body: {
          labOrderItemId: resultEntry.orderItemId,
          labSampleId: selectedSampleId,
          resultValue,
          abnormalFlag: manualFlag,
          comments: resultComments,
        },
      });
      setResultEntry(null);
      setResultValue('');
      setResultComments('');
      setMessage({ type: 'success', text: `Result recorded (${res.abnormalFlag}) and queued for supervisor verification.` });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to save result.' });
    }
  }

  async function handleVerifyResult(resultId: string, action: 'APPROVED' | 'REJECTED') {
    try {
      await apiRequest(`/api/lab/results/${resultId}/verify`, {
        method: 'POST',
        body: { action },
      });
      setMessage({ type: 'success', text: action === 'APPROVED' ? 'Laboratory result verified and released.' : 'Result returned for re-entry.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Verification failed.' });
    }
  }

  async function handleCreateLabTest(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/lab/tests', {
        method: 'POST',
        body: {
          code: newTestCode,
          name: newTestName,
          category: newTestCategory,
          unit: newTestUnit,
          price: newTestPrice,
        },
      });
      setNewTestCode('');
      setNewTestName('');
      setNewTestUnit('');
      setNewTestPrice(0);
      setMessage({ type: 'success', text: 'Laboratory test added. Configure and approve its reference range before clinical flagging.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to add lab test.' });
    }
  }

  async function handleApproveRange(e: FormEvent) {
    e.preventDefault();
    if (!editingRangeTest) return;
    try {
      await apiRequest(`/api/lab/tests/${editingRangeTest.id}/reference-range`, {
        method: 'PUT',
        body: {
          unit: rangeUnit,
          referenceRangeText: rangeText,
          referenceMin: rangeMin !== '' ? Number(rangeMin) : undefined,
          referenceMax: rangeMax !== '' ? Number(rangeMax) : undefined,
        },
      });
      setEditingRangeTest(null);
      setMessage({ type: 'success', text: 'Reference range configured and approved.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to approve reference range.' });
    }
  }

  async function handleSubmitRadReport(e: FormEvent) {
    e.preventDefault();
    if (!reportingOrder) return;
    try {
      await apiRequest(`/api/diagnostics/orders/${reportingOrder.id}/report`, {
        method: 'POST',
        body: { findings: radFindings, impression: radImpression, attachmentName: radAttachment || null },
      });
      setReportingOrder(null);
      setRadFindings('');
      setRadImpression('');
      setRadAttachment('');
      setMessage({ type: 'success', text: 'Diagnostic report saved and awaiting radiologist verification.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to save report.' });
    }
  }

  async function handleVerifyRadReport(reportId: string) {
    try {
      await apiRequest(`/api/diagnostics/reports/${reportId}/verify`, { method: 'POST' });
      setMessage({ type: 'success', text: 'Diagnostic report verified and released to clinicians.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Verification failed.' });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Laboratory &amp; Diagnostic Imaging</h1>
        <p className="text-sm text-slate-500">Specimen accessioning, configurable reference ranges, dual-stage result release, and radiology reporting.</p>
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
          { id: 'lab-queue', label: 'Lab Orders & Verification', icon: FlaskConical },
          { id: 'lab-catalog', label: 'Test Catalog & Reference Ranges', icon: SlidersHorizontal },
          { id: 'radiology', label: 'Radiology & Diagnostics', icon: Scan },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'lab-queue' && (
        <div className="space-y-4">
          {labOrders.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              No pending or completed laboratory orders in this facility.
            </div>
          ) : (
            labOrders.map((order) => {
              const items = (order.items || []) as Array<Record<string, unknown>>;
              const samples = (order.samples || []) as Array<Record<string, unknown>>;
              return (
                <div key={String(order.id)} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
                    <div>
                      <div className="flex items-center gap-3">
                        <span className="font-semibold text-slate-900">
                          {String(order.first_name)} {String(order.last_name)}
                        </span>
                        <span className="font-mono text-xs text-[#0F4C81] font-semibold">{String(order.patient_number)}</span>
                        <span className="text-xs font-medium text-slate-600">{String(order.priority)} · {String(order.status).replace(/_/g, ' ')}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        Ordered by {String(order.ordered_by_name || 'Doctor')} · {String(order.created_at).slice(0, 16)}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {canSample && (
                        <button
                          type="button"
                          onClick={() => setSampleOrderId(String(order.id))}
                          className="px-3 py-1.5 text-xs font-medium bg-[#0D9488] text-white rounded-lg flex items-center gap-1.5"
                        >
                          <TestTube className="w-3.5 h-3.5" />
                          Collect Specimen
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => downloadAuthenticatedFile(`/api/lab/orders/${order.id}/report.pdf`, `lab_report_${order.patient_number}.pdf`)}
                        className="px-3 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-lg flex items-center gap-1.5"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Lab Report PDF
                      </button>
                    </div>
                  </div>

                  {samples.length > 0 && (
                    <div className="flex flex-wrap gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
                      {samples.map((s) => (
                        <div key={String(s.id)} className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-[#0F4C81]">{String(s.accession_number)}</span>
                          <span className="text-slate-600">({String(s.specimen_type)})</span>
                          <button
                            type="button"
                            onClick={() => openLabel(String(s.id))}
                            className="text-[#0D9488] font-medium hover:underline"
                          >
                            Print Label
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-2 px-2">Test</th>
                          <th className="py-2 px-2">Category</th>
                          <th className="py-2 px-2">Reference Range</th>
                          <th className="py-2 px-2">Result</th>
                          <th className="py-2 px-2">Flag</th>
                          <th className="py-2 px-2">Status</th>
                          <th className="py-2 px-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {items.map((it) => (
                          <tr key={String(it.id)}>
                            <td className="py-2.5 px-2 font-medium text-slate-900">{String(it.test_name)}</td>
                            <td className="py-2.5 px-2 text-slate-600">{String(it.category)}</td>
                            <td className="py-2.5 px-2 font-mono text-slate-600">
                              {it.is_range_configured ? `${it.reference_range_text} ${it.unit || ''}` : 'Not yet configured'}
                            </td>
                            <td className="py-2.5 px-2 font-mono font-semibold text-slate-900">
                              {it.result_value ? `${it.result_value} ${it.unit || ''}` : '—'}
                            </td>
                            <td className="py-2.5 px-2">
                              {it.abnormal_flag ? (
                                <span
                                  className={`font-semibold ${
                                    it.abnormal_flag === 'HIGH' || it.abnormal_flag === 'LOW' || it.abnormal_flag === 'CRITICAL'
                                      ? 'text-red-700'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {String(it.abnormal_flag)}
                                </span>
                              ) : (
                                '—'
                              )}
                            </td>
                            <td className="py-2.5 px-2 text-slate-600">{String(it.result_status || it.status)}</td>
                            <td className="py-2.5 px-2 text-right space-x-2 whitespace-nowrap">
                              {canEnterResult && samples.length > 0 && it.result_status !== 'RELEASED' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResultEntry({ orderItemId: String(it.id), testName: String(it.test_name), samples });
                                    setSelectedSampleId(String(samples[0].id));
                                  }}
                                  className="text-[#0F4C81] font-medium hover:underline"
                                >
                                  {it.result_id ? 'Update Result' : 'Enter Result'}
                                </button>
                              )}
                              {canVerifyLab && Boolean(it.result_id) && it.result_status === 'ENTERED' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => handleVerifyResult(String(it.result_id), 'APPROVED')}
                                    className="text-emerald-700 font-semibold hover:underline"
                                  >
                                    Verify &amp; Release
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleVerifyResult(String(it.result_id), 'REJECTED')}
                                    className="text-red-700 font-medium hover:underline"
                                  >
                                    Reject
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {tab === 'lab-catalog' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canConfigureLab && (
            <form onSubmit={handleCreateLabTest} className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit">
              <h2 className="text-base font-semibold text-slate-900">Register Laboratory Test</h2>
              <p className="text-xs text-slate-500">Reference intervals require explicit approval by a Laboratory Supervisor.</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Code *</label>
                  <input required value={newTestCode} onChange={(e) => setNewTestCode(e.target.value)} placeholder="LAB-ESR" className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
                  <select value={newTestCategory} onChange={(e) => setNewTestCategory(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                    {['Haematology', 'Chemical Pathology', 'Microbiology', 'Serology', 'Parasitology', 'Immunology', 'Urinalysis', 'Histopathology'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Test Name *</label>
                <input required value={newTestName} onChange={(e) => setNewTestName(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                  <input value={newTestUnit} onChange={(e) => setNewTestUnit(e.target.value)} placeholder="mm/hr" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Fee ({facility.currencyCode})</label>
                  <input type="number" min={0} value={newTestPrice} onChange={(e) => setNewTestPrice(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                </div>
              </div>
              <button type="submit" className="w-full py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
                Add Lab Test
              </button>
            </form>
          )}

          <div className={`${canConfigureLab ? 'lg:col-span-8' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl p-5 overflow-x-auto`}>
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Configured Laboratory Tests &amp; Reference Intervals</h2>
            <table className="w-full text-left border-collapse text-xs mt-2">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2">Code</th>
                  <th className="py-2 px-2">Test Name</th>
                  <th className="py-2 px-2">Category</th>
                  <th className="py-2 px-2">Approved Reference Range</th>
                  <th className="py-2 px-2">Fee</th>
                  {canConfigureLab && <th className="py-2 px-2 text-right">Configure</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {labTests.map((t) => (
                  <tr key={String(t.id)}>
                    <td className="py-2 px-2 font-mono text-[#0F4C81]">{String(t.code)}</td>
                    <td className="py-2 px-2 font-medium text-slate-900">{String(t.name)}</td>
                    <td className="py-2 px-2 text-slate-600">{String(t.category)}</td>
                    <td className="py-2 px-2 font-mono">
                      {t.is_range_configured ? (
                        <span className="text-emerald-800">{String(t.reference_range_text)} ({String(t.unit || '')})</span>
                      ) : (
                        <span className="text-amber-700 font-sans">Awaiting Lab Supervisor Approval</span>
                      )}
                    </td>
                    <td className="py-2 px-2 font-mono tabular-nums">{facility.currencyCode} {Number(t.price).toFixed(2)}</td>
                    {canConfigureLab && (
                      <td className="py-2 px-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingRangeTest(t);
                            setRangeUnit(t.unit ? String(t.unit) : '');
                            setRangeText(t.reference_range_text ? String(t.reference_range_text) : '');
                            setRangeMin(t.reference_min !== null && t.reference_min !== undefined ? String(t.reference_min) : '');
                            setRangeMax(t.reference_max !== null && t.reference_max !== undefined ? String(t.reference_max) : '');
                          }}
                          className="text-[#0D9488] font-medium hover:underline"
                        >
                          Approve Range
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'radiology' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Diagnostic &amp; Radiology Investigations</h2>
          {diagOrders.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">No diagnostic imaging orders recorded yet.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {diagOrders.map((d) => (
                <div key={String(d.id)} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {String(d.modality)}: {String(d.procedure_name)} — {String(d.first_name)} {String(d.last_name)} ({String(d.patient_number)})
                    </div>
                    <div className="text-xs text-slate-500">
                      Status: {String(d.status)} · Ordered by {String(d.ordered_by_name || 'Doctor')} · {String(d.created_at).slice(0, 16)}
                    </div>
                    {Boolean(d.impression) && (
                      <div className="mt-1 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded p-2">
                        <strong>Findings:</strong> {String(d.findings)} · <strong>Impression:</strong> {String(d.impression)}
                        {d.verified_by_name ? ` (Verified by ${String(d.verified_by_name)})` : ''}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {canReportRad && d.report_status !== 'VERIFIED' && (
                      <button
                        type="button"
                        onClick={() => {
                          setReportingOrder(d);
                          setRadFindings(d.findings ? String(d.findings) : '');
                          setRadImpression(d.impression ? String(d.impression) : '');
                          setRadAttachment(d.attachment_name ? String(d.attachment_name) : '');
                        }}
                        className="px-3 py-1.5 text-xs font-medium bg-[#0F4C81] text-white rounded-lg"
                      >
                        {d.report_id ? 'Edit Report' : 'Enter Findings'}
                      </button>
                    )}
                    {canVerifyRad && Boolean(d.report_id) && d.report_status === 'DRAFT' && (
                      <button
                        type="button"
                        onClick={() => handleVerifyRadReport(String(d.report_id))}
                        className="px-3 py-1.5 text-xs font-medium bg-[#0D9488] text-white rounded-lg flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Verify Report
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Sample Collection Modal */}
      {sampleOrderId && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleCollectSample} className="bg-white rounded-xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Register Collected Specimen</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Specimen Type</label>
              <input required value={specimenType} onChange={(e) => setSpecimenType(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setSampleOrderId(null)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0D9488] text-white rounded-lg">Generate Accession</button>
            </div>
          </form>
        </div>
      )}

      {/* Printable Sample Label Modal */}
      {labelPreview && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl border border-slate-200 max-w-sm w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Specimen Accession Label</h3>
            <div className="border border-slate-300 rounded-lg p-4 flex items-center justify-between gap-3">
              <div className="text-xs space-y-1">
                <div className="font-bold text-slate-900">{String(labelPreview.facility_name)}</div>
                <div className="font-mono text-sm font-bold text-[#0F4C81]">{String(labelPreview.accession_number)}</div>
                <div>{String(labelPreview.first_name)} {String(labelPreview.last_name)}</div>
                <div className="font-mono text-slate-500">{String(labelPreview.patient_number)}</div>
                <div className="text-slate-600">{String(labelPreview.specimen_type)}</div>
              </div>
              <img src={String(labelPreview.qrDataUrl)} alt="Specimen QR" className="w-20 h-20" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => window.print()} className="px-3 py-1.5 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">Print</button>
              <button type="button" onClick={() => setLabelPreview(null)} className="px-3 py-1.5 text-xs text-slate-700 border border-slate-300 rounded-lg">Close</button>
            </div>
          </div>
        </div>
      )}

      {/* Result Entry Modal */}
      {resultEntry && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleEnterResult} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Enter Result: {resultEntry.testName}</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Specimen Sample *</label>
              <select value={selectedSampleId} onChange={(e) => setSelectedSampleId(e.target.value)} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white">
                {resultEntry.samples.map((s) => (
                  <option key={String(s.id)} value={String(s.id)}>{String(s.accession_number)} ({String(s.specimen_type)})</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Result Value *</label>
                <input required value={resultValue} onChange={(e) => setResultValue(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Flag (if qualitative)</label>
                <select value={manualFlag} onChange={(e) => setManualFlag(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="NORMAL">Normal</option>
                  <option value="ABNORMAL">Abnormal</option>
                  <option value="CRITICAL">Critical</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Bench Comments</label>
              <input value={resultComments} onChange={(e) => setResultComments(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setResultEntry(null)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">Submit for Verification</button>
            </div>
          </form>
        </div>
      )}

      {/* Reference Range Approval Modal */}
      {editingRangeTest && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleApproveRange} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Approve Reference Range: {String(editingRangeTest.name)}</h3>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Unit</label>
                <input value={rangeUnit} onChange={(e) => setRangeUnit(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Min Bound</label>
                <input type="number" step="0.01" value={rangeMin} onChange={(e) => setRangeMin(e.target.value)} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Max Bound</label>
                <input type="number" step="0.01" value={rangeMax} onChange={(e) => setRangeMax(e.target.value)} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Approved Reference Interval Text *</label>
              <input required value={rangeText} onChange={(e) => setRangeText(e.target.value)} placeholder="e.g. 3.9 - 5.8 mmol/L" className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditingRangeTest(null)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0D9488] text-white rounded-lg">Approve &amp; Save</button>
            </div>
          </form>
        </div>
      )}

      {/* Radiology Report Modal */}
      {reportingOrder && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleSubmitRadReport} className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">
              Diagnostic Report: {String(reportingOrder.modality)} — {String(reportingOrder.procedure_name)}
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Imaging Findings *</label>
              <textarea required rows={3} value={radFindings} onChange={(e) => setRadFindings(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Diagnostic Impression *</label>
              <textarea required rows={2} value={radImpression} onChange={(e) => setRadImpression(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">DICOM / Document Reference</label>
              <input value={radAttachment} onChange={(e) => setRadAttachment(e.target.value)} placeholder="Optional study file reference" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReportingOrder(null)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">Save Report</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
