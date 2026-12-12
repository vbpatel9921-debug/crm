import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  Globe,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Palette,
  Receipt,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  INVOICE_ACCENT_COLORS,
  type AiProviderMode,
  type InvoiceAccentColor,
  type InvoiceTemplateId,
  type WorkspaceSettings,
} from '../types/crm';
import { saveWorkspaceSettings } from '../services/crmService';
import {
  fetchIntegrationStatus,
  syncAiProviderPreference,
  testAiIntegration,
  type IntegrationStatus,
  type IntegrationTestResult,
} from '../services/aiService';
import { saveWhatsAppAutomationSettings } from '../services/whatsappBridgeService';
import {
  exportFullCrmBackup,
  exportLeadsToCsv,
  importCrmBackup,
  parseCrmBackupFile,
  type CrmBackupPayload,
  type ImportProgress,
  type ImportSummary,
} from '../services/backupService';
import { getTodayISO, addDaysISO, cleanPhoneForWhatsApp } from '../utils/whatsapp';
import { InvoiceDocument } from './InvoiceDocument';

interface Props {
  uid: string;
  settings: WorkspaceSettings;
  dataCounts: {
    leads: number;
    campaigns: number;
    invoices: number;
    templates: number;
    forms: number;
  };
  onNotify: (msg: string) => void;
}

type SettingsSection = 'branding' | 'invoice' | 'whatsapp' | 'forms_leads' | 'api_meta' | 'backup';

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

