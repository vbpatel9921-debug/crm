import { useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CreditCard,
  Download,
  Kanban,
  List,
  Loader2,
  MessageCircle,
  Plus,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  LEAD_STAGES,
  SOURCE_LABELS,
  STAGE_MAP,
  VISITING_CARD_LABELS,
  type Campaign,
  type Invoice,
  type Lead,
  type LeadSource,
  type LeadStage,
  type ReplyTemplate,
} from '../types/crm';
import { updateLeadStage, updateLeadVisitingCardStatus } from '../services/crmService';
import type { SendWhatsAppRequest } from '../services/whatsappBridgeService';
import {
  DEFAULT_VISITING_CARD_REQUEST_MSG,
  exportLeadsToCsv,
  formatINR,
  formatShortDate,
  getFollowUpStatus,
  interpolateTemplate,
} from '../utils/whatsapp';
import { InboxReportsDashboard } from './InboxReportsDashboard';

interface Props {
  uid: string;
  leads: Lead[];
  campaigns: Campaign[];
  invoices: Invoice[];
  templates: ReplyTemplate[];
  visitingCardRequestMsg?: string;
  loading: boolean;
  seeding: boolean;
  onSelectLead: (lead: Lead) => void;
  onOpenAddLead: () => void;
  onSeedSample: () => void;
  onSendWhatsApp: (req: SendWhatsAppRequest) => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export function LeadsView({
  uid,
  leads,
  campaigns,
  invoices,
  templates,
  visitingCardRequestMsg,
  loading,
  seeding,
  onSelectLead,
  onOpenAddLead,
  onSeedSample,
  onSendWhatsApp,
  onNotify,
}: Props) {
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState<'all' | LeadStage>('all');
  const [campaignFilter, setCampaignFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | LeadSource>('all');
  const [viewMode, setViewMode] = useState<'table' | 'board'>('table');
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [sentKey, setSentKey] = useState<string | null>(null);

  const firstGreetingTemplate = useMemo(
    () => templates.find((t) => t.category === 'greeting') ?? templates[0] ?? null,
    [templates],
  );

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((lead) => {
      if (stageFilter !== 'all' && lead.stage !== stageFilter) return false;
      if (campaignFilter !== 'all') {
        if (campaignFilter === 'unlinked' && lead.campaignId) return false;
        if (campaignFilter !== 'unlinked' && lead.campaignId !== campaignFilter) return false;
      }
      if (sourceFilter !== 'all' && lead.source !== sourceFilter) return false;
      if (!q) return true;
      return (
        lead.name.toLowerCase().includes(q) ||
        (lead.firmName ?? '').toLowerCase().includes(q) ||
        lead.phone.toLowerCase().includes(q) ||
        lead.city.toLowerCase().includes(q) ||
        lead.campaignName.toLowerCase().includes(q) ||
        lead.adName.toLowerCase().includes(q) ||
        lead.lastMessage.toLowerCase().includes(q) ||
        lead.notes.toLowerCase().includes(q)
      );
    });
  }, [leads, search, stageFilter, campaignFilter, sourceFilter]);

  const handleInlineStageChange = async (lead: Lead, nextStage: LeadStage) => {
    if (lead.stage === nextStage) return;
    await updateLeadStage(uid, lead.id, nextStage, STAGE_MAP[nextStage].label);
    onNotify(`Moved ${lead.name} to ${STAGE_MAP[nextStage].label}.`);
  };

  const handleSendGreeting = async (lead: Lead) => {
    const key = `wa_${lead.id}`;
    if (sendingKey) return;
    const msg = firstGreetingTemplate
      ? interpolateTemplate(firstGreetingTemplate.body, lead)
      : `Namaste ${lead.name.split(' ')[0]} ji, thanks for your inquiry on WhatsApp!`;
    setSendingKey(key);
    try {
      const ok = await onSendWhatsApp({
        phone: lead.phone,
        message: msg,
        recipientName: lead.name,
        leadId: lead.id,
        activityLabel: `Sent quick WhatsApp message from Leads Inbox: "${msg.slice(0, 120)}"`,
      });
      if (ok) {
        setSentKey(key);
        setTimeout(() => setSentKey((prev) => (prev === key ? null : prev)), 2200);
      }
    } finally {
      setSendingKey(null);
    }
  };

