import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  Download,
} from 'lucide-react';
import {
  LEAD_STAGES,
  SOURCE_LABELS,
  type Campaign,
  type Invoice,
  type Lead,
  type LeadSource,
  type LeadStage,
} from '../types/crm';
import {
  formatINR,
  getFollowUpStatus,
  getTodayISO,
} from '../utils/whatsapp';

type DateRangeKey = 'all' | 'today' | '7d' | '30d';
type ChartMode = 'funnel' | 'trend';
type BreakdownTab = 'campaigns' | 'cities';

interface Props {
  leads: Lead[];
  campaigns: Campaign[];
  invoices: Invoice[];
  activeStageFilter: 'all' | LeadStage;
  activeCampaignFilter: string;
  onSelectStageFilter: (stage: 'all' | LeadStage) => void;
  onSelectCampaignFilter: (campaignId: string) => void;
  onNotify: (msg: string) => void;
}

const STAGE_CHART_COLORS: Record<LeadStage, string> = {
  new: '#2563eb',
  contacted: '#0891b2',
  interested: '#d97706',
  quoted: '#4f46e5',
  followup: '#9333ea',
  won: '#059669',
  lost: '#64748b',
};

function getLeadCreatedDate(lead: Lead): Date | null {
  const ts = lead.createdAt as { toDate?: () => Date; seconds?: number } | undefined | null;
  if (!ts) return null;
  if (typeof ts.toDate === 'function') return ts.toDate();
  if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000);
  return null;
}

function toISODateLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function InboxReportsDashboard({
  leads,
  campaigns,
  invoices,
  activeStageFilter,
  activeCampaignFilter,
  onSelectStageFilter,
  onSelectCampaignFilter,
  onNotify,
}: Props) {
  const [dateRange, setDateRange] = useState<DateRangeKey>('all');
  const [chartMode, setChartMode] = useState<ChartMode>('funnel');
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>('campaigns');
  const [collapsed, setCollapsed] = useState(false);

  const rangeFilteredLeads = useMemo(() => {
    if (dateRange === 'all') return leads;
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const cutoff = new Date(startOfToday);
    if (dateRange === '7d') cutoff.setDate(cutoff.getDate() - 6);
    if (dateRange === '30d') cutoff.setDate(cutoff.getDate() - 29);

    return leads.filter((lead) => {
      const created = getLeadCreatedDate(lead);
      if (!created) return true;
      return created >= cutoff;
    });
  }, [leads, dateRange]);

  const kpis = useMemo(() => {
    const total = rangeFilteredLeads.length;
    const newCount = rangeFilteredLeads.filter((l) => l.stage === 'new').length;
    const wonLeads = rangeFilteredLeads.filter((l) => l.stage === 'won');
    const wonCount = wonLeads.length;
    const lostCount = rangeFilteredLeads.filter((l) => l.stage === 'lost').length;
    const winRate = total > 0 ? Math.round((wonCount / total) * 100) : 0;

    const activePipelineValue = rangeFilteredLeads
      .filter((l) => l.stage !== 'won' && l.stage !== 'lost')
      .reduce((sum, l) => sum + (l.dealValue || 0), 0);
    const wonRevenue = wonLeads.reduce((sum, l) => sum + (l.dealValue || 0), 0);

    const cardsSaved = rangeFilteredLeads.filter(
      (l) => l.visitingCardStatus === 'card_received',
    ).length;
    const cardsRequested = rangeFilteredLeads.filter(
      (l) => l.visitingCardStatus === 'card_requested',
    ).length;
    const cardsPending = total - cardsSaved - cardsRequested;
    const cardRate = total > 0 ? Math.round((cardsSaved / total) * 100) : 0;

    let overdueCount = 0;
    let todayCount = 0;
    for (const l of rangeFilteredLeads) {
      if (l.stage === 'won' || l.stage === 'lost') continue;
      const urgency = getFollowUpStatus(l.nextFollowUp);
      if (urgency === 'overdue') overdueCount += 1;
      else if (urgency === 'today') todayCount += 1;
    }

    const paidInvoicesAmount = invoices
      .filter((i) => i.status === 'paid')
      .reduce((sum, i) => sum + (i.totalAmount || 0), 0);
    const pendingInvoicesAmount = invoices
      .filter((i) => i.status === 'sent' || i.status === 'overdue')
      .reduce((sum, i) => sum + (i.totalAmount || 0), 0);
    const overdueInvoicesCount = invoices.filter((i) => i.status === 'overdue').length;

    return {
      total,
      newCount,
      wonCount,
      lostCount,
      winRate,
      activePipelineValue,
      wonRevenue,
      cardsSaved,
      cardsRequested,
      cardsPending,
      cardRate,
      overdueCount,
      todayCount,
      followUpsDue: overdueCount + todayCount,
      paidInvoicesAmount,
      pendingInvoicesAmount,
      overdueInvoicesCount,
    };
  }, [rangeFilteredLeads, invoices]);

  // Stage Funnel Data
  const stageChartData = useMemo(
    () =>
      LEAD_STAGES.map((stage) => {
        const matched = rangeFilteredLeads.filter((l) => l.stage === stage.id);
        return {
          stageId: stage.id,
          label: stage.shortLabel,
          fullLabel: stage.label,
          count: matched.length,
          value: matched.reduce((s, l) => s + (l.dealValue || 0), 0),
          fill: STAGE_CHART_COLORS[stage.id],
        };
      }),
    [rangeFilteredLeads],
  );

  // Daily Lead Inflow Trend (Last 14 days, or 7/30 matching filter)
  const trendChartData = useMemo(() => {
    const days = dateRange === '30d' ? 30 : dateRange === '7d' ? 7 : 14;
    const countsByDay = new Map<string, { leads: number; cards: number; won: number }>();
    const today = new Date();

    for (let i = days - 1; i >= 0; i -= 1) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
      countsByDay.set(toISODateLocal(d), { leads: 0, cards: 0, won: 0 });
    }

    for (const lead of rangeFilteredLeads) {
      const created = getLeadCreatedDate(lead);
      if (!created) continue;
      const key = toISODateLocal(created);
      const bucket = countsByDay.get(key);
      if (bucket) {
        bucket.leads += 1;
        if (lead.visitingCardStatus === 'card_received') bucket.cards += 1;
        if (lead.stage === 'won') bucket.won += 1;
      }
    }

    return Array.from(countsByDay.entries()).map(([iso, data]) => {
      const [y, m, d] = iso.split('-').map(Number);
      const label = new Date(y, m - 1, d).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
      });
      return {
        date: label,
        leads: data.leads,
        cards: data.cards,
        won: data.won,
      };
    });
  }, [rangeFilteredLeads, dateRange]);

  // Source Breakdown Report
  const sourceBreakdown = useMemo(() => {
    const total = rangeFilteredLeads.length;
    const counts = new Map<LeadSource, { count: number; won: number; value: number }>();
    for (const lead of rangeFilteredLeads) {
      const prev = counts.get(lead.source) ?? { count: 0, won: 0, value: 0 };
      prev.count += 1;
      if (lead.stage === 'won') {
        prev.won += 1;
        prev.value += lead.dealValue || 0;
      }
      counts.set(lead.source, prev);
    }

    return Array.from(counts.entries())
      .map(([source, stat]) => ({
        source,
        label: SOURCE_LABELS[source],
        count: stat.count,
        won: stat.won,
        value: stat.value,
        percent: total > 0 ? Math.round((stat.count / total) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);
  }, [rangeFilteredLeads]);

  // Campaign Performance Report
  const campaignReportRows = useMemo(() => {
    const byKey = new Map<
      string,
      {
        id: string;
        name: string;
        platform: string;
        leads: number;
        cardsSaved: number;
        won: number;
        pipelineValue: number;
        revenue: number;
        spend: number;
      }
    >();

    for (const c of campaigns) {
      byKey.set(c.id, {
        id: c.id,
        name: c.name,
        platform: SOURCE_LABELS[c.platform],
        leads: 0,
        cardsSaved: 0,
        won: 0,
        pipelineValue: 0,
        revenue: 0,
        spend: c.adSpend || 0,
      });
    }

    for (const lead of rangeFilteredLeads) {
      const key = lead.campaignId || `custom:${lead.campaignName || 'Direct WhatsApp'}`;
      let row = byKey.get(key);
      if (!row) {
        row = {
          id: lead.campaignId || 'unlinked',
          name: lead.campaignName || 'Direct / Unlinked WhatsApp',
          platform: SOURCE_LABELS[lead.source],
          leads: 0,
          cardsSaved: 0,
          won: 0,
          pipelineValue: 0,
          revenue: 0,
          spend: 0,
        };
        byKey.set(key, row);
      }
      row.leads += 1;
      if (lead.visitingCardStatus === 'card_received') row.cardsSaved += 1;
      if (lead.stage === 'won') {
        row.won += 1;
        row.revenue += lead.dealValue || 0;
      } else if (lead.stage !== 'lost') {
        row.pipelineValue += lead.dealValue || 0;
      }
    }

    return Array.from(byKey.values())
      .filter((r) => r.leads > 0 || r.spend > 0)
      .sort((a, b) => b.leads - a.leads || b.revenue - a.revenue);
  }, [rangeFilteredLeads, campaigns]);

  // City Performance Report
  const cityReportRows = useMemo(() => {
    const map = new Map<
      string,
      { city: string; leads: number; cardsSaved: number; won: number; revenue: number; pipeline: number }
    >();

    for (const lead of rangeFilteredLeads) {
      const cityKey = lead.city.trim() || 'Unspecified City';
      const row = map.get(cityKey) ?? {
        city: cityKey,
        leads: 0,
        cardsSaved: 0,
        won: 0,
        revenue: 0,
        pipeline: 0,
      };
      row.leads += 1;
      if (lead.visitingCardStatus === 'card_received') row.cardsSaved += 1;
      if (lead.stage === 'won') {
        row.won += 1;
        row.revenue += lead.dealValue || 0;
      } else if (lead.stage !== 'lost') {
        row.pipeline += lead.dealValue || 0;
      }
      map.set(cityKey, row);
    }

    return Array.from(map.values()).sort((a, b) => b.leads - a.leads || b.revenue - a.revenue);
  }, [rangeFilteredLeads]);

  const handleExportReportCsv = () => {
    const escapeCsv = (val: string | number) => {
      const s = String(val ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };

    const lines: string[] = [
      'CRM Performance Report Summary',
      `Date Range,${dateRange === 'all' ? 'All Time' : dateRange}`,
      `Total Leads,${kpis.total}`,
      `Won Leads,${kpis.wonCount}`,
      `Win Rate %,${kpis.winRate}%`,
      `Visiting Cards Captured,${kpis.cardsSaved} (${kpis.cardRate}%)`,
      `Closed Revenue INR,${kpis.wonRevenue}`,
      `Active Pipeline INR,${kpis.activePipelineValue}`,
      `Collected Invoices INR,${kpis.paidInvoicesAmount}`,
      `Pending Invoices INR,${kpis.pendingInvoicesAmount}`,
      '',
      'Campaign / Source Report',
      'Campaign,Platform,Leads,Visiting Cards,Won Deals,Conversion %,Ad Spend (INR),Cost Per Lead (INR),Revenue (INR)',
      ...campaignReportRows.map((r) => {
        const conv = r.leads > 0 ? Math.round((r.won / r.leads) * 100) : 0;
        const cpl = r.leads > 0 && r.spend > 0 ? Math.round(r.spend / r.leads) : 0;
        return [
          r.name,
          r.platform,
          r.leads,
          r.cardsSaved,
          r.won,
          `${conv}%`,
          r.spend,
          cpl,
          r.revenue,
        ]
          .map(escapeCsv)
          .join(',');
      }),
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crm-inbox-report-${getTodayISO()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify('Inbox report CSV downloaded.');
  };

  return (
    <section aria-label="Inbox Reports Dashboard" className="space-y-4">
      {/* Dashboard Top Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <BarChart3 className="w-4 h-4 text-emerald-700 shrink-0" />
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-semibold text-slate-900">
              Inbox Reports Dashboard
            </h2>
            <p className="text-xs text-slate-500">
              {kpis.total} leads analyzed · {kpis.winRate}% win rate · {kpis.cardRate}% visiting cards captured
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Report date range"
            className="inline-flex items-center p-1 bg-slate-100 rounded-lg"
          >
            {(
              [
                { id: 'all', label: 'All Time' },
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7 Days' },
                { id: '30d', label: '30 Days' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDateRange(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  dateRange === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExportReportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Export Report
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            {collapsed ? (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                Show Charts
              </>
            ) : (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                Hide Charts
              </>
            )}
          </button>
        </div>
      </div>

      {/* Row 1: 5-Column Flat KPI Summary Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-5 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Total Leads</p>
          <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1">
            {kpis.total}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            <span className="font-mono-tabular font-medium text-blue-700">{kpis.newCount}</span> new ·{' '}
            <span className="font-mono-tabular font-medium text-emerald-700">{kpis.wonCount}</span> won
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Conversion Rate</p>
          <p className="font-mono-tabular text-2xl font-semibold text-emerald-700 mt-1">
            {kpis.winRate}%
          </p>
          <p className="text-xs text-slate-500 mt-1 truncate">
            Pipeline <span className="font-mono-tabular font-medium text-slate-700">{formatINR(kpis.activePipelineValue)}</span>
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Visiting Cards Saved</p>
          <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1">
            {kpis.cardsSaved}
            <span className="text-sm font-normal text-slate-400"> / {kpis.total}</span>
          </p>
          <p className="text-xs text-slate-500 mt-1">
            <span className="font-mono-tabular font-medium text-emerald-700">{kpis.cardRate}%</span> captured ·{' '}
            <span className="font-mono-tabular text-amber-700">{kpis.cardsPending + kpis.cardsRequested}</span> pending
          </p>
        </div>

        <div className="p-4 sm:p-5">
          <p className="text-xs font-medium text-slate-500">Follow-ups Due</p>
          <p
            className={`font-mono-tabular text-2xl font-semibold mt-1 ${
              kpis.overdueCount > 0
                ? 'text-rose-700'
                : kpis.todayCount > 0
                  ? 'text-amber-700'
                  : 'text-slate-900'
            }`}
          >
            {kpis.followUpsDue}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            <span className="font-mono-tabular text-rose-700">{kpis.overdueCount}</span> overdue ·{' '}
            <span className="font-mono-tabular text-amber-700">{kpis.todayCount}</span> today
          </p>
        </div>

        <div className="p-4 sm:p-5 col-span-2 lg:col-span-1">
          <p className="text-xs font-medium text-slate-500">Closed Revenue</p>
          <p className="font-mono-tabular text-2xl font-semibold text-emerald-700 mt-1">
            {formatINR(kpis.wonRevenue)}
          </p>
          <p className="text-xs text-slate-500 mt-1 truncate">
            Bills paid <span className="font-mono-tabular font-medium text-slate-700">{formatINR(kpis.paidInvoicesAmount)}</span>
          </p>
        </div>
      </div>

      {/* Expandable Visual Reports & Breakdowns */}
      {!collapsed && (
        <div className="space-y-4">
          {/* Row 2: Two-Column Visual Analytics */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* LEFT (7 cols): Pipeline Stage Funnel / Daily Lead Trend Chart */}
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    {chartMode === 'funnel' ? 'Pipeline Stage Report' : 'Daily Lead & Visiting Card Trend'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {chartMode === 'funnel'
                      ? 'Click any stage bar below to filter the Leads Inbox table'
                      : 'New WhatsApp & Facebook Ad leads vs Visiting Cards captured per day'}
                  </p>
                </div>

                <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg shrink-0">
                  <button
                    type="button"
                    onClick={() => setChartMode('funnel')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      chartMode === 'funnel'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Stage Funnel
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('trend')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      chartMode === 'trend'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Daily Trend
                  </button>
                </div>
              </div>

              {rangeFilteredLeads.length === 0 ? (
                <div className="h-56 flex items-center justify-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                  No leads recorded in this date range yet.
                </div>
              ) : chartMode === 'funnel' ? (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={stageChartData}
                      margin={{ top: 8, right: 8, left: -20, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 11, fill: '#475569' }}
                        axisLine={{ stroke: '#e2e8f0' }}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: '#f8fafc' }}
                        contentStyle={{
                          borderRadius: '8px',
                          border: '1px solid #e2e8f0',
                          fontSize: '12px',
                        }}
                        formatter={(value, _name, item) => {
                          const payload = item.payload as { value?: number; fullLabel?: string };
                          return [
                            `${value} leads (${formatINR(payload.value ?? 0)})`,
                            payload.fullLabel ?? 'Stage',
                          ];
                        }}
                      />
                      <Bar
                        dataKey="count"
                        radius={[6, 6, 0, 0]}
                        maxBarSize={44}
                        className="cursor-pointer"
                        onClick={(entry) => {
                          const clickedStage = (entry as unknown as { stageId?: LeadStage })
                            ?.stageId;
                          if (!clickedStage) return;
                          onSelectStageFilter(
                            activeStageFilter === clickedStage ? 'all' : clickedStage,
                          );
                        }}
                      >
                        {stageChartData.map((entry) => (
                          <Cell
                            key={entry.stageId}
                            fill={entry.fill}
                            fillOpacity={
                              activeStageFilter === 'all' || activeStageFilter === entry.stageId
                                ? 0.92
                                : 0.3
                            }
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={trendChartData}
                      margin={{ top: 8, right: 8, left: -20, bottom: 0 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: '#475569' }}
                        axisLine={{ stroke: '#e2e8f0' }}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fontSize: 11, fill: '#64748b' }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '8px',
                          border: '1px solid #e2e8f0',
                          fontSize: '12px',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="leads"
                        name="Total Leads"
                        stroke="#047857"
                        fill="#d1fae5"
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="cards"
                        name="Visiting Cards Saved"
                        stroke="#2563eb"
                        fill="#dbeafe"
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}

              {activeStageFilter !== 'all' && chartMode === 'funnel' && (
                <div className="flex items-center justify-between text-xs text-slate-600 pt-2 border-t border-slate-100">
                  <span>
                    Filtering inbox table by stage:{' '}
                    <strong className="text-slate-900">
                      {LEAD_STAGES.find((s) => s.id === activeStageFilter)?.label}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectStageFilter('all')}
                    className="font-medium text-emerald-700 hover:underline cursor-pointer"
                  >
                    Clear stage filter
                  </button>
                </div>
              )}
            </div>

            {/* RIGHT (5 cols): Source Share + Visiting Card & Billing Health */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Lead Source Report
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Where your WhatsApp &amp; Facebook Ad leads come from
                  </p>
                </div>

                {sourceBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">No source data for this period.</p>
                ) : (
                  <ul className="space-y-2.5">
                    {sourceBreakdown.map((item) => (
                      <li key={item.source} className="space-y-1">
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-medium text-slate-800 truncate">{item.label}</span>
                          <span className="font-mono-tabular text-slate-600 shrink-0">
                            <strong className="text-slate-900">{item.count}</strong> leads ·{' '}
                            {item.percent}%
                            {item.won > 0 ? ` · ${item.won} won` : ''}
                          </span>
                        </div>
                        <progress
                          max={100}
                          value={Math.max(item.percent, 2)}
                          className="w-full h-1.5 overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-slate-100 [&::-webkit-progress-value]:bg-emerald-600 [&::-moz-progress-bar]:bg-emerald-600"
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Bottom Hairline Summary: Visiting Cards & GST Billing */}
              <div className="pt-4 border-t border-slate-200 grid grid-cols-2 gap-4 text-xs">
                <div className="space-y-1">
                  <p className="font-semibold text-slate-800">Visiting Card Status</p>
                  <p className="text-slate-600 font-mono-tabular">
                    Saved: <strong className="text-emerald-700">{kpis.cardsSaved}</strong>
                  </p>
                  <p className="text-slate-600 font-mono-tabular">
                    Requested: <strong className="text-blue-700">{kpis.cardsRequested}</strong> ·
                    Pending: <strong className="text-amber-700">{kpis.cardsPending}</strong>
                  </p>
                </div>
                <div className="space-y-1">
                  <p className="font-semibold text-slate-800">Invoice Collection</p>
                  <p className="text-slate-600 font-mono-tabular">
                    Paid: <strong className="text-emerald-700">{formatINR(kpis.paidInvoicesAmount)}</strong>
                  </p>
                  <p className="text-slate-600 font-mono-tabular">
                    Pending: <strong className="text-amber-700">{formatINR(kpis.pendingInvoicesAmount)}</strong>
                    {kpis.overdueInvoicesCount > 0 ? ` (${kpis.overdueInvoicesCount} overdue)` : ''}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Row 3: Campaign ROI & City-wise Performance Report Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  {breakdownTab === 'campaigns'
                    ? 'Facebook Ad Campaign & Source Report'
                    : 'City-Wise Lead & Revenue Report'}
                </h3>
                <p className="text-xs text-slate-500">
                  {breakdownTab === 'campaigns'
                    ? 'Compare leads, visiting cards captured, conversion rate, cost per lead, and closed revenue'
                    : 'Top cities generating inquiries and closed business'}
                </p>
              </div>

              <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setBreakdownTab('campaigns')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    breakdownTab === 'campaigns'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Campaign Report
                </button>
                <button
                  type="button"
                  onClick={() => setBreakdownTab('cities')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    breakdownTab === 'cities'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  City Report
                </button>
              </div>
            </div>

            {breakdownTab === 'campaigns' ? (
              campaignReportRows.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No campaign performance data available for this range.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-2.5 pl-5 pr-3">Campaign / Source</th>
                        <th className="py-2.5 px-3 text-right">Leads</th>
                        <th className="py-2.5 px-3 text-right">Cards Saved</th>
                        <th className="py-2.5 px-3 text-right">Won</th>
                        <th className="py-2.5 px-3 text-right">Win %</th>
                        <th className="py-2.5 px-3 text-right">Ad Spend</th>
                        <th className="py-2.5 px-3 text-right">CPL</th>
                        <th className="py-2.5 pl-3 pr-5 text-right">Revenue</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {campaignReportRows.slice(0, 8).map((row) => {
                        const conv = row.leads > 0 ? Math.round((row.won / row.leads) * 100) : 0;
                        const cpl =
                          row.leads > 0 && row.spend > 0 ? Math.round(row.spend / row.leads) : 0;
                        const isFiltered =
                          row.id !== 'unlinked' && activeCampaignFilter === row.id;

                        return (
                          <tr
                            key={`${row.id}_${row.name}`}
                            onClick={() => {
                              if (row.id !== 'unlinked') {
                                onSelectCampaignFilter(isFiltered ? 'all' : row.id);
                              }
                            }}
                            className={`transition-colors ${
                              row.id !== 'unlinked' ? 'cursor-pointer hover:bg-slate-50' : ''
                            } ${isFiltered ? 'bg-emerald-50/60' : ''}`}
                          >
                            <td className="py-2.5 pl-5 pr-3 max-w-[260px]">
                              <div className="font-medium text-slate-900 truncate">{row.name}</div>
                              <div className="text-[11px] text-slate-500">{row.platform}</div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                              {row.leads}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-700">
                              {row.cardsSaved}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-emerald-700">
                              {row.won}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-700">
                              {conv}%
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-600">
                              {row.spend > 0 ? formatINR(row.spend) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-600">
                              {cpl > 0 ? formatINR(cpl) : '—'}
                            </td>
                            <td className="py-2.5 pl-3 pr-5 text-right font-mono-tabular font-semibold text-slate-900">
                              {row.revenue > 0 ? formatINR(row.revenue) : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            ) : cityReportRows.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No city data recorded yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 pl-5 pr-3">City / Location</th>
                      <th className="py-2.5 px-3 text-right">Total Leads</th>
                      <th className="py-2.5 px-3 text-right">Visiting Cards</th>
                      <th className="py-2.5 px-3 text-right">Won Deals</th>
                      <th className="py-2.5 px-3 text-right">Active Pipeline</th>
                      <th className="py-2.5 pl-3 pr-5 text-right">Closed Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {cityReportRows.slice(0, 8).map((row) => (
                      <tr key={row.city} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pl-5 pr-3 font-medium text-slate-900">{row.city}</td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-slate-900">
                          {row.leads}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-700">
                          {row.cardsSaved}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular font-semibold text-emerald-700">
                          {row.won}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-600">
                          {row.pipeline > 0 ? formatINR(row.pipeline) : '—'}
                        </td>
                        <td className="py-2.5 pl-3 pr-5 text-right font-mono-tabular font-semibold text-emerald-700">
                          {row.revenue > 0 ? formatINR(row.revenue) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
