import { useEffect, useState } from 'react';
import { FileSpreadsheet, FileText, Download } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { apiRequest, downloadAuthenticatedFile } from '../lib/api';
import type { AuthUser, FacilitySummary } from '../types/meditrack';

interface ReportsModuleProps {
  user: AuthUser;
  facility: FacilitySummary;
}

export function ReportsModule({ user, facility }: ReportsModuleProps) {
  const [data, setData] = useState<Record<string, Array<Record<string, unknown>>> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<Record<string, Array<Record<string, unknown>>>>('/api/reports/summary')
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load analytics.'));
  }, [facility.id]);

  const exportCategories = [
    { type: 'patients', label: 'Patient Demographics & Directory', allowed: user.permissions.includes('reports:clinical') || user.permissions.includes('reports:admin') },
    { type: 'clinical', label: 'Consultations & Clinical Activity', allowed: user.permissions.includes('reports:clinical') },
    { type: 'laboratory', label: 'Daily Laboratory Register', allowed: user.permissions.includes('reports:lab') },
    { type: 'financial', label: 'Financial Invoices & Revenue', allowed: user.permissions.includes('reports:financial') },
  ].filter((c) => c.allowed);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Reports &amp; Facility Analytics</h1>
        <p className="text-sm text-slate-500">Permission-enforced operational analytics with PDF, Excel (.xlsx), and CSV exports.</p>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">{error}</div>}

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <h2 className="text-base font-semibold text-slate-900 pb-2 border-b border-slate-100">Exportable Reports</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {exportCategories.map((cat) => (
            <div key={cat.type} className="border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-900">{cat.label}</div>
                <div className="text-xs text-slate-500">Scoped to {facility.name}</div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => downloadAuthenticatedFile(`/api/reports/export.pdf?type=${cat.type}`, `meditrack_${cat.type}.pdf`)}
                  className="px-2.5 py-1.5 text-xs font-medium bg-[#0F4C81] text-white rounded-md flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5" />
                  PDF
                </button>
                <button
                  type="button"
                  onClick={() => downloadAuthenticatedFile(`/api/reports/export.xlsx?type=${cat.type}`, `meditrack_${cat.type}.xlsx`)}
                  className="px-2.5 py-1.5 text-xs font-medium bg-[#0D9488] text-white rounded-md flex items-center gap-1"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Excel
                </button>
                <button
                  type="button"
                  onClick={() => downloadAuthenticatedFile(`/api/reports/export.csv?type=${cat.type}`, `meditrack_${cat.type}.csv`)}
                  className="px-2.5 py-1.5 text-xs font-medium border border-slate-300 text-slate-700 rounded-md flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  CSV
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Revenue by Service Category ({facility.currencyCode})</h3>
            {data.revenueByCategory.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">No billed service revenue recorded yet.</div>
            ) : (
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.revenueByCategory}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="billed" fill="#0F4C81" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Laboratory Investigations by Category</h3>
            {data.labByCategory.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">No laboratory orders recorded yet.</div>
            ) : (
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.labByCategory}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="category" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#0D9488" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
