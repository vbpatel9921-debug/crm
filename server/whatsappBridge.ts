import crypto from 'crypto';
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
  extractMessageContent,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  makeWASocket,
  normalizeMessageContent,
  useMultiFileAuthState,
  type Contact,
  type proto,
  type WASocket,
  type WAMessage,
  type WAMessageKey,
} from '@whiskeysockets/baileys';
import {
  deleteWhatsAppSessionFromCloud,
  hasRegisteredLocalCreds,
  loadWhatsAppSessionFromCloud,
  packAuthDirToArchive,
  saveWhatsAppSessionToCloud,
  unpackArchiveToAuthDir,
} from './whatsappSessionStore.ts';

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

export interface VisitingCardBatchItem {
  imageBase64: string;
  imageMimeType: string;
  senderPhoneHint?: string;
}

export type VisitingCardBatchExtractorFn = (
  items: VisitingCardBatchItem[],
) => Promise<VisitingCardExtraction[]>;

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

export interface KnownCrmLeadSignature {
  phone: string;
  name: string;
  firmName: string;
  hasCard: boolean;
  notes?: string;
}

interface NormalizedCardSignature {
  phones: string[];
  name: string;
  firmName: string;
}

export interface BulkCardScanState {
  running: boolean;
  fetchingOlderHistory: boolean;
  historySyncProgress: number;
  historySyncComplete: boolean;
  totalChatsSynced: number;
  totalImagesFound: number;
  imagesScanned: number;
  cardsCaptured: number;
  duplicatesSkipped: number;
  skippedNonCards: number;
  errorsCount: number;
  currentContact: string;
  startedAt: string | null;
  finishedAt: string | null;
  lastMessage: string | null;
  lastError: string | null;
}

export interface WhatsAppSessionPublicState {
  status: 'disconnected' | 'connecting' | 'qr' | 'connected';
  qrDataUrl: string | null;
  qrUpdatedAt: number | null;
  phoneNumber: string;
  pushName: string;
  hasSavedSession: boolean;
  sessionSavedInCloud: boolean;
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

interface OldestChatCursor {
  key: WAMessageKey;
  timestampMs: number;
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
  // Persistent cloud session & auto-reconnect state
  latestIdToken: string | null;
  extractorFn: VisitingCardExtractorFn | null;
  hasSavedSession: boolean;
  sessionSavedInCloud: boolean;
  cloudDocExists: boolean;
  lastAutoRestoreAt: number;
  autoRestorePromise: Promise<boolean> | null;
  cloudSaveTimer: ReturnType<typeof setTimeout> | null;
  cloudSaveFirstDirtyAt: number;
  cloudSaveInFlight: boolean;
  cloudSaveDirty: boolean;
  cloudSaveRetryCount: number;
  lastSyncedFingerprint: string;
  // Duplicate visiting card prevention state
  knownCrmCards: NormalizedCardSignature[];
  capturedCardSignatures: NormalizedCardSignature[];
  capturedCardImageHashes: Set<string>;
  // History sync & bulk visiting card scan state
  lidToPhoneJid: Map<string, string>;
  contactsByJid: Map<string, StoredContactMeta>;
  syncedChatJids: Set<string>;
  oldestMessageByChat: Map<string, OldestChatCursor>;
  historyFetchOffset: number;
  candidateImageMessages: Map<string, WAMessage>;
  scannedImageIds: Set<string>;
  bulkScan: BulkCardScanState;
  scanAbortRequested: boolean;
  consecutiveFailures: number;
}

const DEFAULT_ASK_CARD_MSG =
  'Namaste {name} ji! Aapke WhatsApp message ke liye dhanyavaad. Kripya apna Visiting Card yahan photo bhej dijiye taaki hum aapki firm aur contact details save karke aapko best rate share kar sakein.';

const ASK_COOLDOWN_MS = 12 * 60 * 60 * 1000; // 12 hours per contact
const MAX_STORED_IMAGE_CANDIDATES = 3000;
const silentLogger = pino({ level: 'silent' });
const sessions = new Map<string, InternalSession>();

const GENERIC_SERVER_NAMES = new Set([
  'whatsapp client',
  'whatsapp lead',
  'whatsapp user',
  'unknown',
  'unknown client',
  'customer',
  'client',
  'sir',
  'madam',
  'sir madam',
  'user',
  'na',
  'n a',
]);

function normalizeServerPhoneKey(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length < 6) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

/**
 * Splits multi-number OCR strings like "+91 98250 11111 / 98250 22222" into a clean
 * Firestore-safe primary phone (<= 24 chars, digits/+/-/spaces only) and optional alt phone.
 */
function splitAndCleanCardPhone(
  rawPrimary?: string | null,
  rawAlt?: string | null,
): { primary: string; alt: string } {
  const candidates: string[] = [];
  for (const raw of [rawPrimary, rawAlt]) {
    if (!raw) continue;
    const parts = String(raw).split(/[/,;\n|]+/);
    for (const part of parts) {
      const cleaned = part.replace(/[^0-9+\-\s]/g, ' ').replace(/\s+/g, ' ').trim();
      const digits = cleaned.replace(/\D/g, '');
      if (digits.length >= 6) {
        if (digits.length === 10) {
          candidates.push(`+91 ${digits.slice(0, 5)} ${digits.slice(5)}`);
        } else if (digits.length === 12 && digits.startsWith('91')) {
          candidates.push(`+91 ${digits.slice(2, 7)} ${digits.slice(7)}`);
        } else {
          candidates.push(cleaned.slice(0, 24));
        }
      }
    }
  }

  const unique: string[] = [];
  const seenKeys = new Set<string>();
  for (const c of candidates) {
    const key = normalizeServerPhoneKey(c);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    unique.push(c.slice(0, 24));
  }

  return {
    primary: unique[0] ?? '',
    alt: unique[1] ?? '',
  };
}

function extractServerPhoneKeys(text?: string | null): string[] {
  if (!text) return [];
  const matches = text.match(/(?:\+?\d[\d\s\-()]{8,16}\d)/g);
  if (!matches) return [];
  const keys = new Set<string>();
  for (const m of matches) {
    const k = normalizeServerPhoneKey(m);
    if (k.length >= 8) keys.add(k);
  }
  return Array.from(keys);
}

function normalizeServerIdentityText(raw?: string | null): string {
  if (!raw) return '';
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || GENERIC_SERVER_NAMES.has(cleaned)) return '';
  return cleaned;
}

function signatureMatchesCandidate(
  sig: NormalizedCardSignature,
  candPhones: Set<string>,
  candName: string,
  candFirm: string,
): boolean {
  if (candPhones.size > 0 && sig.phones.some((p) => candPhones.has(p))) {
    return true;
  }
  if (candName && candFirm && sig.name && sig.firmName && candName === sig.name && candFirm === sig.firmName) {
    return true;
  }
  if (
    candName &&
    candName.length >= 4 &&
    sig.name &&
    candName === sig.name &&
    (!candFirm || !sig.firmName || candFirm === sig.firmName)
  ) {
    return true;
  }
  if (
    candFirm &&
    candFirm.length >= 4 &&
    sig.firmName &&
    candFirm === sig.firmName &&
    (!candName || !sig.name || candName === sig.name)
  ) {
    return true;
  }
  return false;
}

function isDuplicateVisitingCard(
  s: InternalSession,
  candidate: {
    phone?: string;
    altPhone?: string;
    name?: string;
    firmName?: string;
  },
): boolean {
  const candPhones = new Set<string>();
  const p1 = normalizeServerPhoneKey(candidate.phone);
  const p2 = normalizeServerPhoneKey(candidate.altPhone);
  if (p1) candPhones.add(p1);
  if (p2) candPhones.add(p2);

  const candName = normalizeServerIdentityText(candidate.name);
  const candFirm = normalizeServerIdentityText(candidate.firmName);

  for (const sig of s.capturedCardSignatures) {
    if (signatureMatchesCandidate(sig, candPhones, candName, candFirm)) {
      return true;
    }
  }
  for (const sig of s.knownCrmCards) {
    if (signatureMatchesCandidate(sig, candPhones, candName, candFirm)) {
      return true;
    }
  }
  return false;
}

