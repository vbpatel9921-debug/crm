import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  CreditCard,
  Loader2,
  MessageCircle,
  Phone,
  QrCode,
  Receipt,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  LEAD_STAGES,
  SOURCE_LABELS,
  VISITING_CARD_LABELS,
  type ActivityType,
  type Campaign,
  type Lead,
  type LeadActivity,
  type LeadSource,
  type LeadStage,
  type ReplyTemplate,
  type VisitingCardStatus,
} from '../types/crm';
import {
  addLeadActivity,
  deleteLead,
  subscribeLeadActivities,
  updateLeadDetails,
  updateLeadVisitingCardStatus,
} from '../services/crmService';
import { generateAiWhatsAppDraft } from '../services/aiService';
import type { SendWhatsAppRequest } from '../services/whatsappBridgeService';
import {
  addDaysISO,
  DEFAULT_VISITING_CARD_REQUEST_MSG,
  formatTimestamp,
  interpolateTemplate,
} from '../utils/whatsapp';

interface Props {
  uid: string;
  lead: Lead;
  campaigns: Campaign[];
  templates: ReplyTemplate[];
  visitingCardRequestMsg?: string;
  waConnected: boolean;
  waConnectedPhone: string;
  onOpenWhatsAppQr: () => void;
  onSendWhatsApp: (req: SendWhatsAppRequest) => Promise<boolean>;
  onClose: () => void;
  onCreateInvoice?: (lead: Lead) => void;
  onNotify: (msg: string) => void;
}

