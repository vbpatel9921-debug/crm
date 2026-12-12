import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BLUEPRINT_LIMITS,
  DEFAULT_WORKSPACE_SETTINGS,
  sanitizeAmount,
  sanitizeDate,
  sanitizePhone,
  sanitizeString,
  type ActivityType,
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
  type LeadActivity,
  type LeadForm,
  type LeadSource,
  type LeadStage,
  type ReplyTemplate,
  type TemplateCategory,
  type VisitingCardStatus,
  type WorkspaceSettings,
} from '../types/crm';
import { addDaysISO, getTodayISO } from '../utils/whatsapp';

export interface CreateLeadInput {
  name: string;
  firmName?: string;
  phone: string;
  city?: string;
  source: LeadSource;
  campaignId?: string;
  campaignName?: string;
  adName?: string;
  visitingCardStatus?: VisitingCardStatus;
  stage?: LeadStage;
  dealValue?: number;
  nextFollowUp?: string;
  lastMessage?: string;
  notes?: string;
}

export interface CreateCampaignInput {
  name: string;
  platform: CampaignPlatform;
  adSpend: number;
  whatsappNumber: string;
  prefillMessage: string;
  status?: CampaignStatus;
}

export interface CreateTemplateInput {
  title: string;
  category: TemplateCategory;
  body: string;
}

export interface CreateLeadFormInput {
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

export interface CreateInvoiceInput {
  invoiceNumber: string;
  leadId: string;
  customerName: string;
  customerPhone: string;
  customerCity: string;
  businessName: string;
  businessGstin: string;
  upiId: string;
  items: InvoiceLineItem[];
  gstRate: number;
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  notes: string;
}

function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.slice(0, BLUEPRINT_LIMITS.idMaxLength);
}

// ============================================================================
// Live Subscriptions
// ============================================================================

export function subscribeLeads(uid: string, onData: (leads: Lead[]) => void): Unsubscribe {
  const path = 'leads';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(1000));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: Lead[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Lead, 'id'>),
      }));
      items.sort((a, b) => {
        const ta = a.updatedAt?.toMillis?.() ?? a.createdAt?.toMillis?.() ?? 0;
        const tb = b.updatedAt?.toMillis?.() ?? b.createdAt?.toMillis?.() ?? 0;
        return tb - ta;
      });
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeCampaigns(uid: string, onData: (campaigns: Campaign[]) => void): Unsubscribe {
  const path = 'campaigns';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: Campaign[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Campaign, 'id'>),
      }));
      items.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeTemplates(uid: string, onData: (templates: ReplyTemplate[]) => void): Unsubscribe {
  const path = 'templates';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: ReplyTemplate[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ReplyTemplate, 'id'>),
      }));
      items.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeLeadForms(uid: string, onData: (forms: LeadForm[]) => void): Unsubscribe {
  const path = 'leadForms';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: LeadForm[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<LeadForm, 'id'>),
      }));
      items.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeInvoices(uid: string, onData: (invoices: Invoice[]) => void): Unsubscribe {
  const path = 'invoices';
  const q = query(collection(db, path), where('ownerId', '==', uid), limit(500));
  return onSnapshot(
    q,
    (snapshot) => {
      const items: Invoice[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Invoice, 'id'>),
      }));
      items.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

export function subscribeLeadActivities(
  uid: string,
  leadId: string,
  onData: (activities: LeadActivity[]) => void,
): Unsubscribe {
  const path = `leads/${leadId}/activities`;
  const q = query(
    collection(db, 'leads', leadId, 'activities'),
    where('ownerId', '==', uid),
    limit(100),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const items: LeadActivity[] = snapshot.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<LeadActivity, 'id'>),
      }));
      items.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      onData(items);
    },
    (error) => handleFirestoreError(error, OperationType.LIST, path),
  );
}

// ============================================================================
// Leads CRUD
// ============================================================================