function recordCapturedCardSignature(
  s: InternalSession,
  data: { phone?: string; altPhone?: string; name?: string; firmName?: string },
): void {
  const phones = new Set<string>();
  const p1 = normalizeServerPhoneKey(data.phone);
  const p2 = normalizeServerPhoneKey(data.altPhone);
  if (p1) phones.add(p1);
  if (p2) phones.add(p2);

  const name = normalizeServerIdentityText(data.name);
  const firmName = normalizeServerIdentityText(data.firmName);
  if (phones.size === 0 && !name && !firmName) return;

  s.capturedCardSignatures.push({
    phones: Array.from(phones),
    name,
    firmName,
  });
  if (s.capturedCardSignatures.length > 1500) {
    s.capturedCardSignatures = s.capturedCardSignatures.slice(-1500);
  }
}

function createEmptyBulkScanState(): BulkCardScanState {
  return {
    running: false,
    fetchingOlderHistory: false,
    historySyncProgress: 0,
    historySyncComplete: false,
    totalChatsSynced: 0,
    totalImagesFound: 0,
    imagesScanned: 0,
    cardsCaptured: 0,
    duplicatesSkipped: 0,
    skippedNonCards: 0,
    errorsCount: 0,
    currentContact: '',
    startedAt: null,
    finishedAt: null,
    lastMessage: null,
    lastError: null,
  };
}

function getAuthRootDir(): string {
  const workspaceDir = path.resolve(process.cwd(), '.wa-auth');
  try {
    fs.mkdirSync(workspaceDir, { recursive: true });
    return workspaceDir;
  } catch {
    const tmpDir = path.join(os.tmpdir(), 'adflow-wa-auth');
    fs.mkdirSync(tmpDir, { recursive: true });
    return tmpDir;
  }
}

function getSafeAuthDir(userId: string): string {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'default';
  const rootDir = getAuthRootDir();
  const dir = path.resolve(rootDir, safeUid);
  if (!dir.startsWith(rootDir + path.sep)) {
    throw new Error('Invalid WhatsApp auth path.');
  }
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function clearAuthDir(userId: string): void {
  const safeUid = userId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || 'default';
  const dirs = [
    path.resolve(process.cwd(), '.wa-auth', safeUid),
    path.join(os.tmpdir(), 'adflow-wa-auth', safeUid),
  ];
  for (const dir of dirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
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

function isGroupJid(jid: string | null | undefined): boolean {
  return Boolean(jid && jid.endsWith('@g.us'));
}

function isScannableChatJid(jid: string | null | undefined): jid is string {
  if (!jid) return false;
  if (
    jid === 'status@broadcast' ||
    jid.endsWith('@newsletter') ||
    jid.endsWith('@broadcast')
  ) {
    return false;
  }
  return jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid') || jid.endsWith('@g.us');
}

function unwrapMessageContent(rawMsg: proto.IMessage | null | undefined): proto.IMessage | null {
  if (!rawMsg) return null;
  let current: proto.IMessage | null | undefined =
    normalizeMessageContent(rawMsg) ?? extractMessageContent(rawMsg) ?? rawMsg;

  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
    } else if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
    } else if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
    } else if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
    } else if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
    } else if (current.editedMessage?.message) {
      current = current.editedMessage.message;
    } else if (current.associatedChildMessage?.message) {
      current = current.associatedChildMessage.message;
    } else if (current.deviceSentMessage?.message) {
      current = current.deviceSentMessage.message;
    } else {
      break;
    }
  }
  return current ?? null;
}

function normalizeImageMime(mimeRaw: string, fileNameRaw?: string | null): string | null {
  const mime = (mimeRaw || '').toLowerCase().split(';')[0].trim();
  if (mime === 'image/jpeg' || mime === 'image/jpg' || mime === 'image/pjpeg') {
    return 'image/jpeg';
  }
  if (mime === 'image/png') return 'image/png';
  if (mime === 'image/webp') return 'image/webp';
  if (mime.startsWith('image/')) return 'image/jpeg';

  const fileName = (fileNameRaw || '').toLowerCase().trim();
  if (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg')) return 'image/jpeg';
  if (fileName.endsWith('.png')) return 'image/png';
  if (fileName.endsWith('.webp')) return 'image/webp';
  return null;
}

function getSupportedImageMime(msg: WAMessage): string | null {
  const m = unwrapMessageContent(msg.message);
  if (!m) return null;
  if (m.imageMessage) {
    return normalizeImageMime(m.imageMessage.mimetype || 'image/jpeg') || 'image/jpeg';
  }
  if (m.documentMessage) {
    return normalizeImageMime(
      m.documentMessage.mimetype || '',
      m.documentMessage.fileName,
    );
  }
  return null;
}

function extractTextFromMessage(msg: WAMessage): string {
  const m = unwrapMessageContent(msg.message);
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
  if (!isScannableChatJid(jid)) return;

  const keyWithAlt = msg.key as { remoteJidAlt?: string };
  if (jid.endsWith('@lid') && keyWithAlt.remoteJidAlt?.endsWith('@s.whatsapp.net')) {
    s.lidToPhoneJid.set(jid, keyWithAlt.remoteJidAlt);
  }

  const chatKey =
    jid.endsWith('@lid') && s.lidToPhoneJid.has(jid) ? s.lidToPhoneJid.get(jid)! : jid;
  if (!isGroupJid(jid)) {
    s.syncedChatJids.add(chatKey);
  }

  // Track oldest message per chat so user can trigger on-demand older history sync via fetchMessageHistory
  const tsMs = getMessageTimestampMs(msg);
  if (msg.key?.id && tsMs > 0) {
    const prevOldest = s.oldestMessageByChat.get(jid);
    if (!prevOldest || tsMs < prevOldest.timestampMs) {
      s.oldestMessageByChat.set(jid, {
        key: msg.key,
        timestampMs: tsMs,
      });
    }
  }

  // Index ALL scannable image messages (incoming direct chats, self-chat / forwarded cards, AND group cards, including wrapped ephemeral/document/viewOnce images!)
  const mime = getSupportedImageMime(msg);
  if (!mime) return;

  const msgId =
    msg.key.id || `${jid}_${tsMs}_${Math.random().toString(36).slice(2, 6)}`;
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
  if (!s.bulkScan.running) {
    s.bulkScan.totalImagesFound = s.candidateImageMessages.size;
  }
}

function getOrCreateSession(userId: string): InternalSession {
  const existing = sessions.get(userId);
  if (existing) return existing;

  const localHasCreds = hasRegisteredLocalCreds(getSafeAuthDir(userId));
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
    latestIdToken: null,
    extractorFn: null,
    hasSavedSession: localHasCreds,
    sessionSavedInCloud: false,
    cloudDocExists: false,
    lastAutoRestoreAt: 0,
    autoRestorePromise: null,
    cloudSaveTimer: null,
    cloudSaveFirstDirtyAt: 0,
    cloudSaveInFlight: false,
    cloudSaveDirty: false,
    cloudSaveRetryCount: 0,
    lastSyncedFingerprint: '',
    knownCrmCards: [],
    capturedCardSignatures: [],
    capturedCardImageHashes: new Set(),
    lidToPhoneJid: new Map(),
    contactsByJid: new Map(),
    syncedChatJids: new Set(),
    oldestMessageByChat: new Map(),
    historyFetchOffset: 0,
    candidateImageMessages: new Map(),
    scannedImageIds: new Set(),
    bulkScan: createEmptyBulkScanState(),
    scanAbortRequested: false,
    consecutiveFailures: 0,
  };
  sessions.set(userId, created);
  return created;
}

