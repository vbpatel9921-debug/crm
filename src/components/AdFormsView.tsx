import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  Pencil,
  Plus,
  Power,
  Trash2,
  X,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  type Campaign,
  type Lead,
  type LeadForm,
  type WorkspaceSettings,
} from '../types/crm';
import {
  createLeadForm,
  deleteLeadForm,
  toggleLeadFormActive,
  updateLeadForm,
} from '../services/crmService';

interface Props {
  uid: string;
  forms: LeadForm[];
  campaigns: Campaign[];
  leads: Lead[];
  settings?: WorkspaceSettings;
  onNotify: (msg: string) => void;
}

export function AdFormsView({ uid, forms, campaigns, leads, settings, onNotify }: Props) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingForm, setEditingForm] = useState<LeadForm | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [headline, setHeadline] = useState('');
  const [description, setDescription] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [campaignName, setCampaignName] = useState('');
  const [askCity, setAskCity] = useState(true);
  const [askRequirement, setAskRequirement] = useState(true);
  const [customQuestion, setCustomQuestion] = useState('');
  const [submitButtonText, setSubmitButtonText] = useState('Get Quote on WhatsApp');
  const [thankYouMessage, setThankYouMessage] = useState(
    'Dhanyavaad! Aapki inquiry mil gayi hai. Hum jaldi aapko WhatsApp par details bhejenge.',
  );
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [redirectToWhatsapp, setRedirectToWhatsapp] = useState(true);
  const [active, setActive] = useState(true);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const formStats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const lead of leads) {
      if (lead.formId) {
        counts.set(lead.formId, (counts.get(lead.formId) ?? 0) + 1);
      }
    }
    return counts;
  }, [leads]);

  const totalFormLeads = useMemo(
    () => leads.filter((l) => l.source === 'facebook_lead_form').length,
    [leads],
  );

  const buildPublicFormUrl = (formId: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return `${origin}/?form=${encodeURIComponent(formId)}`;
  };

  const openCreateModal = () => {
    setEditingForm(null);
    setTitle('');
    setBusinessName(settings?.companyName || forms[0]?.businessName || '');
    setHeadline('');
    setDescription('Fill your details below to receive pricing and catalog directly on WhatsApp.');
    setCampaignId('');
    setCampaignName('');
    setAskCity(true);
    setAskRequirement(true);
    setCustomQuestion('');
    setSubmitButtonText('Get Quote on WhatsApp');
    setThankYouMessage(
      settings?.defaultAdFormThankYou ||
        'Dhanyavaad! Aapki inquiry mil gayi hai. Hum jaldi aapko WhatsApp par details bhejenge.',
    );
    setWhatsappNumber(settings?.businessWhatsapp || campaigns[0]?.whatsappNumber || '');
    setRedirectToWhatsapp(true);
    setActive(true);
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (form: LeadForm) => {
    setEditingForm(form);
    setTitle(form.title);
    setBusinessName(form.businessName);
    setHeadline(form.headline);
    setDescription(form.description);
    setCampaignId(form.campaignId);
    setCampaignName(form.campaignName);
    setAskCity(form.askCity);
    setAskRequirement(form.askRequirement);
    setCustomQuestion(form.customQuestion);
    setSubmitButtonText(form.submitButtonText);
    setThankYouMessage(form.thankYouMessage);
    setWhatsappNumber(form.whatsappNumber);
    setRedirectToWhatsapp(form.redirectToWhatsapp);
    setActive(form.active);
    setError(null);
    setModalOpen(true);
  };

  const handleCampaignSelect = (selectedId: string) => {
    setCampaignId(selectedId);
    const match = campaigns.find((c) => c.id === selectedId);
    if (match) {
      setCampaignName(match.name);
      if (!whatsappNumber && match.whatsappNumber) {
        setWhatsappNumber(match.whatsappNumber);
      }
    } else {
      setCampaignName('');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title,
        businessName,
        headline,
        description,
        campaignId,
        campaignName,
        askCity,
        askRequirement,
        customQuestion,
        submitButtonText,
        thankYouMessage,
        whatsappNumber,
        redirectToWhatsapp,
        active,
      };
      if (editingForm) {
        await updateLeadForm(editingForm.id, payload);
        onNotify(`Updated Facebook Ad Form "${title}".`);
      } else {
        await createLeadForm(uid, payload);
        onNotify(`Created Facebook Ad Form "${title}". Copy its link to paste in Meta Ads Manager.`);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save form.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyUrl = async (formId: string) => {
    try {
      await navigator.clipboard.writeText(buildPublicFormUrl(formId));
      setCopiedId(formId);
      onNotify('Meta Ad Form link copied! Paste it into your Facebook Ad Website URL.');
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onNotify('Unable to copy link to clipboard.');
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Header Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Total Meta Ad Forms</p>
          <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1.5">
            {forms.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {forms.filter((f) => f.active).length} active links accepting leads
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Auto-Captured Form Leads</p>
          <p className="font-mono-tabular text-2xl font-semibold text-emerald-700 mt-1.5">
            {totalFormLeads}
          </p>
          <p className="text-xs text-slate-500 mt-1">Synced directly into Leads Inbox</p>
        </div>
        <div className="p-5 flex flex-col justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">How to use in Facebook Ads</p>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Create a form, copy its public link, and paste it as your Website URL in Meta Ads Manager.
            </p>
          </div>
          <div className="pt-3">
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Create Ad Lead Form
            </button>
          </div>
        </div>
      </div>

      {/* Forms Grid */}
      {forms.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-xl mx-auto space-y-3">
          <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="font-display text-base font-semibold text-slate-900">
            No Facebook Ad Lead Forms yet
          </h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            Create a mobile-friendly inquiry form, copy the link into your Facebook or Instagram Ad, and every viewer who submits it will land directly in your CRM as a New Lead.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Create Your First Ad Form
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {forms.map((form) => {
            const shareUrl = buildPublicFormUrl(form.id);
            const submissions = formStats.get(form.id) ?? 0;

            return (
              <div
                key={form.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="font-display text-base font-semibold text-slate-900 truncate">
                          {form.title}
                        </h3>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            form.active ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {form.active ? 'Active' : 'Paused'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        {form.businessName}
                        {form.campaignName ? ` · Linked to ${form.campaignName}` : ''}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono-tabular text-lg font-semibold text-slate-900">
                        {submissions}
                      </p>
                      <p className="text-[11px] text-slate-500">submissions</p>
                    </div>
                  </div>

                  <p className="text-sm text-slate-700 line-clamp-2">{form.headline}</p>

                  {/* Copyable Meta Ad Link */}
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex items-center justify-between gap-2">
                    <code className="text-xs font-mono-tabular text-slate-700 truncate flex-1">
                      {shareUrl}
                    </code>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleCopyUrl(form.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                      >
                        {copiedId === form.id ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy Link
                          </>
                        )}
                      </button>
                      <a
                        href={shareUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open live form preview"
                        className="p-1.5 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  </div>
                </div>

                {/* Actions Footer */}
                <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditModal(form)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void toggleLeadFormActive(form.id, !form.active).then(() =>
                          onNotify(form.active ? 'Form paused.' : 'Form activated.'),
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      <Power className="w-3.5 h-3.5" />
                      {form.active ? 'Pause' : 'Activate'}
                    </button>
                  </div>

                  {confirmDeleteId === form.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1 text-slate-600 hover:underline cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void deleteLeadForm(form.id).then(() => {
                            setConfirmDeleteId(null);
                            onNotify(`Deleted form "${form.title}".`);
                          })
                        }
                        className="px-2.5 py-1 font-semibold text-white bg-rose-600 rounded-md hover:bg-rose-700 cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(form.id)}
                      className="inline-flex items-center gap-1 text-rose-700 hover:text-rose-800 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl my-8 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {editingForm ? 'Edit Facebook Ad Lead Form' : 'Create Facebook Ad Lead Form'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              {error && (
                <div className="p-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Internal Form Title *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.formTitleMax}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Diwali Offer FB Lead Form"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Business / Brand Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.businessNameMax}
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="e.g. Shreeji Enterprises"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Public Form Headline *
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.formHeadlineMax}
                  value={headline}
                  onChange={(e) => setHeadline(e.target.value)}
                  placeholder="e.g. Get Wholesale Price List & Brochure on WhatsApp"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Short Description
                </label>
                <textarea
                  rows={2}
                  maxLength={BLUEPRINT_LIMITS.formDescriptionMax}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Link to Facebook Campaign
                  </label>
                  <select
                    value={campaignId}
                    onChange={(e) => handleCampaignSelect(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  >
                    <option value="">None / Standalone Form</option>
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Your WhatsApp Number (for post-submit chat)
                  </label>
                  <input
                    type="tel"
                    maxLength={BLUEPRINT_LIMITS.leadPhoneMax}
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="+91 98250 11223"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Custom Question (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.customQuestionMax}
                    value={customQuestion}
                    onChange={(e) => setCustomQuestion(e.target.value)}
                    placeholder="e.g. Monthly quantity or budget?"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Submit Button Label
                  </label>
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.submitBtnMax}
                    value={submitButtonText}
                    onChange={(e) => setSubmitButtonText(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={askCity}
                    onChange={(e) => setAskCity(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                  />
                  Ask for City
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={askRequirement}
                    onChange={(e) => setAskRequirement(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                  />
                  Ask for Requirement
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={redirectToWhatsapp}
                    onChange={(e) => setRedirectToWhatsapp(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                  />
                  Show WhatsApp button after submit
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Thank You Message
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.thankYouMax}
                  value={thankYouMessage}
                  onChange={(e) => setThankYouMessage(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving...' : editingForm ? 'Update Form' : 'Create Form'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
