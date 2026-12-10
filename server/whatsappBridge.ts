import fs from 'fs';
import os from 'os';
import path from 'path';
import pino from 'pino';
import QRCode from 'qrcode';
import { Boom } from '@hapi/boom';
import {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
  type Contact,
  type WASocket,
  type WAMessage,
} from '@whiskeysockets/baileys';

export interface VisitingCardExtraction {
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

export type VisitingCardExtractorFn = (params: {
  imageBase64: string;
  imageMimeType: string;
  senderPhoneHint?: string;
}) => Promise<VisitingCardExtraction>;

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
  historySyncProgress: number;
  historySyncComplete: boolean;
  totalChatsSynced: number;
  totalImagesFound: number;
  imagesScanned: number;
  cardsCaptured: number;
  skippedNonCards: number;
  errorsCount: number;
  currentContact: string;
  startedAt: string | null;
  finishedAt: string | null;
  lastMessage: string | null;
}

export interface WhatsAppSessionPublicState {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl: string | null;
  qrUpdatedAt: number | null;
  phoneNumber: string;
  pushName: string;
  autoAskCard: boolean;
  autoCaptureCard: boolean;
  autoSaveTextLeads: boolean;
  customAskCardMsg: string;
  lastError: string | null;
  recentEvents: WhatsAppActivityEvent[];
  pendingCapturedLeads: CapturedWhatsAppLead[];
  bulkScan: BulkCardScanState;
}

interface StoredContactMeta {
  name: string;
  phone: string;
}

interface InternalSession {
  userId: string;
  socket: WASocket | null;
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl: string | null;
  qrUpdatedAt: number | null;
  phoneNumber: string;
  pushName: string;
  autoAskCard: boolean;
  autoCaptureCard: boolean;
  autoSaveTextLeads: boolean;
  customAskCardMsg: string;
  lastError: string | null;
  recentEvents: WhatsAppActivityEvent[];
  pendingCapturedLeads: CapturedWhatsAppLead[];
  cardRequestedAt: Map<string, number>;
  cardReceivedJids: Set<string>;
  processedMessageIds: Set<string>;
  manualDisconnect: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  connectingLock: boolean;
  // History sync & bulk visiting card scan state
  lidToPhoneJid: Map<string, string>;
  contactsByJid: Map<string, StoredContactMeta>;
  syncedChatJids: Set<string>;
  candidateImageMessages: Map<string, WAMessage>;
  scannedImageIds: Set<string>;
  bulkScan: BulkCardScanState;
  scanAbortRequested: boolean;
}

const DEFAULT_ASK_CARD_MSG =
  'Namaste {name} ji! Aapke WhatsApp message ke liye dhanyavaad. Kripya apna Visiting Card yahan photo bhej dijiye taaki hum aapki firm aur contact details save karke aapko best rate share kar sakein.';

const ASK_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 hours per contact
const MAX_STORED_IMAGE_CANDIDATES = 600;
const silentLogger = pino({ level: 'silent' });
const sessions = new Map<string, InternalSession>();

function createEmptyBulkScanState(): BulkCardScanState {
  return {
    running: false,
    historySyncProgress: 0,
    historySyncComplete: false,
    totalChatsSynced: 0,
    totalImagesFound: 0,
    imagesScanned: 0,
    cardsCaptured: 0,
    skippedNonCards: 0,
    errorsCount: 0,
    currentContact: '',
    startedAt: null,
    finishedAt: null,
    lastMessage: null,
  };
}

function getSafeAuthDir(userId: string): string {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'default';
  const dir = path.join(os.tmpdir(), 'adflow-wa-auth', safeUid);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function clearAuthDir(userId: string): void {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'default';
  const dir = path.join(os.tmpdir(), 'adflow-wa-auth', safeUid);
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignore cleanup error
  }
}

function isDirectUserJid(jid: string | null | undefined): jid is string {
  if (!jid) return false;
  if (
    jid === 'status@broadcast' ||
    jid.endsWith('@g.us') ||
    jid.endsWith('@newsletter') ||
    jid.endsWith('@broadcast')
  ) {
    return false;
  }
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
}

function formatPhoneFromJid(jid: string): string {
  if (!jid || jid.endsWith('@lid')) return '';
  const rawUser = jid.split('@')[0]?.split(':')[0] ?? '';
  const digits = rawUser.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return digits.length >= 7 ? `+${digits}` : '';
}

