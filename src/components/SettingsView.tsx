import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  Check,
  FileSpreadsheet,
  Image as ImageIcon,
  MessageCircle,
  Palette,
  Receipt,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  INVOICE_ACCENT_COLORS,
  type InvoiceAccentColor,
  type InvoiceTemplateId,
  type WorkspaceSettings,
} from '../types/crm';
import { saveWorkspaceSettings } from '../services/crmService';
import { saveWhatsAppAutomationSettings } from '../services/whatsappBridgeService';
import { getTodayISO, addDaysISO } from '../utils/whatsapp';
import { InvoiceDocument } from './InvoiceDocument';

interface Props {
  uid: string;
  settings: WorkspaceSettings;
  onNotify: (msg: string) => void;
}

type SettingsSection = 'branding' | 'invoice' | 'whatsapp' | 'forms_leads';

const TEMPLATE_OPTIONS: {
  id: InvoiceTemplateId;
  title: string;
  desc: string;
}[] = [
  {
    id: 'modern',
    title: 'Modern Brand Header',
    desc: 'Colored header banner with logo, clean GST breakdown & UPI footer.',
  },
  {
    id: 'classic',
    title: 'Classic GST Tax Invoice',
    desc: 'Bordered Indian tax invoice format with CGST/SGST split & signatory box.',
  },
  {
    id: 'minimal',
    title: 'Minimal Executive',
    desc: 'Clean high-whitespace editorial print design with crisp accent lines.',
  },
];

const SWATCH_BG: Record<InvoiceAccentColor, string> = {
  '#047857': 'bg-emerald-700',
  '#0f172a': 'bg-slate-900',
  '#1d4ed8': 'bg-blue-700',
  '#4338ca': 'bg-indigo-700',
  '#b45309': 'bg-amber-700',
  '#be123c': 'bg-rose-700',
};

/**
 * Resizes and compresses uploaded logo images cleanly so they load instantly
 * and always fit well within Firestore document size limits.
 */