export function LeadDetailDrawer({
  uid,
  lead,
  campaigns,
  templates,
  visitingCardRequestMsg,
  waConnected,
  waConnectedPhone,
  onOpenWhatsAppQr,
  onSendWhatsApp,
  onClose,
  onCreateInvoice,
  onNotify,
}: Props) {
  const [name, setName] = useState(lead.name);
  const [firmName, setFirmName] = useState(lead.firmName ?? '');
  const [visitingCardStatus, setVisitingCardStatus] = useState<VisitingCardStatus>(
    lead.visitingCardStatus ?? 'pending_card',
  );
  const [draftingAi, setDraftingAi] = useState(false);
  const [phone, setPhone] = useState(lead.phone);
  const [city, setCity] = useState(lead.city);
  const [source, setSource] = useState<LeadSource>(lead.source);
  const [campaignId, setCampaignId] = useState(lead.campaignId);
  const [campaignName, setCampaignName] = useState(lead.campaignName);
  const [adName, setAdName] = useState(lead.adName);
  const [stage, setStage] = useState<LeadStage>(lead.stage);
  const [dealValue, setDealValue] = useState(String(lead.dealValue || ''));
  const [nextFollowUp, setNextFollowUp] = useState(lead.nextFollowUp);
  const [lastMessage, setLastMessage] = useState(lead.lastMessage);
  const [notes, setNotes] = useState(lead.notes);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // WhatsApp Template Composer state
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    templates[0]?.id ?? '',
  );
  const [customReply, setCustomReply] = useState<string>(() =>
    templates[0]
      ? interpolateTemplate(templates[0].body, lead)
      : `Namaste ${lead.name.split(' ')[0]} ji, thank you for messaging us from our Facebook ad! How can we help you today?`,
  );
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [sendingWa, setSendingWa] = useState(false);
  const [sentWaOk, setSentWaOk] = useState(false);

  // Activity Log state
  const [activities, setActivities] = useState<LeadActivity[]>([]);
  const [newActivityType, setNewActivityType] = useState<ActivityType>('note');
  const [newActivityText, setNewActivityText] = useState('');
  const [addingActivity, setAddingActivity] = useState(false);

  useEffect(() => {
    setName(lead.name);
    setFirmName(lead.firmName ?? '');
    setVisitingCardStatus(lead.visitingCardStatus ?? 'pending_card');
    setPhone(lead.phone);
    setCity(lead.city);
    setSource(lead.source);
    setCampaignId(lead.campaignId);
    setCampaignName(lead.campaignName);
    setAdName(lead.adName);
    setStage(lead.stage);
    setDealValue(String(lead.dealValue || ''));
    setNextFollowUp(lead.nextFollowUp);
    setLastMessage(lead.lastMessage);
    setNotes(lead.notes);
    setConfirmDelete(false);
  }, [lead]);

  useEffect(() => {
    const unsubscribe = subscribeLeadActivities(uid, lead.id, setActivities);
    return unsubscribe;
  }, [uid, lead.id]);

  const handleTemplateSelect = (tplId: string) => {
    setSelectedTemplateId(tplId);
    const found = templates.find((t) => t.id === tplId);
    if (found) {
      setCustomReply(
        interpolateTemplate(found.body, {
          name,
          campaignName,
          city,
          adName,
        }),
      );
    }
  };

  const handleCampaignChange = (selectedId: string) => {
    setCampaignId(selectedId);
    const match = campaigns.find((c) => c.id === selectedId);
    if (match) {
      setCampaignName(match.name);
      setSource(match.platform);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await updateLeadDetails(lead.id, {
        name,
        firmName,
        visitingCardStatus,
        phone,
        city,
        source,
        campaignId,
        campaignName,
        adName,
        stage,
        dealValue: Number(dealValue) || 0,
        nextFollowUp,
        lastMessage,
        notes,
      });
      onNotify('Lead details saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSaving(false);
    }
  };

  const handleDraftWithAi = async () => {
    setDraftingAi(true);
    setError(null);
    try {
      const goal =
        visitingCardStatus !== 'card_received'
          ? 'Politely ask the customer to share their Visiting Card photo on WhatsApp so we can save their firm details and send the best quote'
          : 'Follow up warmly in Hinglish and move the lead toward closing';
      const res = await generateAiWhatsAppDraft({
        lead: {
          name,
          firmName,
          city,
          campaignName,
          stage,
          dealValue: Number(dealValue) || 0,
          lastMessage,
          notes,
        },
        goal,
        language: 'hinglish',
      });
      setCustomReply(res.draft);
      setSelectedTemplateId('');
      onNotify('AI WhatsApp reply drafted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate AI draft.');
    } finally {
      setDraftingAi(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteLead(lead.id);
      onNotify(`Deleted lead "${lead.name}".`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete lead.');
      setDeleting(false);
    }
  };

  const handleDirectSendWhatsApp = async () => {
    if (!customReply.trim() || sendingWa) return;
    setSendingWa(true);
    try {
      const tpl = templates.find((t) => t.id === selectedTemplateId);
      const activityLabel = tpl
        ? `Sent WhatsApp reply (${tpl.title}): "${customReply.slice(0, 140)}"`
        : `Sent WhatsApp message: "${customReply.slice(0, 140)}"`;
      const ok = await onSendWhatsApp({
        phone,
        message: customReply,
        recipientName: name,
        leadId: lead.id,
        activityLabel,
      });
      if (ok) {
        setSentWaOk(true);
        setTimeout(() => setSentWaOk(false), 2200);
      }
    } finally {
      setSendingWa(false);
    }
  };

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(customReply);
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 1800);
    } catch {
      onNotify('Could not access clipboard.');
    }
  };

  const handleAddActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newActivityText.trim()) return;
    setAddingActivity(true);
    try {
      await addLeadActivity(uid, lead.id, newActivityType, newActivityText);
      setNewActivityText('');
    } finally {
      setAddingActivity(false);
    }
  };

  const telHref = `tel:${phone.replace(/[^0-9+]/g, '')}`;
  const availableCampaigns = campaigns.filter(
    (c) => c.status !== 'archived' || c.id === campaignId,
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/35 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-lead-name"
    >
      <div className="bg-white w-full max-w-xl h-full border-l border-slate-200 flex flex-col overflow-hidden">
        {/* Drawer Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="drawer-lead-name"
              className="font-display text-lg font-semibold text-slate-900 truncate"
            >
              {lead.name}
            </h2>
            <p className="text-xs text-slate-500 font-mono-tabular mt-0.5 truncate">
              {lead.firmName ? `${lead.firmName} · ` : ''}
              {lead.phone} · {SOURCE_LABELS[lead.source]}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onCreateInvoice && (
              <button
                type="button"
                onClick={() => onCreateInvoice(lead)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Receipt className="w-3.5 h-3.5" />
                Invoice
              </button>
            )}
            <a
              href={telHref}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Phone className="w-3.5 h-3.5" />
              Call
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
          {/* Section 1: Instant WhatsApp Reply Composer */}
          <section className="p-6 bg-slate-50/70 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                WhatsApp Quick Reply
              </h3>
              {templates.length > 0 && (
                <select
                  aria-label="Select WhatsApp reply template"
                  value={selectedTemplateId}
                  onChange={(e) => handleTemplateSelect(e.target.value)}
                  className="text-xs text-slate-700 bg-white border border-slate-300 rounded-md px-2.5 py-1.5 max-w-[220px] focus:outline-none focus:border-emerald-700"
                >
                  <option value="">Custom message</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <textarea
              rows={3}
              value={customReply}
              onChange={(e) => setCustomReply(e.target.value)}
              className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              placeholder="Write a WhatsApp message..."
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={draftingAi}
                  onClick={() => void handleDraftWithAi()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-60 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {draftingAi ? 'Drafting...' : 'AI Reply'}
                </button>
                {visitingCardStatus !== 'card_received' && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomReply(
                        interpolateTemplate(
                          visitingCardRequestMsg || DEFAULT_VISITING_CARD_REQUEST_MSG,
                          {
                            name,
                            firmName,
                            campaignName,
                            city,
                            adName,
                          },
                        ),
                      );
                      setVisitingCardStatus('card_requested');
                      void updateLeadVisitingCardStatus(
                        uid,
                        lead.id,
                        'card_requested',
                        'Prepared Visiting Card request message in Quick Reply.',
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 cursor-pointer"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    Ask Visiting Card
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyMessage}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  {copiedMsg ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
              </div>

              <button
                type="button"
                disabled={sendingWa || !customReply.trim()}
                onClick={() => void handleDirectSendWhatsApp()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer"
              >
                {sendingWa ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Sending...
                  </>
                ) : sentWaOk ? (
                  <>
                    <Check className="w-4 h-4" />
                    Sent!
                  </>
                ) : (
                  <>
                    <MessageCircle className="w-4 h-4" />
                    Send on WhatsApp
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-0.5">
              {waConnected ? (
                <span>
                  Direct send active from connected WhatsApp:{' '}
                  <strong className="font-mono-tabular text-emerald-800">
                    {waConnectedPhone || 'WhatsApp Web'}
                  </strong>
                </span>
              ) : (
                <div className="flex items-center justify-between w-full gap-2">
                  <span className="text-amber-700">
                    Direct send ke liye apna WhatsApp Web QR connect karein.
                  </span>
                  <button
                    type="button"
                    onClick={onOpenWhatsAppQr}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline whitespace-nowrap cursor-pointer"
                  >
                    <QrCode className="w-3 h-3" />
                    Connect QR
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Section 2: Lead Profile Form */}
          <form onSubmit={handleSave} className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Lead &amp; Ad Attribution Details
              </h3>
              <button
                type="submit"
                disabled={saving}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>

            {error && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Pipeline Stage
                </label>
                <select
                  value={stage}
                  onChange={(e) => setStage(e.target.value as LeadStage)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                >
                  {LEAD_STAGES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Deal Value (₹)
                </label>
                <input
                  type="number"
                  min={0}
                  max={BLUEPRINT_LIMITS.maxAmount}
                  value={dealValue}
                  onChange={(e) => setDealValue(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Next Follow-up
                </label>
                <input
                  type="date"
                  value={nextFollowUp}
                  onChange={(e) => setNextFollowUp(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
                <div className="flex items-center gap-2 mt-1.5 text-xs text-slate-500">
                  <button
                    type="button"
                    onClick={() => setNextFollowUp(addDaysISO(1))}
                    className="hover:text-emerald-700 underline cursor-pointer"
                  >
                    Tomorrow
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => setNextFollowUp(addDaysISO(3))}
                    className="hover:text-emerald-700 underline cursor-pointer"
                  >
                    +3 days
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => setNextFollowUp('')}
                    className="hover:text-rose-700 underline cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  City / Location
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.leadCityMax}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Customer Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.leadNameMax}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  WhatsApp Number
                </label>
                <input
                  type="tel"
                  required
                  maxLength={BLUEPRINT_LIMITS.leadPhoneMax}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Firm / Company Name
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.firmNameMax}
                  value={firmName}
                  onChange={(e) => setFirmName(e.target.value)}
                  placeholder="From Visiting Card or Inquiry"
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Visiting Card Status
                </label>
                <select
                  value={visitingCardStatus}
                  onChange={(e) => setVisitingCardStatus(e.target.value as VisitingCardStatus)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                >
                  {(Object.keys(VISITING_CARD_LABELS) as VisitingCardStatus[]).map((k) => (
                    <option key={k} value={k}>
                      {VISITING_CARD_LABELS[k].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Campaign
                </label>
                <select
                  value={campaignId}
                  onChange={(e) => handleCampaignChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                >
                  <option value="">Unlinked / Custom</option>
                  {availableCampaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Ad Creative / Offer
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.adNameMax}
                  value={adName}
                  onChange={(e) => setAdName(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Initial / Latest WhatsApp Message
              </label>
              <textarea
                rows={2}
                maxLength={BLUEPRINT_LIMITS.lastMessageMax}
                value={lastMessage}
                onChange={(e) => setLastMessage(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Sales Notes
              </label>
              <textarea
                rows={3}
                maxLength={BLUEPRINT_LIMITS.notesMax}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
              />
            </div>
          </form>

          {/* Section 3: Activity Timeline */}
          <section className="p-6 space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Activity Log ({activities.length})
            </h3>

            <form onSubmit={handleAddActivity} className="flex flex-col sm:flex-row gap-2">
              <select
                aria-label="Activity type"
                value={newActivityType}
                onChange={(e) => setNewActivityType(e.target.value as ActivityType)}
                className="px-2.5 py-2 text-xs text-slate-700 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700 shrink-0"
              >
                <option value="note">Note</option>
                <option value="call">Phone Call</option>
                <option value="whatsapp">WhatsApp</option>
              </select>
              <input
                type="text"
                maxLength={BLUEPRINT_LIMITS.activitySummaryMax}
                value={newActivityText}
                onChange={(e) => setNewActivityText(e.target.value)}
                placeholder="Log call outcome, price shared, or reminder..."
                className="flex-1 px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
              />
              <button
                type="submit"
                disabled={addingActivity || !newActivityText.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                Log
              </button>
            </form>

            {activities.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">
                No activity logged yet. Send a WhatsApp message or record a call note above.
              </p>
            ) : (
              <ul className="space-y-3">
                {activities.map((act) => (
                  <li
                    key={act.id}
                    className="pb-3 border-b border-slate-100 last:border-b-0 last:pb-0"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 mb-1">
                      <span className="font-medium text-slate-700 capitalize">
                        {act.type.replace('_', ' ')}
                      </span>
                      <span className="font-mono-tabular">
                        {formatTimestamp(act.createdAt)}
                      </span>
                    </div>
                    <p className="text-sm text-slate-800 leading-snug">{act.summary}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Section 4: Danger Zone */}
          <section className="p-6 flex items-center justify-between gap-4">
            {!confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 hover:text-rose-800 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete this lead
              </button>
            ) : (
              <div className="flex items-center justify-between w-full gap-3">
                <span className="text-xs font-medium text-rose-700">
                  Permanently remove {lead.name}?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={handleDelete}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 rounded-md hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
                  >
                    {deleting ? 'Deleting...' : 'Confirm Delete'}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
