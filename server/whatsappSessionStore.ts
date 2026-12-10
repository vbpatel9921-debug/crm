import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MAX_ARCHIVE_CHARS = 660_000;
const SAFE_UID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_AUTH_FILE_REGEX = /^[a-zA-Z0-9._@\-]+\.json$/;

interface FirestoreConfigInfo {
  projectId: string;
  databaseId: string;
}

export interface CloudWhatsAppSession {
  ownerId: string;
  authArchive: string;
  phoneNumber: string;
  pushName: string;
  autoAskCard: boolean;
  autoCaptureCard: boolean;
  autoSaveTextLeads: boolean;
  customAskCardMsg: string;
}

export interface SaveCloudSessionPayload {
  authArchive: string;
  phoneNumber: string;
  pushName: string;
  autoAskCard: boolean;
  autoCaptureCard: boolean;
  autoSaveTextLeads: boolean;
  customAskCardMsg: string;
}

let cachedConfig: FirestoreConfigInfo | null = null;

function getFirestoreConfig(): FirestoreConfigInfo | null {
  if (cachedConfig) return cachedConfig;
  try {
    const configPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    if (!parsed.projectId) return null;
    cachedConfig = {
      projectId: parsed.projectId,
      databaseId: parsed.firestoreDatabaseId?.trim() || '(default)',
    };
    return cachedConfig;
  } catch (err) {
    console.error('Failed to read Firestore config for WhatsApp session store:', err);
    return null;
  }
}

export function hasRegisteredLocalCreds(authDir: string): boolean {
  try {
    const credsPath = path.join(authDir, 'creds.json');
    if (!fs.existsSync(credsPath)) return false;
    const raw = fs.readFileSync(credsPath, 'utf-8');
    const parsed = JSON.parse(raw) as { registered?: boolean; me?: { id?: string } };
    return Boolean(parsed?.registered === true && parsed?.me?.id);
  } catch {
    return false;
  }
}

function getFilePriority(filename: string): number {
  if (filename === 'creds.json') return 0;
  if (
    filename.startsWith('app-state-sync-') ||
    filename.startsWith('lid-mapping-') ||
    filename.startsWith('device-list-') ||
    filename.startsWith('tctoken-')
  ) {
    return 1;
  }
  if (filename.startsWith('session-') || filename.startsWith('sender-key-')) {
    return 2;
  }
  return 3; // pre-key-* and other keys
}

interface AuthFileEntry {
  name: string;
  content: string;
  priority: number;
  mtimeMs: number;
}

function encodeEntriesToGzipBase64(entries: AuthFileEntry[]): string {
  const filesMap: Record<string, string> = {};
  for (const entry of entries) {
    filesMap[entry.name] = entry.content;
  }
  const payload = JSON.stringify({ v: 1, files: filesMap });
  return zlib.gzipSync(Buffer.from(payload, 'utf-8'), { level: 9 }).toString('base64');
}

/**
 * Packs a registered Baileys multi-file auth directory into a compact gzip+base64 string
 * guaranteed to fit within Firestore's document size rules.
 * Returns null if creds.json is missing or not yet registered (so we never overwrite a
 * saved cloud session with a blank pre-QR state).
 */
export function packAuthDirToArchive(authDir: string): string | null {
  if (!hasRegisteredLocalCreds(authDir)) return null;

  try {
    const names = fs.readdirSync(authDir);
    const entries: AuthFileEntry[] = [];

    for (const name of names) {
      if (!SAFE_AUTH_FILE_REGEX.test(name)) continue;
      const fullPath = path.join(authDir, name);
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size > 300_000) continue;
      const content = fs.readFileSync(fullPath, 'utf-8');
      entries.push({
        name,
        content,
        priority: getFilePriority(name),
        mtimeMs: stat.mtimeMs,
      });
    }

    if (!entries.some((e) => e.name === 'creds.json')) return null;

    // Sort highest priority first, then most recently modified first
    entries.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.mtimeMs - a.mtimeMs;
    });

    let encoded = encodeEntriesToGzipBase64(entries);
    if (encoded.length <= MAX_ARCHIVE_CHARS) {
      return encoded;
    }

    // Trim lowest-priority / oldest files until safely under Firestore field size cap
    const trimmed = [...entries];
    while (trimmed.length > 1 && encoded.length > MAX_ARCHIVE_CHARS) {
      const dropCount = Math.max(1, Math.floor(trimmed.length * 0.15));
      trimmed.splice(Math.max(1, trimmed.length - dropCount), dropCount);
      encoded = encodeEntriesToGzipBase64(trimmed);
    }

    return encoded.length <= MAX_ARCHIVE_CHARS ? encoded : null;
  } catch (err) {
    console.error('Failed to pack WhatsApp auth archive:', err);
    return null;
  }
}