export function SettingsView({ uid, settings, dataCounts, onNotify }: Props) {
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

  // AI Engine & Meta/Facebook non-secret settings
  const [aiProvider, setAiProvider] = useState<AiProviderMode>(settings.aiProvider || 'auto');
  const [metaPixelId, setMetaPixelId] = useState(settings.metaPixelId || '');
  const [metaPageUrl, setMetaPageUrl] = useState(settings.metaPageUrl || '');
  const [metaAdAccountId, setMetaAdAccountId] = useState(settings.metaAdAccountId || '');
  const [metaBusinessId, setMetaBusinessId] = useState(settings.metaBusinessId || '');

  const [integrationStatus, setIntegrationStatus] = useState<IntegrationStatus | null>(null);
  const [loadingIntegrationStatus, setLoadingIntegrationStatus] = useState(false);
  const [testingProvider, setTestingProvider] = useState<'gemini' | 'openai' | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<'gemini' | 'openai', IntegrationTestResult>>
  >({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Data Export & Import state
  const [exportingJson, setExportingJson] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [lastExportInfo, setLastExportInfo] = useState<string | null>(null);
  const [pendingBackup, setPendingBackup] = useState<CrmBackupPayload | null>(null);
  const [pendingBackupFileName, setPendingBackupFileName] = useState('');
  const [restoreSettingsOnImport, setRestoreSettingsOnImport] = useState(true);
  const [importingBackup, setImportingBackup] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  const crmLogoInputRef = useRef<HTMLInputElement | null>(null);
  const companyLogoInputRef = useRef<HTMLInputElement | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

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
    setAiProvider(settings.aiProvider || 'auto');
    setMetaPixelId(settings.metaPixelId || '');
    setMetaPageUrl(settings.metaPageUrl || '');
    setMetaAdAccountId(settings.metaAdAccountId || '');
    setMetaBusinessId(settings.metaBusinessId || '');
  }, [settings]);

  const loadIntegrationStatus = async () => {
    setLoadingIntegrationStatus(true);
    try {
      const status = await fetchIntegrationStatus();
      setIntegrationStatus(status);
    } catch {
      // ignore transient error
    } finally {
      setLoadingIntegrationStatus(false);
    }
  };

  useEffect(() => {
    if (section === 'api_meta') {
      void loadIntegrationStatus();
    }
  }, [section]);

  const handleTestProvider = async (target: 'gemini' | 'openai') => {
    setTestingProvider(target);
    try {
      const result = await testAiIntegration(target);
      setTestResults((prev) => ({ ...prev, [target]: result }));
      if (result.ok) {
        onNotify(
          `${target === 'gemini' ? 'Google Gemini' : 'OpenAI'} connected & working (${result.model || 'ready'})!`,
        );
      } else {
        onNotify(result.error || `${target === 'gemini' ? 'Gemini' : 'OpenAI'} test failed.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to test AI connection.';
      setTestResults((prev) => ({ ...prev, [target]: { ok: false, provider: target, error: msg } }));
      onNotify(msg);
    } finally {
      setTestingProvider(null);
    }
  };

  const handleCopyText = async (key: string, text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotify(`${label} copied!`);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2200);
    } catch {
      onNotify('Unable to copy automatically — please select and copy manually.');
    }
  };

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
        aiProvider,
        metaPixelId,
        metaPageUrl,
        metaAdAccountId,
        metaBusinessId,
      });

      // Sync chosen AI engine (Auto / Gemini / OpenAI) immediately to server & WhatsApp bridge
      void syncAiProviderPreference(aiProvider).catch(() => {
        // ignore if server is restarting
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

      onNotify('All CRM branding, API/Meta setup, invoice design, and workflow settings saved!');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportFullBackup = async () => {
    setExportingJson(true);
    setBackupError(null);
    try {
      const res = await exportFullCrmBackup(uid, settings);
      const msg = `Backup downloaded (${res.filename}) — ${res.counts.leads} Leads, ${res.counts.campaigns} Campaigns, ${res.counts.invoices} Invoices, ${res.counts.templates} Templates, ${res.counts.leadForms} Ad Forms & Settings.`;
      setLastExportInfo(msg);
      onNotify(`Full CRM backup downloaded: ${res.filename}`);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Unable to export CRM backup.');
    } finally {
      setExportingJson(false);
    }
  };

  const handleExportLeadsCsv = async () => {
    setExportingCsv(true);
    setBackupError(null);
    try {
      const res = await exportLeadsToCsv(uid);
      const msg = `Excel CSV downloaded (${res.filename}) — ${res.count} Leads exported.`;
      setLastExportInfo(msg);
      onNotify(`Exported ${res.count} leads to ${res.filename}`);
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Unable to export leads CSV.');
    } finally {
      setExportingCsv(false);
    }
  };

  const handleSelectBackupFile = async (file: File) => {
    setBackupError(null);
    setImportSummary(null);
    setImportProgress(null);
    try {
      const parsed = await parseCrmBackupFile(file);
      setPendingBackup(parsed);
      setPendingBackupFileName(file.name);
      onNotify(`Backup file ready: ${parsed.leads.length} leads found.`);
    } catch (err) {
      setPendingBackup(null);
      setPendingBackupFileName('');
      setBackupError(err instanceof Error ? err.message : 'Unable to read backup file.');
    }
  };

  const handleRunBackupImport = async () => {
    if (!pendingBackup || importingBackup) return;
    setImportingBackup(true);
    setBackupError(null);
    setImportSummary(null);
    try {
      const result = await importCrmBackup(uid, pendingBackup, {
        restoreSettings: restoreSettingsOnImport,
        onProgress: (prog) => setImportProgress(prog),
      });
      setImportSummary(result);
      setPendingBackup(null);
      setPendingBackupFileName('');
      onNotify(
        `Import complete! ${result.leadsImported} Leads, ${result.campaignsImported} Campaigns, ${result.invoicesImported} Invoices imported.`,
      );
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Unable to import backup data.');
    } finally {
      setImportingBackup(false);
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
    aiProvider,
    metaPixelId,
    metaPageUrl,
    metaAdAccountId,
    metaBusinessId,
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
            { id: 'api_meta' as const, label: 'API & Meta Setup', icon: Cpu },
            { id: 'backup' as const, label: 'Export & Import Data', icon: Database },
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

        {section !== 'backup' && (
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving Settings...' : 'Save All Settings'}
          </button>
        )}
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

          {/* Live Sidebar & Chrome Browser Tab Preview */}
          <div className="lg:col-span-5 space-y-4">
            {/* Chrome Browser Tab Preview */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Chrome Browser Tab Preview
                </h3>
                <span className="text-[11px] font-medium text-emerald-700">Auto-synced</span>
              </div>
              <div className="rounded-lg border border-slate-200 overflow-hidden bg-slate-200/80 pt-2 px-2">
                <div className="inline-flex items-center gap-2 bg-white rounded-t-lg px-3 py-1.5 border border-b-0 border-slate-200 max-w-[240px] shadow-xs">
                  {crmLogoDataUrl ? (
                    <img
                      src={crmLogoDataUrl}
                      alt="Browser tab icon preview"
                      className="w-4 h-4 rounded-xs object-contain shrink-0"
                    />
                  ) : (
                    <span className="w-4 h-4 rounded-xs bg-emerald-700 text-white text-[9px] font-bold flex items-center justify-center shrink-0">
                      C
                    </span>
                  )}
                  <span className="text-xs font-medium text-slate-800 truncate">
                    {crmName || 'AdFlow WA CRM'}
                  </span>
                </div>
                <div className="bg-white border-t border-slate-200 px-3 py-1.5 text-[11px] font-mono-tabular text-slate-400 truncate">
                  {typeof window !== 'undefined' ? window.location.origin : 'https://crm.somyatouchlaminate.com'}
                </div>
              </div>
              <p className="text-[11px] text-slate-500">
                Save karte hi yehi logo aur CRM naam Chrome ke upar browser tab mein live dikhega.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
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

      {/* ================================================================= */}
      {/* SECTION 5: API SETUP (GEMINI + OPENAI) & META / FACEBOOK SETUP    */}
      {/* ================================================================= */}
      {section === 'api_meta' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* LEFT: AI ENGINE SETUP (GOOGLE GEMINI + OPENAI) */}
          <section className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-700" />
                  AI Engine Setup (Google Gemini + OpenAI)
                </h2>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Visiting Card OCR scan, WhatsApp chat extraction aur AI reply drafts ke liye apna preferred AI engine chunein aur live connection test karein.
                </p>
              </div>
              <button
                type="button"
                disabled={loadingIntegrationStatus}
                onClick={() => void loadIntegrationStatus()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingIntegrationStatus ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            {/* AI Provider Mode Cards */}
            <div className="space-y-2.5">
              <label className="block text-xs font-medium text-slate-700">
                Active AI Engine Mode
              </label>
              <div className="grid grid-cols-1 gap-2.5">
                {[
                  {
                    id: 'auto' as const,
                    title: 'Auto Smart Mode (Gemini Primary + OpenAI Backup)',
                    desc: 'Gemini pehle chalega; agar Gemini quota limit (429) aaye ya key na ho toh automatically OpenAI par switch ho jayega.',
                  },
                  {
                    id: 'gemini' as const,
                    title: 'Google Gemini Only',
                    desc: 'Fast Gemini vision model — Visiting Card photos, bulk WhatsApp scans aur Hinglish replies ke liye.',
                  },
                  {
                    id: 'openai' as const,
                    title: `OpenAI Only (${integrationStatus?.openaiModel || 'gpt-4o-mini'})`,
                    desc: 'Saare Visiting Card scans, WhatsApp lead extraction aur AI Agent replies OpenAI se chalenge.',
                  },
                ].map((opt) => {
                  const selected = aiProvider === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAiProvider(opt.id)}
                      className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                        selected
                          ? 'border-emerald-700 bg-emerald-50/50'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">{opt.title}</span>
                        {selected && <Check className="w-4 h-4 text-emerald-700 shrink-0" />}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live Connection Status & Test Buttons */}
            <div className="border border-slate-200 rounded-xl divide-y divide-slate-200 bg-slate-50/50">
              {/* Google Gemini Row */}
              <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900">Google Gemini API</span>
                    <span
                      className={`text-[11px] font-medium ${
                        integrationStatus?.geminiConfigured ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {loadingIntegrationStatus && !integrationStatus
                        ? 'Checking...'
                        : integrationStatus?.geminiConfigured
                          ? 'Configured on server'
                          : 'Not configured on server'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Server secret: <code className="font-mono-tabular text-slate-700">GEMINI_API_KEY</code>
                  </p>
                  {testResults.gemini && (
                    <p
                      className={`text-[11px] mt-1.5 flex items-center gap-1 ${
                        testResults.gemini.ok ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {testResults.gemini.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {testResults.gemini.ok
                          ? `Verified (${testResults.gemini.model || 'gemini-2.5-flash'})`
                          : testResults.gemini.error}
                      </span>
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={testingProvider !== null}
                  onClick={() => void handleTestProvider('gemini')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
                >
                  {testingProvider === 'gemini' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                  )}
                  Test Gemini
                </button>
              </div>

              {/* OpenAI Row */}
              <div className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900">OpenAI API</span>
                    <span
                      className={`text-[11px] font-medium ${
                        integrationStatus?.openaiConfigured ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {loadingIntegrationStatus && !integrationStatus
                        ? 'Checking...'
                        : integrationStatus?.openaiConfigured
                          ? `Configured (${integrationStatus.openaiModel})`
                          : 'Not configured on server'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Server secrets: <code className="font-mono-tabular text-slate-700">OPENAI_API_KEY</code> &amp;{' '}
                    <code className="font-mono-tabular text-slate-700">OPENAI_MODEL</code>
                  </p>
                  {testResults.openai && (
                    <p
                      className={`text-[11px] mt-1.5 flex items-center gap-1 ${
                        testResults.openai.ok ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {testResults.openai.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {testResults.openai.ok
                          ? `Verified (${testResults.openai.model || 'gpt-4o-mini'})`
                          : testResults.openai.error}
                      </span>
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={testingProvider !== null}
                  onClick={() => void handleTestProvider('openai')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-60 cursor-pointer"
                >
                  {testingProvider === 'openai' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Cpu className="w-3.5 h-3.5 text-blue-700" />
                  )}
                  Test OpenAI
                </button>
              </div>
            </div>

            {/* Security Guidance Note */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2.5 text-xs text-slate-600">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Security ke liye private API keys (<code className="font-mono-tabular text-slate-800">GEMINI_API_KEY</code>,{' '}
                <code className="font-mono-tabular text-slate-800">OPENAI_API_KEY</code>, aur{' '}
                <code className="font-mono-tabular text-slate-800">WHATSAPP_ACCESS_TOKEN</code>) browser mein nahi balki hosting server ke{' '}
                <strong>Environment / Secrets</strong> (ya <code className="font-mono-tabular text-slate-800">.env</code> file) mein safe rakhi jaati hain. Yahan se aap engine switch aur live test kar sakte hain.
              </p>
            </div>
          </section>

          {/* RIGHT: META / FACEBOOK ADS & WHATSAPP CLOUD SETUP */}
          <section className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                <Globe className="w-4 h-4 text-blue-700" />
                Meta / Facebook Ads &amp; WhatsApp Setup
              </h2>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Apne Facebook Page, Meta Pixel aur Ad Account IDs yahan save karein, aur Meta Ads Manager / WhatsApp Cloud webhook ke ready links ek click mein copy karein.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Meta Pixel ID (optional)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={24}
                  value={metaPixelId}
                  onChange={(e) => setMetaPixelId(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="e.g. 123456789012345"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Meta Ad Account ID
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={metaAdAccountId}
                  onChange={(e) =>
                    setMetaAdAccountId(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ''))
                  }
                  placeholder="e.g. act_1234567890"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Meta Business Manager ID
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={40}
                  value={metaBusinessId}
                  onChange={(e) => setMetaBusinessId(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="e.g. 987654321098765"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Facebook / Instagram Page URL
                </label>
                <input
                  type="url"
                  maxLength={200}
                  value={metaPageUrl}
                  onChange={(e) => setMetaPageUrl(e.target.value)}
                  placeholder="https://www.facebook.com/yourpage"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
            </div>

            {/* Ready-to-Copy Meta Links */}
            <div className="space-y-3 pt-3 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800">
                  Ready Meta Webhook &amp; Ad Links
                </span>
                <span
                  className={`text-[11px] font-medium ${
                    integrationStatus?.metaCloudConfigured ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {integrationStatus?.metaCloudConfigured
                    ? 'Meta Cloud API Active'
                    : 'WhatsApp Web QR Active'}
                </span>
              </div>

              {(() => {
                const origin =
                  typeof window !== 'undefined'
                    ? window.location.origin
                    : 'https://crm.somyatouchlaminate.com';
                const webhookUrl = `${origin}/api/webhooks/whatsapp`;
                const waDigits = cleanPhoneForWhatsApp(businessWhatsapp || companyPhone);
                const ctwaLink = waDigits
                  ? `https://wa.me/${waDigits}?text=${encodeURIComponent(
                      'Hello, I saw your Facebook ad and would like details.',
                    )}`
                  : '';

                return (
                  <div className="space-y-2.5">
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium text-slate-500">
                          Meta WhatsApp Cloud Callback Webhook URL
                        </p>
                        <p className="text-xs font-mono-tabular text-slate-800 truncate mt-0.5">
                          {webhookUrl}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyText('webhook', webhookUrl, 'Webhook URL')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 shrink-0 cursor-pointer"
                      >
                        {copiedKey === 'webhook' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-700" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === 'webhook' ? 'Copied' : 'Copy'}
                      </button>
                    </div>

                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[11px] font-medium text-slate-500">
                          Click-to-WhatsApp Ad Destination Link
                        </p>
                        <p className="text-xs font-mono-tabular text-slate-800 truncate mt-0.5">
                          {ctwaLink || 'Set Default Business WhatsApp Number in WhatsApp tab first'}
                        </p>
                      </div>
                      {ctwaLink && (
                        <button
                          type="button"
                          onClick={() => void handleCopyText('ctwa', ctwaLink, 'WhatsApp Ad Link')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 shrink-0 cursor-pointer"
                        >
                          {copiedKey === 'ctwa' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-700" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedKey === 'ctwa' ? 'Copied' : 'Copy'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Direct Meta Console Shortcuts */}
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
              <a
                href="https://business.facebook.com/adsmanager"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                <ExternalLink className="w-3.5 h-3.5 text-blue-700" />
                Meta Ads Manager
              </a>
              <a
                href="https://business.facebook.com/events_manager2"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                <ExternalLink className="w-3.5 h-3.5 text-blue-700" />
                Meta Events Manager
              </a>
              <a
                href="https://developers.facebook.com/apps/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                <ExternalLink className="w-3.5 h-3.5 text-blue-700" />
                Meta Developers Console
              </a>
            </div>
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* SECTION 6: FULL DATA EXPORT (DOWNLOAD) & IMPORT (CROSS-PC)        */}
      {/* ================================================================= */}
      {section === 'backup' && (
        <div className="space-y-5">
          {backupError && (
            <div className="p-3.5 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
              {backupError}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT: EXPORT / DOWNLOAD DATA */}
            <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Download className="w-4 h-4 text-emerald-700" />
                  Export / Download CRM Data
                </h2>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Apne poore CRM ka data (saare Leads, Visiting Cards, FB Campaigns, Invoices, Templates, Ad Forms aur Settings) ek hi backup file mein download karein. Is file ko kisi bhi doosre PC par import kiya ja sakta hai.
                </p>
              </div>

              {/* Current Workspace Data Summary Strip */}
              <div className="border border-slate-200 rounded-lg grid grid-cols-5 divide-x divide-slate-200 bg-slate-50/70">
                {[
                  { label: 'Leads', value: dataCounts.leads },
                  { label: 'Campaigns', value: dataCounts.campaigns },
                  { label: 'Invoices', value: dataCounts.invoices },
                  { label: 'Templates', value: dataCounts.templates },
                  { label: 'Ad Forms', value: dataCounts.forms },
                ].map((stat) => (
                  <div key={stat.label} className="p-3 text-center">
                    <p className="font-mono-tabular text-base font-semibold text-slate-900">
                      {stat.value}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{stat.label}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={exportingJson}
                  onClick={() => void handleExportFullBackup()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {exportingJson ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {exportingJson ? 'Preparing Backup...' : 'Download Full Backup (.json)'}
                </button>

                <button
                  type="button"
                  disabled={exportingCsv}
                  onClick={() => void handleExportLeadsCsv()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {exportingCsv ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="w-4 h-4 text-slate-500" />
                  )}
                  {exportingCsv ? 'Exporting CSV...' : 'Download Leads CSV (Excel)'}
                </button>
              </div>

              {lastExportInfo && (
                <div className="p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>{lastExportInfo}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-500 leading-relaxed pt-2 border-t border-slate-100">
                Tip: Doosre PC mein data transfer karne ke liye <strong>Download Full Backup (.json)</strong> file save karein (pen drive, WhatsApp ya email se bhejein) aur naye PC par Settings → Export &amp; Import Data mein upload kar dein.
              </p>
            </section>

            {/* RIGHT: IMPORT DATA ON ANOTHER PC */}
            <section className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Upload className="w-4 h-4 text-blue-700" />
                  Import Data (Restore Backup on This PC)
                </h2>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Doosre PC se download ki hui <strong>.json</strong> backup file yahan select karein. Saare Leads, Visiting Cards, Campaigns, Invoices, Templates aur Settings seedha aapke CRM mein load ho jayenge — duplicate entries automatically skip hongi.
                </p>
              </div>

              <input
                ref={backupFileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleSelectBackupFile(file);
                  e.target.value = '';
                }}
              />

              {/* File Picker Trigger Box */}
              <div className="border-2 border-dashed border-slate-200 rounded-xl p-5 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <FileJson className="w-8 h-8 text-blue-700 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {pendingBackupFileName || 'Choose CRM Backup File (.json)'}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {pendingBackup
                        ? `Exported from ${pendingBackup.sourceCrmName} on ${new Date(
                            pendingBackup.exportedAt,
                          ).toLocaleDateString('en-IN')}`
                        : 'Select the .json file downloaded from Export / Download CRM Data.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importingBackup}
                  onClick={() => backupFileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-60 shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {pendingBackup ? 'Change File' : 'Select Backup File'}
                </button>
              </div>

              {/* Parsed Backup Preview & Confirm Import */}
              {pendingBackup && (
                <div className="border border-blue-200 bg-blue-50/50 rounded-xl p-4 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-slate-900">
                      Backup File Ready to Import
                    </p>
                    <span className="text-[11px] font-mono-tabular text-blue-700 font-semibold">
                      {pendingBackup.leads.length} Leads found
                    </span>
                  </div>

                  <div className="grid grid-cols-5 gap-2 text-center bg-white border border-blue-100 rounded-lg p-2.5">
                    <div>
                      <p className="font-mono-tabular text-sm font-semibold text-slate-900">
                        {pendingBackup.leads.length}
                      </p>
                      <p className="text-[10px] text-slate-500">Leads</p>
                    </div>
                    <div>
                      <p className="font-mono-tabular text-sm font-semibold text-slate-900">
                        {pendingBackup.campaigns.length}
                      </p>
                      <p className="text-[10px] text-slate-500">Campaigns</p>
                    </div>
                    <div>
                      <p className="font-mono-tabular text-sm font-semibold text-slate-900">
                        {pendingBackup.invoices.length}
                      </p>
                      <p className="text-[10px] text-slate-500">Invoices</p>
                    </div>
                    <div>
                      <p className="font-mono-tabular text-sm font-semibold text-slate-900">
                        {pendingBackup.templates.length}
                      </p>
                      <p className="text-[10px] text-slate-500">Templates</p>
                    </div>
                    <div>
                      <p className="font-mono-tabular text-sm font-semibold text-slate-900">
                        {pendingBackup.leadForms.length}
                      </p>
                      <p className="text-[10px] text-slate-500">Ad Forms</p>
                    </div>
                  </div>

                  {pendingBackup.settings && (
                    <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={restoreSettingsOnImport}
                        onChange={(e) => setRestoreSettingsOnImport(e.target.checked)}
                        className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                      />
                      <span>
                        Also restore CRM Name, Logos, Company GST/Bank Profile &amp; WhatsApp Defaults
                      </span>
                    </label>
                  )}

                  {importingBackup && importProgress && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-medium text-blue-900">
                        <span className="inline-flex items-center gap-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" />
                          {importProgress.step}
                        </span>
                        <span className="font-mono-tabular">
                          {Math.min(
                            100,
                            Math.round((importProgress.completed / importProgress.total) * 100),
                          )}
                          %
                        </span>
                      </div>
                      <progress
                        max={importProgress.total}
                        value={importProgress.completed}
                        className="w-full h-2 overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-blue-100 [&::-webkit-progress-value]:bg-blue-600 [&::-moz-progress-bar]:bg-blue-600"
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={importingBackup}
                      onClick={() => void handleRunBackupImport()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                    >
                      {importingBackup ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {importingBackup ? 'Importing Data...' : 'Import Backup Data Now'}
                    </button>
                    {!importingBackup && (
                      <button
                        type="button"
                        onClick={() => {
                          setPendingBackup(null);
                          setPendingBackupFileName('');
                        }}
                        className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Import Result Summary */}
              {importSummary && (
                <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2 text-xs text-emerald-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>Data Import Complete!</span>
                  </div>
                  <p className="text-emerald-800 leading-relaxed">
                    Imported <strong>{importSummary.leadsImported}</strong> Leads,{' '}
                    <strong>{importSummary.campaignsImported}</strong> Campaigns,{' '}
                    <strong>{importSummary.invoicesImported}</strong> Invoices,{' '}
                    <strong>{importSummary.templatesImported}</strong> Templates, and{' '}
                    <strong>{importSummary.formsImported}</strong> Ad Forms
                    {importSummary.settingsRestored ? ' + CRM Settings restored' : ''}.
                  </p>
                  {importSummary.leadsSkipped +
                    importSummary.campaignsSkipped +
                    importSummary.invoicesSkipped +
                    importSummary.templatesSkipped +
                    importSummary.formsSkipped >
                    0 && (
                    <p className="text-[11px] text-emerald-700">
                      Duplicates already present in CRM skipped:{' '}
                      {importSummary.leadsSkipped} Leads, {importSummary.campaignsSkipped} Campaigns,{' '}
                      {importSummary.invoicesSkipped} Invoices, {importSummary.templatesSkipped} Templates,{' '}
                      {importSummary.formsSkipped} Ad Forms.
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </form>
  );
}
