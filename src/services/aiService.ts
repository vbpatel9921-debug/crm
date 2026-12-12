import { auth } from '../firebase';
import type { AiProviderMode, Campaign, Invoice, Lead } from '../types/crm';

export interface IntegrationStatus {
  geminiConfigured: boolean;
  openaiConfigured: boolean;
  openaiModel: string;
  metaCloudConfigured: boolean;
  metaWebhookVerifyConfigured: boolean;
  preferredProvider: AiProviderMode;
}

export interface IntegrationTestResult {
  ok: boolean;
  provider: 'gemini' | 'openai';
  model?: string;
  reply?: string;
  error?: string;
}

export interface ExtractedWhatsAppLead {
  name: string;
  firmName: string;
  phone: string;
  city: string;
  campaignHint: string;
  requirement: string;
  lastMessage: string;
  estimatedBudget: number;
  priority: 'hot' | 'warm' | 'cold';
  hasVisitingCard: boolean;
  suggestedReply: string;
}

export interface WhatsAppScanResponse {
  summary: string;
  leads: ExtractedWhatsAppLead[];
}

export interface VisitingCardScanResult {
  isVisitingCard: boolean;
  name: string;
  firmName: string;
  phone: string;
  altPhone: string;
  email: string;
  city: string;
  address: string;
  gstin: string;
  businessType: string;
  welcomeReply: string;
}

export interface AgentChatMessage {
  role: 'user' | 'model';
  text: string;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in with Google to use the AI Agent.');
  }
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const headers = await getAuthHeaders();
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function scanVisitingCardImage(params: {
  imageBase64: string;
  imageMimeType: string;
  senderPhoneHint?: string;
}): Promise<VisitingCardScanResult> {
  return postJson<VisitingCardScanResult>('/api/ai/scan-visiting-card', params);
}

export async function scanWhatsAppForLeads(params: {
  rawText?: string;
  imageBase64?: string;
  imageMimeType?: string;
  campaignNames: string[];
}): Promise<WhatsAppScanResponse> {
  return postJson<WhatsAppScanResponse>('/api/ai/scan-whatsapp', params);
}

export async function sendAiAgentMessage(params: {
  message: string;
  history: AgentChatMessage[];
  leads: Lead[];
  campaigns: Campaign[];
  invoices: Invoice[];
}): Promise<{ reply: string }> {
  const wonRevenue = params.leads
    .filter((l) => l.stage === 'won')
    .reduce((s, l) => s + (l.dealValue || 0), 0);

  const crmContext = {
    totalLeads: params.leads.length,
    newLeads: params.leads.filter((l) => l.stage === 'new').length,
    pendingVisitingCards: params.leads.filter((l) => l.visitingCardStatus !== 'card_received').length,
    wonRevenue,
    unpaidInvoices: params.invoices.filter((i) => i.status === 'sent' || i.status === 'overdue').length,
    topLeads: params.leads.slice(0, 15).map((l) => ({
      name: l.name,
      firmName: l.firmName || '',
      stage: l.stage,
      visitingCardStatus: l.visitingCardStatus || 'pending_card',
      dealValue: l.dealValue,
      campaignName: l.campaignName,
      nextFollowUp: l.nextFollowUp,
      lastMessage: l.lastMessage.slice(0, 120),
    })),
    campaigns: params.campaigns.slice(0, 10).map((c) => {
      const campLeads = params.leads.filter((l) => l.campaignId === c.id);
      return {
        name: c.name,
        adSpend: c.adSpend,
        leads: campLeads.length,
        won: campLeads.filter((l) => l.stage === 'won').length,
      };
    }),
  };

  return postJson<{ reply: string }>('/api/ai/agent-chat', {
    message: params.message,
    history: params.history,
    crmContext,
  });
}

export async function generateAiWhatsAppDraft(params: {
  lead: Pick<Lead, 'name' | 'firmName' | 'city' | 'campaignName' | 'stage' | 'dealValue' | 'lastMessage' | 'notes'>;
  goal: string;
  language: 'hinglish' | 'hindi' | 'english';
}): Promise<{ draft: string }> {
  return postJson<{ draft: string }>('/api/ai/draft-reply', params);
}

export async function fetchIntegrationStatus(): Promise<IntegrationStatus> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/integrations/status', {
    method: 'GET',
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as IntegrationStatus & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Unable to check API status (${res.status})`);
  }
  return data;
}

export async function syncAiProviderPreference(
  aiProvider: AiProviderMode,
): Promise<{ ok: boolean; aiProvider: AiProviderMode }> {
  return postJson<{ ok: boolean; aiProvider: AiProviderMode }>('/api/integrations/provider', {
    aiProvider,
  });
}

export async function testAiIntegration(
  target: 'gemini' | 'openai',
): Promise<IntegrationTestResult> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/integrations/test', {
    method: 'POST',
    headers,
    body: JSON.stringify({ target }),
  });
  const data = (await res.json().catch(() => ({}))) as IntegrationTestResult;
  if (!res.ok && !data.error) {
    return {
      ok: false,
      provider: target,
      error: `Connection test failed (${res.status})`,
    };
  }
  return data;
}
