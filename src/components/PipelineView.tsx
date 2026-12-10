import React, { useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CreditCard,
  Loader2,
  MessageCircle,
  Receipt,
  Search,
} from 'lucide-react';
import {
  LEAD_STAGES,
  SOURCE_LABELS,
  STAGE_MAP,
  VISITING_CARD_LABELS,
  type Campaign,
  type Lead,
  type LeadStage,
  type ReplyTemplate,
} from '../types/crm';
import { updateLeadStage, updateLeadVisitingCardStatus } from '../services/crmService';
import type { SendWhatsAppRequest } from '../services/whatsappBridgeService';
import {
  DEFAULT_VISITING_CARD_REQUEST_MSG,
  formatINR,
  formatShortDate,
  getFollowUpStatus,
  interpolateTemplate,
} from '../utils/whatsapp';

interface Props {
  uid: string;
  leads: Lead[];
  campaigns: Campaign[];
  templates: ReplyTemplate[];
  visitingCardRequestMsg?: string;
  onSelectLead: (lead: Lead) => void;
  onCreateInvoiceForLead: (lead: Lead) => void;
  onSendWhatsApp: (req: SendWhatsAppRequest) => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export function PipelineView({
  uid,
  leads,
  campaigns,
  templates,
  visitingCardRequestMsg,
  onSelectLead,
  onCreateInvoiceForLead,
  onSendWhatsApp,
  onNotify,
}: Props) {
  const [search, setSearch] = useState('');
  const [campaignFilter, setCampaignFilter] = useState('all');
  const [draggedLeadId, setDraggedLeadId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<LeadStage | null>(null);
  const [sendingLeadId, setSendingLeadId] = useState<string | null>(null);
  const [sentLeadId, setSentLeadId] = useState<string | null>(null);

  const greetingTemplate = useMemo(
    () => templates.find((t) => t.category === 'greeting') ?? templates[0] ?? null,
    [templates],
  );

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((lead) => {
      if (campaignFilter !== 'all' && lead.campaignId !== campaignFilter) return false;
      if (!q) return true;
      return (
        lead.name.toLowerCase().includes(q) ||
        (lead.firmName ?? '').toLowerCase().includes(q) ||
        lead.phone.toLowerCase().includes(q) ||
        lead.city.toLowerCase().includes(q) ||
        lead.campaignName.toLowerCase().includes(q)
      );
    });
  }, [leads, search, campaignFilter]);

  const summary = useMemo(() => {
    const activeLeads = filteredLeads.filter((l) => l.stage !== 'won' && l.stage !== 'lost');
    const openValue = activeLeads.reduce((s, l) => s + (l.dealValue || 0), 0);
    const wonLeads = filteredLeads.filter((l) => l.stage === 'won');
    const wonValue = wonLeads.reduce((s, l) => s + (l.dealValue || 0), 0);
    const quotedValue = filteredLeads
      .filter((l) => l.stage === 'quoted')
      .reduce((s, l) => s + (l.dealValue || 0), 0);
    const conversionRate =
      filteredLeads.length > 0 ? Math.round((wonLeads.length / filteredLeads.length) * 100) : 0;
    return { openValue, wonValue, quotedValue, conversionRate, activeCount: activeLeads.length };
  }, [filteredLeads]);

  const moveLeadToStage = async (lead: Lead, nextStage: LeadStage) => {
    if (lead.stage === nextStage) return;
    await updateLeadStage(uid, lead.id, nextStage, STAGE_MAP[nextStage].label);
    onNotify(`Moved ${lead.name} to ${STAGE_MAP[nextStage].label}.`);
  };

  const handleDrop = async (e: React.DragEvent, targetStage: LeadStage) => {
    e.preventDefault();
    setDragOverStage(null);
    const leadId = draggedLeadId || e.dataTransfer.getData('text/plain');
    setDraggedLeadId(null);
    if (!leadId) return;
    const lead = leads.find((l) => l.id === leadId);
    if (!lead) return;
    await moveLeadToStage(lead, targetStage);
  };