function compressLogoImage(file: File, maxWidth = 360, maxHeight = 160): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      reject(new Error('Please upload a PNG, JPG, or WEBP logo image.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width, maxHeight / img.height);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const preferredMime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
        let dataUrl = canvas.toDataURL(preferredMime, 0.9);
        if (dataUrl.length > 260000) {
          dataUrl = canvas.toDataURL('image/webp', 0.82);
        }
        if (dataUrl.length > 340000) {
          reject(new Error('Logo image is too large. Try a simpler PNG/JPG logo.'));
          return;
        }
        resolve(dataUrl);
      };
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

export function SettingsView({ uid, settings, onNotify }: Props) {
  const [section, setSection] = useState<SettingsSection>('branding');

  const [crmName, setCrmName] = useState(settings.crmName);
  const [crmTagline, setCrmTagline] = useState(settings.crmTagline);
  const [crmLogoDataUrl, setCrmLogoDataUrl] = useState(settings.crmLogoDataUrl);

  const [companyName, setCompanyName] = useState(settings.companyName);
  const [companyLogoDataUrl, setCompanyLogoDataUrl] = useState(settings.companyLogoDataUrl);
  const [companyGstin, setCompanyGstin] = useState(settings.companyGstin);
  const [companyPhone, setCompanyPhone] = useState(settings.companyPhone);
  const [companyEmail, setCompanyEmail] = useState(settings.companyEmail);
  const [companyAddress, setCompanyAddress] = useState(settings.companyAddress);
  const [upiId, setUpiId] = useState(settings.upiId);
  const [bankDetails, setBankDetails] = useState(settings.bankDetails);
  const [invoiceTemplate, setInvoiceTemplate] = useState<InvoiceTemplateId>(
    settings.invoiceTemplate,
  );
  const [invoiceAccentColor, setInvoiceAccentColor] = useState<InvoiceAccentColor>(
    settings.invoiceAccentColor,
  );
  const [invoicePrefix, setInvoicePrefix] = useState(settings.invoicePrefix);
  const [defaultGstRate, setDefaultGstRate] = useState(settings.defaultGstRate);
  const [invoiceFooterNote, setInvoiceFooterNote] = useState(settings.invoiceFooterNote);
  const [authorizedSignatory, setAuthorizedSignatory] = useState(settings.authorizedSignatory);

  const [businessWhatsapp, setBusinessWhatsapp] = useState(settings.businessWhatsapp);
  const [visitingCardRequestMsg, setVisitingCardRequestMsg] = useState(
    settings.visitingCardRequestMsg,
  );
  const [defaultGreetingMsg, setDefaultGreetingMsg] = useState(settings.defaultGreetingMsg);

  const [defaultAdFormThankYou, setDefaultAdFormThankYou] = useState(
    settings.defaultAdFormThankYou,
  );
  const [defaultFollowUpDays, setDefaultFollowUpDays] = useState(settings.defaultFollowUpDays);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const crmLogoInputRef = useRef<HTMLInputElement | null>(null);
  const companyLogoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setCrmName(settings.crmName);
    setCrmTagline(settings.crmTagline);
    setCrmLogoDataUrl(settings.crmLogoDataUrl);
    setCompanyName(settings.companyName);
    setCompanyLogoDataUrl(settings.companyLogoDataUrl);
    setCompanyGstin(settings.companyGstin);
    setCompanyPhone(settings.companyPhone);
    setCompanyEmail(settings.companyEmail);
    setCompanyAddress(settings.companyAddress);
    setUpiId(settings.upiId);
    setBankDetails(settings.bankDetails);
    setInvoiceTemplate(settings.invoiceTemplate);
    setInvoiceAccentColor(settings.invoiceAccentColor);
    setInvoicePrefix(settings.invoicePrefix);
    setDefaultGstRate(settings.defaultGstRate);
    setInvoiceFooterNote(settings.invoiceFooterNote);
    setAuthorizedSignatory(settings.authorizedSignatory);
    setBusinessWhatsapp(settings.businessWhatsapp);
    setVisitingCardRequestMsg(settings.visitingCardRequestMsg);
    setDefaultGreetingMsg(settings.defaultGreetingMsg);
    setDefaultAdFormThankYou(settings.defaultAdFormThankYou);
    setDefaultFollowUpDays(settings.defaultFollowUpDays);
  }, [settings]);

  const handleUploadCrmLogo = async (file: File) => {
    setError(null);
    try {
      const dataUrl = await compressLogoImage(file, 280, 120);
      setCrmLogoDataUrl(dataUrl);
      onNotify('CRM logo uploaded — click Save Settings to apply.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload CRM logo.');
    }
  };

  const handleUploadCompanyLogo = async (file: File) => {
    setError(null);
    try {
      const dataUrl = await compressLogoImage(file, 360, 160);
      setCompanyLogoDataUrl(dataUrl);
      onNotify('Company invoice logo uploaded — preview updated live!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload company logo.');
    }
  };

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      await saveWorkspaceSettings(uid, {
        crmName,
        crmTagline,
        crmLogoDataUrl,
        companyName,
        companyLogoDataUrl,
        companyGstin,
        companyPhone,
        companyEmail,
        companyAddress,
        upiId,
        bankDetails,
        invoiceTemplate,
        invoiceAccentColor,
        invoicePrefix,
        defaultGstRate,
        invoiceFooterNote,
        authorizedSignatory,
        businessWhatsapp,
        visitingCardRequestMsg,
        defaultGreetingMsg,
        defaultAdFormThankYou,
        defaultFollowUpDays,
      });

      // Also sync the updated Visiting Card request message to the live WhatsApp QR bridge
      if (visitingCardRequestMsg.trim()) {
        void saveWhatsAppAutomationSettings({
          autoAskCard: true,
          autoCaptureCard: true,
          autoSaveTextLeads: true,
          customAskCardMsg: visitingCardRequestMsg,
        }).catch(() => {
          // ignore if WhatsApp bridge is idle
        });
      }

      onNotify('All CRM branding, invoice design, and workflow settings saved!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const liveDraftSettings: WorkspaceSettings = {
    ownerId: uid,
    crmName,
    crmTagline,
    crmLogoDataUrl,
    companyName,
    companyLogoDataUrl,
    companyGstin,
    companyPhone,
    companyEmail,
    companyAddress,
    upiId,
    bankDetails,
    invoiceTemplate,
    invoiceAccentColor,
    invoicePrefix,
    defaultGstRate,
    invoiceFooterNote,
    authorizedSignatory,
    businessWhatsapp,
    visitingCardRequestMsg,
    defaultGreetingMsg,
    defaultAdFormThankYou,
    defaultFollowUpDays,
  };

  const previewSubtotal = 25000;
  const previewTax = Math.round((previewSubtotal * defaultGstRate) / 100);
  const samplePreviewInvoice = {
    invoiceNumber: `${invoicePrefix || 'INV-2026-'}001`,
    customerName: 'Rajesh Patel (Patel Traders)',
    customerPhone: '+91 98250 54321',
    customerCity: 'Ahmedabad',
    businessName: companyName || 'Your Business Studio',
    businessGstin: companyGstin,
    upiId,
    items: [
      { description: 'Wholesale Package — Premium Lot', qty: 10, unitPrice: 2000 },
      { description: 'Custom Branding & Dispatch', qty: 1, unitPrice: 5000 },
    ],
    subtotal: previewSubtotal,
    gstRate: defaultGstRate,
    taxAmount: previewTax,
    totalAmount: previewSubtotal + previewTax,
    issueDate: getTodayISO(),
    dueDate: addDaysISO(7),
    notes: invoiceFooterNote,
  };

  return (
    <form onSubmit={handleSaveAll} className="space-y-6">
      {/* Sticky Settings Section Nav & Master Save Button */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {[
            { id: 'branding' as const, label: 'CRM Name & Logo', icon: Palette },
            { id: 'invoice' as const, label: 'Invoice Template & Company Logo', icon: Receipt },
            { id: 'whatsapp' as const, label: 'WhatsApp & Visiting Card', icon: MessageCircle },
            { id: 'forms_leads' as const, label: 'FB Ad Forms & Leads', icon: FileSpreadsheet },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = section === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSection(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Saving Settings...' : 'Save All Settings'}
        </button>
      </div>

      {error && (
        <div className="p-3.5 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
          {error}
        </div>
      )}

      {/* ================================================================= */}
      {/* SECTION 1: CRM SYSTEM NAME & LOGO                                 */}
      {/* ================================================================= */}
      {section === 'branding' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                CRM System Branding (Name &amp; Logo)
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Yahan se aap poore CRM software ka naam aur sidebar logo change kar sakte hain — sidebar, top bar aur browser tab par live update hoga.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  CRM System Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={crmName}
                  onChange={(e) => setCrmName(e.target.value)}
                  placeholder="e.g. Patel Traders CRM"
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Short Tagline (optional)
                </label>
                <input
                  type="text"
                  maxLength={100}
                  value={crmTagline}
                  onChange={(e) => setCrmTagline(e.target.value)}
                  placeholder="e.g. Sales & WhatsApp Desk"
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            {/* CRM Logo Uploader */}
            <div className="space-y-2.5 pt-2 border-t border-slate-100">
              <label className="block text-xs font-medium text-slate-700">
                CRM Sidebar Logo (PNG, JPG, WEBP)
              </label>
              <div className="flex flex-wrap items-center gap-4">
                <div className="h-16 w-40 border border-slate-200 rounded-lg bg-slate-50 flex items-center justify-center p-2 overflow-hidden">
                  {crmLogoDataUrl ? (
                    <img
                      src={crmLogoDataUrl}
                      alt="CRM logo preview"
                      className="max-h-12 max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-xs text-slate-400 flex items-center gap-1.5">
                      <ImageIcon className="w-4 h-4" />
                      No logo uploaded
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={crmLogoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadCrmLogo(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => crmLogoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload CRM Logo
                  </button>
                  {crmLogoDataUrl && (
                    <button
                      type="button"
                      onClick={() => setCrmLogoDataUrl('')}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Tip: Square icon or horizontal transparent PNG works best in the sidebar header.
              </p>
            </div>
          </div>

          {/* Live Sidebar Header Preview */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Live Sidebar Brand Preview
            </h3>
            <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
              <div className="bg-white px-5 h-16 border-b border-slate-200 flex items-center gap-3">
                {crmLogoDataUrl && (
                  <img
                    src={crmLogoDataUrl}
                    alt="Preview"
                    className="h-8 w-8 rounded-md object-contain shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <p className="font-display text-base font-bold text-slate-900 truncate">
                    {crmName || 'AdFlow WA CRM'}
                  </p>
                  {crmTagline && (
                    <p className="text-[11px] text-slate-500 truncate">{crmTagline}</p>
                  )}
                </div>
              </div>
              <div className="p-4 space-y-2 text-xs text-slate-500">
                <div className="px-3 py-2 rounded-lg bg-emerald-50 text-emerald-900 font-medium">
                  Leads Inbox
                </div>
                <div className="px-3 py-2 rounded-lg">Pipeline</div>
                <div className="px-3 py-2 rounded-lg">WhatsApp Web QR</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SECTION 2: COMPANY PROFILE & INVOICE TEMPLATE DESIGNER            */}
      {/* ================================================================= */}
      {section === 'invoice' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Controls */}
          <div className="xl:col-span-6 space-y-5">
            {/* Company Info & Logo */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-slate-600" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Company Name, Logo &amp; Billing Profile
                </h2>
              </div>

              {/* Company Logo Upload */}
              <div className="flex flex-wrap items-center gap-4 pb-3 border-b border-slate-100">
                <div className="h-16 w-40 border border-slate-200 rounded-lg bg-slate-50 flex items-center justify-center p-2 overflow-hidden">
                  {companyLogoDataUrl ? (
                    <img
                      src={companyLogoDataUrl}
                      alt="Company invoice logo"
                      className="max-h-12 max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-xs text-slate-400 flex items-center gap-1.5">
                      <ImageIcon className="w-4 h-4" />
                      No invoice logo
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={companyLogoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadCompanyLogo(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => companyLogoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload Company Logo
                  </button>
                  {crmLogoDataUrl && !companyLogoDataUrl && (
                    <button
                      type="button"
                      onClick={() => setCompanyLogoDataUrl(crmLogoDataUrl)}
                      className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                    >
                      Use CRM Logo
                    </button>
                  )}
                  {companyLogoDataUrl && (
                    <button
                      type="button"
                      onClick={() => setCompanyLogoDataUrl('')}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Company / Firm Legal Name
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    placeholder="e.g. Shreeji Packaging Pvt Ltd"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Company GSTIN
                  </label>
                  <input
                    type="text"
                    maxLength={24}
                    value={companyGstin}
                    onChange={(e) => setCompanyGstin(e.target.value)}
                    placeholder="24ABCDE1234F1Z5"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Company Phone
                  </label>
                  <input
                    type="tel"
                    maxLength={24}
                    value={companyPhone}
                    onChange={(e) => setCompanyPhone(e.target.value)}
                    placeholder="+91 98250 11223"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Company Email
                  </label>
                  <input
                    type="email"
                    maxLength={120}
                    value={companyEmail}
                    onChange={(e) => setCompanyEmail(e.target.value)}
                    placeholder="billing@yourcompany.in"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Office / Factory Address
                </label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={companyAddress}
                  onChange={(e) => setCompanyAddress(e.target.value)}
                  placeholder="Shop 12, Ring Road, Surat, Gujarat 395002"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Default UPI ID
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="business@okaxis"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Authorized Signatory Name
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={authorizedSignatory}
                    onChange={(e) => setAuthorizedSignatory(e.target.value)}
                    placeholder="e.g. Vijay Patel (Director)"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Bank Account Details (printed on invoice)
                </label>
                <textarea
                  rows={2}
                  maxLength={300}
                  value={bankDetails}
                  onChange={(e) => setBankDetails(e.target.value)}
                  placeholder="HDFC Bank · A/C: 50200012345678 · IFSC: HDFC0001234"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            {/* Invoice Template Design & Numbering */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Invoice Template Design &amp; Defaults
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {TEMPLATE_OPTIONS.map((tpl) => {
                  const selected = invoiceTemplate === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => setInvoiceTemplate(tpl.id)}
                      className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                        selected
                          ? 'border-emerald-700 bg-emerald-50/50'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-900">{tpl.title}</span>
                        {selected && <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1 leading-snug">{tpl.desc}</p>
                    </button>
                  );
                })}
              </div>

              {/* Brand Accent Color Swatches */}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">
                  Invoice Brand Color
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {INVOICE_ACCENT_COLORS.map((c) => {
                    const selected = invoiceAccentColor === c.hex;
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        onClick={() => setInvoiceAccentColor(c.hex)}
                        className={`inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                          selected
                            ? 'border-slate-900 bg-slate-100 text-slate-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className={`w-3.5 h-3.5 rounded ${SWATCH_BG[c.hex]}`} />
                        {c.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Invoice Number Prefix
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={20}
                    value={invoicePrefix}
                    onChange={(e) => setInvoicePrefix(e.target.value)}
                    placeholder="INV-2026-"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Default GST Rate
                  </label>
                  <select
                    value={defaultGstRate}
                    onChange={(e) => setDefaultGstRate(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  >
                    {[0, 5, 12, 18, 28].map((r) => (
                      <option key={r} value={r}>
                        {r}% GST
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Default Invoice Terms / Footer Note
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={invoiceFooterNote}
                  onChange={(e) => setInvoiceFooterNote(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>
          </div>

          {/* Right Live Invoice Preview */}
          <div className="xl:col-span-6 space-y-3 xl:sticky xl:top-20">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Live Invoice Template Preview
              </h3>
              <span className="text-xs text-slate-500 capitalize">
                Template: <strong>{invoiceTemplate}</strong>
              </span>
            </div>
            <InvoiceDocument
              invoice={samplePreviewInvoice}
              settings={liveDraftSettings}
              compact
            />
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SECTION 3: WHATSAPP & VISITING CARD AUTOMATION DEFAULTS           */}
      {/* ================================================================= */}
      {section === 'whatsapp' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-3xl space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              WhatsApp &amp; Visiting Card Automation Defaults
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Yahan jo WhatsApp number aur Visiting Card request message save karenge, woh poore CRM (Leads Inbox, Pipeline, WhatsApp Web QR Auto-Reply, FB Campaigns &amp; Ad Forms) mein automatically use hoga.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default Business WhatsApp Number
            </label>
            <input
              type="tel"
              maxLength={24}
              value={businessWhatsapp}
              onChange={(e) => setBusinessWhatsapp(e.target.value)}
              placeholder="+91 98250 11223"
              className="w-full max-w-sm px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Auto-fills in new Facebook Click-to-WhatsApp Campaigns and Public Meta Ad Forms.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default Visiting Card Auto-Request Message (supports {'{name}'})
            </label>
            <textarea
              rows={3}
              maxLength={800}
              value={visitingCardRequestMsg}
              onChange={(e) => setVisitingCardRequestMsg(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Used by WhatsApp Web QR auto-reply, Leads Inbox "Ask Card" button, and AI Visiting Card Queue.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default First Greeting Message (supports {'{name}'}, {'{campaign}'})
            </label>
            <textarea
              rows={3}
              maxLength={800}
              value={defaultGreetingMsg}
              onChange={(e) => setDefaultGreetingMsg(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
            />
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SECTION 4: FACEBOOK AD FORMS & LEAD DEFAULTS                      */}
      {/* ================================================================= */}
      {section === 'forms_leads' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-3xl space-y-5">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Facebook Ad Forms &amp; Lead Pipeline Defaults
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Naye Meta Ad Forms aur naye Leads create karte waqt yahan set kiye defaults automatically fill ho jayenge.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default Meta Ad Form Thank You Message
            </label>
            <textarea
              rows={2}
              maxLength={300}
              value={defaultAdFormThankYou}
              onChange={(e) => setDefaultAdFormThankYou(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default Next Follow-up Date for New Leads
            </label>
            <select
              value={defaultFollowUpDays}
              onChange={(e) => setDefaultFollowUpDays(Number(e.target.value))}
              className="w-full max-w-xs px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
            >
              <option value={0}>Same Day (Today)</option>
              <option value={1}>Tomorrow (+1 Day)</option>
              <option value={2}>In 2 Days (+2 Days)</option>
              <option value={3}>In 3 Days (+3 Days)</option>
              <option value={7}>Next Week (+7 Days)</option>
            </select>
          </div>
        </div>
      )}
    </form>
  );
}