export async function createLead(uid: string, input: CreateLeadInput): Promise<string> {
  const path = 'leads';
  const name = sanitizeString(input.name, BLUEPRINT_LIMITS.leadNameMax);
  const phone = sanitizePhone(input.phone);

  if (!name) throw new Error('Lead name is required.');
  if (phone.length < BLUEPRINT_LIMITS.leadPhoneMin || !BLUEPRINT_LIMITS.phonePattern.test(phone)) {
    throw new Error('Enter a valid WhatsApp phone number (at least 6 digits).');
  }

  const campaignId = sanitizeString(input.campaignId ?? '', BLUEPRINT_LIMITS.idMaxLength);

  const payload = {
    ownerId: uid,
    name,
    firmName: sanitizeString(input.firmName ?? '', BLUEPRINT_LIMITS.firmNameMax),
    phone,
    city: sanitizeString(input.city ?? '', BLUEPRINT_LIMITS.leadCityMax),
    source: input.source,
    campaignId: BLUEPRINT_LIMITS.optionalIdPattern.test(campaignId) ? campaignId : '',
    campaignName: sanitizeString(input.campaignName ?? '', BLUEPRINT_LIMITS.campaignNameMax),
    adName: sanitizeString(input.adName ?? '', BLUEPRINT_LIMITS.adNameMax),
    visitingCardStatus: input.visitingCardStatus ?? 'pending_card',
    stage: input.stage ?? 'new',
    dealValue: sanitizeAmount(input.dealValue ?? 0),
    nextFollowUp: sanitizeDate(input.nextFollowUp ?? ''),
    lastMessage: sanitizeString(input.lastMessage ?? '', BLUEPRINT_LIMITS.lastMessageMax),
    notes: sanitizeString(input.notes ?? '', BLUEPRINT_LIMITS.notesMax),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    const docRef = await addDoc(collection(db, path), payload);
    await addLeadActivity(
      uid,
      docRef.id,
      'whatsapp',
      payload.visitingCardStatus === 'card_received'
        ? `Visiting Card scanned & saved as New Lead${payload.firmName ? ` (${payload.firmName})` : ''}.`
        : payload.lastMessage
          ? `Lead captured from ${payload.campaignName || 'WhatsApp Ad'}: "${payload.lastMessage.slice(0, 140)}"`
          : `Lead captured from ${payload.campaignName || 'Facebook Ad → WhatsApp'}`,
    );
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLeadStage(
  uid: string,
  leadId: string,
  stage: LeadStage,
  stageLabel?: string,
): Promise<void> {
  const path = `leads/${leadId}`;
  try {
    await updateDoc(doc(db, 'leads', leadId), {
      stage,
      updatedAt: serverTimestamp(),
    });
    await addLeadActivity(uid, leadId, 'stage_change', `Moved pipeline stage to ${stageLabel ?? stage}`);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateLeadVisitingCardStatus(
  uid: string,
  leadId: string,
  visitingCardStatus: VisitingCardStatus,
  logSummary?: string,
): Promise<void> {
  const path = `leads/${leadId}`;
  try {
    await updateDoc(doc(db, 'leads', leadId), {
      visitingCardStatus,
      updatedAt: serverTimestamp(),
    });
    if (logSummary) {
      await addLeadActivity(uid, leadId, 'whatsapp', logSummary);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateLeadFollowUp(leadId: string, nextFollowUp: string): Promise<void> {
  const path = `leads/${leadId}`;
  try {
    await updateDoc(doc(db, 'leads', leadId), {
      nextFollowUp: sanitizeDate(nextFollowUp),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateLeadDetails(leadId: string, input: CreateLeadInput): Promise<void> {
  const path = `leads/${leadId}`;
  const name = sanitizeString(input.name, BLUEPRINT_LIMITS.leadNameMax);
  const phone = sanitizePhone(input.phone);

  if (!name) throw new Error('Lead name is required.');
  if (phone.length < BLUEPRINT_LIMITS.leadPhoneMin || !BLUEPRINT_LIMITS.phonePattern.test(phone)) {
    throw new Error('Enter a valid WhatsApp phone number (at least 6 digits).');
  }

  const campaignId = sanitizeString(input.campaignId ?? '', BLUEPRINT_LIMITS.idMaxLength);

  try {
    await updateDoc(doc(db, 'leads', leadId), {
      name,
      firmName: sanitizeString(input.firmName ?? '', BLUEPRINT_LIMITS.firmNameMax),
      phone,
      city: sanitizeString(input.city ?? '', BLUEPRINT_LIMITS.leadCityMax),
      source: input.source,
      campaignId: BLUEPRINT_LIMITS.optionalIdPattern.test(campaignId) ? campaignId : '',
      campaignName: sanitizeString(input.campaignName ?? '', BLUEPRINT_LIMITS.campaignNameMax),
      adName: sanitizeString(input.adName ?? '', BLUEPRINT_LIMITS.adNameMax),
      visitingCardStatus: input.visitingCardStatus ?? 'pending_card',
      stage: input.stage ?? 'new',
      dealValue: sanitizeAmount(input.dealValue ?? 0),
      nextFollowUp: sanitizeDate(input.nextFollowUp ?? ''),
      lastMessage: sanitizeString(input.lastMessage ?? '', BLUEPRINT_LIMITS.lastMessageMax),
      notes: sanitizeString(input.notes ?? '', BLUEPRINT_LIMITS.notesMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLead(leadId: string): Promise<void> {
  const path = `leads/${leadId}`;
  try {
    await deleteDoc(doc(db, 'leads', leadId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Lead Activities Subcollection
// ============================================================================

export async function addLeadActivity(
  uid: string,
  leadId: string,
  type: ActivityType,
  summary: string,
): Promise<void> {
  const path = `leads/${leadId}/activities`;
  const cleanSummary = sanitizeString(summary, BLUEPRINT_LIMITS.activitySummaryMax);
  if (!cleanSummary) return;

  try {
    await addDoc(collection(db, 'leads', leadId, 'activities'), {
      ownerId: uid,
      type,
      summary: cleanSummary,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================================
// Campaigns CRUD
// ============================================================================

export async function createCampaign(uid: string, input: CreateCampaignInput): Promise<string> {
  const path = 'campaigns';
  const name = sanitizeString(input.name, BLUEPRINT_LIMITS.campaignNameMax);
  if (!name) throw new Error('Campaign name is required.');

  try {
    const docRef = await addDoc(collection(db, path), {
      ownerId: uid,
      name,
      platform: input.platform,
      adSpend: sanitizeAmount(input.adSpend),
      whatsappNumber: sanitizePhone(input.whatsappNumber),
      prefillMessage: sanitizeString(input.prefillMessage, BLUEPRINT_LIMITS.prefillMessageMax),
      status: input.status ?? 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCampaign(campaignId: string, input: CreateCampaignInput): Promise<void> {
  const path = `campaigns/${campaignId}`;
  const name = sanitizeString(input.name, BLUEPRINT_LIMITS.campaignNameMax);
  if (!name) throw new Error('Campaign name is required.');

  try {
    await updateDoc(doc(db, 'campaigns', campaignId), {
      name,
      platform: input.platform,
      adSpend: sanitizeAmount(input.adSpend),
      whatsappNumber: sanitizePhone(input.whatsappNumber),
      prefillMessage: sanitizeString(input.prefillMessage, BLUEPRINT_LIMITS.prefillMessageMax),
      status: input.status ?? 'active',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCampaignStatus(campaignId: string, status: CampaignStatus): Promise<void> {
  const path = `campaigns/${campaignId}`;
  try {
    await updateDoc(doc(db, 'campaigns', campaignId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCampaign(campaignId: string): Promise<void> {
  const path = `campaigns/${campaignId}`;
  try {
    await deleteDoc(doc(db, 'campaigns', campaignId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Reply Templates CRUD
// ============================================================================

export async function createTemplate(uid: string, input: CreateTemplateInput): Promise<string> {
  const path = 'templates';
  const title = sanitizeString(input.title, BLUEPRINT_LIMITS.templateTitleMax);
  const body = sanitizeString(input.body, BLUEPRINT_LIMITS.templateBodyMax);
  if (!title || !body) throw new Error('Template title and message are required.');

  try {
    const docRef = await addDoc(collection(db, path), {
      ownerId: uid,
      title,
      category: input.category,
      body,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTemplate(templateId: string, input: CreateTemplateInput): Promise<void> {
  const path = `templates/${templateId}`;
  const title = sanitizeString(input.title, BLUEPRINT_LIMITS.templateTitleMax);
  const body = sanitizeString(input.body, BLUEPRINT_LIMITS.templateBodyMax);
  if (!title || !body) throw new Error('Template title and message are required.');

  try {
    await updateDoc(doc(db, 'templates', templateId), {
      title,
      category: input.category,
      body,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTemplate(templateId: string): Promise<void> {
  const path = `templates/${templateId}`;
  try {
    await deleteDoc(doc(db, 'templates', templateId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Facebook / Meta Ad Public Lead Forms CRUD & Public Submission
// ============================================================================

export async function createLeadForm(uid: string, input: CreateLeadFormInput): Promise<string> {
  const path = 'leadForms';
  const title = sanitizeString(input.title, BLUEPRINT_LIMITS.formTitleMax);
  const businessName = sanitizeString(input.businessName, BLUEPRINT_LIMITS.businessNameMax);
  const headline = sanitizeString(input.headline, BLUEPRINT_LIMITS.formHeadlineMax);
  const submitButtonText = sanitizeString(input.submitButtonText || 'Submit Inquiry', BLUEPRINT_LIMITS.submitBtnMax);

  if (!title || !businessName || !headline) {
    throw new Error('Form title, business name, and headline are required.');
  }

  const campaignId = sanitizeString(input.campaignId, BLUEPRINT_LIMITS.idMaxLength);

  try {
    const docRef = await addDoc(collection(db, path), {
      ownerId: uid,
      title,
      businessName,
      headline,
      description: sanitizeString(input.description, BLUEPRINT_LIMITS.formDescriptionMax),
      campaignId: BLUEPRINT_LIMITS.optionalIdPattern.test(campaignId) ? campaignId : '',
      campaignName: sanitizeString(input.campaignName, BLUEPRINT_LIMITS.campaignNameMax),
      askCity: Boolean(input.askCity),
      askRequirement: Boolean(input.askRequirement),
      customQuestion: sanitizeString(input.customQuestion, BLUEPRINT_LIMITS.customQuestionMax),
      submitButtonText,
      thankYouMessage: sanitizeString(
        input.thankYouMessage || 'Thank you! Our team will contact you shortly on WhatsApp.',
        BLUEPRINT_LIMITS.thankYouMax,
      ),
      whatsappNumber: sanitizePhone(input.whatsappNumber),
      redirectToWhatsapp: Boolean(input.redirectToWhatsapp),
      active: Boolean(input.active),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateLeadForm(formId: string, input: CreateLeadFormInput): Promise<void> {
  const path = `leadForms/${formId}`;
  const title = sanitizeString(input.title, BLUEPRINT_LIMITS.formTitleMax);
  const businessName = sanitizeString(input.businessName, BLUEPRINT_LIMITS.businessNameMax);
  const headline = sanitizeString(input.headline, BLUEPRINT_LIMITS.formHeadlineMax);
  const submitButtonText = sanitizeString(input.submitButtonText || 'Submit Inquiry', BLUEPRINT_LIMITS.submitBtnMax);

  if (!title || !businessName || !headline) {
    throw new Error('Form title, business name, and headline are required.');
  }

  const campaignId = sanitizeString(input.campaignId, BLUEPRINT_LIMITS.idMaxLength);

  try {
    await updateDoc(doc(db, 'leadForms', formId), {
      title,
      businessName,
      headline,
      description: sanitizeString(input.description, BLUEPRINT_LIMITS.formDescriptionMax),
      campaignId: BLUEPRINT_LIMITS.optionalIdPattern.test(campaignId) ? campaignId : '',
      campaignName: sanitizeString(input.campaignName, BLUEPRINT_LIMITS.campaignNameMax),
      askCity: Boolean(input.askCity),
      askRequirement: Boolean(input.askRequirement),
      customQuestion: sanitizeString(input.customQuestion, BLUEPRINT_LIMITS.customQuestionMax),
      submitButtonText,
      thankYouMessage: sanitizeString(input.thankYouMessage, BLUEPRINT_LIMITS.thankYouMax),
      whatsappNumber: sanitizePhone(input.whatsappNumber),
      redirectToWhatsapp: Boolean(input.redirectToWhatsapp),
      active: Boolean(input.active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleLeadFormActive(formId: string, active: boolean): Promise<void> {
  const path = `leadForms/${formId}`;
  try {
    await updateDoc(doc(db, 'leadForms', formId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLeadForm(formId: string): Promise<void> {
  const path = `leadForms/${formId}`;
  try {
    await deleteDoc(doc(db, 'leadForms', formId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function getPublicLeadForm(formId: string): Promise<LeadForm | null> {
  if (!BLUEPRINT_LIMITS.idPattern.test(formId)) return null;
  try {
    const snap = await getDoc(doc(db, 'leadForms', formId));
    if (!snap.exists()) return null;
    return {
      id: snap.id,
      ...(snap.data() as Omit<LeadForm, 'id'>),
    };
  } catch (error) {
    console.warn('Public form unavailable:', formId, error);
    return null;
  }
}

export async function submitPublicFormLead(
  form: LeadForm,
  submission: {
    name: string;
    firmName?: string;
    phone: string;
    city?: string;
    requirement?: string;
    customAnswer?: string;
  },
): Promise<void> {
  const path = 'leads';
  const name = sanitizeString(submission.name, BLUEPRINT_LIMITS.leadNameMax);
  const phone = sanitizePhone(submission.phone);

  if (!name) throw new Error('Please enter your name.');
  if (phone.length < BLUEPRINT_LIMITS.leadPhoneMin || !BLUEPRINT_LIMITS.phonePattern.test(phone)) {
    throw new Error('Please enter a valid WhatsApp phone number.');
  }

  const messageParts: string[] = [];
  if (submission.requirement?.trim()) messageParts.push(submission.requirement.trim());
  if (form.customQuestion && submission.customAnswer?.trim()) {
    messageParts.push(`${form.customQuestion}: ${submission.customAnswer.trim()}`);
  }
  const combinedMessage = sanitizeString(
    messageParts.join(' | ') || `Submitted Facebook Ad Form: ${form.title}`,
    BLUEPRINT_LIMITS.lastMessageMax,
  );

  try {
    await addDoc(collection(db, path), {
      ownerId: form.ownerId,
      name,
      firmName: sanitizeString(submission.firmName ?? '', BLUEPRINT_LIMITS.firmNameMax),
      phone,
      city: sanitizeString(submission.city ?? '', BLUEPRINT_LIMITS.leadCityMax),
      source: 'facebook_lead_form',
      campaignId: form.campaignId || '',
      campaignName: sanitizeString(form.campaignName || form.title, BLUEPRINT_LIMITS.campaignNameMax),
      adName: sanitizeString(form.title, BLUEPRINT_LIMITS.adNameMax),
      formId: form.id,
      visitingCardStatus: 'pending_card',
      stage: 'new',
      dealValue: 0,
      nextFollowUp: '',
      lastMessage: combinedMessage,
      notes: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// ============================================================================
// GST Invoices & Quotations CRUD
// ============================================================================

function sanitizeInvoiceItems(items: InvoiceLineItem[]): InvoiceLineItem[] {
  const cleaned = items
    .slice(0, BLUEPRINT_LIMITS.maxInvoiceItems)
    .map((item) => ({
      description: sanitizeString(item.description, 200),
      qty: Math.max(1, Math.min(10000, Math.round(Number(item.qty) || 1))),
      unitPrice: sanitizeAmount(item.unitPrice),
    }))
    .filter((item) => item.description.length > 0);
  if (cleaned.length === 0) {
    throw new Error('Add at least one invoice line item with a description.');
  }
  return cleaned;
}

export async function createInvoice(uid: string, input: CreateInvoiceInput): Promise<string> {
  const path = 'invoices';
  const invoiceNumber = sanitizeString(input.invoiceNumber, BLUEPRINT_LIMITS.invoiceNumberMax);
  const customerName = sanitizeString(input.customerName, BLUEPRINT_LIMITS.leadNameMax);
  const customerPhone = sanitizePhone(input.customerPhone);
  const businessName = sanitizeString(input.businessName, BLUEPRINT_LIMITS.businessNameMax);

  if (!invoiceNumber || !customerName || !businessName) {
    throw new Error('Invoice number, business name, and customer name are required.');
  }
  if (customerPhone.length < BLUEPRINT_LIMITS.leadPhoneMin || !BLUEPRINT_LIMITS.phonePattern.test(customerPhone)) {
    throw new Error('Enter a valid customer WhatsApp phone number.');
  }

  const items = sanitizeInvoiceItems(input.items);
  const subtotal = sanitizeAmount(items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0));
  const gstRate = Math.max(0, Math.min(28, Number(input.gstRate) || 0));
  const taxAmount = sanitizeAmount(Math.round((subtotal * gstRate) / 100));
  const totalAmount = sanitizeAmount(subtotal + taxAmount);

  const leadId = sanitizeString(input.leadId, BLUEPRINT_LIMITS.idMaxLength);
  const issueDate = sanitizeDate(input.issueDate) || getTodayISO();

  try {
    const docRef = await addDoc(collection(db, path), {
      ownerId: uid,
      invoiceNumber,
      leadId: BLUEPRINT_LIMITS.optionalIdPattern.test(leadId) ? leadId : '',
      customerName,
      customerPhone,
      customerCity: sanitizeString(input.customerCity, BLUEPRINT_LIMITS.leadCityMax),
      businessName,
      businessGstin: sanitizeString(input.businessGstin, BLUEPRINT_LIMITS.gstinMax),
      upiId: sanitizeString(input.upiId, BLUEPRINT_LIMITS.upiIdMax),
      items,
      subtotal,
      gstRate,
      taxAmount,
      totalAmount,
      status: input.status,
      issueDate,
      dueDate: sanitizeDate(input.dueDate),
      notes: sanitizeString(input.notes, BLUEPRINT_LIMITS.invoiceNotesMax),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInvoice(invoiceId: string, input: CreateInvoiceInput): Promise<void> {
  const path = `invoices/${invoiceId}`;
  const invoiceNumber = sanitizeString(input.invoiceNumber, BLUEPRINT_LIMITS.invoiceNumberMax);
  const customerName = sanitizeString(input.customerName, BLUEPRINT_LIMITS.leadNameMax);
  const customerPhone = sanitizePhone(input.customerPhone);
  const businessName = sanitizeString(input.businessName, BLUEPRINT_LIMITS.businessNameMax);

  if (!invoiceNumber || !customerName || !businessName) {
    throw new Error('Invoice number, business name, and customer name are required.');
  }
  if (customerPhone.length < BLUEPRINT_LIMITS.leadPhoneMin || !BLUEPRINT_LIMITS.phonePattern.test(customerPhone)) {
    throw new Error('Enter a valid customer WhatsApp phone number.');
  }

  const items = sanitizeInvoiceItems(input.items);
  const subtotal = sanitizeAmount(items.reduce((sum, item) => sum + item.qty * item.unitPrice, 0));
  const gstRate = Math.max(0, Math.min(28, Number(input.gstRate) || 0));
  const taxAmount = sanitizeAmount(Math.round((subtotal * gstRate) / 100));
  const totalAmount = sanitizeAmount(subtotal + taxAmount);

  const leadId = sanitizeString(input.leadId, BLUEPRINT_LIMITS.idMaxLength);
  const issueDate = sanitizeDate(input.issueDate) || getTodayISO();

  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      invoiceNumber,
      leadId: BLUEPRINT_LIMITS.optionalIdPattern.test(leadId) ? leadId : '',
      customerName,
      customerPhone,
      customerCity: sanitizeString(input.customerCity, BLUEPRINT_LIMITS.leadCityMax),
      businessName,
      businessGstin: sanitizeString(input.businessGstin, BLUEPRINT_LIMITS.gstinMax),
      upiId: sanitizeString(input.upiId, BLUEPRINT_LIMITS.upiIdMax),
      items,
      subtotal,
      gstRate,
      taxAmount,
      totalAmount,
      status: input.status,
      issueDate,
      dueDate: sanitizeDate(input.dueDate),
      notes: sanitizeString(input.notes, BLUEPRINT_LIMITS.invoiceNotesMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateInvoiceStatus(invoiceId: string, status: InvoiceStatus): Promise<void> {
  const path = `invoices/${invoiceId}`;
  try {
    await updateDoc(doc(db, 'invoices', invoiceId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteInvoice(invoiceId: string): Promise<void> {
  const path = `invoices/${invoiceId}`;
  try {
    await deleteDoc(doc(db, 'invoices', invoiceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// Workspace Branding, Invoice Design & Global Defaults
// ============================================================================

export type SaveWorkspaceSettingsInput = Omit<
  WorkspaceSettings,
  'ownerId' | 'createdAt' | 'updatedAt'
>;

export function subscribeWorkspaceSettings(
  uid: string,
  onData: (settings: WorkspaceSettings) => void,
): Unsubscribe {
  const path = `workspaceSettings/${uid}`;
  return onSnapshot(
    doc(db, 'workspaceSettings', uid),
    (snap) => {
      if (snap.exists()) {
        onData({
          ownerId: uid,
          ...DEFAULT_WORKSPACE_SETTINGS,
          ...(snap.data() as Partial<WorkspaceSettings>),
        });
      } else {
        onData({
          ownerId: uid,
          ...DEFAULT_WORKSPACE_SETTINGS,
        });
      }
    },
    (error) => handleFirestoreError(error, OperationType.GET, path),
  );
}

const VALID_TEMPLATES: InvoiceTemplateId[] = ['modern', 'classic', 'minimal'];
const VALID_ACCENTS: InvoiceAccentColor[] = [
  '#047857',
  '#0f172a',
  '#1d4ed8',
  '#4338ca',
  '#b45309',
  '#be123c',
];

function sanitizeDataUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (
    !trimmed.startsWith('data:image/png;base64,') &&
    !trimmed.startsWith('data:image/jpeg;base64,') &&
    !trimmed.startsWith('data:image/webp;base64,')
  ) {
    return '';
  }
  return trimmed.length <= 350000 ? trimmed : '';
}

const VALID_AI_PROVIDERS: AiProviderMode[] = ['auto', 'gemini', 'openai'];

function sanitizeMetaUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let candidate = trimmed;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  } else if (/^http:\/\//i.test(candidate)) {
    candidate = candidate.replace(/^http:\/\//i, 'https://');
  }
  candidate = candidate.slice(0, 200);
  return /^https:\/\/[a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/.test(candidate) ? candidate : '';
}

export async function saveWorkspaceSettings(
  uid: string,
  input: SaveWorkspaceSettingsInput,
): Promise<void> {
  const path = `workspaceSettings/${uid}`;
  const docRef = doc(db, 'workspaceSettings', uid);

  const crmName = sanitizeString(input.crmName || DEFAULT_WORKSPACE_SETTINGS.crmName, 60);
  const invoicePrefix = sanitizeString(
    input.invoicePrefix || DEFAULT_WORKSPACE_SETTINGS.invoicePrefix,
    20,
  );
  const invoiceTemplate: InvoiceTemplateId = VALID_TEMPLATES.includes(input.invoiceTemplate)
    ? input.invoiceTemplate
    : 'modern';
  const invoiceAccentColor: InvoiceAccentColor = VALID_ACCENTS.includes(input.invoiceAccentColor)
    ? input.invoiceAccentColor
    : '#047857';
  const aiProvider: AiProviderMode = VALID_AI_PROVIDERS.includes(
    input.aiProvider as AiProviderMode,
  )
    ? (input.aiProvider as AiProviderMode)
    : 'auto';
  const metaPixelId = String(input.metaPixelId ?? '')
    .replace(/[^0-9]/g, '')
    .slice(0, 24);
  const metaPageUrl = sanitizeMetaUrl(String(input.metaPageUrl ?? ''));
  const metaAdAccountId = String(input.metaAdAccountId ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 40);
  const metaBusinessId = String(input.metaBusinessId ?? '')
    .replace(/[^0-9]/g, '')
    .slice(0, 40);

  const basePayload = {
    ownerId: uid,
    crmName: crmName || DEFAULT_WORKSPACE_SETTINGS.crmName,
    crmTagline: sanitizeString(input.crmTagline ?? '', 100),
    crmLogoDataUrl: sanitizeDataUrl(input.crmLogoDataUrl ?? ''),
    companyName: sanitizeString(input.companyName ?? '', 120),
    companyLogoDataUrl: sanitizeDataUrl(input.companyLogoDataUrl ?? ''),
    companyGstin: sanitizeString(input.companyGstin ?? '', 24),
    companyPhone: sanitizePhone(input.companyPhone ?? ''),
    companyEmail: sanitizeString(input.companyEmail ?? '', 120),
    companyAddress: sanitizeString(input.companyAddress ?? '', 300),
    upiId: sanitizeString(input.upiId ?? '', 80),
    bankDetails: sanitizeString(input.bankDetails ?? '', 300),
    invoiceTemplate,
    invoiceAccentColor,
    invoicePrefix: invoicePrefix || DEFAULT_WORKSPACE_SETTINGS.invoicePrefix,
    defaultGstRate: Math.max(0, Math.min(28, Number(input.defaultGstRate) || 0)),
    invoiceFooterNote: sanitizeString(input.invoiceFooterNote ?? '', 500),
    authorizedSignatory: sanitizeString(input.authorizedSignatory ?? '', 80),
    businessWhatsapp: sanitizePhone(input.businessWhatsapp ?? ''),
    visitingCardRequestMsg: sanitizeString(input.visitingCardRequestMsg ?? '', 800),
    defaultGreetingMsg: sanitizeString(input.defaultGreetingMsg ?? '', 800),
    defaultAdFormThankYou: sanitizeString(input.defaultAdFormThankYou ?? '', 300),
    defaultFollowUpDays: Math.max(0, Math.min(30, Math.round(Number(input.defaultFollowUpDays) || 0))),
    aiProvider,
    metaPixelId,
    metaPageUrl,
    metaAdAccountId,
    metaBusinessId,
  };

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      await updateDoc(docRef, {
        ...basePayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        ...basePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// User-Triggered Sample Workspace Seeder
// ============================================================================

export async function seedSampleWorkspace(uid: string): Promise<void> {
  const today = getTodayISO();
  const yesterday = addDaysISO(-1);
  const tomorrow = addDaysISO(1);
  const inThreeDays = addDaysISO(3);

  const camp1Id = generateSafeId('camp');
  const camp2Id = generateSafeId('camp');
  const camp3Id = generateSafeId('camp');

  const batch1 = writeBatch(db);

  batch1.set(doc(db, 'campaigns', camp1Id), {
    ownerId: uid,
    name: 'Winter Festival Offer — Gujarat CTWA',
    platform: 'facebook_ctwa',
    adSpend: 18500,
    whatsappNumber: '+91 98250 11223',
    prefillMessage: 'Hi, maine aapka Facebook Winter Festival Offer ad dekha. Please price aur details bhejein.',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch1.set(doc(db, 'campaigns', camp2Id), {
    ownerId: uid,
    name: 'Instagram Reels — Direct WhatsApp Demo',
    platform: 'instagram_ctwa',
    adSpend: 12000,
    whatsappNumber: '+91 98250 11223',
    prefillMessage: 'Hello! Saw your Instagram Reel ad — want to book a quick demo call.',
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch1.set(doc(db, 'campaigns', camp3Id), {
    ownerId: uid,
    name: 'Retargeting — Catalog & Wholesale Inquiry',
    platform: 'facebook_lead_form',
    adSpend: 7400,
    whatsappNumber: '+91 98250 11223',
    prefillMessage: 'Hi, please send wholesale catalog & MOQ pricing from your Facebook ad.',
    status: 'paused',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const sampleTemplates: CreateTemplateInput[] = [
    {
      title: 'Visiting Card Request (Auto-Ask)',
      category: 'greeting',
      body: 'Namaste {name} ji! Aapke WhatsApp message ke liye dhanyavaad. Kripya apna Visiting Card yahan photo bhej dijiye taaki hum aapki firm aur contact details save karke best rate share kar sakein.',
    },
    {
      title: 'Price & Brochure Follow-up',
      category: 'pricing',
      body: 'Hi {name}, maine aapke liye {campaign} ka latest rate card aur brochure ready kar diya hai. Kya hum 2 minute call par discuss karein?',
    },
    {
      title: 'Gentle Reminder (No Reply)',
      category: 'followup',
      body: 'Hello {name} ji, pichli baar aapne {campaign} ke baare mein message kiya tha. Offer is hafte tak valid hai — batayein agar koi doubt ho toh.',
    },
    {
      title: 'Booking & Payment Confirmation',
      category: 'closing',
      body: 'Thank you {name} ji! Aapka order/booking confirm ho gaya hai. Koi bhi help chahiye ho toh seedha is WhatsApp par message kar sakte hain.',
    },
  ];

  for (const tpl of sampleTemplates) {
    batch1.set(doc(db, 'templates', generateSafeId('tpl')), {
      ownerId: uid,
      title: tpl.title,
      category: tpl.category,
      body: tpl.body,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch1.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'campaigns/templates');
  }

  const batch2 = writeBatch(db);
  const lead4Id = generateSafeId('lead');

  const sampleLeads: Array<{
    id: string;
    data: Omit<Lead, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
  }> = [
    {
      id: generateSafeId('lead'),
      data: {
        name: 'Rajesh Patel',
        firmName: '',
        phone: '+91 98251 44890',
        city: 'Ahmedabad',
        source: 'facebook_ctwa',
        campaignId: camp1Id,
        campaignName: 'Winter Festival Offer — Gujarat CTWA',
        adName: 'Carousel Video — Offer 20%',
        visitingCardStatus: 'pending_card',
        stage: 'new',
        dealValue: 45000,
        nextFollowUp: today,
        lastMessage: 'Hi, maine aapka Facebook Winter Festival Offer ad dekha. Please price aur details bhejein.',
        notes: 'Visiting card not sent yet — request card on WhatsApp.',
      },
    },
    {
      id: generateSafeId('lead'),
      data: {
        name: 'Priya Desai',
        firmName: 'Desai Interiors Pvt Ltd',
        phone: '+91 98982 31045',
        city: 'Surat',
        source: 'instagram_ctwa',
        campaignId: camp2Id,
        campaignName: 'Instagram Reels — Direct WhatsApp Demo',
        adName: 'Reel Hook — Before/After',
        visitingCardStatus: 'card_received',
        stage: 'followup',
        dealValue: 28000,
        nextFollowUp: yesterday,
        lastMessage: 'Hello! Saw your Instagram Reel ad — want to book a quick demo call.',
        notes: 'Visiting card received. Asked to call back after 4 PM.',
      },
    },
    {
      id: generateSafeId('lead'),
      data: {
        name: 'Amitabh Shah',
        firmName: 'Shah Packaging & Co.',
        phone: '+91 97240 88211',
        city: 'Vadodara',
        source: 'facebook_ctwa',
        campaignId: camp1Id,
        campaignName: 'Winter Festival Offer — Gujarat CTWA',
        adName: 'Single Image — Hindi Copy',
        visitingCardStatus: 'card_received',
        stage: 'quoted',
        dealValue: 82000,
        nextFollowUp: today,
        lastMessage: 'Quotation WhatsApp par bhej dijiye, partner se discuss karke final karta hu.',
        notes: 'Sent PDF quote of ₹82,000. Decision expected today evening.',
      },
    },
    {
      id: lead4Id,
      data: {
        name: 'Neha Kulkarni',
        firmName: 'Kulkarni Distributors',
        phone: '+91 98204 77619',
        city: 'Pune',
        source: 'instagram_ctwa',
        campaignId: camp2Id,
        campaignName: 'Instagram Reels — Direct WhatsApp Demo',
        adName: 'Reel Hook — Customer Review',
        visitingCardStatus: 'card_received',
        stage: 'won',
        dealValue: 54000,
        nextFollowUp: '',
        lastMessage: 'Advance UPI kar diya hai, screenshot bhej rahi hu.',
        notes: 'Paid ₹54,000 full package. Onboarding scheduled.',
      },
    },
    {
      id: generateSafeId('lead'),
      data: {
        name: 'Vikram Singh',
        firmName: 'Rajputana Traders',
        phone: '+91 98112 65403',
        city: 'Jaipur',
        source: 'facebook_lead_form',
        campaignId: camp3Id,
        campaignName: 'Retargeting — Catalog & Wholesale Inquiry',
        adName: 'Catalog Retargeting Static',
        visitingCardStatus: 'card_requested',
        stage: 'interested',
        dealValue: 120000,
        nextFollowUp: tomorrow,
        lastMessage: 'Looking for 50 units wholesale catalog & GST quote.',
        notes: 'Submitted Meta Ad Form. Visiting card requested.',
      },
    },
  ];

  for (const item of sampleLeads) {
    batch2.set(doc(db, 'leads', item.id), {
      ownerId: uid,
      ...item.data,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const formId = generateSafeId('form');
  batch2.set(doc(db, 'leadForms', formId), {
    ownerId: uid,
    title: 'Winter Offer — Quick Inquiry Form',
    businessName: 'Your Business Studio',
    headline: 'Get 20% Winter Offer Pricing on WhatsApp',
    description: 'Fill your name and WhatsApp number below. Our team will instantly share the brochure and best quote.',
    campaignId: camp1Id,
    campaignName: 'Winter Festival Offer — Gujarat CTWA',
    askCity: true,
    askRequirement: true,
    customQuestion: 'Approximate Budget / Quantity?',
    submitButtonText: 'Get Quote on WhatsApp',
    thankYouMessage: 'Dhanyavaad! Aapki inquiry mil gayi hai. Hum abhi aapko WhatsApp par details bhej rahe hain.',
    whatsappNumber: '+91 98250 11223',
    redirectToWhatsapp: true,
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch2.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'leads/leadForms');
  }

  const batch3 = writeBatch(db);
  batch3.set(doc(db, 'invoices', generateSafeId('inv')), {
    ownerId: uid,
    invoiceNumber: 'INV-2026-001',
    leadId: lead4Id,
    customerName: 'Neha Kulkarni',
    customerPhone: '+91 98204 77619',
    customerCity: 'Pune',
    businessName: 'Your Business Studio',
    businessGstin: '24ABCDE1234F1Z5',
    upiId: 'business@okaxis',
    items: [{ description: 'Growth Package — Full Setup & Onboarding', qty: 1, unitPrice: 45763 }],
    subtotal: 45763,
    gstRate: 18,
    taxAmount: 8237,
    totalAmount: 54000,
    status: 'paid',
    issueDate: today,
    dueDate: inThreeDays,
    notes: 'Thank you for your business! Paid via UPI.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch3.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'invoices');
  }
}