function getMessageTimestampMs(msg: WAMessage): number {
  const raw = msg.messageTimestamp as unknown;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (raw && typeof raw === 'object' && 'toNumber' in raw && typeof (raw as { toNumber: () => number }).toNumber === 'function') {
    const n = (raw as { toNumber: () => number }).toNumber();
    return n > 1e12 ? n : n * 1000;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    const n = Number(raw);
    return n > 1e12 ? n : n * 1000;
  }
  return Date.now();
}

function formatIndianDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getSupportedImageMime(msg: WAMessage): string | null {
  const m = msg.message;
  if (!m) return null;
  if (m.imageMessage) {
    const mime = m.imageMessage.mimetype || 'image/jpeg';
    return ['image/jpeg', 'image/png', 'image/webp'].includes(mime) ? mime : 'image/jpeg';
  }
  if (m.documentMessage) {
    const mime = m.documentMessage.mimetype || '';
    if (['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
      return mime;
    }
  }
  return null;
}

function extractTextFromMessage(msg: WAMessage): string {
  const m = msg.message;
  if (!m) return '';
  if (typeof m.conversation === 'string') return m.conversation.trim();
  if (typeof m.extendedTextMessage?.text === 'string') return m.extendedTextMessage.text.trim();
  if (typeof m.imageMessage?.caption === 'string') return m.imageMessage.caption.trim();
  if (typeof m.documentMessage?.caption === 'string') return m.documentMessage.caption.trim();
  return '';
}

function pushEvent(
  session: InternalSession,
  event: Omit<WhatsAppActivityEvent, 'id' | 'timestamp'>,
): void {
  session.recentEvents.unshift({
    ...event,
    id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
  });
  if (session.recentEvents.length > 50) {
    session.recentEvents = session.recentEvents.slice(0, 50);
  }
}

function recordContact(s: InternalSession, c: Partial<Contact>): void {
  const id = c.id || '';
  const lid = c.lid || (id.endsWith('@lid') ? id : '');
  const pnJid = c.phoneNumber || (id.endsWith('@s.whatsapp.net') ? id : '');

  if (lid && pnJid && pnJid.endsWith('@s.whatsapp.net')) {
    s.lidToPhoneJid.set(lid, pnJid);
  }

  const displayName = (c.name || c.notify || c.verifiedName || '').trim();
  const formattedPhone = pnJid ? formatPhoneFromJid(pnJid) : '';

  if (id && isDirectUserJid(id)) {
    const prev = s.contactsByJid.get(id);
    s.contactsByJid.set(id, {
      name: displayName || prev?.name || '',
      phone: formattedPhone || prev?.phone || '',
    });
    s.syncedChatJids.add(pnJid || id);
  }
  if (pnJid && isDirectUserJid(pnJid)) {
    const prev = s.contactsByJid.get(pnJid);
    s.contactsByJid.set(pnJid, {
      name: displayName || prev?.name || '',
      phone: formattedPhone || prev?.phone || '',
    });
    s.syncedChatJids.add(pnJid);
  }
  if (lid && isDirectUserJid(lid)) {
    const prev = s.contactsByJid.get(lid);
    s.contactsByJid.set(lid, {
      name: displayName || prev?.name || '',
      phone: formattedPhone || prev?.phone || '',
    });
  }
}

function resolveSenderFromMessage(
  s: InternalSession,
  msg: WAMessage,
): { chatKey: string; senderPhone: string; senderName: string } {
  const jid = msg.key.remoteJid || '';
  const keyWithAlt = msg.key as { remoteJidAlt?: string };

  let phoneJid = '';
  if (jid.endsWith('@s.whatsapp.net')) {
    phoneJid = jid;
  } else if (jid.endsWith('@lid')) {
    if (keyWithAlt.remoteJidAlt && keyWithAlt.remoteJidAlt.endsWith('@s.whatsapp.net')) {
      phoneJid = keyWithAlt.remoteJidAlt;
      s.lidToPhoneJid.set(jid, phoneJid);
    } else if (s.lidToPhoneJid.has(jid)) {
      phoneJid = s.lidToPhoneJid.get(jid)!;
    }
  }

  const contactMeta =
    (phoneJid ? s.contactsByJid.get(phoneJid) : undefined) || s.contactsByJid.get(jid);

  const senderPhone =
    (phoneJid ? formatPhoneFromJid(phoneJid) : '') || contactMeta?.phone || '';
  const senderName =
    (msg.pushName || '').trim() ||
    contactMeta?.name ||
    senderPhone ||
    'WhatsApp Client';

  return {
    chatKey: phoneJid || jid,
    senderPhone,
    senderName,
  };
}

function indexMessageForHistory(s: InternalSession, msg: WAMessage): void {
  const jid = msg.key?.remoteJid;
  if (!isDirectUserJid(jid)) return;

  const keyWithAlt = msg.key as { remoteJidAlt?: string };
  if (jid.endsWith('@lid') && keyWithAlt.remoteJidAlt?.endsWith('@s.whatsapp.net')) {
    s.lidToPhoneJid.set(jid, keyWithAlt.remoteJidAlt);
  }

  const chatKey =
    jid.endsWith('@lid') && s.lidToPhoneJid.has(jid) ? s.lidToPhoneJid.get(jid)! : jid;
  s.syncedChatJids.add(chatKey);

  // Only index images sent by the client (not our own outgoing photos)
  if (msg.key.fromMe) return;
  const mime = getSupportedImageMime(msg);
  if (!mime) return;

  const msgId =
    msg.key.id || `${jid}_${getMessageTimestampMs(msg)}_${Math.random().toString(36).slice(2, 6)}`;
  if (!s.candidateImageMessages.has(msgId)) {
    s.candidateImageMessages.set(msgId, msg);
    if (s.candidateImageMessages.size > MAX_STORED_IMAGE_CANDIDATES) {
      // Keep the newest MAX_STORED_IMAGE_CANDIDATES messages
      const entries = Array.from(s.candidateImageMessages.entries()).sort(
        (a, b) => getMessageTimestampMs(b[1]) - getMessageTimestampMs(a[1]),
      );
      s.candidateImageMessages = new Map(entries.slice(0, MAX_STORED_IMAGE_CANDIDATES));
    }
  }
}

function syncBulkScanCounters(s: InternalSession): void {
  s.bulkScan.totalChatsSynced = s.syncedChatJids.size;
  s.bulkScan.totalImagesFound = s.candidateImageMessages.size;
}

function getOrCreateSession(userId: string): InternalSession {
  const existing = sessions.get(userId);
  if (existing) return existing;

  const created: InternalSession = {
    userId,
    socket: null,
    status: 'disconnected',
    qrDataUrl: null,
    qrUpdatedAt: null,
    phoneNumber: '',
    pushName: '',
    autoAskCard: true,
    autoCaptureCard: true,
    autoSaveTextLeads: true,
    customAskCardMsg: DEFAULT_ASK_CARD_MSG,
    lastError: null,
    recentEvents: [],
    pendingCapturedLeads: [],
    cardRequestedAt: new Map(),
    cardReceivedJids: new Set(),
    processedMessageIds: new Set(),
    manualDisconnect: false,
    reconnectTimer: null,
    connectingLock: false,
    lidToPhoneJid: new Map(),
    contactsByJid: new Map(),
    syncedChatJids: new Set(),
    candidateImageMessages: new Map(),
    scannedImageIds: new Set(),
    bulkScan: createEmptyBulkScanState(),
    scanAbortRequested: false,
  };
  sessions.set(userId, created);
  return created;
}

export function getWhatsAppStatus(userId: string): WhatsAppSessionPublicState {
  const s = getOrCreateSession(userId);
  syncBulkScanCounters(s);
  return {
    status: s.status,
    qrDataUrl: s.qrDataUrl,
    qrUpdatedAt: s.qrUpdatedAt,
    phoneNumber: s.phoneNumber,
    pushName: s.pushName,
    autoAskCard: s.autoAskCard,
    autoCaptureCard: s.autoCaptureCard,
    autoSaveTextLeads: s.autoSaveTextLeads,
    customAskCardMsg: s.customAskCardMsg,
    lastError: s.lastError,
    recentEvents: s.recentEvents,
    pendingCapturedLeads: s.pendingCapturedLeads,
    bulkScan: { ...s.bulkScan },
  };
}

export function updateWhatsAppSettings(
  userId: string,
  settings: {
    autoAskCard?: boolean;
    autoCaptureCard?: boolean;
    autoSaveTextLeads?: boolean;
    customAskCardMsg?: string;
  },
): WhatsAppSessionPublicState {
  const s = getOrCreateSession(userId);
  if (typeof settings.autoAskCard === 'boolean') s.autoAskCard = settings.autoAskCard;
  if (typeof settings.autoCaptureCard === 'boolean') s.autoCaptureCard = settings.autoCaptureCard;
  if (typeof settings.autoSaveTextLeads === 'boolean') s.autoSaveTextLeads = settings.autoSaveTextLeads;
  if (typeof settings.customAskCardMsg === 'string' && settings.customAskCardMsg.trim()) {
    s.customAskCardMsg = settings.customAskCardMsg.trim().slice(0, 800);
  }
  return getWhatsAppStatus(userId);
}

export function acknowledgeCapturedLeads(userId: string, eventIds: string[]): void {
  const s = getOrCreateSession(userId);
  const idSet = new Set(eventIds);
  s.pendingCapturedLeads = s.pendingCapturedLeads.filter((item) => !idSet.has(item.eventId));
}

export async function sendDirectWhatsAppMessage(
  userId: string,
  rawPhone: string,
  text: string,
  recipientName?: string,
): Promise<{ fromNumber: string; toPhone: string }> {
  const s = getOrCreateSession(userId);
  if (!s.socket || s.status !== 'connected') {
    throw new Error('WhatsApp Web is not connected. Scan the QR code first.');
  }
  let digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = `91${digits.slice(1)}`;
  } else if (digits.length === 10) {
    digits = `91${digits}`;
  }
  if (digits.length < 8 || digits.length > 16) {
    throw new Error('Enter a valid WhatsApp phone number.');
  }
  const jid = `${digits}@s.whatsapp.net`;
  const cleanText = text.trim().slice(0, 3500);
  if (!cleanText) {
    throw new Error('Message text cannot be empty.');
  }
  await s.socket.sendMessage(jid, { text: cleanText });

  const formattedTo = formatPhoneFromJid(jid);
  pushEvent(s, {
    type: 'sent_message',
    senderName: (recipientName || '').trim() || formattedTo,
    senderPhone: formattedTo,
    summary: `Sent from ${s.phoneNumber || 'WhatsApp Web'}: "${cleanText.slice(0, 120)}"`,
  });

  return {
    fromNumber: s.phoneNumber || 'WhatsApp Web',
    toPhone: formattedTo,
  };
}

