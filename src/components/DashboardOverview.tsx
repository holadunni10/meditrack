import { useEffect, useState } from 'react';
import { Calendar, FlaskConical, Users, Stethoscope, BedDouble, Receipt, CheckCircle2, Clock } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { DashboardSummary, FacilitySummary } from '../types/meditrack';

interface DashboardOverviewProps {
  facility: FacilitySummary;
  onNavigate: (tab: string) => void;
}

export function DashboardOverview({ facility, onNavigate }: DashboardOverviewProps) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<DashboardSummary>('/api/dashboard/summary')
      .then((data) => {
        if (active) {
          setSummary(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load dashboard summary.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [facility.id]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">
        {error || 'Dashboard metrics unavailable.'}
      </div>
    );
  }

  const m = summary.metrics;
  const kpis = [
    { label: 'Total Registered Patients', value: m.totalPatients, icon: Users, tab: 'patients', tone: 'text-[#0F4C81]' },
    { label: "Today's Appointments", value: m.todayAppointments, icon: Calendar, tab: 'operations', tone: 'text-[#0D9488]' },
    { label: "Today's Consultations", value: m.todayConsultations, icon: Stethoscope, tab: 'clinical', tone: 'text-[#0F4C81]' },
    { label: 'Pending Laboratory Tests', value: m.pendingLabTests, icon: FlaskConical, tab: 'lab', tone: 'text-amber-700' },
    { label: 'Completed Lab Tests', value: m.completedLabTests, icon: CheckCircle2, tab: 'lab', tone: 'text-emerald-700' },
    { label: 'Current Admissions', value: m.currentAdmissions, icon: BedDouble, tab: 'clinical', tone: 'text-[#0F4C81]' },
    { label: 'Outstanding Invoices', value: m.outstandingInvoiceCount, icon: Receipt, tab: 'operations', tone: 'text-amber-700' },
    {
      label: 'Outstanding Balance',
      value: `${facility.currencyCode} ${m.outstandingBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      icon: Receipt,
      tab: 'operations',
      tone: 'text-slate-900',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{facility.name}</h1>
          <p className="text-sm text-slate-500">
            {facility.organizationName} · {facility.category.replace(/_/g, ' ')} · Facility Code {facility.code}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('patients')}
            className="px-4 py-2 text-sm font-medium text-white bg-[#0F4C81] hover:bg-[#0c3d68] rounded-lg transition-colors whitespace-nowrap"
          >
            Register Patient
          </button>
          <button
            type="button"
            onClick={() => onNavigate('operations')}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
          >
            Schedule Visit
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigate(item.tab)}
              className="text-left bg-white border border-slate-200 hover:border-slate-300 rounded-xl p-5 transition-colors"
            >
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{item.label}</span>
                <Icon className="w-4 h-4 text-slate-400" />
              </div>
              <div className={`mt-2 text-2xl font-bold font-mono tabular-nums ${item.tone}`}>
                {item.value}
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="text-base font-semibold text-slate-900">Active Department Queue</h2>
            <button
              type="button"
              onClick={() => onNavigate('operations')}
              className="text-xs font-medium text-[#0F4C81] hover:underline"
            >
              Manage Queue
            </button>
          </div>
          {summary.waitingQueue.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No patients currently waiting in today&apos;s queue.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 mt-2">
              {summary.waitingQueue.map((q) => (
                <div key={q.id} className="py-3 flex items-center justify-between gap-4 text-sm">
                  <div>
                    <div className="font-medium text-slate-900">
                      {q.first_name} {q.last_name}
                    </div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      {q.patient_number} · {q.department_name || 'General OPD'}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-mono font-semibold text-[#0D9488] tabular-nums">{q.queue_number}</div>
                    <div className="text-xs text-slate-500">{q.status.replace(/_/g, ' ')}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <h2 className="text-base font-semibold text-slate-900">Recent Facility Activity</h2>
            <Clock className="w-4 h-4 text-slate-400" />
          </div>
          {summary.recentActivities.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              Recent clinical and administrative actions will appear here.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 mt-2">
              {summary.recentActivities.map((act) => (
                <div key={act.id} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                  <div>
                    <div className="font-medium text-slate-800">{act.action.replace(/_/g, ' ')}</div>
                    <div className="text-slate-500">
                      {act.actor_name || 'System'} · {act.resource_type}
                    </div>
                  </div>
                  <div className="font-mono tabular-nums text-slate-400 whitespace-nowrap">
                    {act.created_at.replace('T', ' ').slice(0, 16)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