  const handleDirectWhatsAppClick = async (lead: Lead) => {
    if (sendingLeadId) return;
    const isAskingCard = lead.visitingCardStatus !== 'card_received';
    const body = isAskingCard
      ? interpolateTemplate(
          visitingCardRequestMsg || DEFAULT_VISITING_CARD_REQUEST_MSG,
          lead,
        )
      : greetingTemplate
        ? interpolateTemplate(greetingTemplate.body, lead)
        : `Namaste ${lead.name.split(' ')[0]} ji, following up on your inquiry.`;

    setSendingLeadId(lead.id);
    try {
      const ok = await onSendWhatsApp({
        phone: lead.phone,
        message: body,
        recipientName: lead.name,
        leadId: isAskingCard ? undefined : lead.id,
        activityLabel: isAskingCard
          ? undefined
          : `Sent WhatsApp message from Pipeline: "${body.slice(0, 120)}"`,
      });
      if (ok) {
        if (isAskingCard) {
          await updateLeadVisitingCardStatus(
            uid,
            lead.id,
            'card_requested',
            'Sent Visiting Card request message on WhatsApp from Pipeline.',
          );
        }
        setSentLeadId(lead.id);
        setTimeout(() => setSentLeadId((prev) => (prev === lead.id ? null : prev)), 2200);
      }
    } finally {
      setSendingLeadId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Pipeline Summary KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Active Pipeline Value</p>
          <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1.5">
            {formatINR(summary.openValue)}
          </p>
          <p className="text-xs text-slate-500 mt-1">{summary.activeCount} active deals</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Quote Sent Value</p>
          <p className="font-mono-tabular text-2xl font-semibold text-indigo-700 mt-1.5">
            {formatINR(summary.quotedValue)}
          </p>
          <p className="text-xs text-slate-500 mt-1">Ready for closing follow-up</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Closed Won Value</p>
          <p className="font-mono-tabular text-2xl font-semibold text-emerald-700 mt-1.5">
            {formatINR(summary.wonValue)}
          </p>
          <p className="text-xs text-slate-500 mt-1">Confirmed orders</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Win Conversion Rate</p>
          <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1.5">
            {summary.conversionRate}%
          </p>
          <p className="text-xs text-slate-500 mt-1">Drag cards across columns to update</p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search lead, firm name, phone, city..."
              className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700"
            />
          </div>

          <select
            aria-label="Filter pipeline by campaign"
            value={campaignFilter}
            onChange={(e) => setCampaignFilter(e.target.value)}
            className="px-3 py-2 text-sm text-slate-700 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-700 max-w-[240px]"
          >
            <option value="all">All Campaigns</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <p className="text-xs text-slate-500">
          Drag &amp; drop any lead card to change its pipeline stage
        </p>
      </div>

      {/* 7-Stage Drag & Drop Kanban Board */}
      <div className="overflow-x-auto pb-4">
        <div className="flex gap-4 min-w-max">
          {LEAD_STAGES.map((col) => {
            const colLeads = filteredLeads.filter((l) => l.stage === col.id);
            const colValue = colLeads.reduce((s, l) => s + (l.dealValue || 0), 0);
            const isOver = dragOverStage === col.id;

            return (
              <div
                key={col.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverStage !== col.id) setDragOverStage(col.id);
                }}
                onDragLeave={() => {
                  if (dragOverStage === col.id) setDragOverStage(null);
                }}
                onDrop={(e) => void handleDrop(e, col.id)}
                className={`w-76 shrink-0 rounded-xl border p-3 flex flex-col gap-3 transition-colors ${
                  isOver
                    ? 'bg-emerald-50/70 border-emerald-400'
                    : 'bg-slate-100/75 border-slate-200'
                }`}
              >
                <div className="flex items-center justify-between px-1 pb-2 border-b border-slate-200/80">
                  <div>
                    <h3 className={`font-display text-xs font-bold ${col.textColor}`}>
                      {col.label} ({colLeads.length})
                    </h3>
                    <p className="text-[11px] font-mono-tabular text-slate-500 mt-0.5">
                      {formatINR(colValue)}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5 min-h-[160px]">
                  {colLeads.length === 0 ? (
                    <div className="text-xs text-slate-400 text-center py-8 border border-dashed border-slate-200 rounded-lg">
                      Drop lead here
                    </div>
                  ) : (
                    colLeads.map((lead) => {
                      const followUpStatus =
                        lead.stage === 'won' || lead.stage === 'lost'
                          ? 'none'
                          : getFollowUpStatus(lead.nextFollowUp);
                      const cardStatus = lead.visitingCardStatus ?? 'pending_card';
                      const cardMeta = VISITING_CARD_LABELS[cardStatus];

                      return (
                        <div
                          key={lead.id}
                          draggable
                          onDragStart={(e) => {
                            setDraggedLeadId(lead.id);
                            e.dataTransfer.setData('text/plain', lead.id);
                            e.dataTransfer.effectAllowed = 'move';
                          }}
                          onDragEnd={() => {
                            setDraggedLeadId(null);
                            setDragOverStage(null);
                          }}
                          onClick={() => onSelectLead(lead)}
                          className={`bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5 hover:border-slate-300 transition-colors cursor-grab active:cursor-grabbing ${
                            draggedLeadId === lead.id ? 'opacity-50' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {lead.name}
                              </p>
                              {lead.firmName && (
                                <p className="text-xs text-slate-600 flex items-center gap-1 truncate mt-0.5">
                                  <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="truncate">{lead.firmName}</span>
                                </p>
                              )}
                              <p className="text-xs font-mono-tabular text-slate-500 truncate mt-0.5">
                                {lead.phone}
                                {lead.city ? ` · ${lead.city}` : ''}
                              </p>
                            </div>
                            {lead.dealValue > 0 && (
                              <span className="text-xs font-mono-tabular font-semibold text-slate-900 shrink-0">
                                {formatINR(lead.dealValue)}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-slate-500 truncate">
                              {lead.campaignName || SOURCE_LABELS[lead.source]}
                            </span>
                            <span className={`font-medium shrink-0 inline-flex items-center gap-1 ${cardMeta.textColor}`}>
                              <CreditCard className="w-3 h-3" />
                              {cardMeta.label}
                            </span>
                          </div>

                          {lead.nextFollowUp && followUpStatus !== 'none' && (
                            <p
                              className={`text-[11px] font-mono-tabular ${
                                followUpStatus === 'overdue'
                                  ? 'text-rose-700 font-semibold'
                                  : followUpStatus === 'today'
                                    ? 'text-amber-700 font-semibold'
                                    : 'text-slate-500'
                              }`}
                            >
                              Follow-up: {followUpStatus === 'today' ? 'Today' : formatShortDate(lead.nextFollowUp)}
                              {followUpStatus === 'overdue' ? ' (Overdue)' : ''}
                            </p>
                          )}

                          <div
                            className="flex items-center justify-between gap-1.5 pt-2 border-t border-slate-100"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <select
                              aria-label={`Stage for ${lead.name}`}
                              value={lead.stage}
                              onChange={(e) =>
                                void moveLeadToStage(lead, e.target.value as LeadStage)
                              }
                              className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-1.5 py-1 max-w-[105px] cursor-pointer"
                            >
                              {LEAD_STAGES.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.shortLabel}
                                </option>
                              ))}
                            </select>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onCreateInvoiceForLead(lead)}
                                title="Create GST Invoice"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                              >
                                <Receipt className="w-3 h-3" />
                                Bill
                              </button>

                              <button
                                type="button"
                                disabled={sendingLeadId !== null}
                                onClick={() => void handleDirectWhatsAppClick(lead)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-60 cursor-pointer"
                              >
                                {sendingLeadId === lead.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : sentLeadId === lead.id ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <MessageCircle className="w-3 h-3" />
                                )}
                                {sendingLeadId === lead.id
                                  ? '...'
                                  : sentLeadId === lead.id
                                    ? 'Sent'
                                    : cardStatus !== 'card_received'
                                      ? 'Ask Card'
                                      : 'WA'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