export function stopWhatsAppBulkScan(userId: string): WhatsAppSessionPublicState {
  const s = getOrCreateSession(userId);
  if (s.bulkScan.running) {
    s.scanAbortRequested = true;
    s.bulkScan.lastMessage = 'Stopping scan...';
  }
  return getWhatsAppStatus(userId);
}

export function startWhatsAppHistoryCardScan(
  userId: string,
  extractVisitingCard: VisitingCardExtractorFn,
  options?: { rescanAll?: boolean; maxImages?: number },
): WhatsAppSessionPublicState {
  const s = getOrCreateSession(userId);
  if (!s.socket || s.status !== 'connected') {
    throw new Error('WhatsApp Web is not connected. Scan the QR code first.');
  }

  if (s.bulkScan.running) {
    return getWhatsAppStatus(userId);
  }

  const rescanAll = Boolean(options?.rescanAll);
  const maxImages = Math.min(Math.max(Number(options?.maxImages) || 120, 10), 400);

  if (rescanAll) {
    s.scannedImageIds.clear();
  }

  syncBulkScanCounters(s);

  const candidates = Array.from(s.candidateImageMessages.entries())
    .filter(([msgId]) => rescanAll || !s.scannedImageIds.has(msgId))
    .sort((a, b) => getMessageTimestampMs(b[1]) - getMessageTimestampMs(a[1]))
    .slice(0, maxImages);

  if (candidates.length === 0) {
    s.bulkScan.lastMessage =
      s.candidateImageMessages.size === 0
        ? 'Abhi tak koi chat photo sync nahi hui hai. Agar aapne pehle QR scan kiya tha, toh "Fresh Full-History QR" se ek baar reconnect karein taaki saari purani chats sync ho jayein.'
        : 'All synced WhatsApp photos have already been scanned! Click "Re-scan All" to scan again.';
    return getWhatsAppStatus(userId);
  }

  s.scanAbortRequested = false;
  s.bulkScan = {
    ...s.bulkScan,
    running: true,
    totalChatsSynced: s.syncedChatJids.size,
    totalImagesFound: candidates.length,
    imagesScanned: 0,
    cardsCaptured: 0,
    skippedNonCards: 0,
    errorsCount: 0,
    currentContact: 'Starting scan...',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    lastMessage: `Scanning ${candidates.length} photos across ${s.syncedChatJids.size} WhatsApp numbers for Visiting Cards...`,
  };

  pushEvent(s, {
    type: 'bulk_scan',
    senderName: 'Bulk Card Scanner',
    senderPhone: s.phoneNumber,
    summary: `Started scanning ${candidates.length} WhatsApp photos across ${s.syncedChatJids.size} mobile numbers.`,
  });

  // Run asynchronously so API responds immediately with live progress state
  void runBulkCardScanWorker(s, candidates, extractVisitingCard);

  return getWhatsAppStatus(userId);
}

