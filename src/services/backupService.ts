import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  BLUEPRINT_LIMITS,
  DEFAULT_WORKSPACE_SETTINGS,
  sanitizeAmount,
  sanitizeDate,
  sanitizePhone,
  sanitizeString,
  type AiProviderMode,
  type Campaign,
  type CampaignPlatform,
  type CampaignStatus,
  type Invoice,
  type InvoiceAccentColor,
  type InvoiceLineItem,
  type InvoiceStatus,
  type InvoiceTemplateId,
  type Lead,
  type LeadForm,
  type LeadSource,
  type LeadStage,
  type ReplyTemplate,
  type TemplateCategory,
  type VisitingCardStatus,
  type WorkspaceSettings,
} from '../types/crm';
import { saveWorkspaceSettings, type SaveWorkspaceSettingsInput } from './crmService';
import { findDuplicateLead } from '../utils/leadDedupe';
import { getTodayISO } from '../utils/whatsapp';

export interface ExportedCampaign {
  id: string;
  name: string;
  platform: CampaignPlatform;
  adSpend: number;
  whatsappNumber: string;
  prefillMessage: string;
  status: CampaignStatus;
}

export interface ExportedTemplate {
  id: string;
  title: string;
  category: TemplateCategory;
  body: string;
}

export interface ExportedLeadForm {
  id: string;
  title: string;
  businessName: string;
  headline: string;
  description: string;
  campaignId: string;
  campaignName: string;
  askCity: boolean;
  askRequirement: boolean;
  customQuestion: string;
  submitButtonText: string;
  thankYouMessage: string;
  whatsappNumber: string;
  redirectToWhatsapp: boolean;
  active: boolean;
}

export interface ExportedLead {
  id: string;
  name: string;
  firmName?: string;
  phone: string;
  city: string;
  source: LeadSource;
  campaignId: string;
  campaignName: string;
  adName: string;
  formId?: string;
  visitingCardStatus?: VisitingCardStatus;
  stage: LeadStage;
  dealValue: number;
  nextFollowUp: string;
  lastMessage: string;
  notes: string;
}

export interface ExportedInvoice {
  id: string;
  invoiceNumber: string;
  leadId: string;
  customerName: string;
  customerPhone: string;
  customerCity: string;
  businessName: string;
  businessGstin: string;
  upiId: string;
  items: InvoiceLineItem[];
  subtotal: number;
  gstRate: number;
  taxAmount: number;
  totalAmount: number;
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  notes: string;
}

export interface CrmBackupPayload {
  schemaVersion: 1;
  app: 'AdFlow WA CRM';
  exportedAt: string;
  sourceCrmName: string;
  settings?: Partial<SaveWorkspaceSettingsInput>;
  campaigns: ExportedCampaign[];
  templates: ExportedTemplate[];
  leadForms: ExportedLeadForm[];
  leads: ExportedLead[];
  invoices: ExportedInvoice[];
}

export interface ImportProgress {
  step: string;
  completed: number;
  total: number;
}

export interface ImportSummary {
  leadsImported: number;
  leadsSkipped: number;
  campaignsImported: number;
  campaignsSkipped: number;
  templatesImported: number;
  templatesSkipped: number;
  formsImported: number;
  formsSkipped: number;
  invoicesImported: number;
  invoicesSkipped: number;
  settingsRestored: boolean;
  invalidRowsSkipped: number;
}

const VALID_PLATFORMS: CampaignPlatform[] = [
  'facebook_ctwa',
  'instagram_ctwa',
  'facebook_lead_form',
];
const VALID_CAMPAIGN_STATUSES: CampaignStatus[] = ['active', 'paused', 'archived'];
const VALID_TEMPLATE_CATEGORIES: TemplateCategory[] = [
  'greeting',
  'followup',
  'pricing',
  'closing',
];
const VALID_LEAD_SOURCES: LeadSource[] = [
  'facebook_ctwa',
  'instagram_ctwa',
  'facebook_lead_form',
  'direct_whatsapp',
];
const VALID_LEAD_STAGES: LeadStage[] = [
  'new',
  'contacted',
  'interested',
  'followup',
  'quoted',
  'won',
  'lost',
];
const VALID_CARD_STATUSES: VisitingCardStatus[] = [
  'pending_card',
  'card_requested',
  'card_received',
];
const VALID_INVOICE_STATUSES: InvoiceStatus[] = [
  'draft',
  'sent',
  'paid',
  'overdue',
  'cancelled',
];
const VALID_INVOICE_TEMPLATES: InvoiceTemplateId[] = ['modern', 'classic', 'minimal'];
const VALID_ACCENTS: InvoiceAccentColor[] = [
  '#047857',
  '#0f172a',
  '#1d4ed8',
  '#4338ca',
  '#b45309',
  '#be123c',
];

