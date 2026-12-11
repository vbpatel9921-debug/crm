import { auth } from '../firebase';

export interface WhatsAppActivityEvent {
  id: string;
  type:
    | 'connected'
    | 'auto_asked_card'
    | 'card_captured'
    | 'incoming_message'
    | 'sent_message'
    | 'bulk_scan'
    | 'error';
  senderName: string;
  senderPhone: string;
  firmName?: string;
  summary: string;
  timestamp: string;
}

export interface CapturedWhatsAppLead {
  eventId: string;
  kind: 'visiting_card' | 'text_inquiry';
  name: string;
  firmName: string;
  phone: string;
  altPhone?: string;
  city: string;
  address: string;
  email: string;
  gstin: string;
  businessType: string;
  lastMessage: string;
  visitingCardStatus: 'card_received' | 'card_requested' | 'pending_card';
  capturedAt: string;
  cardSentDate?: string;
}

export interface BulkCardScanState {
  running: boolean;
  fetchingOlderHistory?: boolean;
  historySyncProgress: number;
  historySyncComplete: boolean;
  totalChatsSynced: number;
  totalImagesFound: number;
  imagesScanned: number;
  cardsCaptured: number;
  duplicatesSkipped?: number;
  skippedNonCards: number;
  errorsCount: number;
  currentContact: string;
  startedAt: string | null;
  finishedAt: string | null;
  lastMessage: string | null;
  lastError?: string | null;
}

export interface WhatsAppBridgeStatus {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl: string | null;
  qrUpdatedAt: number | null;
  phoneNumber: string;
  pushName: string;
  hasSavedSession?: boolean;
  sessionSavedInCloud?: boolean;
  autoAskCard: boolean;
  autoCaptureCard: boolean;
  autoSaveTextLeads: boolean;
  customAskCardMsg: string;
  lastError: string | null;
  recentEvents: WhatsAppActivityEvent[];
  pendingCapturedLeads: CapturedWhatsAppLead[];
  bulkScan: BulkCardScanState;
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in with Google first.');
  const token = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function requestJson<T>(url: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const headers = await getAuthHeaders();
  const res = await fetch(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `WhatsApp bridge error (${res.status})`);
  }
  return data;
}

export async function fetchWhatsAppStatus(): Promise<WhatsAppBridgeStatus> {
  return requestJson<WhatsAppBridgeStatus>('/api/whatsapp/status', 'GET');
}

export async function connectWhatsAppSession(fresh = false): Promise<WhatsAppBridgeStatus> {
  return requestJson<WhatsAppBridgeStatus>('/api/whatsapp/connect', 'POST', { fresh });
}

export async function disconnectWhatsAppSession(): Promise<WhatsAppBridgeStatus> {
  return requestJson<WhatsAppBridgeStatus>('/api/whatsapp/disconnect', 'POST', {});
}

export async function saveWhatsAppAutomationSettings(settings: {
  autoAskCard: boolean;
  autoCaptureCard: boolean;
  autoSaveTextLeads: boolean;
  customAskCardMsg: string;
}): Promise<WhatsAppBridgeStatus> {
  return requestJson<WhatsAppBridgeStatus>('/api/whatsapp/settings', 'POST', settings);
}

export async function ackWhatsAppCapturedLeads(eventIds: string[]): Promise<void> {
  if (eventIds.length === 0) return;
  await requestJson<{ ok: boolean }>('/api/whatsapp/ack-leads', 'POST', { eventIds });
}

export async function startBulkVisitingCardScan(options?: {
  rescanAll?: boolean;
  maxImages?: number;
}): Promise<WhatsAppBridgeStatus> {
  return requestJson<WhatsAppBridgeStatus>('/api/whatsapp/scan-all-cards', 'POST', options ?? {});
}

export async function stopBulkVisitingCardScan(): Promise<WhatsAppBridgeStatus> {
  return requestJson<WhatsAppBridgeStatus>('/api/whatsapp/stop-scan', 'POST', {});
}

export async function fetchOlderWhatsAppHistory(): Promise<WhatsAppBridgeStatus> {
  return requestJson<WhatsAppBridgeStatus>('/api/whatsapp/fetch-more-history', 'POST', {});
}

export interface KnownCrmLeadPayload {
  phone: string;
  name: string;
  firmName: string;
  hasCard: boolean;
  notes?: string;
}

export async function syncKnownLeadsToWhatsAppBridge(
  leads: KnownCrmLeadPayload[],
): Promise<void> {
  await requestJson<{ ok: boolean }>('/api/whatsapp/sync-known-leads', 'POST', { leads });
}

export interface DirectSendResult {
  ok: boolean;
  fromNumber: string;
  toPhone: string;
}

export interface SendWhatsAppRequest {
  phone: string;
  message: string;
  recipientName?: string;
  leadId?: string;
  activityLabel?: string;
}

export async function sendDirectWhatsAppMsg(
  phone: string,
  message: string,
  recipientName?: string,
): Promise<DirectSendResult> {
  return requestJson<DirectSendResult>('/api/whatsapp/send', 'POST', {
    phone,
    message,
    recipientName,
  });
}
