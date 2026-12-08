import { useEffect, useState, type FormEvent } from 'react';
import { Pill, PackagePlus, AlertTriangle } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AuthUser, FacilitySummary } from '../types/meditrack';

interface PharmacyModuleProps {
  user: AuthUser;
  facility: FacilitySummary;
}

export function PharmacyModule({ user, facility }: PharmacyModuleProps) {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [prescriptions, setPrescriptions] = useState<Array<Record<string, unknown>>>([]);
  const [dispensing, setDispensing] = useState<Array<Record<string, unknown>>>([]);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [tab, setTab] = useState<'inventory' | 'prescriptions' | 'history'>('inventory');

  // New drug item
  const [sku, setSku] = useState('');
  const [brandName, setBrandName] = useState('');
  const [genericName, setGenericName] = useState('');
  const [category, setCategory] = useState('Antibiotic');
  const [strength, setStrength] = useState('');
  const [dosageForm, setDosageForm] = useState('Tablet');
  const [reorderLevel, setReorderLevel] = useState(25);
  const [unitPrice, setUnitPrice] = useState(0);

  // Batch intake
  const [batchItemId, setBatchItemId] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [batchQty, setBatchQty] = useState(100);

  // Dispense modal
  const [dispenseModal, setDispenseModal] = useState<{
    patientId: string;
    patientLabel: string;
    prescriptionId: string;
    prescriptionItemId: string;
    medName: string;
  } | null>(null);
  const [dispenseItemId, setDispenseItemId] = useState('');
  const [dispenseBatchId, setDispenseBatchId] = useState('');
  const [dispenseQty, setDispenseQty] = useState(1);

  const canInventory = user.permissions.includes('pharmacy:inventory');
  const canDispense = user.permissions.includes('pharmacy:dispense');

  async function loadAll() {
    try {
      const [invRes, rxRes, dispRes] = await Promise.all([
        apiRequest<{ items: Array<Record<string, unknown>> }>('/api/pharmacy/items'),
        apiRequest<{ prescriptions: Array<Record<string, unknown>> }>('/api/clinical/prescriptions').catch(() => ({ prescriptions: [] })),
        apiRequest<{ records: Array<Record<string, unknown>> }>('/api/pharmacy/dispensing-records').catch(() => ({ records: [] })),
      ]);
      setItems(invRes.items);
      if (invRes.items.length > 0 && !batchItemId) {
        setBatchItemId(String(invRes.items[0].id));
      }
      setPrescriptions(rxRes.prescriptions);
      setDispensing(dispRes.records);
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to load pharmacy data.' });
    }
  }

  useEffect(() => {
    loadAll();
  }, [facility.id]);

  async function handleAddItem(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/pharmacy/items', {
        method: 'POST',
        body: { sku, brandName, genericName, category, strength, dosageForm, reorderLevel, unitPrice },
      });
      setSku('');
      setBrandName('');
      setGenericName('');
      setStrength('');
      setMessage({ type: 'success', text: 'Medication registered in pharmacy catalog.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to add medication.' });
    }
  }

  async function handleAddBatch(e: FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/pharmacy/batches', {
        method: 'POST',
        body: { pharmacyItemId: batchItemId, batchNumber, expiryDate, quantityOnHand: batchQty },
      });
      setBatchNumber('');
      setExpiryDate('');
      setMessage({ type: 'success', text: 'Inventory batch received into stock.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Unable to add batch.' });
    }
  }

  async function handleDispense(e: FormEvent) {
    e.preventDefault();
    if (!dispenseModal) return;
    try {
      await apiRequest('/api/pharmacy/dispense', {
        method: 'POST',
        body: {
          patientId: dispenseModal.patientId,
          prescriptionId: dispenseModal.prescriptionId,
          prescriptionItemId: dispenseModal.prescriptionItemId,
          pharmacyItemId: dispenseItemId,
          batchId: dispenseBatchId,
          quantityDispensed: dispenseQty,
        },
      });
      setDispenseModal(null);
      setMessage({ type: 'success', text: 'Medication dispensed and inventory deducted.' });
      await loadAll();
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : 'Dispensing failed.' });
    }
  }

  const selectedDispenseItem = items.find((i) => String(i.id) === dispenseItemId);
  const availableBatches = ((selectedDispenseItem?.batches || []) as Array<Record<string, unknown>>).filter(
    (b) => Number(b.quantity_on_hand) > 0
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Pharmacy &amp; Inventory Management</h1>
        <p className="text-sm text-slate-500">Medication catalog, batch expiry tracking, low-stock alerts, and pharmacist-verified dispensing.</p>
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
          { id: 'inventory', label: 'Inventory & Batches' },
          { id: 'prescriptions', label: 'Authorized Prescriptions' },
          { id: 'history', label: 'Dispensing History' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === t.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'inventory' && (
        <div className="space-y-6">
          {canInventory && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form onSubmit={handleAddItem} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Pill className="w-4 h-4 text-[#0F4C81]" />
                  Register Medicine
                </h2>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">SKU *</label>
                    <input required value={sku} onChange={(e) => setSku(e.target.value)} placeholder="MED-001" className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Brand Name *</label>
                    <input required value={brandName} onChange={(e) => setBrandName(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Generic Name *</label>
                    <input required value={genericName} onChange={(e) => setGenericName(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
                    <input required value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Strength *</label>
                    <input required value={strength} onChange={(e) => setStrength(e.target.value)} placeholder="500mg" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Form *</label>
                    <input required value={dosageForm} onChange={(e) => setDosageForm(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Reorder</label>
                    <input type="number" value={reorderLevel} onChange={(e) => setReorderLevel(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Unit Price</label>
                    <input type="number" value={unitPrice} onChange={(e) => setUnitPrice(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                  </div>
                </div>
                <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0F4C81] text-white rounded-lg">
                  Save Medication
                </button>
              </form>

              <form onSubmit={handleAddBatch} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <PackagePlus className="w-4 h-4 text-[#0D9488]" />
                  Receive Stock Batch
                </h2>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Medication *</label>
                  <select required value={batchItemId} onChange={(e) => setBatchItemId(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white">
                    <option value="">Select medication...</option>
                    {items.map((it) => (
                      <option key={String(it.id)} value={String(it.id)}>
                        {String(it.brand_name)} ({String(it.generic_name)}) — {String(it.strength)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Batch Number *</label>
                    <input required value={batchNumber} onChange={(e) => setBatchNumber(e.target.value)} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date *</label>
                    <input required type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Quantity *</label>
                    <input required type="number" min={1} value={batchQty} onChange={(e) => setBatchQty(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                  </div>
                </div>
                <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0D9488] text-white rounded-lg">
                  Receive Batch
                </button>
              </form>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-5 overflow-x-auto">
            <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Current Pharmacy Inventory</h2>
            <table className="w-full text-left border-collapse text-xs mt-2">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2">SKU</th>
                  <th className="py-2 px-2">Medication (Generic / Brand)</th>
                  <th className="py-2 px-2">Strength &amp; Form</th>
                  <th className="py-2 px-2">Stock On Hand</th>
                  <th className="py-2 px-2">Earliest Expiry</th>
                  <th className="py-2 px-2">Unit Price</th>
                  <th className="py-2 px-2">Alerts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">No medications registered in this facility.</td>
                  </tr>
                ) : (
                  items.map((it) => (
                    <tr key={String(it.id)}>
                      <td className="py-2.5 px-2 font-mono text-[#0F4C81]">{String(it.sku)}</td>
                      <td className="py-2.5 px-2 font-medium text-slate-900">
                        {String(it.generic_name)} ({String(it.brand_name)})
                      </td>
                      <td className="py-2.5 px-2 text-slate-600">{String(it.strength)} · {String(it.dosage_form)}</td>
                      <td className="py-2.5 px-2 font-mono font-semibold tabular-nums">{Number(it.total_stock)}</td>
                      <td className="py-2.5 px-2 font-mono tabular-nums">{it.earliest_expiry ? String(it.earliest_expiry) : '—'}</td>
                      <td className="py-2.5 px-2 font-mono tabular-nums">{facility.currencyCode} {Number(it.unit_price).toFixed(2)}</td>
                      <td className="py-2.5 px-2">
                        {(it.isLowStock || it.isExpiringSoon || it.isExpired) ? (
                          <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {[
                              it.isLowStock ? 'Low Stock' : '',
                              it.isExpired ? 'Expired Batch' : it.isExpiringSoon ? 'Expiring Soon' : '',
                            ].filter(Boolean).join(' · ')}
                          </span>
                        ) : (
                          <span className="text-emerald-700">Nominal</span>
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

      {tab === 'prescriptions' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Authorized Prescriptions Queue</h2>
          {prescriptions.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">No prescriptions awaiting dispensing.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {prescriptions.map((rx) => {
                const rxItems = (rx.items || []) as Array<Record<string, unknown>>;
                return (
                  <div key={String(rx.id)} className="py-4 space-y-2">
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-semibold text-slate-900">
                        {String(rx.first_name)} {String(rx.last_name)} ({String(rx.patient_number)})
                      </span>
                      <span>Prescribed by {String(rx.prescriber_name || 'Doctor')} · {String(rx.created_at).slice(0, 16)}</span>
                    </div>
                    <div className="space-y-1.5">
                      {rxItems.map((rit) => (
                        <div key={String(rit.id)} className="flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                          <div>
                            <span className="font-semibold text-slate-900">{String(rit.medication_name)}</span>
                            <span className="text-slate-600"> — {String(rit.dosage)} · {String(rit.frequency)} · {String(rit.duration_days)}d</span>
                            <span className="ml-2 font-mono text-slate-500">
                              (Dispensed: {Number(rit.quantity_dispensed)}/{Number(rit.quantity_prescribed)})
                            </span>
                          </div>
                          {canDispense && Number(rit.quantity_dispensed) < Number(rit.quantity_prescribed) && (
                            <button
                              type="button"
                              onClick={() => {
                                setDispenseModal({
                                  patientId: String(rx.patient_id),
                                  patientLabel: `${rx.first_name} ${rx.last_name} (${rx.patient_number})`,
                                  prescriptionId: String(rx.id),
                                  prescriptionItemId: String(rit.id),
                                  medName: String(rit.medication_name),
                                });
                                if (items.length > 0) {
                                  setDispenseItemId(String(items[0].id));
                                }
                                setDispenseQty(Number(rit.quantity_prescribed) - Number(rit.quantity_dispensed));
                              }}
                              className="px-3 py-1 bg-[#0D9488] text-white rounded-md font-medium"
                            >
                              Dispense
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 overflow-x-auto">
          <h2 className="text-base font-semibold text-slate-900 pb-3 border-b border-slate-100">Dispensing Audit History</h2>
          <table className="w-full text-left border-collapse text-xs mt-2">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 px-2">Date</th>
                <th className="py-2 px-2">Patient</th>
                <th className="py-2 px-2">Medication</th>
                <th className="py-2 px-2">Batch</th>
                <th className="py-2 px-2">Qty</th>
                <th className="py-2 px-2">Pharmacist</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dispensing.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">No dispensing records yet.</td>
                </tr>
              ) : (
                dispensing.map((d) => (
                  <tr key={String(d.id)}>
                    <td className="py-2 px-2 font-mono text-slate-500">{String(d.dispensed_at).slice(0, 16)}</td>
                    <td className="py-2 px-2">{String(d.first_name)} {String(d.last_name)} ({String(d.patient_number)})</td>
                    <td className="py-2 px-2 font-medium text-slate-900">{String(d.brand_name)} ({String(d.strength)})</td>
                    <td className="py-2 px-2 font-mono">{String(d.batch_number)}</td>
                    <td className="py-2 px-2 font-mono font-semibold">{Number(d.quantity_dispensed)}</td>
                    <td className="py-2 px-2">{String(d.dispensed_by_name || 'Pharmacist')}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {dispenseModal && (
        <div className="fixed inset-0 bg-slate-900/50 flex items-center justify-center p-4 z-50">
          <form onSubmit={handleDispense} className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900">Dispense Medication</h3>
            <p className="text-xs text-slate-600">
              Patient: <strong>{dispenseModal.patientLabel}</strong> · Prescribed: <strong>{dispenseModal.medName}</strong>
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Inventory Item *</label>
              <select
                required
                value={dispenseItemId}
                onChange={(e) => {
                  setDispenseItemId(e.target.value);
                  setDispenseBatchId('');
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="">Select stock item...</option>
                {items.map((it) => (
                  <option key={String(it.id)} value={String(it.id)}>
                    {String(it.brand_name)} ({String(it.generic_name)}) — Stock {Number(it.total_stock)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Select Non-Expired Batch *</label>
              <select required value={dispenseBatchId} onChange={(e) => setDispenseBatchId(e.target.value)} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg bg-white">
                <option value="">Choose batch...</option>
                {availableBatches.map((b) => (
                  <option key={String(b.id)} value={String(b.id)}>
                    {String(b.batch_number)} · Exp {String(b.expiry_date)} · Qty {Number(b.quantity_on_hand)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Quantity Dispensed *</label>
              <input required type="number" min={1} value={dispenseQty} onChange={(e) => setDispenseQty(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDispenseModal(null)} className="px-4 py-2 text-xs text-slate-700 border border-slate-300 rounded-lg">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-medium bg-[#0D9488] text-white rounded-lg">Confirm Dispense</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