function generateSafeId(prefix: string, seq: number): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${seq}_${rand}`.slice(0, BLUEPRINT_LIMITS.idMaxLength);
}

function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Fetches ALL CRM collections directly from Firestore for the current user
 * and downloads a portable JSON backup file that can be imported on any PC.
 */
export async function exportFullCrmBackup(
  uid: string,
  fallbackSettings: WorkspaceSettings,
): Promise<{
  filename: string;
  counts: {
    leads: number;
    campaigns: number;
    templates: number;
    leadForms: number;
    invoices: number;
  };
}> {
  const [leadsSnap, campaignsSnap, templatesSnap, formsSnap, invoicesSnap, settingsSnap] =
    await Promise.all([
      getDocs(query(collection(db, 'leads'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'campaigns'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'templates'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'leadForms'), where('ownerId', '==', uid))),
      getDocs(query(collection(db, 'invoices'), where('ownerId', '==', uid))),
      getDoc(doc(db, 'workspaceSettings', uid)),
    ]);

  const rawSettings = settingsSnap.exists()
    ? ({
        ...DEFAULT_WORKSPACE_SETTINGS,
        ...(settingsSnap.data() as Partial<WorkspaceSettings>),
      } as WorkspaceSettings)
    : fallbackSettings;

  const cleanSettings: SaveWorkspaceSettingsInput = {
    crmName: rawSettings.crmName || DEFAULT_WORKSPACE_SETTINGS.crmName,
    crmTagline: rawSettings.crmTagline || '',
    crmLogoDataUrl: rawSettings.crmLogoDataUrl || '',
    companyName: rawSettings.companyName || '',
    companyLogoDataUrl: rawSettings.companyLogoDataUrl || '',
    companyGstin: rawSettings.companyGstin || '',
    companyPhone: rawSettings.companyPhone || '',
    companyEmail: rawSettings.companyEmail || '',
    companyAddress: rawSettings.companyAddress || '',
    upiId: rawSettings.upiId || '',
    bankDetails: rawSettings.bankDetails || '',
    invoiceTemplate: rawSettings.invoiceTemplate || 'modern',
    invoiceAccentColor: rawSettings.invoiceAccentColor || '#047857',
    invoicePrefix: rawSettings.invoicePrefix || DEFAULT_WORKSPACE_SETTINGS.invoicePrefix,
    defaultGstRate: Number(rawSettings.defaultGstRate ?? 18),
    invoiceFooterNote: rawSettings.invoiceFooterNote || '',
    authorizedSignatory: rawSettings.authorizedSignatory || '',
    businessWhatsapp: rawSettings.businessWhatsapp || '',
    visitingCardRequestMsg: rawSettings.visitingCardRequestMsg || '',
    defaultGreetingMsg: rawSettings.defaultGreetingMsg || '',
    defaultAdFormThankYou: rawSettings.defaultAdFormThankYou || '',
    defaultFollowUpDays: Number(rawSettings.defaultFollowUpDays ?? 0),
    aiProvider: rawSettings.aiProvider || 'auto',
    metaPixelId: rawSettings.metaPixelId || '',
    metaPageUrl: rawSettings.metaPageUrl || '',
    metaAdAccountId: rawSettings.metaAdAccountId || '',
    metaBusinessId: rawSettings.metaBusinessId || '',
  };

  const campaigns: ExportedCampaign[] = campaignsSnap.docs.map((d) => {
    const data = d.data() as Partial<Campaign>;
    return {
      id: d.id,
      name: String(data.name ?? ''),
      platform: VALID_PLATFORMS.includes(data.platform as CampaignPlatform)
        ? (data.platform as CampaignPlatform)
        : 'facebook_ctwa',
      adSpend: sanitizeAmount(data.adSpend ?? 0),
      whatsappNumber: String(data.whatsappNumber ?? ''),
      prefillMessage: String(data.prefillMessage ?? ''),
      status: VALID_CAMPAIGN_STATUSES.includes(data.status as CampaignStatus)
        ? (data.status as CampaignStatus)
        : 'active',
    };
  });

  const templates: ExportedTemplate[] = templatesSnap.docs.map((d) => {
    const data = d.data() as Partial<ReplyTemplate>;
    return {
      id: d.id,
      title: String(data.title ?? ''),
      category: VALID_TEMPLATE_CATEGORIES.includes(data.category as TemplateCategory)
        ? (data.category as TemplateCategory)
        : 'greeting',
      body: String(data.body ?? ''),
    };
  });

  const leadForms: ExportedLeadForm[] = formsSnap.docs.map((d) => {
    const data = d.data() as Partial<LeadForm>;
    return {
      id: d.id,
      title: String(data.title ?? ''),
      businessName: String(data.businessName ?? ''),
      headline: String(data.headline ?? ''),
      description: String(data.description ?? ''),
      campaignId: String(data.campaignId ?? ''),
      campaignName: String(data.campaignName ?? ''),
      askCity: Boolean(data.askCity),
      askRequirement: Boolean(data.askRequirement),
      customQuestion: String(data.customQuestion ?? ''),
      submitButtonText: String(data.submitButtonText ?? 'Submit Inquiry'),
      thankYouMessage: String(data.thankYouMessage ?? ''),
      whatsappNumber: String(data.whatsappNumber ?? ''),
      redirectToWhatsapp: Boolean(data.redirectToWhatsapp),
      active: Boolean(data.active),
    };
  });

  const leads: ExportedLead[] = leadsSnap.docs.map((d) => {
    const data = d.data() as Partial<Lead>;
    return {
      id: d.id,
      name: String(data.name ?? ''),
      firmName: String(data.firmName ?? ''),
      phone: String(data.phone ?? ''),
      city: String(data.city ?? ''),
      source: VALID_LEAD_SOURCES.includes(data.source as LeadSource)
        ? (data.source as LeadSource)
        : 'direct_whatsapp',
      campaignId: String(data.campaignId ?? ''),
      campaignName: String(data.campaignName ?? ''),
      adName: String(data.adName ?? ''),
      visitingCardStatus: VALID_CARD_STATUSES.includes(
        data.visitingCardStatus as VisitingCardStatus,
      )
        ? (data.visitingCardStatus as VisitingCardStatus)
        : 'pending_card',
      stage: VALID_LEAD_STAGES.includes(data.stage as LeadStage)
        ? (data.stage as LeadStage)
        : 'new',
      dealValue: sanitizeAmount(data.dealValue ?? 0),
      nextFollowUp: String(data.nextFollowUp ?? ''),
      lastMessage: String(data.lastMessage ?? ''),
      notes: String(data.notes ?? ''),
    };
  });

  const invoices: ExportedInvoice[] = invoicesSnap.docs.map((d) => {
    const data = d.data() as Partial<Invoice>;
    return {
      id: d.id,
      invoiceNumber: String(data.invoiceNumber ?? ''),
      leadId: String(data.leadId ?? ''),
      customerName: String(data.customerName ?? ''),
      customerPhone: String(data.customerPhone ?? ''),
      customerCity: String(data.customerCity ?? ''),
      businessName: String(data.businessName ?? ''),
      businessGstin: String(data.businessGstin ?? ''),
      upiId: String(data.upiId ?? ''),
      items: Array.isArray(data.items) ? data.items : [],
      subtotal: sanitizeAmount(data.subtotal ?? 0),
      gstRate: Number(data.gstRate ?? 0),
      taxAmount: sanitizeAmount(data.taxAmount ?? 0),
      totalAmount: sanitizeAmount(data.totalAmount ?? 0),
      status: VALID_INVOICE_STATUSES.includes(data.status as InvoiceStatus)
        ? (data.status as InvoiceStatus)
        : 'draft',
      issueDate: String(data.issueDate ?? getTodayISO()),
      dueDate: String(data.dueDate ?? ''),
      notes: String(data.notes ?? ''),
    };
  });

  const payload: CrmBackupPayload = {
    schemaVersion: 1,
    app: 'AdFlow WA CRM',
    exportedAt: new Date().toISOString(),
    sourceCrmName: cleanSettings.crmName,
    settings: cleanSettings,
    campaigns,
    templates,
    leadForms,
    leads,
    invoices,
  };

  const dateSlug = getTodayISO();
  const safeNameSlug = (cleanSettings.crmName || 'adflow-crm')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const filename = `${safeNameSlug || 'crm'}-backup-${dateSlug}.json`;

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerFileDownload(blob, filename);

  return {
    filename,
    counts: {
      leads: leads.length,
      campaigns: campaigns.length,
      templates: templates.length,
      leadForms: leadForms.length,
      invoices: invoices.length,
    },
  };
}

/**
 * Exports all CRM leads as a UTF-8 Excel-friendly CSV spreadsheet.
 */
export async function exportLeadsToCsv(uid: string): Promise<{ filename: string; count: number }> {
  const leadsSnap = await getDocs(query(collection(db, 'leads'), where('ownerId', '==', uid)));
  const rows = leadsSnap.docs.map((d) => d.data() as Partial<Lead>);

  const escapeCsv = (val: unknown): string => {
    const str = String(val ?? '').replace(/\r?\n/g, ' ');
    if (/[",]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'Name',
    'Firm Name',
    'Phone',
    'City',
    'Stage',
    'Visiting Card',
    'Deal Value (INR)',
    'Source',
    'Campaign',
    'Next Follow-up',
    'Last Message',
    'Notes',
  ];

  const csvLines = [
    headers.join(','),
    ...rows.map((l) =>
      [
        l.name ?? '',
        l.firmName ?? '',
        l.phone ?? '',
        l.city ?? '',
        l.stage ?? 'new',
        l.visitingCardStatus ?? 'pending_card',
        l.dealValue ?? 0,
        l.source ?? '',
        l.campaignName ?? '',
        l.nextFollowUp ?? '',
        l.lastMessage ?? '',
        l.notes ?? '',
      ]
        .map(escapeCsv)
        .join(','),
    ),
  ];

  // UTF-8 BOM ensures Hindi/Devanagari names and ₹ symbols open cleanly in Microsoft Excel
  const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  });
  const filename = `crm-leads-${getTodayISO()}.csv`;
  triggerFileDownload(blob, filename);

  return { filename, count: rows.length };
}

/**
 * Parses and validates an uploaded JSON backup file before importing.
 */
export async function parseCrmBackupFile(file: File): Promise<CrmBackupPayload> {
  if (file.size > 25 * 1024 * 1024) {
    throw new Error('Backup file 25 MB se badi hai. Kripya valid CRM backup JSON file chunein.');
  }

  const rawText = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Invalid JSON file. Kripya CRM se export ki hui .json backup file select karein.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid backup format. Expected a CRM backup JSON object.');
  }

  const obj = parsed as Record<string, unknown>;
  const leads = Array.isArray(obj.leads) ? (obj.leads as ExportedLead[]) : [];
  const campaigns = Array.isArray(obj.campaigns) ? (obj.campaigns as ExportedCampaign[]) : [];
  const templates = Array.isArray(obj.templates) ? (obj.templates as ExportedTemplate[]) : [];
  const leadForms = Array.isArray(obj.leadForms) ? (obj.leadForms as ExportedLeadForm[]) : [];
  const invoices = Array.isArray(obj.invoices) ? (obj.invoices as ExportedInvoice[]) : [];
  const hasSettings = Boolean(obj.settings && typeof obj.settings === 'object');

  if (
    leads.length === 0 &&
    campaigns.length === 0 &&
    templates.length === 0 &&
    leadForms.length === 0 &&
    invoices.length === 0 &&
    !hasSettings
  ) {
    throw new Error('Is backup file mein koi CRM data (Leads, Campaigns, Invoices ya Settings) nahi mila.');
  }

  return {
    schemaVersion: 1,
    app: 'AdFlow WA CRM',
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    sourceCrmName: typeof obj.sourceCrmName === 'string' ? obj.sourceCrmName : 'CRM Backup',
    settings: hasSettings ? (obj.settings as Partial<SaveWorkspaceSettingsInput>) : undefined,
    campaigns,
    templates,
    leadForms,
    leads,
    invoices,
  };
}

/**
 * Commits an array of write operations in safe Firestore batch chunks (<= 400 writes per batch).
 */
async function commitBatchedCreates(
  items: Array<{ collectionName: string; id: string; data: Record<string, unknown> }>,
  onChunkDone?: (doneCount: number) => void,
): Promise<void> {
  const CHUNK_SIZE = 350;
  let done = 0;
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const entry of chunk) {
      batch.set(doc(db, entry.collectionName, entry.id), entry.data);
    }
    await batch.commit();
    done += chunk.length;
    onChunkDone?.(done);
  }
}

/**
 * Imports a parsed CRM backup into the signed-in user's Firestore workspace.
 * - Restores in dependency order (Settings -> Campaigns -> Templates -> Forms -> Leads -> Invoices)
 * - Remaps campaignId and leadId references cleanly so cross-PC / cross-account imports never fail rules
 * - Automatically skips duplicate leads (same phone/name/firm), campaigns, templates, forms, and invoices
 */
export async function importCrmBackup(
  uid: string,
  backup: CrmBackupPayload,
  options: {
    restoreSettings: boolean;
    onProgress?: (progress: ImportProgress) => void;
  },
): Promise<ImportSummary> {
  const summary: ImportSummary = {
    leadsImported: 0,
    leadsSkipped: 0,
    campaignsImported: 0,
    campaignsSkipped: 0,
    templatesImported: 0,
    templatesSkipped: 0,
    formsImported: 0,
    formsSkipped: 0,
    invoicesImported: 0,
    invoicesSkipped: 0,
    settingsRestored: false,
    invalidRowsSkipped: 0,
  };

  const totalUnits =
    (options.restoreSettings && backup.settings ? 1 : 0) +
    backup.campaigns.length +
    backup.templates.length +
    backup.leadForms.length +
    backup.leads.length +
    backup.invoices.length;
  let completedUnits = 0;

  const report = (step: string) => {
    options.onProgress?.({
      step,
      completed: Math.min(completedUnits, Math.max(1, totalUnits)),
      total: Math.max(1, totalUnits),
    });
  };

  report('Checking existing CRM records...');

  // Fetch existing records so we NEVER create duplicates on re-import
  const [
    existingLeadsSnap,
    existingCampaignsSnap,
    existingTemplatesSnap,
    existingFormsSnap,
    existingInvoicesSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'leads'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'campaigns'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'templates'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'leadForms'), where('ownerId', '==', uid))),
    getDocs(query(collection(db, 'invoices'), where('ownerId', '==', uid))),
  ]);

  const workingLeads: Lead[] = existingLeadsSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Lead, 'id'>),
  }));

  const existingCampaignByKey = new Map<string, string>();
  existingCampaignsSnap.docs.forEach((d) => {
    const data = d.data() as Partial<Campaign>;
    const key = `${normalizeKey(String(data.name ?? ''))}|${String(data.platform ?? '')}`;
    existingCampaignByKey.set(key, d.id);
  });

  const existingTemplateTitles = new Set<string>();
  existingTemplatesSnap.docs.forEach((d) => {
    const data = d.data() as Partial<ReplyTemplate>;
    existingTemplateTitles.add(normalizeKey(String(data.title ?? '')));
  });

  const existingFormTitles = new Set<string>();
  existingFormsSnap.docs.forEach((d) => {
    const data = d.data() as Partial<LeadForm>;
    existingFormTitles.add(normalizeKey(String(data.title ?? '')));
  });

  const existingInvoiceNumbers = new Set<string>();
  existingInvoicesSnap.docs.forEach((d) => {
    const data = d.data() as Partial<Invoice>;
    existingInvoiceNumbers.add(normalizeKey(String(data.invoiceNumber ?? '')));
  });

  // 1. Restore Workspace Settings (optional)
  if (options.restoreSettings && backup.settings) {
    report('Restoring CRM branding & company settings...');
    const s = backup.settings;
    await saveWorkspaceSettings(uid, {
      crmName: sanitizeString(String(s.crmName ?? DEFAULT_WORKSPACE_SETTINGS.crmName), 60),
      crmTagline: sanitizeString(String(s.crmTagline ?? ''), 100),
      crmLogoDataUrl: String(s.crmLogoDataUrl ?? ''),
      companyName: sanitizeString(String(s.companyName ?? ''), 120),
      companyLogoDataUrl: String(s.companyLogoDataUrl ?? ''),
      companyGstin: sanitizeString(String(s.companyGstin ?? ''), 24),
      companyPhone: sanitizePhone(String(s.companyPhone ?? '')),
      companyEmail: sanitizeString(String(s.companyEmail ?? ''), 120),
      companyAddress: sanitizeString(String(s.companyAddress ?? ''), 300),
      upiId: sanitizeString(String(s.upiId ?? ''), 80),
      bankDetails: sanitizeString(String(s.bankDetails ?? ''), 300),
      invoiceTemplate: VALID_INVOICE_TEMPLATES.includes(s.invoiceTemplate as InvoiceTemplateId)
        ? (s.invoiceTemplate as InvoiceTemplateId)
        : 'modern',
      invoiceAccentColor: VALID_ACCENTS.includes(s.invoiceAccentColor as InvoiceAccentColor)
        ? (s.invoiceAccentColor as InvoiceAccentColor)
        : '#047857',
      invoicePrefix: sanitizeString(
        String(s.invoicePrefix ?? DEFAULT_WORKSPACE_SETTINGS.invoicePrefix),
        20,
      ),
      defaultGstRate: Math.max(0, Math.min(28, Number(s.defaultGstRate ?? 18) || 0)),
      invoiceFooterNote: sanitizeString(String(s.invoiceFooterNote ?? ''), 500),
      authorizedSignatory: sanitizeString(String(s.authorizedSignatory ?? ''), 80),
      businessWhatsapp: sanitizePhone(String(s.businessWhatsapp ?? '')),
      visitingCardRequestMsg: sanitizeString(
        String(s.visitingCardRequestMsg ?? DEFAULT_WORKSPACE_SETTINGS.visitingCardRequestMsg),
        800,
      ),
      defaultGreetingMsg: sanitizeString(
        String(s.defaultGreetingMsg ?? DEFAULT_WORKSPACE_SETTINGS.defaultGreetingMsg),
        800,
      ),
      defaultAdFormThankYou: sanitizeString(
        String(s.defaultAdFormThankYou ?? DEFAULT_WORKSPACE_SETTINGS.defaultAdFormThankYou),
        300,
      ),
      defaultFollowUpDays: Math.max(0, Math.min(30, Math.round(Number(s.defaultFollowUpDays ?? 0) || 0))),
      aiProvider: (['auto', 'gemini', 'openai'].includes(String(s.aiProvider ?? ''))
        ? s.aiProvider
        : 'auto') as AiProviderMode,
      metaPixelId: String(s.metaPixelId ?? ''),
      metaPageUrl: String(s.metaPageUrl ?? ''),
      metaAdAccountId: String(s.metaAdAccountId ?? ''),
      metaBusinessId: String(s.metaBusinessId ?? ''),
    });
    summary.settingsRestored = true;
    completedUnits += 1;
  }

  // 2. Import Campaigns first (needed for campaignId remapping on leads & forms)
  const campaignIdMap = new Map<string, string>();
  const campaignWrites: Array<{ collectionName: string; id: string; data: Record<string, unknown> }> = [];

  report('Importing Facebook / WhatsApp campaigns...');
  backup.campaigns.forEach((c, idx) => {
    const name = sanitizeString(String(c.name ?? ''), BLUEPRINT_LIMITS.campaignNameMax);
    if (!name) {
      summary.invalidRowsSkipped += 1;
      completedUnits += 1;
      return;
    }
    const platform: CampaignPlatform = VALID_PLATFORMS.includes(c.platform)
      ? c.platform
      : 'facebook_ctwa';
    const dedupeKey = `${normalizeKey(name)}|${platform}`;
    const existingId = existingCampaignByKey.get(dedupeKey);
    if (existingId) {
      if (c.id) campaignIdMap.set(c.id, existingId);
      summary.campaignsSkipped += 1;
      completedUnits += 1;
      return;
    }

    const newId = generateSafeId('camp', idx);
    existingCampaignByKey.set(dedupeKey, newId);
    if (c.id) campaignIdMap.set(c.id, newId);

    campaignWrites.push({
      collectionName: 'campaigns',
      id: newId,
      data: {
        ownerId: uid,
        name,
        platform,
        adSpend: sanitizeAmount(c.adSpend ?? 0),
        whatsappNumber: sanitizePhone(String(c.whatsappNumber ?? '')),
        prefillMessage: sanitizeString(
          String(c.prefillMessage ?? ''),
          BLUEPRINT_LIMITS.prefillMessageMax,
        ),
        status: VALID_CAMPAIGN_STATUSES.includes(c.status) ? c.status : 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  });

  if (campaignWrites.length > 0) {
    await commitBatchedCreates(campaignWrites);
    summary.campaignsImported = campaignWrites.length;
    completedUnits += campaignWrites.length;
  }

  // 3. Import WhatsApp Reply Templates
  const templateWrites: Array<{ collectionName: string; id: string; data: Record<string, unknown> }> = [];
  report('Importing WhatsApp reply templates...');
  backup.templates.forEach((t, idx) => {
    const title = sanitizeString(String(t.title ?? ''), BLUEPRINT_LIMITS.templateTitleMax);
    const body = sanitizeString(String(t.body ?? ''), BLUEPRINT_LIMITS.templateBodyMax);
    if (!title || !body) {
      summary.invalidRowsSkipped += 1;
      completedUnits += 1;
      return;
    }
    const dedupeKey = normalizeKey(title);
    if (existingTemplateTitles.has(dedupeKey)) {
      summary.templatesSkipped += 1;
      completedUnits += 1;
      return;
    }
    existingTemplateTitles.add(dedupeKey);

    templateWrites.push({
      collectionName: 'templates',
      id: generateSafeId('tpl', idx),
      data: {
        ownerId: uid,
        title,
        category: VALID_TEMPLATE_CATEGORIES.includes(t.category) ? t.category : 'greeting',
        body,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  });

  if (templateWrites.length > 0) {
    await commitBatchedCreates(templateWrites);
    summary.templatesImported = templateWrites.length;
    completedUnits += templateWrites.length;
  }

  // 4. Import Meta Ad Lead Forms (with remapped campaignId)
  const formWrites: Array<{ collectionName: string; id: string; data: Record<string, unknown> }> = [];
  report('Importing Facebook Ad lead forms...');
  backup.leadForms.forEach((f, idx) => {
    const title = sanitizeString(String(f.title ?? ''), BLUEPRINT_LIMITS.formTitleMax);
    const businessName = sanitizeString(
      String(f.businessName ?? 'Business'),
      BLUEPRINT_LIMITS.businessNameMax,
    );
    const headline = sanitizeString(
      String(f.headline ?? title),
      BLUEPRINT_LIMITS.formHeadlineMax,
    );
    if (!title || !businessName || !headline) {
      summary.invalidRowsSkipped += 1;
      completedUnits += 1;
      return;
    }
    const dedupeKey = normalizeKey(title);
    if (existingFormTitles.has(dedupeKey)) {
      summary.formsSkipped += 1;
      completedUnits += 1;
      return;
    }
    existingFormTitles.add(dedupeKey);

    const mappedCampaignId = f.campaignId ? campaignIdMap.get(f.campaignId) ?? '' : '';

    formWrites.push({
      collectionName: 'leadForms',
      id: generateSafeId('form', idx),
      data: {
        ownerId: uid,
        title,
        businessName,
        headline,
        description: sanitizeString(
          String(f.description ?? ''),
          BLUEPRINT_LIMITS.formDescriptionMax,
        ),
        campaignId: mappedCampaignId,
        campaignName: sanitizeString(
          String(f.campaignName ?? ''),
          BLUEPRINT_LIMITS.campaignNameMax,
        ),
        askCity: Boolean(f.askCity),
        askRequirement: Boolean(f.askRequirement),
        customQuestion: sanitizeString(
          String(f.customQuestion ?? ''),
          BLUEPRINT_LIMITS.customQuestionMax,
        ),
        submitButtonText: sanitizeString(
          String(f.submitButtonText || 'Submit Inquiry'),
          BLUEPRINT_LIMITS.submitBtnMax,
        ),
        thankYouMessage: sanitizeString(
          String(f.thankYouMessage ?? ''),
          BLUEPRINT_LIMITS.thankYouMax,
        ),
        whatsappNumber: sanitizePhone(String(f.whatsappNumber ?? '')),
        redirectToWhatsapp: Boolean(f.redirectToWhatsapp),
        active: Boolean(f.active),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  });

  if (formWrites.length > 0) {
    await commitBatchedCreates(formWrites);
    summary.formsImported = formWrites.length;
    completedUnits += formWrites.length;
  }

  // 5. Import Leads & Visiting Cards (with strict deduplication + campaignId remapping)
  const leadIdMap = new Map<string, string>();
  const leadWrites: Array<{ collectionName: string; id: string; data: Record<string, unknown> }> = [];
  report(`Importing ${backup.leads.length} leads & visiting cards...`);

  backup.leads.forEach((l, idx) => {
    const name = sanitizeString(String(l.name ?? ''), BLUEPRINT_LIMITS.leadNameMax);
    const phone = sanitizePhone(String(l.phone ?? ''));
    if (
      !name ||
      phone.length < BLUEPRINT_LIMITS.leadPhoneMin ||
      !BLUEPRINT_LIMITS.phonePattern.test(phone)
    ) {
      summary.invalidRowsSkipped += 1;
      completedUnits += 1;
      return;
    }

    const firmName = sanitizeString(String(l.firmName ?? ''), BLUEPRINT_LIMITS.firmNameMax);
    const duplicate = findDuplicateLead(workingLeads, {
      phone,
      name,
      firmName,
    });
    if (duplicate) {
      if (l.id) leadIdMap.set(l.id, duplicate.lead.id);
      summary.leadsSkipped += 1;
      completedUnits += 1;
      return;
    }

    const newId = generateSafeId('lead', idx);
    if (l.id) leadIdMap.set(l.id, newId);

    const mappedCampaignId = l.campaignId ? campaignIdMap.get(l.campaignId) ?? '' : '';
    const source: LeadSource = VALID_LEAD_SOURCES.includes(l.source)
      ? l.source
      : 'direct_whatsapp';
    const stage: LeadStage = VALID_LEAD_STAGES.includes(l.stage) ? l.stage : 'new';
    const visitingCardStatus: VisitingCardStatus = VALID_CARD_STATUSES.includes(
      l.visitingCardStatus as VisitingCardStatus,
    )
      ? (l.visitingCardStatus as VisitingCardStatus)
      : 'pending_card';

    const cleanLeadData = {
      ownerId: uid,
      name,
      firmName,
      phone,
      city: sanitizeString(String(l.city ?? ''), BLUEPRINT_LIMITS.leadCityMax),
      source,
      campaignId: mappedCampaignId,
      campaignName: sanitizeString(
        String(l.campaignName ?? ''),
        BLUEPRINT_LIMITS.campaignNameMax,
      ),
      adName: sanitizeString(String(l.adName ?? ''), BLUEPRINT_LIMITS.adNameMax),
      visitingCardStatus,
      stage,
      dealValue: sanitizeAmount(l.dealValue ?? 0),
      nextFollowUp: sanitizeDate(String(l.nextFollowUp ?? '')),
      lastMessage: sanitizeString(
        String(l.lastMessage ?? ''),
        BLUEPRINT_LIMITS.lastMessageMax,
      ),
      notes: sanitizeString(String(l.notes ?? ''), BLUEPRINT_LIMITS.notesMax),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    workingLeads.push({
      id: newId,
      ownerId: uid,
      name,
      firmName,
      phone,
      city: cleanLeadData.city,
      source,
      campaignId: mappedCampaignId,
      campaignName: cleanLeadData.campaignName,
      adName: cleanLeadData.adName,
      visitingCardStatus,
      stage,
      dealValue: cleanLeadData.dealValue,
      nextFollowUp: cleanLeadData.nextFollowUp,
      lastMessage: cleanLeadData.lastMessage,
      notes: cleanLeadData.notes,
    });

    leadWrites.push({
      collectionName: 'leads',
      id: newId,
      data: cleanLeadData,
    });
  });

  if (leadWrites.length > 0) {
    const baseDone = completedUnits;
    await commitBatchedCreates(leadWrites, (chunkDone) => {
      completedUnits = baseDone + chunkDone;
      report(`Importing leads (${chunkDone}/${leadWrites.length})...`);
    });
    summary.leadsImported = leadWrites.length;
  }

  // 6. Import Invoices (with remapped leadId & duplicate invoiceNumber skip)
  const invoiceWrites: Array<{ collectionName: string; id: string; data: Record<string, unknown> }> = [];
  report(`Importing ${backup.invoices.length} invoices...`);

  backup.invoices.forEach((inv, idx) => {
    const invoiceNumber = sanitizeString(
      String(inv.invoiceNumber ?? ''),
      BLUEPRINT_LIMITS.invoiceNumberMax,
    );
    const customerName = sanitizeString(
      String(inv.customerName ?? ''),
      BLUEPRINT_LIMITS.leadNameMax,
    );
    const customerPhone = sanitizePhone(String(inv.customerPhone ?? ''));
    const businessName = sanitizeString(
      String(inv.businessName ?? 'Business'),
      BLUEPRINT_LIMITS.businessNameMax,
    );

    const rawItems = Array.isArray(inv.items) ? inv.items : [];
    const items: InvoiceLineItem[] = rawItems
      .slice(0, BLUEPRINT_LIMITS.maxInvoiceItems)
      .map((item) => ({
        description: sanitizeString(String(item?.description ?? ''), 200),
        qty: Math.max(1, Math.min(10000, Math.round(Number(item?.qty) || 1))),
        unitPrice: sanitizeAmount(item?.unitPrice ?? 0),
      }))
      .filter((item) => item.description.length > 0);

    if (
      !invoiceNumber ||
      !customerName ||
      !businessName ||
      customerPhone.length < BLUEPRINT_LIMITS.leadPhoneMin ||
      !BLUEPRINT_LIMITS.phonePattern.test(customerPhone) ||
      items.length === 0
    ) {
      summary.invalidRowsSkipped += 1;
      completedUnits += 1;
      return;
    }

    const dedupeKey = normalizeKey(invoiceNumber);
    if (existingInvoiceNumbers.has(dedupeKey)) {
      summary.invoicesSkipped += 1;
      completedUnits += 1;
      return;
    }
    existingInvoiceNumbers.add(dedupeKey);

    const subtotal = sanitizeAmount(
      items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0),
    );
    const gstRate = Math.max(0, Math.min(28, Number(inv.gstRate) || 0));
    const taxAmount = sanitizeAmount(Math.round((subtotal * gstRate) / 100));
    const totalAmount = sanitizeAmount(subtotal + taxAmount);
    const mappedLeadId = inv.leadId ? leadIdMap.get(inv.leadId) ?? '' : '';

    invoiceWrites.push({
      collectionName: 'invoices',
      id: generateSafeId('inv', idx),
      data: {
        ownerId: uid,
        invoiceNumber,
        leadId: mappedLeadId,
        customerName,
        customerPhone,
        customerCity: sanitizeString(
          String(inv.customerCity ?? ''),
          BLUEPRINT_LIMITS.leadCityMax,
        ),
        businessName,
        businessGstin: sanitizeString(
          String(inv.businessGstin ?? ''),
          BLUEPRINT_LIMITS.gstinMax,
        ),
        upiId: sanitizeString(String(inv.upiId ?? ''), BLUEPRINT_LIMITS.upiIdMax),
        items,
        subtotal,
        gstRate,
        taxAmount,
        totalAmount,
        status: VALID_INVOICE_STATUSES.includes(inv.status) ? inv.status : 'draft',
        issueDate: sanitizeDate(String(inv.issueDate ?? '')) || getTodayISO(),
        dueDate: sanitizeDate(String(inv.dueDate ?? '')),
        notes: sanitizeString(String(inv.notes ?? ''), BLUEPRINT_LIMITS.invoiceNotesMax),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  });

  if (invoiceWrites.length > 0) {
    const baseDone = completedUnits;
    await commitBatchedCreates(invoiceWrites, (chunkDone) => {
      completedUnits = baseDone + chunkDone;
      report(`Importing invoices (${chunkDone}/${invoiceWrites.length})...`);
    });
    summary.invoicesImported = invoiceWrites.length;
  }

  completedUnits = Math.max(1, totalUnits);
  report('Import complete!');
  return summary;
}
