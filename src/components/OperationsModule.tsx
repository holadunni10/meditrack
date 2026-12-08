import { useEffect, useState, type FormEvent } from 'react';
import { Calendar, ListOrdered, Receipt, Printer, CreditCard } from 'lucide-react';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import type { AuthUser, FacilitySummary, PatientRecord } from '../types/meditrack';

interface OperationsModuleProps {
  user: AuthUser;
  facility: FacilitySummary;
}

export function OperationsModule({ user, facility }: OperationsModuleProps) {
  const [tab, setTab] = useState<'appointments' | 'queues' | 'billing'>('appointments');
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [departments, setDepartments] = useState<Array<Record<string, unknown>>>([]);
  const [services, setServices] = useState<Array<Record<string, unknown>>>([]);
  const [staff, setStaff] = useState<Array<Record<string, unknown>>>([]);
  const [appointments, setAppointments] = useState<Array<Record<string, unknown>>>([]);
  const [queues, setQueues] = useState<Array<Record<string, unknown>>>([]);
  const [invoices, setInvoices] = useState<Array<Record<string, unknown>>>([]);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Appointment form
  const [apptPatientId, setApptPatientId] = useState('');
  const [apptDeptId, setApptDeptId] = useState('');
  const [apptDoctorId, setApptDoctorId] = useState('');
  const [apptType, setApptType] = useState('SCHEDULED');
  const [apptDate, setApptDate] = useState(new Date().toISOString().slice(0, 16));
  const [apptReason, setApptReason] = useState('');
  const [addToQueue, setAddToQueue] = useState(true);

  // Invoice builder
  const [invPatientId, setInvPatientId] = useState('');
  const [invServiceId, setInvServiceId] = useState('');
  const [invCustomDesc, setInvCustomDesc] = useState('');
  const [invCategory, setInvCategory] = useState('Consultation');
  const [invQty, setInvQty] = useState(1);
  const [invPrice, setInvPrice] = useState(0);
  const [invDiscount, setInvDiscount] = useState(0);

  // Payment modal
  const [payingInvoice, setPayingInvoice] = useState<Record<string, unknown> | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMethod, setPayMethod] = useState(facility.paymentMethods[0] || 'Cash');
  const [payRef, setPayRef] = useState('');

  const canManageAppts = user.permissions.includes('appointment:manage');
  const canManageQueues = user.permissions.includes('queue:manage');
  const canCreateInvoice = user.permissions.includes('billing:invoice');
  const canRecordPayment = user.permissions.includes('billing:payment');

  async function loadAll() {
    try {
      const [patRes, deptRes, srvRes, usrRes, apptRes, qRes, invRes] = await Promise.all([
        apiRequest<{ patients: PatientRecord[] }>('/api/patients'),
        apiRequest<{ departments: Array<Record<string, unknown>> }>('/api/departments'),
        apiRequest<{ services: Array<Record<string, unknown>> }>('/api/services'),
        apiRequest<{ users: Array<Record<string, unknown>> }>('/api/users').catch(() => ({ users: [] })),
        apiRequest<{ appointments: Array<Record<string, unknown>> }>('/api/appointments').catch(() => ({ appointments: [] })),
        apiRequest<{ queues: Array<Record<string, unknown>> }>('/api/queues').catch(() => ({ queues: [] })),
        apiRequest<{ invoices: Array<Record<string, unknown>> }>('/api/billing/invoices').catch(() => ({ invoices: [] })),
      ]);
      setPatients(patRes.patients);
      setDepartments(deptRes.departments);
      setServices(srvRes.services);
      setStaff(usrRes.users);
      setAppointments(apptRes.appointments);
      setQueues(qRes.queues);
      setInvoices(invRes.invoices);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load operations data.' });
    }
  }

  useEffect(() => {
    loadAll();
  }, [facility.id]);

  async function handleCreateAppointment(e: FormEvent) {
    e.preventDefault();
    try {
      const res = await apiRequest<{ id: string; queueNumber: string | null }>('/api/appointments', {
        method: 'POST',
        body: {
          patientId: apptPatientId,
          departmentId: apptDeptId || null,
          doctorId: apptDoctorId || null,
          visitType: apptType,
          scheduledAt: apptDate,
          reason: apptReason,
          addToQueue,
        },
      });
      setApptReason('');
      setMessage({
        type: 'success',
        text: res.queueNumber ? `Appointment created and queued (${res.queueNumber}).` : 'Appointment scheduled.',
      });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to schedule appointment.' });
    }
  }

  async function handleApptStatus(id: string, status: string) {
    try {
      const res = await apiRequest<{ queueNumber?: string }>(`/api/appointments/${id}/status`, {
        method: 'PATCH',
        body: { status },
      });
      setMessage({
        type: 'success',
        text: res.queueNumber ? `Checked in with queue number ${res.queueNumber}.` : `Appointment marked ${status}.`,
      });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Update failed.' });
    }
  }

  async function handleQueueStatus(id: string, status: string) {
    try {
      await apiRequest(`/api/queues/${id}/status`, { method: 'PATCH', body: { status } });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Queue update failed.' });
    }
  }

  async function handleCreateInvoice(e: FormEvent) {
    e.preventDefault();
    const selectedService = services.find((s) => String(s.id) === invServiceId);
    const description = invCustomDesc.trim() || (selectedService ? String(selectedService.name) : 'Clinical Service');
    const category = selectedService ? String(selectedService.category) : invCategory;
    const unitPrice = invPrice > 0 ? invPrice : selectedService ? Number(selectedService.price) : 0;

    try {
      const res = await apiRequest<{ invoiceNumber: string }>('/api/billing/invoices', {
        method: 'POST',
        body: {
          patientId: invPatientId,
          discount: invDiscount,
          items: [{ serviceId: invServiceId || null, category, description, quantity: invQty, unitPrice }],
        },
      });
      setInvCustomDesc('');
      setInvDiscount(0);
      setMessage({ type: 'success', text: `Invoice ${res.invoiceNumber} generated.` });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to generate invoice.' });
    }
  }

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!payingInvoice) return;
    try {
      const res = await apiRequest<{ receiptNumber: string }>(`/api/billing/invoices/${payingInvoice.id}/payments`, {
        method: 'POST',
        body: { amount: payAmount, paymentMethod: payMethod, reference: payRef },
      });
      setPayingInvoice(null);
      setPayRef('');
      setMessage({ type: 'success', text: `Payment confirmed. Issued receipt ${res.receiptNumber}.` });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Payment recording failed.' });
    }
  }

  const doctors = staff.filter((s) => Array.isArray(s.roles) && (s.roles as string[]).includes('DOCTOR'));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Appointments, Queue &amp; Billing</h1>
        <p className="text-sm text-slate-500">Patient scheduling, walk-in registration, department queues, invoices, and confirmed payment receipts.</p>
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
          { id: 'appointments', label: 'Appointments & Walk-ins', icon: Calendar },
          { id: 'queues', label: 'Department Queues', icon: ListOrdered },
          { id: 'billing', label: 'Billing & Payments', icon: Receipt },
        ].map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors ${
                tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'appointments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canManageAppts && (
            <form onSubmit={handleCreateAppointment} className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit">
              <h2 className="text-base font-semibold text-slate-900">Schedule Appointment / Walk-in</h2>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Patient *</label>
                <select required value={apptPatientId} onChange={(e) => setApptPatientId(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="">Select patient...</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>{p.patient_number} — {p.first_name} {p.last_name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                  <select value={apptDeptId} onChange={(e) => setApptDeptId(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                    <option value="">General</option>
                    {departments.map((d) => (
                      <option key={String(d.id)} value={String(d.id)}>{String(d.name)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Doctor</label>
                  <select value={apptDoctorId} onChange={(e) => setApptDoctorId(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                    <option value="">Any Available</option>
                    {doctors.map((doc) => (
                      <option key={String(doc.id)} value={String(doc.id)}>{String(doc.full_name)}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Visit Type</label>
                  <select value={apptType} onChange={(e) => setApptType(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                    <option value="SCHEDULED">Scheduled</option>
                    <option value="WALK_IN">Walk-in</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date &amp; Time *</label>
                  <input required type="datetime-local" value={apptDate} onChange={(e) => setApptDate(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Visit Reason</label>
                <input value={apptReason} onChange={(e) => setApptReason(e.target.value)} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input type="checkbox" checked={addToQueue} onChange={(e) => setAddToQueue(e.target.checked)} />
                Generate department queue number immediately
              </label>
              <button type="submit" className="w-full py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
                Save Appointment
              </button>
            </form>
          )}

          <div className={`${canManageAppts ? 'lg:col-span-8' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl p-5 overflow-x-auto`}>
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Appointments Register</h2>
            <table className="w-full text-left border-collapse text-xs mt-2">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2">Scheduled</th>
                  <th className="py-2 px-2">Patient</th>
                  <th className="py-2 px-2">Dept / Doctor</th>
                  <th className="py-2 px-2">Type</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {appointments.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">No appointments registered yet.</td>
                  </tr>
                ) : (
                  appointments.map((a) => (
                    <tr key={String(a.id)}>
                      <td className="py-2.5 px-2 font-mono tabular-nums">{String(a.scheduled_at).replace('T', ' ').slice(0, 16)}</td>
                      <td className="py-2.5 px-2 font-medium text-slate-900">
                        {String(a.first_name)} {String(a.last_name)} ({String(a.patient_number)})
                      </td>
                      <td className="py-2.5 px-2 text-slate-600">{String(a.department_name || 'General')} · {String(a.doctor_name || 'Any')}</td>
                      <td className="py-2.5 px-2">{String(a.visit_type)}</td>
                      <td className="py-2.5 px-2 font-semibold">{String(a.status)}</td>
                      <td className="py-2.5 px-2 text-right space-x-2 whitespace-nowrap">
                        {a.status === 'SCHEDULED' && (
                          <>
                            <button type="button" onClick={() => handleApptStatus(String(a.id), 'CHECKED_IN')} className="text-[#0D9488] font-medium hover:underline">Check In</button>
                            <button type="button" onClick={() => handleApptStatus(String(a.id), 'MISSED')} className="text-amber-700 hover:underline">Missed</button>
                          </>
                        )}
                        {a.status === 'CHECKED_IN' && (
                          <button type="button" onClick={() => handleApptStatus(String(a.id), 'COMPLETED')} className="text-emerald-700 font-medium hover:underline">Complete</button>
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

      {tab === 'queues' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 overflow-x-auto">
          <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Today&apos;s Department Queue</h2>
          <table className="w-full text-left border-collapse text-xs mt-2">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 px-2">Queue #</th>
                <th className="py-2 px-2">Patient</th>
                <th className="py-2 px-2">Department</th>
                <th className="py-2 px-2">Status</th>
                {canManageQueues && <th className="py-2 px-2 text-right">Advance</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {queues.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">No queue entries for today.</td>
                </tr>
              ) : (
                queues.map((q) => (
                  <tr key={String(q.id)}>
                    <td className="py-2.5 px-2 font-mono text-sm font-bold text-[#0D9488]">{String(q.queue_number)}</td>
                    <td className="py-2.5 px-2 font-medium text-slate-900">
                      {String(q.first_name)} {String(q.last_name)} ({String(q.patient_number)})
                    </td>
                    <td className="py-2.5 px-2 text-slate-600">{String(q.department_name || 'General')}</td>
                    <td className="py-2.5 px-2 font-semibold">{String(q.status).replace(/_/g, ' ')}</td>
                    {canManageQueues && (
                      <td className="py-2.5 px-2 text-right space-x-2">
                        {q.status === 'WAITING' && (
                          <button type="button" onClick={() => handleQueueStatus(String(q.id), 'IN_CONSULTATION')} className="text-[#0F4C81] font-medium hover:underline">
                            Call Patient
                          </button>
                        )}
                        {q.status === 'IN_CONSULTATION' && (
                          <button type="button" onClick={() => handleQueueStatus(String(q.id), 'COMPLETED')} className="text-emerald-700 font-medium hover:underline">
                            Mark Completed
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'billing' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {canCreateInvoice && (
            <form onSubmit={handleCreateInvoice} className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit">
              <h2 className="text-base font-semibold text-slate-900">Generate Patient Invoice</h2>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Patient *</label>
                <select required value={invPatientId} onChange={(e) => setInvPatientId(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  <option value="">Select patient...</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>{p.patient_number} — {p.first_name} {p.last_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Registered Facility Service</label>
                <select
                  value={invServiceId}
                  onChange={(e) => {
                    setInvServiceId(e.target.value);
                    const srv = services.find((s) => String(s.id) === e.target.value);
                    if (srv) {
                      setInvPrice(Number(srv.price));
                      setInvCategory(String(srv.category));
                    }
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Custom charge...</option>
                  {services.map((s) => (
                    <option key={String(s.id)} value={String(s.id)}>
                      {String(s.name)} ({facility.currencyCode} {Number(s.price).toFixed(0)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Charge Description</label>
                <input value={invCustomDesc} onChange={(e) => setInvCustomDesc(e.target.value)} placeholder="Optional override description" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Qty</label>
                  <input type="number" min={1} value={invQty} onChange={(e) => setInvQty(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Unit Price</label>
                  <input type="number" min={0} value={invPrice} onChange={(e) => setInvPrice(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Discount</label>
                  <input type="number" min={0} value={invDiscount} onChange={(e) => setInvDiscount(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                </div>
              </div>
              <button type="submit" className="w-full py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
                Create Invoice
              </button>
            </form>
          )}

          <div className={`${canCreateInvoice ? 'lg:col-span-8' : 'lg:col-span-12'} bg-white border border-slate-200 rounded-xl p-5 space-y-3`}>
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Invoices &amp; Payment Receipts</h2>
            {invoices.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">No invoices generated yet.</div>
            ) : (
              <div className="divide-y divide-slate-100">
                {invoices.map((inv) => {
                  const balance = Number(inv.total_amount) - Number(inv.amount_paid);
                  const payments = (inv.payments || []) as Array<Record<string, unknown>>;
                  return (
                    <div key={String(inv.id)} className="py-3.5 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-mono text-xs font-bold text-[#0F4C81]">{String(inv.invoice_number)}</span>
                          <span className="ml-2 text-sm font-semibold text-slate-900">
                            {String(inv.first_name)} {String(inv.last_name)} ({String(inv.patient_number)})
                          </span>
                        </div>
                        <div className="font-mono text-xs tabular-nums">
                          Total: <strong>{facility.currencyCode} {Number(inv.total_amount).toFixed(2)}</strong> · Balance:{' '}
                          <strong className={balance > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                            {facility.currencyCode} {balance.toFixed(2)}
                          </strong>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-slate-500">
                          Status: <strong>{String(inv.status)}</strong>
                          {payments.length > 0 && ` · Receipts: ${payments.map((p) => p.receipt_number).join(', ')}`}
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => downloadAuthenticatedFile(`/api/billing/invoices/${inv.id}/pdf`, `${inv.invoice_number}.pdf`)}
                            className="text-[#0F4C81] font-medium hover:underline flex items-center gap-1"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            PDF Invoice / Receipt
                          </button>
                          {canRecordPayment && balance > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayingInvoice(inv);
                                setPayAmount(balance);
                              }}
                              className="px-2.5 py-1 bg-[#0D9488] text-white rounded font-medium flex items-center gap-1"
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                              Record Payment
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {payingInvoice && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleRecordPayment} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Record Confirmed Payment: {String(payingInvoice.invoice_number)}</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Amount ({facility.currencyCode}) *</label>
                <input required type="number" step="0.01" min={0.01} value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method *</label>
                <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                  {facility.paymentMethods.map((pm) => (
                    <option key={pm} value={pm}>{pm}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Transaction / POS Reference</label>
              <input value={payRef} onChange={(e) => setPayRef(e.target.value)} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPayingInvoice(null)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0D9488] text-white rounded-lg">Confirm Payment &amp; Issue Receipt</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