const CLOUD_SYNC_MAX_WAIT_MS = 4500;

function scheduleCloudSessionSync(s: InternalSession, delayMs = 2000): void {
  if (s.manualDisconnect) return;
  const now = Date.now();
  if (s.cloudSaveFirstDirtyAt === 0) {
    s.cloudSaveFirstDirtyAt = now;
  }

  // Never let continuous key writes during history sync starve the Firestore backup!
  const elapsedSinceFirstDirty = now - s.cloudSaveFirstDirtyAt;
  if (elapsedSinceFirstDirty >= CLOUD_SYNC_MAX_WAIT_MS) {
    if (s.cloudSaveTimer) {
      clearTimeout(s.cloudSaveTimer);
      s.cloudSaveTimer = null;
    }
    void flushCloudSessionSync(s);
    return;
  }

  const remainingCap = Math.max(150, CLOUD_SYNC_MAX_WAIT_MS - elapsedSinceFirstDirty);
  const effectiveDelay = Math.min(delayMs, remainingCap);
  if (s.cloudSaveTimer) clearTimeout(s.cloudSaveTimer);
  s.cloudSaveTimer = setTimeout(() => {
    s.cloudSaveTimer = null;
    void flushCloudSessionSync(s);
  }, effectiveDelay);
}

async function flushCloudSessionSync(s: InternalSession): Promise<void> {
  if (s.manualDisconnect) return;
  if (s.cloudSaveInFlight) {
    s.cloudSaveDirty = true;
    return;
  }

  const token = s.latestIdToken;
  if (!token) return;

  const authDir = getSafeAuthDir(s.userId);
  const archive = packAuthDirToArchive(authDir);
  if (!archive) return;

  s.hasSavedSession = true;
  s.cloudSaveFirstDirtyAt = 0;

  const fingerprint = crypto
    .createHash('sha256')
    .update(
      `${archive}|${s.phoneNumber}|${s.pushName}|${s.autoAskCard}|${s.autoCaptureCard}|${s.autoSaveTextLeads}|${s.customAskCardMsg}`,
    )
    .digest('hex');

  if (fingerprint === s.lastSyncedFingerprint && s.sessionSavedInCloud) {
    return;
  }

  s.cloudSaveInFlight = true;
  s.cloudSaveDirty = false;
  try {
    const result = await saveWhatsAppSessionToCloud(
      s.userId,
      token,
      {
        authArchive: archive,
        phoneNumber: s.phoneNumber,
        pushName: s.pushName,
        autoAskCard: s.autoAskCard,
        autoCaptureCard: s.autoCaptureCard,
        autoSaveTextLeads: s.autoSaveTextLeads,
        customAskCardMsg: s.customAskCardMsg,
      },
      s.cloudDocExists,
    );
    s.cloudDocExists = result.exists;
    if (result.ok) {
      s.sessionSavedInCloud = true;
      s.lastSyncedFingerprint = fingerprint;
      s.cloudSaveRetryCount = 0;
    } else if (s.cloudSaveRetryCount < 4) {
      s.cloudSaveRetryCount += 1;
      s.cloudSaveDirty = true;
    }
  } finally {
    s.cloudSaveInFlight = false;
    if (s.cloudSaveDirty && !s.manualDisconnect) {
      s.cloudSaveDirty = false;
      const retryDelay = s.cloudSaveRetryCount > 0 ? 2500 * s.cloudSaveRetryCount : 1500;
      scheduleCloudSessionSync(s, retryDelay);
    }
  }
}

