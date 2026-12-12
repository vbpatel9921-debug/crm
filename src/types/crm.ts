import type { Timestamp } from 'firebase/firestore';

export type LeadStage =
  | 'new'
  | 'contacted'
  | 'interested'
  | 'followup'
  | 'quoted'
  | 'won'
  | 'lost';

export type LeadSource =
  | 'facebook_ctwa'
  | 'instagram_ctwa'
  | 'facebook_lead_form'
  | 'direct_whatsapp';

export type VisitingCardStatus = 'pending_card' | 'card_requested' | 'card_received';

export type CampaignPlatform =
  | 'facebook_ctwa'
  | 'instagram_ctwa'
  | 'facebook_lead_form';

export type CampaignStatus = 'active' | 'paused' | 'archived';

export type ActivityType = 'whatsapp' | 'call' | 'note' | 'stage_change';

export type TemplateCategory = 'greeting' | 'followup' | 'pricing' | 'closing';

export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue' | 'cancelled';

export type InvoiceTemplateId = 'modern' | 'classic' | 'minimal';

export type InvoiceAccentColor =
  | '#047857'
  | '#0f172a'
  | '#1d4ed8'
  | '#4338ca'
  | '#b45309'
  | '#be123c';

export const INVOICE_ACCENT_COLORS: { hex: InvoiceAccentColor; label: string }[] = [
  { hex: '#047857', label: 'Emerald' },
  { hex: '#0f172a', label: 'Executive Slate' },
  { hex: '#1d4ed8', label: 'Royal Blue' },
  { hex: '#4338ca', label: 'Indigo' },
  { hex: '#b45309', label: 'Warm Amber' },
  { hex: '#be123c', label: 'Crimson' },
];

export const BLUEPRINT_LIMITS = {
  idMaxLength: 128,
  idPattern: /^[a-zA-Z0-9_-]+$/,
  optionalIdPattern: /^$|^[a-zA-Z0-9_-]+$/,
  phonePattern: /^[0-9+\-\s]+$/,
  optionalPhonePattern: /^[0-9+\-\s]*$/,
  datePattern: /^$|^\d{4}-\d{2}-\d{2}$/,
  leadNameMax: 120,
  firmNameMax: 140,
  leadPhoneMin: 6,
  leadPhoneMax: 24,
  leadCityMax: 80,
  campaignNameMax: 120,
  adNameMax: 120,
  lastMessageMax: 500,
  notesMax: 2000,
  prefillMessageMax: 300,
  activitySummaryMax: 600,
  templateTitleMax: 80,
  templateBodyMax: 1000,
  formTitleMax: 120,
  businessNameMax: 100,
  formHeadlineMax: 160,
  formDescriptionMax: 500,
  customQuestionMax: 160,
  submitBtnMax: 60,
  thankYouMax: 300,
  invoiceNumberMax: 40,
  gstinMax: 24,
  upiIdMax: 80,
  invoiceNotesMax: 1000,
  maxInvoiceItems: 20,
  maxAmount: 1_000_000_000,
} as const;

