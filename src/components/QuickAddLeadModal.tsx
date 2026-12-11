import React, { useState } from 'react';
import { ClipboardPaste, Plus, X } from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  LEAD_STAGES,
  SOURCE_LABELS,
  type Campaign,
  type Lead,
  type LeadSource,
  type LeadStage,
} from '../types/crm';
import { createLead } from '../services/crmService';
import { addDaysISO, parseWhatsAppSnippet } from '../utils/whatsapp';
import { findDuplicateLead } from '../utils/leadDedupe';

interface Props {
  uid: string;
  leads?: Lead[];
  campaigns: Campaign[];
  defaultFollowUpDays?: number;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function QuickAddLeadModal({
  uid,
  leads = [],
  campaigns,
  defaultFollowUpDays = 0,
  onClose,
  onSuccess,
}: Props) {
  const [mode, setMode] = useState<'form' | 'paste'>('form');
  const [rawSnippet, setRawSnippet] = useState('');
  const [parseFeedback, setParseFeedback] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [firmName, setFirmName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [source, setSource] = useState<LeadSource>('facebook_ctwa');
  const [campaignId, setCampaignId] = useState('');
  const [campaignName, setCampaignName] = useState('');
  const [adName, setAdName] = useState('');
  const [stage, setStage] = useState<LeadStage>('new');
  const [dealValue, setDealValue] = useState('');
  const [nextFollowUp, setNextFollowUp] = useState(addDaysISO(defaultFollowUpDays));
  const [lastMessage, setLastMessage] = useState('');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeCampaigns = campaigns.filter((c) => c.status !== 'archived');

  const handleCampaignChange = (selectedId: string) => {
    setCampaignId(selectedId);
    const match = campaigns.find((c) => c.id === selectedId);
    if (match) {
      setCampaignName(match.name);
      setSource(match.platform);
    } else if (!selectedId) {
      setCampaignName('');
    }
  };

  const handleExtractSnippet = () => {
    if (!rawSnippet.trim()) {
      setParseFeedback('Paste a WhatsApp message or forwarded contact text first.');
      return;
    }
    const parsed = parseWhatsAppSnippet(rawSnippet);
    if (parsed.name) setName(parsed.name);
    if (parsed.phone) setPhone(parsed.phone);
    if (parsed.city) setCity(parsed.city);
    if (parsed.message) setLastMessage(parsed.message);

    // Match campaign if hint matches an existing campaign name
    if (parsed.campaignHint) {
      const matched = campaigns.find((c) =>
        c.name.toLowerCase().includes(parsed.campaignHint.toLowerCase()),
      );
      if (matched) {
        setCampaignId(matched.id);
        setCampaignName(matched.name);
        setSource(matched.platform);
      } else {
        setCampaignName(parsed.campaignHint);
      }
    }

    setParseFeedback('Details extracted below. Review and save the lead.');
    setMode('form');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const dupMatch = findDuplicateLead(leads, { phone, name, firmName });
    if (dupMatch) {
      setError(
        `Ye details pehle se CRM mein saved hain: "${dupMatch.lead.name}"${
          dupMatch.lead.firmName ? ` (${dupMatch.lead.firmName})` : ''
        } · ${dupMatch.lead.phone}. Duplicate entry add nahi hogi.`,
      );
      return;
    }

    setSaving(true);
    try {
      await createLead(uid, {
        name,
        firmName,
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
      onSuccess(`Lead "${name.trim()}" added to CRM.`);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add lead.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-lead-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl my-8 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 id="add-lead-title" className="font-display text-lg font-semibold text-slate-900">
              Add WhatsApp Ad Lead
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Log a lead arriving from Facebook / Instagram directly to WhatsApp
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 pt-4">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('form')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'form'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              Quick Entry Form
            </button>
            <button
              type="button"
              onClick={() => setMode('paste')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'paste'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              Paste from WhatsApp
            </button>
          </div>
        </div>

        {mode === 'paste' ? (
          <div className="p-6 space-y-4">
            <div>
              <label htmlFor="wa-paste" className="block text-sm font-medium text-slate-700 mb-1.5">
                Paste WhatsApp chat message or forwarded lead details
              </label>
              <textarea
                id="wa-paste"
                rows={6}
                value={rawSnippet}
                onChange={(e) => setRawSnippet(e.target.value)}
                placeholder={`Example:\n[10:24 AM, 10/12/2026] Suresh Patel: Hi, saw your Facebook Diwali Ad. Call me on +91 98250 54321. City: Surat`}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
              <p className="text-xs text-slate-500 mt-1.5">
                Automatically detects 10-digit or +91 phone numbers, WhatsApp sender names, city labels, and ad hints.
              </p>
            </div>
            {parseFeedback && (
              <p className="text-xs font-medium text-emerald-700">{parseFeedback}</p>
            )}
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setMode('form')}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Skip to Form
              </button>
              <button
                type="button"
                onClick={handleExtractSnippet}
                className="px-4 py-2 text-sm font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors cursor-pointer"
              >
                Extract Details
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 space-y-4">
            {parseFeedback && (
              <div className="px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                {parseFeedback}
              </div>
            )}
            {error && (
              <div className="px-3.5 py-2.5 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="lead-name" className="block text-xs font-medium text-slate-700 mb-1">
                  Customer Name *
                </label>
                <input
                  id="lead-name"
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.leadNameMax}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rajesh Patel"
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
              <div>
                <label htmlFor="lead-phone" className="block text-xs font-medium text-slate-700 mb-1">
                  WhatsApp Number *
                </label>
                <input
                  id="lead-phone"
                  type="tel"
                  required
                  maxLength={BLUEPRINT_LIMITS.leadPhoneMax}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98250 12345"
                  className="w-full px-3 py-2 text-sm font-mono-tabular text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
            </div>

            <div>
              <label htmlFor="lead-firm" className="block text-xs font-medium text-slate-700 mb-1">
                Firm / Business Name (optional)
              </label>
              <input
                id="lead-firm"
                type="text"
                maxLength={BLUEPRINT_LIMITS.firmNameMax}
                value={firmName}
                onChange={(e) => setFirmName(e.target.value)}
                placeholder="e.g. Patel Packaging Pvt Ltd"
                className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="lead-source" className="block text-xs font-medium text-slate-700 mb-1">
                  Ad Source Channel
                </label>
                <select
                  id="lead-source"
                  value={source}
                  onChange={(e) => setSource(e.target.value as LeadSource)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                >
                  {(Object.keys(SOURCE_LABELS) as LeadSource[]).map((key) => (
                    <option key={key} value={key}>
                      {SOURCE_LABELS[key]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="lead-campaign" className="block text-xs font-medium text-slate-700 mb-1">
                  Facebook / Meta Campaign
                </label>
                <select
                  id="lead-campaign"
                  value={campaignId}
                  onChange={(e) => handleCampaignChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                >
                  <option value="">None / Custom campaign label</option>
                  {activeCampaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="lead-city" className="block text-xs font-medium text-slate-700 mb-1">
                  City / Area
                </label>
                <input
                  id="lead-city"
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.leadCityMax}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Ahmedabad, Surat..."
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>

              <div>
                <label htmlFor="lead-adname" className="block text-xs font-medium text-slate-700 mb-1">
                  Ad Creative / Offer
                </label>
                <input
                  id="lead-adname"
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.adNameMax}
                  value={adName}
                  onChange={(e) => setAdName(e.target.value)}
                  placeholder="e.g. Video Offer 20%"
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>

              <div>
                <label htmlFor="lead-value" className="block text-xs font-medium text-slate-700 mb-1">
                  Est. Deal Value (₹)
                </label>
                <input
                  id="lead-value"
                  type="number"
                  min={0}
                  max={BLUEPRINT_LIMITS.maxAmount}
                  value={dealValue}
                  onChange={(e) => setDealValue(e.target.value)}
                  placeholder="25000"
                  className="w-full px-3 py-2 text-sm font-mono-tabular text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
            </div>

            {!campaignId && (
              <div>
                <label htmlFor="lead-campaign-custom" className="block text-xs font-medium text-slate-700 mb-1">
                  Custom Campaign Label (optional)
                </label>
                <input
                  id="lead-campaign-custom"
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.campaignNameMax}
                  value={campaignName}
                  onChange={(e) => setCampaignName(e.target.value)}
                  placeholder="e.g. Diwali Offer FB Ad"
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="lead-stage" className="block text-xs font-medium text-slate-700 mb-1">
                  Initial Stage
                </label>
                <select
                  id="lead-stage"
                  value={stage}
                  onChange={(e) => setStage(e.target.value as LeadStage)}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                >
                  {LEAD_STAGES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="lead-followup" className="block text-xs font-medium text-slate-700 mb-1">
                  Next Follow-up Date
                </label>
                <input
                  id="lead-followup"
                  type="date"
                  value={nextFollowUp}
                  onChange={(e) => setNextFollowUp(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
            </div>

            <div>
              <label htmlFor="lead-message" className="block text-xs font-medium text-slate-700 mb-1">
                First WhatsApp Message Received
              </label>
              <textarea
                id="lead-message"
                rows={2}
                maxLength={BLUEPRINT_LIMITS.lastMessageMax}
                value={lastMessage}
                onChange={(e) => setLastMessage(e.target.value)}
                placeholder="What did they message on WhatsApp?"
                className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
            </div>

            <div>
              <label htmlFor="lead-notes" className="block text-xs font-medium text-slate-700 mb-1">
                Sales Notes
              </label>
              <textarea
                id="lead-notes"
                rows={2}
                maxLength={BLUEPRINT_LIMITS.notesMax}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Budget, requirements, preferred call time..."
                className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving Lead...' : 'Save Lead'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
