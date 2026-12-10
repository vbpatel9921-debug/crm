import { useMemo, useState } from 'react';
import { Calendar, Check, CheckCircle2, Loader2, MessageCircle, Phone } from 'lucide-react';
import {
  STAGE_MAP,
  type Lead,
  type ReplyTemplate,
} from '../types/crm';
import { addLeadActivity, updateLeadFollowUp } from '../services/crmService';
import type { SendWhatsAppRequest } from '../services/whatsappBridgeService';
import {
  addDaysISO,
  formatINR,
  formatShortDate,
  getFollowUpStatus,
  interpolateTemplate,
} from '../utils/whatsapp';

interface Props {
  uid: string;
  leads: Lead[];
  templates: ReplyTemplate[];
  onSelectLead: (lead: Lead) => void;
  onSendWhatsApp: (req: SendWhatsAppRequest) => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export function FollowUpsView({
  uid,
  leads,
  templates,
  onSelectLead,
  onSendWhatsApp,
  onNotify,
}: Props) {
  const defaultFollowUpTpl =
    templates.find((t) => t.category === 'followup')?.id ?? templates[0]?.id ?? '';
  const [selectedTplId, setSelectedTplId] = useState(defaultFollowUpTpl);
  const [sendingLeadId, setSendingLeadId] = useState<string | null>(null);
  const [sentLeadId, setSentLeadId] = useState<string | null>(null);

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTplId) ?? templates[0] ?? null,
    [templates, selectedTplId],
  );

  const buckets = useMemo(() => {
    const openLeads = leads.filter(
      (l) => l.stage !== 'won' && l.stage !== 'lost' && Boolean(l.nextFollowUp),
    );
    const overdue: Lead[] = [];
    const today: Lead[] = [];
    const upcoming: Lead[] = [];

    for (const lead of openLeads) {
      const status = getFollowUpStatus(lead.nextFollowUp);
      if (status === 'overdue') overdue.push(lead);
      else if (status === 'today') today.push(lead);
      else if (status === 'upcoming') upcoming.push(lead);
    }

    const byDate = (a: Lead, b: Lead) => a.nextFollowUp.localeCompare(b.nextFollowUp);
    overdue.sort(byDate);
    today.sort(byDate);
    upcoming.sort(byDate);

    return { overdue, today, upcoming };
  }, [leads]);

  const handleReschedule = async (lead: Lead, days: number) => {
    const nextDate = addDaysISO(days);
    await updateLeadFollowUp(lead.id, nextDate);
    onNotify(`Rescheduled ${lead.name} to ${formatShortDate(nextDate)}.`);
  };

  const handleMarkDone = async (lead: Lead) => {
    await updateLeadFollowUp(lead.id, '');
    await addLeadActivity(uid, lead.id, 'note', 'Marked scheduled follow-up as completed.');
    onNotify(`Cleared follow-up for ${lead.name}.`);
  };

  const handleWhatsAppFollowUp = async (lead: Lead, msg: string) => {
    if (sendingLeadId) return;
    setSendingLeadId(lead.id);
    try {
      const ok = await onSendWhatsApp({
        phone: lead.phone,
        message: msg,
        recipientName: lead.name,
        leadId: lead.id,
        activityLabel: `Sent follow-up message on WhatsApp (${activeTemplate ? activeTemplate.title : 'Quick Follow-up'}).`,
      });
      if (ok) {
        setSentLeadId(lead.id);
        setTimeout(() => setSentLeadId((prev) => (prev === lead.id ? null : prev)), 2200);
      }
    } finally {
      setSendingLeadId(null);
    }
  };

  const renderSection = (
    title: string,
    subtitle: string,
    items: Lead[],
    toneClass: string,
  ) => (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
        <div>
          <h3 className={`font-display text-sm font-semibold ${toneClass}`}>
            {title} ({items.length})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>
      </div>

      {items.length === 0 ? (
        <div className="px-5 py-6 text-xs text-slate-500">
          No leads in this queue right now.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((lead) => {
            const msg = activeTemplate
              ? interpolateTemplate(activeTemplate.body, lead)
              : `Hello ${lead.name.split(' ')[0]} ji, following up on your WhatsApp inquiry regarding ${lead.campaignName || 'our Facebook ad'}.`;
            const telHref = `tel:${lead.phone.replace(/[^0-9+]/g, '')}`;
            const isSending = sendingLeadId === lead.id;
            const isSent = sentLeadId === lead.id;

            return (
              <li
                key={lead.id}
                className="px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
              >
                <div
                  className="min-w-0 flex-1 cursor-pointer"
                  onClick={() => onSelectLead(lead)}
                >
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-medium text-sm text-slate-900">
                      {lead.name}
                    </span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className="text-xs font-mono-tabular text-slate-600">
                      {lead.phone}
                    </span>
                    <span className="text-xs text-slate-400">·</span>
                    <span className={`text-xs font-medium ${STAGE_MAP[lead.stage].textColor}`}>
                      {STAGE_MAP[lead.stage].label}
                    </span>
                    {lead.dealValue > 0 && (
                      <>
                        <span className="text-xs text-slate-400">·</span>
                        <span className="text-xs font-mono-tabular font-medium text-slate-700">
                          {formatINR(lead.dealValue)}
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-1 truncate">
                    Due <span className="font-mono-tabular font-medium text-slate-700">{formatShortDate(lead.nextFollowUp)}</span>
                    {' · '}
                    {lead.campaignName || 'Direct WhatsApp'}
                    {lead.notes ? ` · ${lead.notes}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => void handleWhatsAppFollowUp(lead, msg)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isSending ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Sending...
                      </>
                    ) : isSent ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Sent!
                      </>
                    ) : (
                      <>
                        <MessageCircle className="w-3.5 h-3.5" />
                        Send Follow-up
                      </>
                    )}
                  </button>

                  <a
                    href={telHref}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    Call
                  </a>

                  <button
                    type="button"
                    onClick={() => void handleReschedule(lead, 1)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                  >
                    +1 Day
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleReschedule(lead, 3)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                  >
                    +3 Days
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleMarkDone(lead)}
                    title="Clear follow-up date"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-700 bg-white border border-slate-200 rounded-lg hover:bg-emerald-50 whitespace-nowrap cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Done
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Calendar className="w-5 h-5 text-slate-500 mt-0.5 shrink-0" />
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Daily Follow-up Queue
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Choose a WhatsApp template below to pre-fill every “Send Follow-up” button automatically.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="followup-tpl" className="text-xs font-medium text-slate-600 whitespace-nowrap">
            Reply Template:
          </label>
          <select
            id="followup-tpl"
            value={selectedTplId}
            onChange={(e) => setSelectedTplId(e.target.value)}
            className="px-3 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg max-w-[220px] focus:outline-none focus:border-emerald-700"
          >
            {templates.length === 0 ? (
              <option value="">Default quick reminder</option>
            ) : (
              templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {renderSection(
        'Overdue Follow-ups',
        'Past their scheduled date — prioritize these leads first.',
        buckets.overdue,
        'text-rose-700',
      )}

      {renderSection(
        'Due Today',
        'Scheduled for today.',
        buckets.today,
        'text-amber-700',
      )}

      {renderSection(
        'Upcoming',
        'Scheduled for upcoming days.',
        buckets.upcoming,
        'text-slate-900',
      )}
    </div>
  );
}