export interface Campaign {
  id: string;
  ownerId: string;
  name: string;
  platform: CampaignPlatform;
  adSpend: number;
  whatsappNumber: string;
  prefillMessage: string;
  status: CampaignStatus;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Lead {
  id: string;
  ownerId: string;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface LeadActivity {
  id: string;
  ownerId: string;
  type: ActivityType;
  summary: string;
  createdAt?: Timestamp | null;
}

export interface ReplyTemplate {
  id: string;
  ownerId: string;
  title: string;
  category: TemplateCategory;
  body: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface LeadForm {
  id: string;
  ownerId: string;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface InvoiceLineItem {
  description: string;
  qty: number;
  unitPrice: number;
}

export interface Invoice {
  id: string;
  ownerId: string;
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
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type AiProviderMode = 'auto' | 'gemini' | 'openai';

export interface WorkspaceSettings {
  ownerId: string;
  crmName: string;
  crmTagline: string;
  crmLogoDataUrl: string;
  companyName: string;
  companyLogoDataUrl: string;
  companyGstin: string;
  companyPhone: string;
  companyEmail: string;
  companyAddress: string;
  upiId: string;
  bankDetails: string;
  invoiceTemplate: InvoiceTemplateId;
  invoiceAccentColor: InvoiceAccentColor;
  invoicePrefix: string;
  defaultGstRate: number;
  invoiceFooterNote: string;
  authorizedSignatory: string;
  businessWhatsapp: string;
  visitingCardRequestMsg: string;
  defaultGreetingMsg: string;
  defaultAdFormThankYou: string;
  defaultFollowUpDays: number;
  aiProvider?: AiProviderMode;
  metaPixelId?: string;
  metaPageUrl?: string;
  metaAdAccountId?: string;
  metaBusinessId?: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export const DEFAULT_WORKSPACE_SETTINGS: Omit<WorkspaceSettings, 'ownerId' | 'createdAt' | 'updatedAt'> = {
  crmName: 'AdFlow WA CRM',
  crmTagline: 'Facebook & WhatsApp Lead CRM',
  crmLogoDataUrl: '',
  companyName: 'Your Business Studio',
  companyLogoDataUrl: '',
  companyGstin: '',
  companyPhone: '',
  companyEmail: '',
  companyAddress: '',
  upiId: '',
  bankDetails: '',
  invoiceTemplate: 'modern',
  invoiceAccentColor: '#047857',
  invoicePrefix: `INV-${new Date().getFullYear()}-`,
  defaultGstRate: 18,
  invoiceFooterNote: 'Thank you for your business! Goods once sold will not be taken back.',
  authorizedSignatory: '',
  businessWhatsapp: '',
  visitingCardRequestMsg:
    'Namaste {name} ji! Aapke WhatsApp message ke liye dhanyavaad. Kripya apna Visiting Card yahan photo bhej dijiye taaki hum aapki firm aur contact details save karke aapko best rate share kar sakein.',
  defaultGreetingMsg:
    'Namaste {name} ji! Thank you for contacting us on WhatsApp. How can we help you today?',
  defaultAdFormThankYou:
    'Dhanyavaad! Aapki inquiry mil gayi hai. Hum jaldi aapko WhatsApp par details bhejenge.',
  defaultFollowUpDays: 0,
  aiProvider: 'auto',
  metaPixelId: '',
  metaPageUrl: '',
  metaAdAccountId: '',
  metaBusinessId: '',
};

export interface LeadStageConfig {
  id: LeadStage;
  label: string;
  shortLabel: string;
  textColor: string;
  accentBar: string;
}

export const LEAD_STAGES: LeadStageConfig[] = [
  { id: 'new', label: 'New Lead', shortLabel: 'New', textColor: 'text-blue-700', accentBar: 'bg-blue-600' },
  { id: 'contacted', label: 'Contacted', shortLabel: 'Contacted', textColor: 'text-slate-700', accentBar: 'bg-slate-500' },
  { id: 'interested', label: 'Interested', shortLabel: 'Interested', textColor: 'text-teal-700', accentBar: 'bg-teal-600' },
  { id: 'followup', label: 'Follow-up', shortLabel: 'Follow-up', textColor: 'text-amber-700', accentBar: 'bg-amber-600' },
  { id: 'quoted', label: 'Quote Sent', shortLabel: 'Quoted', textColor: 'text-indigo-700', accentBar: 'bg-indigo-600' },
  { id: 'won', label: 'Won / Closed', shortLabel: 'Won', textColor: 'text-emerald-700', accentBar: 'bg-emerald-600' },
  { id: 'lost', label: 'Lost', shortLabel: 'Lost', textColor: 'text-rose-700', accentBar: 'bg-rose-600' },
];

export const STAGE_MAP: Record<LeadStage, LeadStageConfig> = LEAD_STAGES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<LeadStage, LeadStageConfig>,
);

export const SOURCE_LABELS: Record<LeadSource, string> = {
  facebook_ctwa: 'Facebook Ad → WhatsApp',
  instagram_ctwa: 'Instagram Ad → WhatsApp',
  facebook_lead_form: 'Facebook Ad Form',
  direct_whatsapp: 'Direct WhatsApp',
};

export const PLATFORM_LABELS: Record<CampaignPlatform, string> = {
  facebook_ctwa: 'Facebook Click-to-WhatsApp',
  instagram_ctwa: 'Instagram Click-to-WhatsApp',
  facebook_lead_form: 'Facebook Ad Lead Form',
};

export const TEMPLATE_CATEGORY_LABELS: Record<TemplateCategory, string> = {
  greeting: 'First Reply',
  followup: 'Follow-up',
  pricing: 'Price & Quote',
  closing: 'Booking / Close',
};

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, { label: string; textColor: string }> = {
  draft: { label: 'Draft', textColor: 'text-slate-600' },
  sent: { label: 'Sent', textColor: 'text-blue-700' },
  paid: { label: 'Paid', textColor: 'text-emerald-700' },
  overdue: { label: 'Overdue', textColor: 'text-rose-700' },
  cancelled: { label: 'Cancelled', textColor: 'text-slate-400' },
};

export const VISITING_CARD_LABELS: Record<VisitingCardStatus, { label: string; textColor: string }> = {
  pending_card: { label: 'Card Pending', textColor: 'text-amber-700' },
  card_requested: { label: 'Card Requested', textColor: 'text-blue-700' },
  card_received: { label: 'Card Saved', textColor: 'text-emerald-700' },
};

export function sanitizeString(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function sanitizePhone(value: string): string {
  const cleaned = value.replace(/[^0-9+\-\s]/g, '').trim();
  return cleaned.slice(0, BLUEPRINT_LIMITS.leadPhoneMax);
}

export function sanitizeAmount(value: number | string): number {
  const num = typeof value === 'number' ? value : Number(String(value).replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(Math.round(num), BLUEPRINT_LIMITS.maxAmount);
}

export function sanitizeDate(value: string): string {
  const trimmed = value.trim();
  return BLUEPRINT_LIMITS.datePattern.test(trimmed) ? trimmed : '';
}