/**
 * Restores a gzip+base64 auth archive into the local Baileys auth directory.
 * Returns true if valid registered credentials were unpacked.
 */
export function unpackArchiveToAuthDir(archive: string, authDir: string): boolean {
  if (!archive || archive.length > 700_000) return false;
  try {
    const gunzipped = zlib.gunzipSync(Buffer.from(archive, 'base64')).toString('utf-8');
    const parsed = JSON.parse(gunzipped) as { v?: number; files?: Record<string, unknown> };
    const files = parsed?.files;
    if (!files || typeof files !== 'object' || typeof files['creds.json'] !== 'string') {
      return false;
    }

    const credsObj = JSON.parse(files['creds.json']) as {
      registered?: boolean;
      me?: { id?: string };
    };
    if (!credsObj?.registered || !credsObj?.me?.id) {
      return false;
    }

    fs.rmSync(authDir, { recursive: true, force: true });
    fs.mkdirSync(authDir, { recursive: true });

    let written = 0;
    for (const [name, content] of Object.entries(files)) {
      if (typeof content !== 'string') continue;
      if (path.basename(name) !== name || !SAFE_AUTH_FILE_REGEX.test(name)) continue;
      fs.writeFileSync(path.join(authDir, name), content, 'utf-8');
      written += 1;
    }

    return written > 0 && hasRegisteredLocalCreds(authDir);
  } catch (err) {
    console.error('Failed to unpack WhatsApp auth archive:', err);
    return false;
  }
}

interface FirestoreRestDoc {
  fields?: Record<
    string,
    {
      stringValue?: string;
      booleanValue?: boolean;
    }
  >;
}

function getDocumentResourceName(cfg: FirestoreConfigInfo, userId: string): string {
  return `projects/${cfg.projectId}/databases/${cfg.databaseId}/documents/whatsappSessions/${userId}`;
}

export async function loadWhatsAppSessionFromCloud(
  userId: string,
  idToken: string,
): Promise<CloudWhatsAppSession | null> {
  if (!SAFE_UID_REGEX.test(userId) || !idToken) return null;
  const cfg = getFirestoreConfig();
  if (!cfg) return null;

  try {
    const docName = getDocumentResourceName(cfg, userId);
    const url = `https://firestore.googleapis.com/v1/${docName}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });

    if (res.status === 404) return null;
    if (!res.ok) {
      console.warn(`Firestore loadWhatsAppSession status ${res.status} for user ${userId.slice(0, 6)}`);
      return null;
    }

    const doc = (await res.json()) as FirestoreRestDoc;
    const f = doc.fields ?? {};
    const authArchive = f.authArchive?.stringValue ?? '';
    if (!authArchive) return null;

    return {
      ownerId: f.ownerId?.stringValue ?? userId,
      authArchive,
      phoneNumber: f.phoneNumber?.stringValue ?? '',
      pushName: f.pushName?.stringValue ?? '',
      autoAskCard: typeof f.autoAskCard?.booleanValue === 'boolean' ? f.autoAskCard.booleanValue : true,
      autoCaptureCard:
        typeof f.autoCaptureCard?.booleanValue === 'boolean' ? f.autoCaptureCard.booleanValue : true,
      autoSaveTextLeads:
        typeof f.autoSaveTextLeads?.booleanValue === 'boolean' ? f.autoSaveTextLeads.booleanValue : true,
      customAskCardMsg: f.customAskCardMsg?.stringValue ?? '',
    };
  } catch (err) {
    console.warn('Firestore loadWhatsAppSession error:', err instanceof Error ? err.message : err);
    return null;
  }
}

function sanitizePhone(phone: string): string {
  return phone.replace(/[^0-9+\-\s]/g, '').trim().slice(0, 32);
}

async function commitWrite(
  cfg: FirestoreConfigInfo,
  idToken: string,
  writeBody: Record<string, unknown>,
): Promise<Response> {
  const url = `https://firestore.googleapis.com/v1/projects/${cfg.projectId}/databases/${cfg.databaseId}/documents:commit`;
  return fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes: [writeBody] }),
  });
}