async function runBulkCardScanWorker(
  s: InternalSession,
  candidates: [string, WAMessage][],
  extractVisitingCard: VisitingCardExtractorFn,
): Promise<void> {
  const sock = s.socket;
  if (!sock) {
    s.bulkScan.running = false;
    s.bulkScan.lastMessage = 'WhatsApp socket disconnected during scan.';
    return;
  }

  // Track which contacts already yielded a visiting card in THIS scan run
  const capturedChatsThisRun = new Set<string>();

  try {
    for (const [msgId, msg] of candidates) {
      if (s.scanAbortRequested || !s.socket || s.status !== 'connected') {
        break;
      }

      const { chatKey, senderPhone, senderName } = resolveSenderFromMessage(s, msg);
      s.bulkScan.currentContact = senderPhone || senderName;

      // If we already captured a visiting card for this exact chat in this run, skip extra photos from same contact
      if (capturedChatsThisRun.has(chatKey)) {
        s.scannedImageIds.add(msgId);
        s.bulkScan.imagesScanned += 1;
        s.bulkScan.skippedNonCards += 1;
        continue;
      }

      try {
        const mime = getSupportedImageMime(msg) || 'image/jpeg';
        const buffer = (await downloadMediaMessage(
          msg,
          'buffer',
          {},
          {
            logger: silentLogger,
            reuploadRequest: sock.updateMediaMessage,
          },
        )) as Buffer;

        if (!buffer || buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
          s.scannedImageIds.add(msgId);
          s.bulkScan.imagesScanned += 1;
          s.bulkScan.skippedNonCards += 1;
          continue;
        }

        const extracted = await extractVisitingCard({
          imageBase64: buffer.toString('base64'),
          imageMimeType: mime,
          senderPhoneHint: senderPhone,
        });

        s.scannedImageIds.add(msgId);
        s.bulkScan.imagesScanned += 1;

        const hasCardInfo =
          extracted.isVisitingCard &&
          (Boolean(extracted.firmName?.trim()) ||
            Boolean(extracted.name?.trim()) ||
            Boolean(extracted.phone?.trim()));

        if (hasCardInfo) {
          capturedChatsThisRun.add(chatKey);
          s.cardReceivedJids.add(chatKey);
          if (msg.key.remoteJid) s.cardReceivedJids.add(msg.key.remoteJid);

          const finalName = (extracted.name || senderName || 'WhatsApp Client').trim();
          const finalPhone = (extracted.phone || senderPhone).trim();
          const sentMs = getMessageTimestampMs(msg);
          const sentDateLabel = formatIndianDate(sentMs);

          if (finalPhone) {
            const captured: CapturedWhatsAppLead = {
              eventId: `hist_card_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              kind: 'visiting_card',
              name: finalName,
              firmName: extracted.firmName || '',
              phone: finalPhone,
              city: extracted.city || '',
              address: extracted.address || '',
              email: extracted.email || '',
              gstin: extracted.gstin || '',
              businessType: extracted.businessType || '',
              lastMessage: extracted.firmName
                ? `Visiting Card (${sentDateLabel}) — ${extracted.firmName}`
                : `Visiting Card received on ${sentDateLabel}`,
              visitingCardStatus: 'card_received',
              capturedAt: new Date(sentMs).toISOString(),
              cardSentDate: sentDateLabel,
            };

            s.pendingCapturedLeads.push(captured);
            if (s.pendingCapturedLeads.length > 250) {
              s.pendingCapturedLeads = s.pendingCapturedLeads.slice(-250);
            }

            s.bulkScan.cardsCaptured += 1;

            pushEvent(s, {
              type: 'card_captured',
              senderName: finalName,
              senderPhone: finalPhone,
              firmName: extracted.firmName || '',
              summary: `History Scan: Visiting Card captured (${sentDateLabel}) — ${finalName}${
                extracted.firmName ? ` · ${extracted.firmName}` : ''
              }`,
            });
          } else {
            s.bulkScan.skippedNonCards += 1;
          }
        } else {
          s.bulkScan.skippedNonCards += 1;
        }
      } catch {
        // Expired media or transient download error — continue to next photo
        s.bulkScan.imagesScanned += 1;
        s.bulkScan.errorsCount += 1;
      }

      // Gentle throttle between Gemini Vision calls
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  } finally {
    const aborted = s.scanAbortRequested;
    s.scanAbortRequested = false;
    s.bulkScan.running = false;
    s.bulkScan.currentContact = '';
    s.bulkScan.finishedAt = new Date().toISOString();
    s.bulkScan.lastMessage = aborted
      ? `Scan stopped after checking ${s.bulkScan.imagesScanned} photos — ${s.bulkScan.cardsCaptured} Visiting Cards captured into CRM.`
      : `Scan complete! Checked ${s.bulkScan.imagesScanned} photos across ${s.syncedChatJids.size} WhatsApp numbers — ${s.bulkScan.cardsCaptured} Visiting Cards captured & auto-saved into CRM.`;

    pushEvent(s, {
      type: 'bulk_scan',
      senderName: 'Bulk Card Scanner',
      senderPhone: s.phoneNumber,
      summary: s.bulkScan.lastMessage,
    });
  }
}

export async function disconnectWhatsApp(userId: string): Promise<WhatsAppSessionPublicState> {
  const s = getOrCreateSession(userId);
  s.manualDisconnect = true;
  s.scanAbortRequested = true;
  if (s.reconnectTimer) {
    clearTimeout(s.reconnectTimer);
    s.reconnectTimer = null;
  }

  const sock = s.socket;
  s.socket = null;
  if (sock) {
    try {
      await sock.logout();
    } catch {
      try {
        sock.end(undefined);
      } catch {
        // ignore close errors
      }
    }
  }

  clearAuthDir(userId);
  s.status = 'disconnected';
  s.qrDataUrl = null;
  s.qrUpdatedAt = null;
  s.phoneNumber = '';
  s.pushName = '';
  s.lastError = null;
  s.connectingLock = false;
  s.lidToPhoneJid.clear();
  s.contactsByJid.clear();
  s.syncedChatJids.clear();
  s.candidateImageMessages.clear();
  s.scannedImageIds.clear();
  s.bulkScan = createEmptyBulkScanState();
  return getWhatsAppStatus(userId);
}

export async function connectWhatsApp(
  userId: string,
  extractVisitingCard: VisitingCardExtractorFn,
  forceFresh = false,
): Promise<WhatsAppSessionPublicState> {
  const s = getOrCreateSession(userId);

  if (forceFresh) {
    await disconnectWhatsApp(userId);
  }

  if (s.status === 'connected' && s.socket) {
    return getWhatsAppStatus(userId);
  }
  if (s.connectingLock && (s.status === 'connecting' || s.status === 'qr')) {
    return getWhatsAppStatus(userId);
  }

  s.manualDisconnect = false;
  s.connectingLock = true;
  s.status = 'connecting';
  s.lastError = null;

  await startBaileysSocket(s, extractVisitingCard);
  return getWhatsAppStatus(userId);
}

async function startBaileysSocket(
  s: InternalSession,
  extractVisitingCard: VisitingCardExtractorFn,
): Promise<void> {
  try {
    if (s.socket) {
      try {
        s.socket.end(undefined);
      } catch {
        // ignore
      }
      s.socket = null;
    }

    const authDir = getSafeAuthDir(s.userId);
    const { state, saveCreds } = await useMultiFileAuthState(authDir);

    let version: [number, number, number] | undefined;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      // fallback to bundled Baileys version
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: silentLogger,
      browser: Browsers.macOS('Desktop'),
      markOnlineOnConnect: false,
      syncFullHistory: true,
      generateHighQualityLinkPreview: false,
    });

    s.socket = sock;

    sock.ev.on('creds.update', () => {
      void saveCreds();
    });

    sock.ev.on('contacts.upsert', (contacts) => {
      for (const c of contacts) recordContact(s, c);
      syncBulkScanCounters(s);
    });

    sock.ev.on('contacts.update', (updates) => {
      for (const c of updates) recordContact(s, c);
      syncBulkScanCounters(s);
    });

    sock.ev.on('lid-mapping.update', (mapping) => {
      if (mapping.lid && mapping.pn) {
        const pnJid = mapping.pn.includes('@') ? mapping.pn : `${mapping.pn}@s.whatsapp.net`;
        const lidJid = mapping.lid.includes('@') ? mapping.lid : `${mapping.lid}@lid`;
        s.lidToPhoneJid.set(lidJid, pnJid);
      }
    });

    sock.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings, isLatest, progress }) => {
      if (Array.isArray(lidPnMappings)) {
        for (const m of lidPnMappings) {
          if (m.lid && m.pn) {
            const pnJid = m.pn.includes('@') ? m.pn : `${m.pn}@s.whatsapp.net`;
            const lidJid = m.lid.includes('@') ? m.lid : `${m.lid}@lid`;
            s.lidToPhoneJid.set(lidJid, pnJid);
          }
        }
      }

      if (Array.isArray(contacts)) {
        for (const c of contacts) {
          recordContact(s, c);
        }
      }

      if (Array.isArray(chats)) {
        for (const chat of chats) {
          if (isDirectUserJid(chat.id)) {
            const mapped =
              chat.id.endsWith('@lid') && s.lidToPhoneJid.has(chat.id)
                ? s.lidToPhoneJid.get(chat.id)!
                : chat.id;
            s.syncedChatJids.add(mapped);
          }
        }
      }

      if (Array.isArray(messages)) {
        for (const msg of messages) {
          indexMessageForHistory(s, msg);
        }
      }

      if (typeof progress === 'number' && Number.isFinite(progress)) {
        s.bulkScan.historySyncProgress = Math.max(s.bulkScan.historySyncProgress, Math.min(100, progress));
      }
      if (isLatest) {
        s.bulkScan.historySyncComplete = true;
        if (s.bulkScan.historySyncProgress < 100) {
          s.bulkScan.historySyncProgress = 100;
        }
      }

      syncBulkScanCounters(s);
    });

    sock.ev.on('messaging-history.status', ({ status }) => {
      if (status === 'complete') {
        s.bulkScan.historySyncComplete = true;
        s.bulkScan.historySyncProgress = 100;
        syncBulkScanCounters(s);
      }
    });

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        s.status = 'qr';
        s.lastError = null;
        void QRCode.toDataURL(qr, {
          width: 280,
          margin: 2,
          color: { dark: '#0f172a', light: '#ffffff' },
        })
          .then((dataUrl) => {
            s.qrDataUrl = dataUrl;
            s.qrUpdatedAt = Date.now();
          })
          .catch((err) => {
            s.lastError = err instanceof Error ? err.message : 'Failed to render QR code.';
          });
      }

      if (connection === 'open') {
        s.status = 'connected';
        s.connectingLock = false;
        s.qrDataUrl = null;
        s.qrUpdatedAt = null;
        s.lastError = null;
        s.phoneNumber = sock.user?.id ? formatPhoneFromJid(sock.user.id) : '';
        s.pushName = sock.user?.name || 'WhatsApp Device';
        pushEvent(s, {
          type: 'connected',
          senderName: s.pushName,
          senderPhone: s.phoneNumber,
          summary: `WhatsApp Web linked successfully (${s.phoneNumber || 'Active Device'}). Syncing chats & visiting card photos...`,
        });
      }

      if (connection === 'close') {
        const err = lastDisconnect?.error as Boom | undefined;
        const statusCode = err?.output?.statusCode;
        const loggedOut =
          statusCode === DisconnectReason.loggedOut || statusCode === 401;

        if (s.manualDisconnect) {
          s.status = 'disconnected';
          s.connectingLock = false;
          s.qrDataUrl = null;
          return;
        }

        if (loggedOut) {
          clearAuthDir(s.userId);
          s.status = 'disconnected';
          s.connectingLock = false;
          s.qrDataUrl = null;
          s.phoneNumber = '';
          s.pushName = '';
          s.lastError =
            'WhatsApp session was logged out from your phone. Click Generate QR Code to reconnect.';
          return;
        }

        // Restart required (515 right after QR scan) or transient drop -> auto reconnect
        s.status = 'connecting';
        s.qrDataUrl = null;
        if (s.reconnectTimer) clearTimeout(s.reconnectTimer);
        s.reconnectTimer = setTimeout(() => {
          if (!s.manualDisconnect) {
            void startBaileysSocket(s, extractVisitingCard);
          }
        }, 1500);
      }
    });

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      // Index BOTH 'append' (history/older) and 'notify' (new) messages for bulk card scanning
      for (const msg of messages) {
        indexMessageForHistory(s, msg);
      }
      syncBulkScanCounters(s);

      if (type !== 'notify') return;
      for (const msg of messages) {
        void handleIncomingMessage(s, sock, msg, extractVisitingCard);
      }
    });
  } catch (err) {
    s.status = 'disconnected';
    s.connectingLock = false;
    s.lastError =
      err instanceof Error ? err.message : 'Unable to start WhatsApp Web QR session.';
  }
}

async function handleIncomingMessage(
  s: InternalSession,
  sock: WASocket,
  msg: WAMessage,
  extractVisitingCard: VisitingCardExtractorFn,
): Promise<void> {
  try {
    if (!msg.message || msg.key.fromMe) return;
    const jid = msg.key.remoteJid;
    if (!isDirectUserJid(jid)) return;

    const msgId = msg.key.id;
    if (msgId) {
      if (s.processedMessageIds.has(msgId)) return;
      s.processedMessageIds.add(msgId);
      if (s.processedMessageIds.size > 500) {
        const first = s.processedMessageIds.values().next().value;
        if (first) s.processedMessageIds.delete(first);
      }
    }

    const { chatKey, senderPhone, senderName } = resolveSenderFromMessage(s, msg);

    // CASE 1: Client sent an IMAGE (or image document) -> Scan as Visiting Card & Auto-Save New Lead
    const mimeType = getSupportedImageMime(msg);
    if (mimeType && s.autoCaptureCard) {
      const buffer = (await downloadMediaMessage(
        msg,
        'buffer',
        {},
        {
          logger: silentLogger,
          reuploadRequest: sock.updateMediaMessage,
        },
      )) as Buffer;

      if (buffer && buffer.length > 0 && buffer.length <= 5 * 1024 * 1024) {
        const extracted = await extractVisitingCard({
          imageBase64: buffer.toString('base64'),
          imageMimeType: mimeType,
          senderPhoneHint: senderPhone,
        });

        if (msgId) s.scannedImageIds.add(msgId);

        const hasCardInfo =
          extracted.isVisitingCard ||
          Boolean(extracted.firmName?.trim()) ||
          Boolean(extracted.name?.trim());

        if (hasCardInfo) {
          s.cardReceivedJids.add(jid);
          s.cardReceivedJids.add(chatKey);
          const finalName = (extracted.name || senderName).trim();
          const finalPhone = (extracted.phone || senderPhone).trim();
          const sentMs = getMessageTimestampMs(msg);
          const sentDateLabel = formatIndianDate(sentMs);

          const captured: CapturedWhatsAppLead = {
            eventId: `card_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'visiting_card',
            name: finalName,
            firmName: extracted.firmName || '',
            phone: finalPhone,
            city: extracted.city || '',
            address: extracted.address || '',
            email: extracted.email || '',
            gstin: extracted.gstin || '',
            businessType: extracted.businessType || '',
            lastMessage: extracted.firmName
              ? `Visiting Card (${sentDateLabel}) — ${extracted.firmName}`
              : `Visiting Card photo received (${sentDateLabel})`,
            visitingCardStatus: 'card_received',
            capturedAt: new Date(sentMs).toISOString(),
            cardSentDate: sentDateLabel,
          };
          s.pendingCapturedLeads.push(captured);
          if (s.pendingCapturedLeads.length > 250) {
            s.pendingCapturedLeads = s.pendingCapturedLeads.slice(-250);
          }

          pushEvent(s, {
            type: 'card_captured',
            senderName: finalName,
            senderPhone: finalPhone,
            firmName: extracted.firmName || '',
            summary: `Visiting Card captured (${sentDateLabel})! Name: ${finalName}${
              extracted.firmName ? ` · Firm: ${extracted.firmName}` : ''
            } · Saved as New Lead.`,
          });

          if (extracted.welcomeReply) {
            await sock.sendMessage(jid, { text: extracted.welcomeReply.slice(0, 800) });
          }
          return;
        }
      }
    }

    // CASE 2: Client sent a TEXT message (no visiting card yet) -> Auto-request Visiting Card
    const text = extractTextFromMessage(msg);
    if (!text) return;

    const alreadyHasCard = s.cardReceivedJids.has(jid) || s.cardReceivedJids.has(chatKey);
    const lastAsked = s.cardRequestedAt.get(chatKey) ?? 0;
    const canAskNow = Date.now() - lastAsked > ASK_COOLDOWN_MS;

    if (s.autoAskCard && !alreadyHasCard && canAskNow) {
      const firstName = senderName.split(/\s+/)[0] || 'Sir/Madam';
      const replyBody = s.customAskCardMsg
        .replace(/\{name\}/gi, firstName)
        .replace(/\{fullname\}/gi, senderName);

      await sock.sendMessage(jid, { text: replyBody });
      s.cardRequestedAt.set(chatKey, Date.now());

      pushEvent(s, {
        type: 'auto_asked_card',
        senderName,
        senderPhone,
        summary: `Auto-requested Visiting Card after message: "${text.slice(0, 90)}"`,
      });

      if (s.autoSaveTextLeads && senderPhone) {
        s.pendingCapturedLeads.push({
          eventId: `txt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          kind: 'text_inquiry',
          name: senderName,
          firmName: '',
          phone: senderPhone,
          city: '',
          address: '',
          email: '',
          gstin: '',
          businessType: '',
          lastMessage: text.slice(0, 400),
          visitingCardStatus: 'card_requested',
          capturedAt: new Date().toISOString(),
        });
      }
    } else {
      pushEvent(s, {
        type: 'incoming_message',
        senderName,
        senderPhone,
        summary: `Received: "${text.slice(0, 120)}"`,
      });
    }
  } catch (err) {
    pushEvent(s, {
      type: 'error',
      senderName: 'WhatsApp Bridge',
      senderPhone: '',
      summary: err instanceof Error ? err.message : 'Error processing WhatsApp message.',
    });
  }
}