async function restoreSavedCredentialsIfNeeded(s: InternalSession): Promise<boolean> {
  const authDir = getSafeAuthDir(s.userId);
  if (hasRegisteredLocalCreds(authDir)) {
    s.hasSavedSession = true;
    return true;
  }

  if (!s.latestIdToken) return false;

  const cloudSession = await loadWhatsAppSessionFromCloud(s.userId, s.latestIdToken);
  if (!cloudSession) return false;

  s.cloudDocExists = true;
  const unpacked = unpackArchiveToAuthDir(cloudSession.authArchive, authDir);
  if (!unpacked) return false;

  s.hasSavedSession = true;
  s.sessionSavedInCloud = true;
  if (cloudSession.phoneNumber) s.phoneNumber = cloudSession.phoneNumber;
  if (cloudSession.pushName) s.pushName = cloudSession.pushName;
  s.autoAskCard = cloudSession.autoAskCard;
  s.autoCaptureCard = cloudSession.autoCaptureCard;
  s.autoSaveTextLeads = cloudSession.autoSaveTextLeads;
  if (cloudSession.customAskCardMsg.trim()) {
    s.customAskCardMsg = cloudSession.customAskCardMsg.trim().slice(0, 800);
  }

  s.lastSyncedFingerprint = crypto
    .createHash('sha256')
    .update(
      `${cloudSession.authArchive}|${s.phoneNumber}|${s.pushName}|${s.autoAskCard}|${s.autoCaptureCard}|${s.autoSaveTextLeads}|${s.customAskCardMsg}`,
    )
    .digest('hex');

  return true;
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
    hasSavedSession: s.hasSavedSession,
    sessionSavedInCloud: s.sessionSavedInCloud,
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

/**
 * Checks status and, on a fresh server start or page reload, automatically restores
 * the user's previously scanned WhatsApp session from Firestore and reconnects in the
 * background so they never need to scan the QR code a second time.
 */
export async function getWhatsAppStatusWithAutoRestore(
  userId: string,
  idToken: string | undefined,
  extractVisitingCard: VisitingCardExtractorFn,
): Promise<WhatsAppSessionPublicState> {
  const s = getOrCreateSession(userId);
  if (idToken) s.latestIdToken = idToken;
  s.extractorFn = extractVisitingCard;

  if (s.status === 'connected') {
    // If connected and local session hasn't synced to cloud yet (e.g., fresh token arrived), sync now
    if (!s.sessionSavedInCloud && s.hasSavedSession && s.latestIdToken && !s.cloudSaveInFlight) {
      void flushCloudSessionSync(s);
    }
    return getWhatsAppStatus(userId);
  }

  if (s.status === 'connecting' || s.status === 'qr' || s.manualDisconnect) {
    return getWhatsAppStatus(userId);
  }

  // Retry auto-restore cleanly if enough time has elapsed (never get permanently stuck disconnected)
  const localReady = hasRegisteredLocalCreds(getSafeAuthDir(userId));
  if (!localReady && s.lastAutoRestoreAt > 0 && Date.now() - s.lastAutoRestoreAt < 8000) {
    return getWhatsAppStatus(userId);
  }

  if (!s.autoRestorePromise) {
    s.autoRestorePromise = (async () => {
      try {
        s.lastAutoRestoreAt = Date.now();
        const restored = await restoreSavedCredentialsIfNeeded(s);
        if (restored && !s.manualDisconnect && !s.connectingLock && s.status === 'disconnected') {
          s.connectingLock = true;
          s.status = 'connecting';
          s.lastError = null;
          s.consecutiveFailures = 0;
          void startBaileysSocket(s, extractVisitingCard);
          return true;
        }
        return false;
      } finally {
        s.autoRestorePromise = null;
      }
    })();
  }

  const startedReconnect = await s.autoRestorePromise;
  if (startedReconnect) {
    // Wait briefly so fast auto-reconnects return 'connected' immediately on page refresh
    const deadline = Date.now() + 2600;
    while (Date.now() < deadline) {
      const currentStatus = getWhatsAppStatus(userId).status;
      if (currentStatus === 'connected' || currentStatus === 'qr' || currentStatus === 'disconnected') {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  return getWhatsAppStatus(userId);
}

export function updateWhatsAppSettings(
  userId: string,
  settings: {
    autoAskCard?: boolean;
    autoCaptureCard?: boolean;
    autoSaveTextLeads?: boolean;
    customAskCardMsg?: string;
  },
  idToken?: string,
): WhatsAppSessionPublicState {
  const s = getOrCreateSession(userId);
  if (idToken) s.latestIdToken = idToken;
  if (typeof settings.autoAskCard === 'boolean') s.autoAskCard = settings.autoAskCard;
  if (typeof settings.autoCaptureCard === 'boolean') s.autoCaptureCard = settings.autoCaptureCard;
  if (typeof settings.autoSaveTextLeads === 'boolean') s.autoSaveTextLeads = settings.autoSaveTextLeads;
  if (typeof settings.customAskCardMsg === 'string' && settings.customAskCardMsg.trim()) {
    s.customAskCardMsg = settings.customAskCardMsg.trim().slice(0, 800);
  }
  if (s.hasSavedSession) {
    scheduleCloudSessionSync(s, 400);
  }
  return getWhatsAppStatus(userId);
}

export function acknowledgeCapturedLeads(userId: string, eventIds: string[]): void {
  const s = getOrCreateSession(userId);
  const idSet = new Set(eventIds);
  s.pendingCapturedLeads = s.pendingCapturedLeads.filter((item) => !idSet.has(item.eventId));
}

/**
 * Syncs existing CRM leads into the WhatsApp bridge's deduplication index so
 * any visiting card whose phone, party name, or firm name is ALREADY saved in CRM
 * will NEVER be detected or captured a second time.
 */
export function syncKnownCrmLeads(userId: string, leads: KnownCrmLeadSignature[]): void {
  const s = getOrCreateSession(userId);
  const nextKnown: NormalizedCardSignature[] = [];

  for (const item of leads.slice(0, 2000)) {
    const phones = new Set<string>();
    const mainPhone = normalizeServerPhoneKey(item.phone);
    if (mainPhone) phones.add(mainPhone);
    if (item.notes) {
      for (const notePhone of extractServerPhoneKeys(item.notes)) {
        phones.add(notePhone);
      }
    }

    const name = normalizeServerIdentityText(item.name);
    const firmName = normalizeServerIdentityText(item.firmName);

    // Block re-detecting any lead that already has its Visiting Card saved OR already has firm details saved
    if (item.hasCard || Boolean(firmName)) {
      if (phones.size > 0 || name || firmName) {
        nextKnown.push({
          phones: Array.from(phones),
          name,
          firmName,
        });
      }
    }

    // Mark JID as card-received so auto-reply won't ask for their visiting card again
    if (item.hasCard && mainPhone.length === 10) {
      s.cardReceivedJids.add(`91${mainPhone}@s.whatsapp.net`);
    }
  }

  // If the user deleted leads from CRM (known count shrank), clear stale in-memory hashes so deleted leads can be re-captured if desired
  if (nextKnown.length < s.knownCrmCards.length) {
    s.capturedCardImageHashes.clear();
    s.capturedCardSignatures = [];
  }

  s.knownCrmCards = nextKnown;
}

export async function sendDirectWhatsAppMessage(
  userId: string,
  rawPhone: string,
  text: string,
  recipientName?: string,
  idToken?: string,
  extractVisitingCard?: VisitingCardExtractorFn,
): Promise<{ fromNumber: string; toPhone: string }> {
  const s = getOrCreateSession(userId);
  if (idToken) s.latestIdToken = idToken;
  if (extractVisitingCard) s.extractorFn = extractVisitingCard;

  // If server just woke up and has a saved cloud session, auto-restore & wait briefly before sending
  if ((!s.socket || s.status !== 'connected') && !s.manualDisconnect && s.extractorFn) {
    if (s.status === 'disconnected') {
      await getWhatsAppStatusWithAutoRestore(userId, s.latestIdToken ?? undefined, s.extractorFn);
    }
    if (getWhatsAppStatus(userId).status === 'connecting') {
      const waitDeadline = Date.now() + 6500;
      while (Date.now() < waitDeadline) {
        const currentStatus = getWhatsAppStatus(userId).status;
        if (currentStatus === 'connected' && s.socket) break;
        if (currentStatus === 'disconnected' || currentStatus === 'qr') break;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  }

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

export async function fetchOlderWhatsAppHistory(
  userId: string,
): Promise<WhatsAppSessionPublicState> {
  const s = getOrCreateSession(userId);
  if (!s.socket || s.status !== 'connected') {
    throw new Error('WhatsApp Web is not connected.');
  }
  if (s.bulkScan.fetchingOlderHistory) {
    return getWhatsAppStatus(userId);
  }

  const chatEntries = Array.from(s.oldestMessageByChat.entries());
  if (chatEntries.length === 0) {
    s.bulkScan.lastMessage =
      'Abhi tak WhatsApp chats sync nahi hue hain. Agar session purana hai toh 10 second wait karein ya Link Different Number se full history sync karein.';
    return getWhatsAppStatus(userId);
  }

  s.bulkScan.fetchingOlderHistory = true;
  s.bulkScan.lastError = null;
  const beforeCount = s.candidateImageMessages.size;
  const batchSize = 35;
  const startIdx = s.historyFetchOffset % chatEntries.length;
  const batch: Array<[string, OldestChatCursor]> = [];
  for (let i = 0; i < Math.min(batchSize, chatEntries.length); i += 1) {
    batch.push(chatEntries[(startIdx + i) % chatEntries.length]);
  }
  s.historyFetchOffset = (startIdx + batch.length) % Math.max(1, chatEntries.length);

  s.bulkScan.lastMessage = `Phone se ${batch.length} chats ki purani WhatsApp history load ho rahi hai...`;

  const sock = s.socket;
  void (async () => {
    let requested = 0;
    try {
      for (const [, oldest] of batch) {
        if (!s.socket || s.status !== 'connected') break;
        try {
          await sock.fetchMessageHistory(50, oldest.key, oldest.timestampMs);
          requested += 1;
        } catch {
          // ignore per-chat history fetch errors
        }
        await new Promise((resolve) => setTimeout(resolve, 140));
      }
      // Give WhatsApp a few seconds to stream back the ON_DEMAND history responses
      await new Promise((resolve) => setTimeout(resolve, 3000));
    } finally {
      s.bulkScan.fetchingOlderHistory = false;
      syncBulkScanCounters(s);
      const added = Math.max(0, s.candidateImageMessages.size - beforeCount);
      s.bulkScan.lastMessage =
        added > 0
          ? `${requested} chats ki purani history load hui — ${added} nayi chat photos mili (Total ${s.candidateImageMessages.size} photos ready for scan)!`
          : `${requested} chats ki purani history check ho gayi (Total ${s.candidateImageMessages.size} photos). Aur purani chats ke liye dobara "Load Older Chats" dabayein.`;
    }
  })();

  return getWhatsAppStatus(userId);
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function downloadImageBufferWithRetry(
  sock: WASocket,
  msg: WAMessage,
): Promise<Buffer | null> {
  const unwrapped = unwrapMessageContent(msg.message);
  if (!unwrapped) return null;
  let currentMsg: WAMessage = {
    ...msg,
    message: unwrapped,
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const buffer = (await withTimeout(
        downloadMediaMessage(
          currentMsg,
          'buffer',
          {},
          {
            logger: silentLogger,
            reuploadRequest: sock.updateMediaMessage,
          },
        ) as Promise<Buffer>,
        18000,
        'Media download',
      )) as Buffer;

      if (buffer && buffer.length > 0 && buffer.length <= 16 * 1024 * 1024) {
        return buffer;
      }
      return null;
    } catch (err) {
      if (attempt === 0) {
        try {
          // Ask the linked phone to re-upload the expired media and USE the refreshed WAMessage!
          const refreshed = await withTimeout(
            sock.updateMediaMessage(msg),
            12000,
            'Media reupload',
          );
          const refreshedContent = unwrapMessageContent(refreshed?.message) || unwrapped;
          currentMsg = {
            ...refreshed,
            message: refreshedContent,
          };
        } catch {
          // ignore reupload error and try once more with currentMsg
        }
        await new Promise((resolve) => setTimeout(resolve, 750));
        continue;
      }
      throw err;
    }
  }
  return null;
}

function parseRateLimitError(raw: string): {
  isRateLimit: boolean;
  isDailyQuota: boolean;
  retryAfterSec: number;
  friendlyMessage: string;
} {
  const isRateLimit = /429|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(raw);
  const isDailyQuota =
    /GenerateRequestsPerDay|PerDay|daily.*quota|limit:\s*0\b/i.test(raw);

  let retryAfterSec = 35;
  const retryMatch =
    raw.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i) ||
    raw.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
  if (retryMatch) {
    const parsed = Math.ceil(Number(retryMatch[1]));
    if (Number.isFinite(parsed) && parsed > 0) {
      retryAfterSec = Math.min(Math.max(parsed + 2, 5), 65);
    }
  }

  let friendlyMessage = raw.slice(0, 200);
  if (/GEMINI_API_KEY|API_KEY_INVALID|PERMISSION_DENIED/i.test(raw)) {
    friendlyMessage =
      'Gemini API key invalid ya missing hai — Settings > Secrets mein apni API key check karein.';
  } else if (isDailyQuota) {
    friendlyMessage =
      'Free Gemini API ki daily limit poori ho gayi hai. Ab tak scan hue saare cards CRM mein save hain! Daily limit badhane ke liye Settings > Secrets mein billing-enabled Gemini API key select karein, ya baad mein "Scan All Numbers for Cards" dabakar bachi hui photos yahin se resume karein.';
  } else if (isRateLimit) {
    friendlyMessage =
      'Gemini API rate limit (429) hit hui hai. Ab tak scan hue cards safe hain — kuch der baad "Scan All Numbers for Cards" dabane par bachi hui photos automatically yahin se resume ho jayengi (ya Settings > Secrets mein paid API key lagayein).';
  }

  return { isRateLimit, isDailyQuota, retryAfterSec, friendlyMessage };
}

async function sleepWithAbortCheck(s: InternalSession, totalMs: number): Promise<boolean> {
  const endAt = Date.now() + totalMs;
  while (Date.now() < endAt) {
    if (s.scanAbortRequested || !s.socket || s.status !== 'connected') {
      return false;
    }
    const remaining = endAt - Date.now();
    await new Promise((resolve) => setTimeout(resolve, Math.min(500, Math.max(50, remaining))));
  }
  return true;
}

async function extractVisitingCardWithRetry(
  extractVisitingCard: VisitingCardExtractorFn,
  params: { imageBase64: string; imageMimeType: string; senderPhoneHint?: string },
): Promise<VisitingCardExtraction> {
  try {
    return await withTimeout(extractVisitingCard(params), 30000, 'AI card scan');
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    if (/429|RESOURCE_EXHAUSTED|503|timed out|ECONNRESET|fetch failed/i.test(raw)) {
      const info = parseRateLimitError(raw);
      if (info.isDailyQuota) throw err;
      await new Promise((resolve) => setTimeout(resolve, Math.min(info.retryAfterSec * 1000, 15000)));
      return await withTimeout(extractVisitingCard(params), 30000, 'AI card scan retry');
    }
    throw err;
  }
}

export function startWhatsAppHistoryCardScan(
  userId: string,
  extractVisitingCard: VisitingCardExtractorFn,
  options?: {
    rescanAll?: boolean;
    maxImages?: number;
    extractBatch?: VisitingCardBatchExtractorFn;
  },
): WhatsAppSessionPublicState {
  const s = getOrCreateSession(userId);
  if (!s.socket || s.status !== 'connected') {
    throw new Error('WhatsApp Web is not connected. Scan the QR code first.');
  }

  if (s.bulkScan.running) {
    return getWhatsAppStatus(userId);
  }

  const rescanAll = Boolean(options?.rescanAll);
  const maxImages = Math.min(Math.max(Number(options?.maxImages) || 2500, 10), MAX_STORED_IMAGE_CANDIDATES);

  if (rescanAll) {
    s.scannedImageIds.clear();
    // Reset stale in-memory duplicate caches so deduplication uses ONLY live CRM leads + pending un-saved leads
    s.capturedCardImageHashes.clear();
    s.capturedCardSignatures = [];
    for (const pending of s.pendingCapturedLeads) {
      if (pending.kind === 'visiting_card') {
        recordCapturedCardSignature(s, {
          phone: pending.phone,
          altPhone: pending.altPhone,
          name: pending.name,
          firmName: pending.firmName,
        });
      }
    }
  }

  syncBulkScanCounters(s);

  const candidates = Array.from(s.candidateImageMessages.entries())
    .filter(([msgId]) => rescanAll || !s.scannedImageIds.has(msgId))
    .sort((a, b) => getMessageTimestampMs(b[1]) - getMessageTimestampMs(a[1]))
    .slice(0, maxImages);

  if (candidates.length === 0) {
    s.bulkScan.lastMessage =
      s.candidateImageMessages.size === 0
        ? 'Abhi tak koi chat photo sync nahi hui hai. "Load Older Chats" par click karein ya kuch seconds wait karein.'
        : 'All synced WhatsApp photos have already been scanned! Click "Re-scan All" or "Load Older Chats" to pull older photos.';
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
    duplicatesSkipped: 0,
    skippedNonCards: 0,
    errorsCount: 0,
    currentContact: 'Preparing smart batch scan...',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    lastMessage: `Scanning ${candidates.length} photos in smart 6-photo batches across ${s.syncedChatJids.size} WhatsApp numbers...`,
    lastError: null,
  };

  pushEvent(s, {
    type: 'bulk_scan',
    senderName: 'Bulk Card Scanner',
    senderPhone: s.phoneNumber,
    summary: `Started smart batch scan of ${candidates.length} WhatsApp photos across ${s.syncedChatJids.size} chats.`,
  });

  // Run asynchronously so API responds immediately with live progress state
  void runBulkCardScanWorker(s, candidates, extractVisitingCard, options?.extractBatch);

  return getWhatsAppStatus(userId);
}

interface PreparedBatchCandidate {
  msgId: string;
  msg: WAMessage;
  jid: string;
  fromMe: boolean;
  inGroup: boolean;
  chatKey: string;
  senderPhone: string;
  senderName: string;
  imageHash: string;
  item: VisitingCardBatchItem;
}

async function runBulkCardScanWorker(
  s: InternalSession,
  candidates: [string, WAMessage][],
  extractVisitingCard: VisitingCardExtractorFn,
  extractBatch?: VisitingCardBatchExtractorFn,
): Promise<void> {
  const sock = s.socket;
  if (!sock) {
    s.bulkScan.running = false;
    s.bulkScan.lastMessage = 'WhatsApp socket disconnected during scan.';
    return;
  }

  const MAX_BATCH_IMAGES = 6;
  const MAX_BATCH_BYTES = 7 * 1024 * 1024;
  const PACE_BETWEEN_BATCHES_MS = 4200;

  const saveExtractedResult = (
    entry: PreparedBatchCandidate,
    extracted: VisitingCardExtraction,
  ): void => {
    const { msgId, msg, jid, fromMe, inGroup, chatKey, senderPhone, senderName, imageHash } = entry;
    s.scannedImageIds.add(msgId);
    s.bulkScan.imagesScanned += 1;

    const hasCardInfo =
      extracted.isVisitingCard &&
      (Boolean(extracted.firmName?.trim()) ||
        Boolean(extracted.name?.trim()) ||
        Boolean(extracted.phone?.trim()));

    if (!hasCardInfo) {
      s.bulkScan.skippedNonCards += 1;
      return;
    }

    const finalName = (
      extracted.name ||
      extracted.firmName ||
      (!fromMe && !inGroup ? senderName : '') ||
      'WhatsApp Client'
    ).trim();
    const cleanedPhones = splitAndCleanCardPhone(
      extracted.phone || (!fromMe && !inGroup ? senderPhone : ''),
      extracted.altPhone,
    );
    const finalPhone = cleanedPhones.primary;
    const altPhone = cleanedPhones.alt;

    // Skip the user's OWN business visiting card when they sent it out to customers (fromMe === true)
    const ownPhoneKey = normalizeServerPhoneKey(s.phoneNumber);
    const cardPhoneKey = normalizeServerPhoneKey(finalPhone);
    const altPhoneKey = normalizeServerPhoneKey(altPhone);
    if (
      fromMe &&
      ownPhoneKey &&
      (cardPhoneKey === ownPhoneKey || (altPhoneKey && altPhoneKey === ownPhoneKey))
    ) {
      s.bulkScan.skippedNonCards += 1;
      return;
    }

    // Strict single-entry rule: if this phone, altPhone, party name, or firm name is ALREADY in CRM, DO NOT add again!
    if (
      isDuplicateVisitingCard(s, {
        phone: finalPhone,
        altPhone,
        name: finalName,
        firmName: extracted.firmName || '',
      })
    ) {
      s.capturedCardImageHashes.add(imageHash);
      if (!fromMe && !inGroup) {
        s.cardReceivedJids.add(chatKey);
        if (jid) s.cardReceivedJids.add(jid);
      }
      s.bulkScan.duplicatesSkipped += 1;
      return;
    }

    if (!fromMe && !inGroup) {
      s.cardReceivedJids.add(chatKey);
      if (jid) s.cardReceivedJids.add(jid);
    }
    s.capturedCardImageHashes.add(imageHash);

    const sentMs = getMessageTimestampMs(msg);
    const sentDateLabel = formatIndianDate(sentMs);

    if (!finalPhone) {
      s.bulkScan.skippedNonCards += 1;
      return;
    }

    recordCapturedCardSignature(s, {
      phone: finalPhone,
      altPhone,
      name: finalName,
      firmName: extracted.firmName || '',
    });

    const captured: CapturedWhatsAppLead = {
      eventId: `hist_card_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind: 'visiting_card',
      name: finalName,
      firmName: extracted.firmName || '',
      phone: finalPhone,
      altPhone,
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
    if (s.pendingCapturedLeads.length > 1000) {
      s.pendingCapturedLeads = s.pendingCapturedLeads.slice(-1000);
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
  };

  let quotaPaused = false;
  let cursor = 0;

  try {
    while (cursor < candidates.length) {
      if (s.scanAbortRequested || !s.socket || s.status !== 'connected') break;

      // 1. Download a batch of up to 6 unique photos (staying within 7MB total payload)
      const batch: PreparedBatchCandidate[] = [];
      let batchBytes = 0;

      while (cursor < candidates.length && batch.length < MAX_BATCH_IMAGES) {
        if (s.scanAbortRequested || !s.socket || s.status !== 'connected') break;

        const [msgId, msg] = candidates[cursor];
        cursor += 1;

        const jid = msg.key.remoteJid || '';
        const fromMe = Boolean(msg.key.fromMe);
        const inGroup = isGroupJid(jid);
        const { chatKey, senderPhone, senderName } = resolveSenderFromMessage(s, msg);
        s.bulkScan.currentContact = inGroup
          ? 'WhatsApp Group'
          : fromMe
            ? 'Saved / Sent Chat'
            : senderPhone || senderName;

        try {
          const mime = getSupportedImageMime(msg) || 'image/jpeg';
          const buffer = await downloadImageBufferWithRetry(sock, msg);

          if (!buffer) {
            s.scannedImageIds.add(msgId);
            s.bulkScan.imagesScanned += 1;
            s.bulkScan.skippedNonCards += 1;
            continue;
          }

          // Zero-API check: exact same visiting card photo already captured -> skip immediately
          const imageHash = crypto.createHash('sha256').update(buffer).digest('hex');
          if (s.capturedCardImageHashes.has(imageHash)) {
            s.scannedImageIds.add(msgId);
            s.bulkScan.imagesScanned += 1;
            s.bulkScan.duplicatesSkipped += 1;
            continue;
          }

          // If adding this large image would exceed our safe batch byte cap and we already have items, put it back for next batch
          if (batch.length > 0 && batchBytes + buffer.length > MAX_BATCH_BYTES) {
            cursor -= 1;
            break;
          }

          batchBytes += buffer.length;
          batch.push({
            msgId,
            msg,
            jid,
            fromMe,
            inGroup,
            chatKey,
            senderPhone,
            senderName,
            imageHash,
            item: {
              imageBase64: buffer.toString('base64'),
              imageMimeType: mime,
              senderPhoneHint: !fromMe && !inGroup ? senderPhone : undefined,
            },
          });
        } catch (downloadErr) {
          // Media download expired/failed -> mark as skipped/unavailable & continue to next photo
          const dlMsg = downloadErr instanceof Error ? downloadErr.message : String(downloadErr);
          const isExpiredCdn =
            /Failed to fetch stream|mmg\.whatsapp\.net|404|410|403|empty media key|bad decrypt/i.test(
              dlMsg,
            );
          s.bulkScan.imagesScanned += 1;
          s.bulkScan.errorsCount += 1;
          s.bulkScan.lastError = isExpiredCdn
            ? 'Kuch purani WhatsApp photo(s) phone/server se expired ya delete ho chuki hain isliye download nahi ho sakin — baaki saari photos normally scan ho gayi hain.'
            : `Photo download failed: ${dlMsg.slice(0, 140)}`;
        }
      }

      if (batch.length === 0) continue;
      if (s.scanAbortRequested || !s.socket || s.status !== 'connected') break;

      // 2. Scan the entire batch in ONE Gemini API call (with automatic RPM cooldown retries)
      s.bulkScan.currentContact = `AI Batch (${batch.length} photos)`;
      let results: VisitingCardExtraction[] | null = null;
      let batchFatalError: string | null = null;

      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (s.scanAbortRequested || !s.socket || s.status !== 'connected') break;
        try {
          if (extractBatch && batch.length > 1) {
            results = await withTimeout(
              extractBatch(batch.map((b) => b.item)),
              45000,
              'AI batch card scan',
            );
          } else {
            const single = await withTimeout(
              extractVisitingCard(batch[0].item),
              30000,
              'AI card scan',
            );
            results = [single];
          }
          s.bulkScan.lastError = null;
          break;
        } catch (err) {
          const raw = err instanceof Error ? err.message : String(err);
          const rateInfo = parseRateLimitError(raw);

          // Missing/invalid key -> abort immediately
          if (/GEMINI_API_KEY|API_KEY_INVALID|PERMISSION_DENIED/i.test(raw)) {
            batchFatalError = rateInfo.friendlyMessage;
            s.scanAbortRequested = true;
            break;
          }

          // Daily quota hit (limit: 0 / PerDay) -> pause cleanly without wasting retries or marking photos failed
          if (rateInfo.isDailyQuota) {
            batchFatalError = rateInfo.friendlyMessage;
            quotaPaused = true;
            s.scanAbortRequested = true;
            break;
          }

          // Per-minute RPM limit or transient 503 -> wait cooldown and automatically retry the same batch!
          if (
            (rateInfo.isRateLimit || /503|timed out|ECONNRESET|fetch failed/i.test(raw)) &&
            attempt < 2
          ) {
            const waitSec = rateInfo.isRateLimit ? rateInfo.retryAfterSec : 6;
            s.bulkScan.currentContact = `Rate limit pause — resuming in ${waitSec}s...`;
            s.bulkScan.lastMessage = `AI rate limit cooldown (${waitSec}s) — bachi hui photos automatically resume hongi...`;
            const keepGoing = await sleepWithAbortCheck(s, waitSec * 1000);
            if (!keepGoing) break;
            continue;
          }

          if (rateInfo.isRateLimit) {
            batchFatalError = rateInfo.friendlyMessage;
            quotaPaused = true;
            s.scanAbortRequested = true;
            break;
          }

          // Non-quota batch error (e.g. malformed single image in batch) -> fallback to scanning items individually if batch > 1
          if (batch.length > 1 && attempt === 0) {
            const fallbackResults: VisitingCardExtraction[] = [];
            let fallbackQuotaHit = false;
            for (const entry of batch) {
              if (s.scanAbortRequested || !s.socket || s.status !== 'connected') break;
              try {
                const one = await withTimeout(
                  extractVisitingCard(entry.item),
                  30000,
                  'AI single card scan',
                );
                fallbackResults.push(one);
                await sleepWithAbortCheck(s, 1500);
              } catch (singleErr) {
                const sRaw = singleErr instanceof Error ? singleErr.message : String(singleErr);
                const sInfo = parseRateLimitError(sRaw);
                if (sInfo.isRateLimit || sInfo.isDailyQuota) {
                  batchFatalError = sInfo.friendlyMessage;
                  quotaPaused = true;
                  fallbackQuotaHit = true;
                  s.scanAbortRequested = true;
                  break;
                }
                s.bulkScan.imagesScanned += 1;
                s.bulkScan.errorsCount += 1;
                s.bulkScan.lastError = sInfo.friendlyMessage;
                fallbackResults.push({
                  isVisitingCard: false,
                  name: '',
                  firmName: '',
                  phone: '',
                  altPhone: '',
                  email: '',
                  city: '',
                  address: '',
                  gstin: '',
                  businessType: '',
                  welcomeReply: '',
                });
              }
            }
            if (!fallbackQuotaHit && fallbackResults.length === batch.length) {
              results = fallbackResults;
              break;
            }
          }

          batchFatalError = rateInfo.friendlyMessage;
          break;
        }
      }

      if (results && results.length > 0) {
        for (let i = 0; i < batch.length; i += 1) {
          const extracted = results[i];
          if (extracted) {
            saveExtractedResult(batch[i], extracted);
          } else {
            // Missing index in model response -> leave unscanned so next run can retry it
            s.bulkScan.errorsCount += 1;
          }
        }
      } else if (batchFatalError) {
        s.bulkScan.lastError = batchFatalError;
        if (!quotaPaused) {
          s.bulkScan.errorsCount += batch.length;
        }
        if (s.scanAbortRequested) break;
      }

      // 3. Gentle pacing between batches to stay safely inside Gemini free-tier RPM limits
      if (cursor < candidates.length && !s.scanAbortRequested) {
        await sleepWithAbortCheck(s, PACE_BETWEEN_BATCHES_MS);
      }
    }
  } finally {
    const aborted = s.scanAbortRequested;
    s.scanAbortRequested = false;
    s.bulkScan.running = false;
    s.bulkScan.currentContact = '';
    s.bulkScan.finishedAt = new Date().toISOString();

    if (quotaPaused) {
      const remaining = Math.max(0, candidates.length - s.bulkScan.imagesScanned);
      s.bulkScan.lastMessage = `Paused due to Gemini API quota: ${s.bulkScan.cardsCaptured} new Visiting Cards saved (${remaining} photos remaining — click "Scan All Numbers for Cards" later to resume automatically).`;
    } else if (aborted && !s.bulkScan.lastError) {
      s.bulkScan.lastMessage = `Scan stopped: ${s.bulkScan.cardsCaptured} new Visiting Cards saved (${s.bulkScan.imagesScanned}/${candidates.length} photos checked).`;
    } else if (aborted && s.bulkScan.lastError) {
      s.bulkScan.lastMessage = `Scan paused after ${s.bulkScan.imagesScanned}/${candidates.length} photos (${s.bulkScan.cardsCaptured} new Visiting Cards saved).`;
    } else {
      s.bulkScan.lastMessage = `Scan complete! ${s.bulkScan.cardsCaptured} new Visiting Cards saved${
        s.bulkScan.duplicatesSkipped > 0
          ? `, ${s.bulkScan.duplicatesSkipped} duplicates already in CRM skipped`
          : ''
      } (${s.bulkScan.imagesScanned} photos scanned, ${s.bulkScan.skippedNonCards} non-card photos skipped).`;
    }
    syncBulkScanCounters(s);

    pushEvent(s, {
      type: 'bulk_scan',
      senderName: 'Bulk Card Scanner',
      senderPhone: s.phoneNumber,
      summary: s.bulkScan.lastMessage,
    });
  }
}

export async function disconnectWhatsApp(
  userId: string,
  idToken?: string,
): Promise<WhatsAppSessionPublicState> {
  const s = getOrCreateSession(userId);
  if (idToken) s.latestIdToken = idToken;
  s.manualDisconnect = true;
  s.scanAbortRequested = true;
  if (s.reconnectTimer) {
    clearTimeout(s.reconnectTimer);
    s.reconnectTimer = null;
  }
  if (s.cloudSaveTimer) {
    clearTimeout(s.cloudSaveTimer);
    s.cloudSaveTimer = null;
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
  if (s.latestIdToken) {
    await deleteWhatsAppSessionFromCloud(userId, s.latestIdToken);
  }

  s.status = 'disconnected';
  s.qrDataUrl = null;
  s.qrUpdatedAt = null;
  s.phoneNumber = '';
  s.pushName = '';
  s.hasSavedSession = false;
  s.sessionSavedInCloud = false;
  s.cloudDocExists = false;
  s.lastSyncedFingerprint = '';
  s.cloudSaveFirstDirtyAt = 0;
  s.cloudSaveRetryCount = 0;
  s.lastAutoRestoreAt = Date.now();
  s.lastError = null;
  s.connectingLock = false;
  s.lidToPhoneJid.clear();
  s.contactsByJid.clear();
  s.syncedChatJids.clear();
  s.oldestMessageByChat.clear();
  s.historyFetchOffset = 0;
  s.candidateImageMessages.clear();
  s.scannedImageIds.clear();
  s.bulkScan = createEmptyBulkScanState();
  return getWhatsAppStatus(userId);
}

export async function connectWhatsApp(
  userId: string,
  extractVisitingCard: VisitingCardExtractorFn,
  forceFresh = false,
  idToken?: string,
): Promise<WhatsAppSessionPublicState> {
  const s = getOrCreateSession(userId);
  if (idToken) s.latestIdToken = idToken;
  s.extractorFn = extractVisitingCard;

  if (forceFresh) {
    await disconnectWhatsApp(userId, s.latestIdToken ?? undefined);
  } else if (s.status === 'disconnected') {
    // Always try restoring saved Firestore credentials first before starting a new QR
    await restoreSavedCredentialsIfNeeded(s);
    s.lastAutoRestoreAt = Date.now();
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
  s.consecutiveFailures = 0;

  await startBaileysSocket(s, extractVisitingCard);

  // Wait briefly (up to 3.5s) so the QR image or auto-reconnect state is returned immediately
  const deadline = Date.now() + 3500;
  while (Date.now() < deadline) {
    const snap = getWhatsAppStatus(userId);
    if (snap.qrDataUrl || snap.status === 'connected' || snap.status === 'disconnected') {
      return snap;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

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
    if (state.creds.registered) {
      s.hasSavedSession = true;
    }

    // Wrap Signal key writes so updated session/app-state keys are debounced-synced to Firestore
    const originalKeysSet = state.keys.set.bind(state.keys);
    state.keys.set = async (data) => {
      await originalKeysSet(data);
      if (state.creds.registered) {
        scheduleCloudSessionSync(s, 3000);
      }
    };

    let version: [number, number, number] | undefined;
    try {
      const latestWa = await fetchLatestWaWebVersion({});
      if (Array.isArray(latestWa.version) && latestWa.version.length === 3) {
        version = latestWa.version;
      }
    } catch {
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch {
        // fallback to bundled Baileys version
      }
    }

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      logger: silentLogger,
      browser: Browsers.ubuntu('Chrome'),
      markOnlineOnConnect: false,
      syncFullHistory: true,
      shouldSyncHistoryMessage: () => true,
      generateHighQualityLinkPreview: false,
    });

    s.socket = sock;

    sock.ev.on('creds.update', () => {
      void Promise.resolve(saveCreds()).then(() => {
        if (state.creds.registered) {
          s.hasSavedSession = true;
          if (!s.sessionSavedInCloud) {
            void flushCloudSessionSync(s);
          } else {
            scheduleCloudSessionSync(s, 1800);
          }
        }
      });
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
        s.consecutiveFailures = 0;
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
        s.consecutiveFailures = 0;
        s.qrDataUrl = null;
        s.qrUpdatedAt = null;
        s.lastError = null;
        s.hasSavedSession = true;
        s.lastAutoRestoreAt = Date.now();
        s.phoneNumber = sock.user?.id ? formatPhoneFromJid(sock.user.id) : s.phoneNumber;
        s.pushName = sock.user?.name || s.pushName || 'WhatsApp Device';

        // Flush registered credentials + keys to Firestore IMMEDIATELY (no debounce delay)
        // AND schedule a follow-up sync once initial Signal keys finish writing
        void flushCloudSessionSync(s);
        scheduleCloudSessionSync(s, 3500);

        pushEvent(s, {
          type: 'connected',
          senderName: s.pushName,
          senderPhone: s.phoneNumber,
          summary: `WhatsApp Web linked (${s.phoneNumber || 'Active Device'}) — Permanent cloud session saved for auto-reconnect.`,
        });
      }

      if (connection === 'close') {
        const err = lastDisconnect?.error as Boom | undefined;
        const statusCode = err?.output?.statusCode;
        const loggedOut =
          statusCode === DisconnectReason.loggedOut || statusCode === 401;
        const connectionReplaced =
          statusCode === DisconnectReason.connectionReplaced || statusCode === 440;
        const isRegistered = Boolean(state.creds.registered || s.hasSavedSession);

        if (s.manualDisconnect) {
          s.status = 'disconnected';
          s.connectingLock = false;
          s.qrDataUrl = null;
          return;
        }

        if (loggedOut) {
          clearAuthDir(s.userId);
          if (s.latestIdToken) {
            void deleteWhatsAppSessionFromCloud(s.userId, s.latestIdToken);
          }
          s.status = 'disconnected';
          s.connectingLock = false;
          s.qrDataUrl = null;
          s.phoneNumber = '';
          s.pushName = '';
          s.hasSavedSession = false;
          s.sessionSavedInCloud = false;
          s.cloudDocExists = false;
          s.lastSyncedFingerprint = '';
          s.lastError =
            'WhatsApp session phone ke Linked Devices se logout ho gaya hai. Ek baar naya QR scan karke dobara link karein.';
          return;
        }

        if (connectionReplaced && isRegistered) {
          // Another active server instance took over the same session — keep credentials safe and avoid ping-pong disconnect
          s.status = 'disconnected';
          s.connectingLock = false;
          s.qrDataUrl = null;
          s.lastAutoRestoreAt = Date.now();
          return;
        }

        const isExpectedRestart =
          statusCode === DisconnectReason.restartRequired || statusCode === 515;

        if (!isExpectedRestart) {
          s.consecutiveFailures += 1;
          // NEVER clear credentials if the user already paired once!
          if (!isRegistered && (statusCode === 405 || statusCode === 428)) {
            clearAuthDir(s.userId);
          }

          const maxRetries = isRegistered ? 8 : 4;
          if (s.consecutiveFailures >= maxRetries) {
            s.status = 'disconnected';
            s.connectingLock = false;
            s.qrDataUrl = null;
            s.lastError = isRegistered
              ? 'WhatsApp connection temporarily dropped. Aapka saved session safe hai — bina QR scan kiye "Reconnect Saved Session" par click karein.'
              : `WhatsApp Web connection closed (${statusCode || 'network'}). Click Fresh QR to try again.`;
            return;
          }
        }

        // Restart required (515 right after QR scan) or transient drop -> auto reconnect with backoff
        s.status = 'connecting';
        s.qrDataUrl = null;
        if (s.reconnectTimer) clearTimeout(s.reconnectTimer);
        const backoffMs = isExpectedRestart
          ? 1200
          : Math.min(25000, 1500 * Math.pow(2, Math.max(0, s.consecutiveFailures - 1)));
        s.reconnectTimer = setTimeout(() => {
          if (!s.manualDisconnect) {
            void startBaileysSocket(s, extractVisitingCard);
          }
        }, backoffMs);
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
      const buffer = await downloadImageBufferWithRetry(sock, msg);

      if (buffer && buffer.length > 0) {
        // Block identical visiting card photo sent a 2nd time before even running OCR
        const imageHash = crypto.createHash('sha256').update(buffer).digest('hex');
        if (s.capturedCardImageHashes.has(imageHash)) {
          if (msgId) s.scannedImageIds.add(msgId);
          return;
        }

        const extracted = await extractVisitingCardWithRetry(extractVisitingCard, {
          imageBase64: buffer.toString('base64'),
          imageMimeType: mimeType,
          senderPhoneHint: senderPhone,
        });

        if (msgId) s.scannedImageIds.add(msgId);

        const hasCardInfo =
          extracted.isVisitingCard &&
          (Boolean(extracted.firmName?.trim()) ||
            Boolean(extracted.name?.trim()) ||
            Boolean(extracted.phone?.trim()));

        if (hasCardInfo) {
          s.cardReceivedJids.add(jid);
          s.cardReceivedJids.add(chatKey);
          const finalName = (extracted.name || senderName).trim();
          const finalPhone = (extracted.phone || senderPhone).trim();
          const altPhone = (extracted.altPhone || '').trim();

          // If this Visiting Card (mobile number, alt phone, party name, or firm name) is ALREADY saved in CRM -> skip completely!
          if (
            isDuplicateVisitingCard(s, {
              phone: finalPhone,
              altPhone,
              name: finalName,
              firmName: extracted.firmName || '',
            })
          ) {
            s.capturedCardImageHashes.add(imageHash);
            return;
          }

          s.capturedCardImageHashes.add(imageHash);
          recordCapturedCardSignature(s, {
            phone: finalPhone,
            altPhone,
            name: finalName,
            firmName: extracted.firmName || '',
          });

          const sentMs = getMessageTimestampMs(msg);
          const sentDateLabel = formatIndianDate(sentMs);

          const captured: CapturedWhatsAppLead = {
            eventId: `card_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            kind: 'visiting_card',
            name: finalName,
            firmName: extracted.firmName || '',
            phone: finalPhone,
            altPhone,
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
          if (s.pendingCapturedLeads.length > 1000) {
            s.pendingCapturedLeads = s.pendingCapturedLeads.slice(-1000);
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