export async function saveWhatsAppSessionToCloud(
  userId: string,
  idToken: string,
  payload: SaveCloudSessionPayload,
  knownExists: boolean,
): Promise<{ ok: boolean; exists: boolean }> {
  if (!SAFE_UID_REGEX.test(userId) || !idToken || !payload.authArchive) {
    return { ok: false, exists: knownExists };
  }
  const cfg = getFirestoreConfig();
  if (!cfg) return { ok: false, exists: knownExists };

  const docName = getDocumentResourceName(cfg, userId);
  const safeFields = {
    authArchive: { stringValue: payload.authArchive.slice(0, 700_000) },
    phoneNumber: { stringValue: sanitizePhone(payload.phoneNumber) },
    pushName: { stringValue: (payload.pushName || '').slice(0, 120) },
    autoAskCard: { booleanValue: Boolean(payload.autoAskCard) },
    autoCaptureCard: { booleanValue: Boolean(payload.autoCaptureCard) },
    autoSaveTextLeads: { booleanValue: Boolean(payload.autoSaveTextLeads) },
    customAskCardMsg: { stringValue: (payload.customAskCardMsg || '').slice(0, 800) },
  };

  const makeCreateWrite = () => ({
    update: {
      name: docName,
      fields: {
        ownerId: { stringValue: userId },
        ...safeFields,
      },
    },
    updateTransforms: [
      { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ],
    currentDocument: { exists: false },
  });

  const makeUpdateWrite = () => ({
    update: {
      name: docName,
      fields: safeFields,
    },
    updateMask: {
      fieldPaths: [
        'authArchive',
        'phoneNumber',
        'pushName',
        'autoAskCard',
        'autoCaptureCard',
        'autoSaveTextLeads',
        'customAskCardMsg',
      ],
    },
    updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
    currentDocument: { exists: true },
  });

  try {
    if (knownExists) {
      const updateRes = await commitWrite(cfg, idToken, makeUpdateWrite());
      if (updateRes.ok) {
        return { ok: true, exists: true };
      }
      if (updateRes.status === 404 || updateRes.status === 400) {
        const createRes = await commitWrite(cfg, idToken, makeCreateWrite());
        if (createRes.ok) {
          return { ok: true, exists: true };
        }
        const errText = await createRes.text().catch(() => '');
        console.warn(`Firestore create fallback failed (${createRes.status}):`, errText.slice(0, 240));
        return { ok: false, exists: false };
      }
      const errText = await updateRes.text().catch(() => '');
      console.warn(`Firestore update WhatsApp session failed (${updateRes.status}):`, errText.slice(0, 240));
      return { ok: false, exists: knownExists };
    }

    const createRes = await commitWrite(cfg, idToken, makeCreateWrite());
    if (createRes.ok) {
      return { ok: true, exists: true };
    }
    if (createRes.status === 409 || createRes.status === 400) {
      const updateRes = await commitWrite(cfg, idToken, makeUpdateWrite());
      if (updateRes.ok) {
        return { ok: true, exists: true };
      }
      const errText = await updateRes.text().catch(() => '');
      console.warn(`Firestore update fallback failed (${updateRes.status}):`, errText.slice(0, 240));
      return { ok: false, exists: true };
    }
    const errText = await createRes.text().catch(() => '');
    console.warn(`Firestore create WhatsApp session failed (${createRes.status}):`, errText.slice(0, 240));
    return { ok: false, exists: false };
  } catch (err) {
    console.warn('Firestore saveWhatsAppSession error:', err instanceof Error ? err.message : err);
    return { ok: false, exists: knownExists };
  }
}

export async function deleteWhatsAppSessionFromCloud(
  userId: string,
  idToken: string,
): Promise<boolean> {
  if (!SAFE_UID_REGEX.test(userId) || !idToken) return false;
  const cfg = getFirestoreConfig();
  if (!cfg) return false;

  try {
    const docName = getDocumentResourceName(cfg, userId);
    const url = `https://firestore.googleapis.com/v1/${docName}`;
    const res = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    return res.ok || res.status === 404;
  } catch (err) {
    console.warn('Firestore deleteWhatsAppSession error:', err instanceof Error ? err.message : err);
    return false;
  }
}