  const handleSendAskCard = async (lead: Lead) => {
    const key = `card_${lead.id}`;
    if (sendingKey) return;
    const msg = interpolateTemplate(
      visitingCardRequestMsg || DEFAULT_VISITING_CARD_REQUEST_MSG,
      lead,
    );
    setSendingKey(key);
    try {
      const ok = await onSendWhatsApp({
        phone: lead.phone,
        message: msg,
        recipientName: lead.name,
      });
      if (ok) {
        await updateLeadVisitingCardStatus(
          uid,
          lead.id,
          'card_requested',
          'Sent Visiting Card request on WhatsApp from Leads Inbox.',
        );
        setSentKey(key);
        setTimeout(() => setSentKey((prev) => (prev === key ? null : prev)), 2200);
      }
    } finally {
      setSendingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Live Inbox Reports Dashboard */}
      <InboxReportsDashboard
        leads={leads}
        campaigns={campaigns}
        invoices={invoices}
        activeStageFilter={stageFilter}
        activeCampaignFilter={campaignFilter}
        onSelectStageFilter={setStageFilter}
        onSelectCampaignFilter={setCampaignFilter}
        onNotify={onNotify}
      />

      {/* Filter & View Controls Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, city, ad..."
              className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
            />
          </div>

          <select
            aria-label="Filter by stage"
            value={stageFilter}
            onChange={(e) => setStageFilter(e.target.value as 'all' | LeadStage)}
            className="px-3 py-2 text-sm text-slate-700 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
          >
            <option value="all">All Stages</option>
            {LEAD_STAGES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by campaign"
            value={campaignFilter}
            onChange={(e) => setCampaignFilter(e.target.value)}
            className="px-3 py-2 text-sm text-slate-700 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700 max-w-[200px]"
          >
            <option value="all">All Campaigns</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value="unlinked">Direct / Unlinked</option>
          </select>

          <select
            aria-label="Filter by source"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'all' | LeadSource)}
            className="px-3 py-2 text-sm text-slate-700 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
          >
            <option value="all">All Sources</option>
            {(Object.keys(SOURCE_LABELS) as LeadSource[]).map((key) => (
              <option key={key} value={key}>
                {SOURCE_LABELS[key]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'table'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Table
            </button>
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                viewMode === 'board'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              Pipeline
            </button>
          </div>

          {leads.length > 0 && (
            <button
              type="button"
              onClick={() => exportLeadsToCsv(filteredLeads)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          )}
        </div>
      </div>

      {/* Loading Skeleton */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
              <div className="space-y-2 flex-1">
                <div className="h-3.5 bg-slate-200 rounded w-40" />
                <div className="h-3 bg-slate-100 rounded w-64" />
              </div>
              <div className="h-3.5 bg-slate-100 rounded w-24" />
              <div className="h-7 bg-slate-100 rounded w-24" />
            </div>
          ))}
        </div>
      ) : leads.length === 0 ? (
        /* Empty State */
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-2xl mx-auto">
          <h3 className="font-display text-lg font-semibold text-slate-900">
            No WhatsApp leads logged yet
          </h3>
          <p className="text-sm text-slate-600 mt-2 max-w-md mx-auto leading-relaxed">
            Add your first lead arriving from a Facebook or Instagram ad — you can paste a raw WhatsApp message directly or load a ready-made sample workspace to explore the pipeline.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onOpenAddLead}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Add First Lead
            </button>
            <button
              type="button"
              onClick={onSeedSample}
              disabled={seeding}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <Sparkles className="w-4 h-4 text-slate-500" />
              {seeding ? 'Loading Sample Data...' : 'Load Sample FB Ad Leads'}
            </button>
          </div>
        </div>
      ) : filteredLeads.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
          <p className="text-sm font-medium text-slate-900">No leads match your filters</p>
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setStageFilter('all');
              setCampaignFilter('all');
              setSourceFilter('all');
            }}
            className="mt-3 text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
          >
            Reset all filters
          </button>
        </div>
      ) : viewMode === 'table' ? (
        /* High-Density Operational Data Table */
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 pl-5 pr-3">Lead &amp; WhatsApp</th>
                  <th className="py-3 px-3">Facebook Ad / Campaign</th>
                  <th className="py-3 px-3">Stage</th>
                  <th className="py-3 px-3">Follow-up</th>
                  <th className="py-3 px-3 text-right">Value (₹)</th>
                  <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredLeads.map((lead) => {
                  const followUpUrgency =
                    lead.stage === 'won' || lead.stage === 'lost'
                      ? 'none'
                      : getFollowUpStatus(lead.nextFollowUp);
                  const stageStyle = STAGE_MAP[lead.stage];

                  return (
                    <tr
                      key={lead.id}
                      onClick={() => onSelectLead(lead)}
                      className="hover:bg-slate-50/90 transition-colors cursor-pointer"
                    >
                      <td className="py-3 pl-5 pr-3 max-w-[270px]">
                        <div className="font-medium text-slate-900 truncate">
                          {lead.name}
                        </div>
                        {lead.firmName && (
                          <div className="text-xs text-slate-600 flex items-center gap-1 truncate mt-0.5">
                            <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="truncate">{lead.firmName}</span>
                          </div>
                        )}
                        <div className="text-xs text-slate-500 font-mono-tabular mt-0.5 truncate">
                          {lead.phone}
                          {lead.city ? ` · ${lead.city}` : ''}
                        </div>
                        <div className={`text-[11px] font-medium mt-0.5 inline-flex items-center gap-1 ${VISITING_CARD_LABELS[lead.visitingCardStatus ?? 'pending_card'].textColor}`}>
                          <CreditCard className="w-3 h-3" />
                          {VISITING_CARD_LABELS[lead.visitingCardStatus ?? 'pending_card'].label}
                        </div>
                        {lead.lastMessage && (
                          <div className="text-xs text-slate-500 truncate mt-0.5">
                            “{lead.lastMessage}”
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 max-w-[240px]">
                        <div className="text-sm text-slate-800 truncate">
                          {lead.campaignName || SOURCE_LABELS[lead.source]}
                        </div>
                        <div className="text-xs text-slate-500 truncate mt-0.5">
                          {SOURCE_LABELS[lead.source]}
                          {lead.adName ? ` · ${lead.adName}` : ''}
                        </div>
                      </td>

                      <td
                        className="py-3 px-3 whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <select
                          aria-label={`Change stage for ${lead.name}`}
                          value={lead.stage}
                          onChange={(e) =>
                            void handleInlineStageChange(lead, e.target.value as LeadStage)
                          }
                          className={`text-xs font-semibold bg-transparent border border-slate-200 rounded-md px-2 py-1 focus:outline-none focus:border-emerald-700 cursor-pointer ${stageStyle.textColor}`}
                        >
                          {LEAD_STAGES.map((s) => (
                            <option key={s.id} value={s.id} className="text-slate-900">
                              {s.label}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap text-xs font-mono-tabular">
                        {!lead.nextFollowUp ? (
                          <span className="text-slate-400">—</span>
                        ) : followUpUrgency === 'overdue' ? (
                          <span className="font-semibold text-rose-700">
                            {formatShortDate(lead.nextFollowUp)} · Overdue
                          </span>
                        ) : followUpUrgency === 'today' ? (
                          <span className="font-semibold text-amber-700">
                            Today
                          </span>
                        ) : (
                          <span className="text-slate-600">
                            {formatShortDate(lead.nextFollowUp)}
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                        {lead.dealValue > 0 ? formatINR(lead.dealValue) : '—'}
                      </td>

                      <td
                        className="py-3 pl-3 pr-5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {lead.visitingCardStatus !== 'card_received' && (
                            <button
                              type="button"
                              disabled={sendingKey !== null}
                              onClick={() => void handleSendAskCard(lead)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 disabled:opacity-60 transition-colors cursor-pointer"
                            >
                              {sendingKey === `card_${lead.id}` ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : sentKey === `card_${lead.id}` ? (
                                <Check className="w-3.5 h-3.5" />
                              ) : (
                                <CreditCard className="w-3.5 h-3.5" />
                              )}
                              {sendingKey === `card_${lead.id}`
                                ? 'Sending...'
                                : sentKey === `card_${lead.id}`
                                  ? 'Sent'
                                  : 'Ask Card'}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={sendingKey !== null}
                            onClick={() => void handleSendGreeting(lead)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-60 transition-colors cursor-pointer"
                          >
                            {sendingKey === `wa_${lead.id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : sentKey === `wa_${lead.id}` ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <MessageCircle className="w-3.5 h-3.5" />
                            )}
                            {sendingKey === `wa_${lead.id}`
                              ? 'Sending...'
                              : sentKey === `wa_${lead.id}`
                                ? 'Sent'
                                : 'WhatsApp'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="px-5 py-3 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between text-xs text-slate-500">
            <span>
              Showing <strong className="font-mono-tabular text-slate-700">{filteredLeads.length}</strong> of{' '}
              <strong className="font-mono-tabular text-slate-700">{leads.length}</strong> leads
            </span>
            <span>Click any lead row to open reply templates &amp; activity history</span>
          </div>
        </div>
      ) : (
        /* Pipeline Board View */
        <div className="overflow-x-auto pb-4">
          <div className="flex gap-4 min-w-max">
            {LEAD_STAGES.map((col) => {
              const colLeads = filteredLeads.filter((l) => l.stage === col.id);
              const colValue = colLeads.reduce((s, l) => s + (l.dealValue || 0), 0);
              return (
                <div
                  key={col.id}
                  className="w-72 shrink-0 bg-slate-100/75 border border-slate-200 rounded-xl p-3 flex flex-col gap-3"
                >
                  <div className="flex items-center justify-between px-1">
                    <div>
                      <h3 className={`font-display text-xs font-bold ${col.textColor}`}>
                        {col.label} ({colLeads.length})
                      </h3>
                      <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                        {formatINR(colValue)}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {colLeads.length === 0 ? (
                      <p className="text-xs text-slate-400 text-center py-6">
                        No leads in {col.shortLabel}
                      </p>
                    ) : (
                      colLeads.map((lead) => (
                        <div
                          key={lead.id}
                          onClick={() => onSelectLead(lead)}
                          className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5 hover:border-slate-300 transition-colors cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {lead.name}
                              </p>
                              <p className="text-xs font-mono-tabular text-slate-500 truncate">
                                {lead.phone}
                              </p>
                            </div>
                            {lead.dealValue > 0 && (
                              <span className="text-xs font-mono-tabular font-semibold text-slate-800 shrink-0">
                                {formatINR(lead.dealValue)}
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-slate-500 truncate">
                            {lead.campaignName || SOURCE_LABELS[lead.source]}
                            {lead.city ? ` · ${lead.city}` : ''}
                          </p>

                          <div
                            className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <select
                              aria-label={`Move ${lead.name}`}
                              value={lead.stage}
                              onChange={(e) =>
                                void handleInlineStageChange(lead, e.target.value as LeadStage)
                              }
                              className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded px-1.5 py-1 max-w-[125px] cursor-pointer"
                            >
                              {LEAD_STAGES.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.shortLabel}
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              disabled={sendingKey !== null}
                              onClick={() => void handleSendGreeting(lead)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-60 cursor-pointer"
                            >
                              {sendingKey === `wa_${lead.id}` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : sentKey === `wa_${lead.id}` ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <MessageCircle className="w-3 h-3" />
                              )}
                              {sendingKey === `wa_${lead.id}`
                                ? 'Sending...'
                                : sentKey === `wa_${lead.id}`
                                  ? 'Sent'
                                  : 'Send WA'}
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
