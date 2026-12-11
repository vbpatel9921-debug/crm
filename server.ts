import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  acknowledgeCapturedLeads,
  connectWhatsApp,
  disconnectWhatsApp,
  fetchOlderWhatsAppHistory,
  getWhatsAppStatusWithAutoRestore,
  sendDirectWhatsAppMessage,
  startWhatsAppHistoryCardScan,
  stopWhatsAppBulkScan,
  syncKnownCrmLeads,
  updateWhatsAppSettings,
  type KnownCrmLeadSignature,
  type VisitingCardBatchItem,
  type VisitingCardExtraction,
} from './server/whatsappBridge.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const MODEL_NAME = 'gemini-4-hydrogen';
const CARD_LITE_MODEL = 'gemini-3.5-flash-lite';

interface FirebaseAppletConfig {
  apiKey?: string;
  projectId?: string;
}

let firebaseApiKey = '';
try {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    firebaseApiKey = parsed.apiKey ?? '';
  }
} catch (err) {
  console.error('Failed to read firebase-applet-config.json:', err);
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to enable AI features.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface AuthedRequest extends Request {
  userId?: string;
  userEmail?: string;
  idToken?: string;
}

async function verifyFirebaseToken(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in again.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 4096) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  if (!firebaseApiKey) {
    res.status(500).json({ error: 'Firebase configuration missing on server.' });
    return;
  }

  try {
    const verifyUrl = `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`;
    const verifyRes = await fetch(verifyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });

    if (!verifyRes.ok) {
      res.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    const data = (await verifyRes.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || user.emailVerified !== true) {
      res.status(403).json({ error: 'Verified Google account required.' });
      return;
    }

    req.userId = user.localId;
    req.userEmail = user.email;
    req.idToken = idToken;
    next();
  } catch (err) {
    console.error('Token verification error:', err);
    res.status(401).json({ error: 'Unable to verify authentication session.' });
  }
}

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('GEMINI_API_KEY')) {
    return {
      status: 500,
      message: 'Please check your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'AI rate limit reached. Please wait a moment and try again.',
    };
  }
  return { status: 500, message: raw || 'AI request failed.' };
}

async function sendMetaWhatsAppAutoReply(toDigits: string, bodyText: string): Promise<void> {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId || !/^\d{8,16}$/.test(toDigits)) return;

  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;
  await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: toDigits,
      type: 'text',
      text: { body: bodyText.slice(0, 1000) },
    }),
  });
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '6mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      whatsappWebhookConfigured: Boolean(
        process.env.WHATSAPP_ACCESS_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID,
      ),
    });
  });

  // =========================================================================
  // Meta WhatsApp Business Cloud API Webhook (Auto-Request Visiting Card)
  // =========================================================================
  app.get('/api/webhooks/whatsapp', (req: Request, res: Response) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN;

    if (mode === 'subscribe' && expectedToken && token === expectedToken && typeof challenge === 'string') {
      res.status(200).send(challenge);
      return;
    }
    res.sendStatus(403);
  });

  app.post('/api/webhooks/whatsapp', async (req: Request, res: Response) => {
    // Always acknowledge webhook quickly to Meta
    res.sendStatus(200);
    try {
      const body = req.body as {
        entry?: Array<{
          changes?: Array<{
            value?: {
              messages?: Array<{
                from?: string;
                type?: string;
                text?: { body?: string };
              }>;
            };
          }>;
        }>;
      };

      const messages = body.entry?.[0]?.changes?.[0]?.value?.messages ?? [];
      for (const msg of messages) {
        const sender = typeof msg.from === 'string' ? msg.from.replace(/\D/g, '') : '';
        if (!sender) continue;

        // If client sent a text message (not an image/visiting card), auto-request their visiting card
        if (msg.type === 'text') {
          await sendMetaWhatsAppAutoReply(
            sender,
            'Namaste! Aapke WhatsApp message ke liye dhanyavaad. Kripya apna Visiting Card yahan photo bhej dijiye taaki hum aapki firm aur contact details save karke best quote share kar sakein.',
          );
        }
      }
    } catch (err) {
      console.error('WhatsApp webhook processing error:', err);
    }
  });

  const CARD_OCR_SYSTEM_INSTRUCTION = `You are an expert OCR & Lead Capture AI for an Indian WhatsApp CRM.
Detect BOTH:
1. Physical printed Business/Visiting Cards (even if rotated, slightly angled, photographed on a table/desk/hand, or cropped), AND
2. Digital / e-Visiting Cards or Business Contact Cards shared on WhatsApp that show a Firm/Company/Shop Name and Phone/Mobile number.
Extract the contact person's full name, firm/company/shop name, primary mobile/WhatsApp phone number (normalized to "+91 XXXXX XXXXX" for 10-digit Indian numbers), alternate phone, email, city, full office/shop address, GSTIN (if printed), and business category/products.
Set isVisitingCard to true if the image is a physical visiting card OR a digital business contact card with firm/business contact details.
Set isVisitingCard to false ONLY for unrelated photos (selfies, memes, Good Morning greetings, festival wishes, pure product photos without business contact card info, UPI/payment screenshots, or blank/unreadable images).
If a field is not printed on the card, return an empty string "". Never hallucinate phone numbers.`;

  function isQuotaOrRateLimitErr(err: unknown): boolean {
    const raw = err instanceof Error ? err.message : String(err);
    return /429|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(raw);
  }

  function getCardThinkingConfig(model: string) {
    return model === CARD_LITE_MODEL
      ? { thinkingLevel: ThinkingLevel.MINIMAL }
      : { thinkingLevel: ThinkingLevel.LOW };
  }

  async function extractVisitingCardWithGemini(params: {
    imageBase64: string;
    imageMimeType: string;
    senderPhoneHint?: string;
  }): Promise<VisitingCardExtraction> {
    const ai = getAiClient();
    const modelsToTry = [CARD_LITE_MODEL, MODEL_NAME];
    let lastErr: unknown;

    for (let i = 0; i < modelsToTry.length; i += 1) {
      const model = modelsToTry[i];
      try {
        const response = await ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: params.imageMimeType,
                  data: params.imageBase64,
                },
              },
              {
                text: `Read this Indian/international Business Visiting Card carefully and extract every detail accurately.${
                  params.senderPhoneHint
                    ? ` Fallback WhatsApp sender phone if missing on card: ${String(params.senderPhoneHint).slice(0, 24)}`
                    : ''
                }`,
              },
            ],
          },
          config: {
            systemInstruction: `${CARD_OCR_SYSTEM_INSTRUCTION}\nAlso draft a polite, warm Hinglish WhatsApp confirmation message thanking them for sending their visiting card (mentioning their Name and Firm Name).`,
            thinkingConfig: getCardThinkingConfig(model),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                isVisitingCard: { type: Type.BOOLEAN },
                name: { type: Type.STRING },
                firmName: { type: Type.STRING },
                phone: { type: Type.STRING },
                altPhone: { type: Type.STRING },
                email: { type: Type.STRING },
                city: { type: Type.STRING },
                address: { type: Type.STRING },
                gstin: { type: Type.STRING },
                businessType: { type: Type.STRING },
                welcomeReply: { type: Type.STRING },
              },
              required: [
                'isVisitingCard',
                'name',
                'firmName',
                'phone',
                'altPhone',
                'email',
                'city',
                'address',
                'gstin',
                'businessType',
                'welcomeReply',
              ],
            },
          },
        });

        const parsed = JSON.parse((response.text ?? '{}').trim()) as Partial<VisitingCardExtraction>;
        return {
          isVisitingCard: Boolean(parsed.isVisitingCard),
          name: String(parsed.name ?? ''),
          firmName: String(parsed.firmName ?? ''),
          phone: String(parsed.phone ?? ''),
          altPhone: String(parsed.altPhone ?? ''),
          email: String(parsed.email ?? ''),
          city: String(parsed.city ?? ''),
          address: String(parsed.address ?? ''),
          gstin: String(parsed.gstin ?? ''),
          businessType: String(parsed.businessType ?? ''),
          welcomeReply: String(parsed.welcomeReply ?? ''),
        };
      } catch (err) {
        lastErr = err;
        // If this model hit 429/quota or is unavailable, automatically try the alternate free-tier model
        if (i < modelsToTry.length - 1 && (isQuotaOrRateLimitErr(err) || /NOT_FOUND|404/i.test(String(err)))) {
          continue;
        }
        throw err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('Visiting card OCR failed.');
  }

  async function extractVisitingCardBatchWithGemini(
    items: VisitingCardBatchItem[],
  ): Promise<VisitingCardExtraction[]> {
    if (items.length === 0) return [];
    if (items.length === 1) {
      return [await extractVisitingCardWithGemini(items[0])];
    }

    const ai = getAiClient();
    const parts: Array<
      | { text: string }
      | { inlineData: { mimeType: string; data: string } }
    > = [
      {
        text: `Analyze ALL ${items.length} WhatsApp photos below independently. Return a JSON array with EXACTLY ${items.length} objects (one for each index 0 to ${items.length - 1}) in exact index order.`,
      },
    ];

    items.forEach((item, idx) => {
      parts.push({
        text: `--- PHOTO INDEX ${idx} ---${
          item.senderPhoneHint
            ? ` (Fallback WhatsApp sender phone ONLY if missing on card: ${String(item.senderPhoneHint).slice(0, 24)})`
            : ''
        }`,
      });
      parts.push({
        inlineData: {
          mimeType: item.imageMimeType,
          data: item.imageBase64,
        },
      });
    });

    const modelsToTry = [CARD_LITE_MODEL, MODEL_NAME];
    let lastErr: unknown;

    for (let i = 0; i < modelsToTry.length; i += 1) {
      const model = modelsToTry[i];
      try {
        const response = await ai.models.generateContent({
          model,
          contents: { parts },
          config: {
            systemInstruction: `${CARD_OCR_SYSTEM_INSTRUCTION}\nYou are analyzing a batch of ${items.length} separate WhatsApp photos indexed 0 to ${items.length - 1}. Never mix details from one photo into another photo. Always return an entry for every index 0..${items.length - 1}.`,
            thinkingConfig: getCardThinkingConfig(model),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  index: { type: Type.INTEGER },
                  isVisitingCard: { type: Type.BOOLEAN },
                  name: { type: Type.STRING },
                  firmName: { type: Type.STRING },
                  phone: { type: Type.STRING },
                  altPhone: { type: Type.STRING },
                  email: { type: Type.STRING },
                  city: { type: Type.STRING },
                  address: { type: Type.STRING },
                  gstin: { type: Type.STRING },
                  businessType: { type: Type.STRING },
                },
                required: [
                  'index',
                  'isVisitingCard',
                  'name',
                  'firmName',
                  'phone',
                  'altPhone',
                  'email',
                  'city',
                  'address',
                  'gstin',
                  'businessType',
                ],
              },
            },
          },
        });

        const parsedList = JSON.parse((response.text ?? '[]').trim()) as Array<
          Partial<VisitingCardExtraction> & { index?: number }
        >;
        if (!Array.isArray(parsedList)) {
          throw new Error('Batch OCR returned non-array response.');
        }

        const byIndex = new Map<number, Partial<VisitingCardExtraction>>();
        parsedList.forEach((row, pos) => {
          const targetIdx =
            typeof row.index === 'number' &&
            Number.isInteger(row.index) &&
            row.index >= 0 &&
            row.index < items.length
              ? row.index
              : pos;
          if (!byIndex.has(targetIdx)) {
            byIndex.set(targetIdx, row);
          }
        });

        return items.map((_, idx) => {
          const row = byIndex.get(idx) ?? {};
          return {
            isVisitingCard: Boolean(row.isVisitingCard),
            name: String(row.name ?? ''),
            firmName: String(row.firmName ?? ''),
            phone: String(row.phone ?? ''),
            altPhone: String(row.altPhone ?? ''),
            email: String(row.email ?? ''),
            city: String(row.city ?? ''),
            address: String(row.address ?? ''),
            gstin: String(row.gstin ?? ''),
            businessType: String(row.businessType ?? ''),
            welcomeReply: '',
          };
        });
      } catch (err) {
        lastErr = err;
        if (i < modelsToTry.length - 1 && (isQuotaOrRateLimitErr(err) || /NOT_FOUND|404/i.test(String(err)))) {
          continue;
        }
        throw err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('Batch visiting card OCR failed.');
  }

  // =========================================================================
  // WhatsApp Web QR Scan & Live Auto-Reply / Auto-Capture Bridge Endpoints
  // =========================================================================
  app.get('/api/whatsapp/status', verifyFirebaseToken, async (req: AuthedRequest, res: Response) => {
    try {
      const userId = req.userId!;
      const status = await getWhatsAppStatusWithAutoRestore(
        userId,
        req.idToken,
        extractVisitingCardWithGemini,
      );
      res.json(status);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/whatsapp/connect', verifyFirebaseToken, async (req: AuthedRequest, res: Response) => {
    try {
      const userId = req.userId!;
      const { fresh } = (req.body ?? {}) as { fresh?: boolean };
      const status = await connectWhatsApp(
        userId,
        extractVisitingCardWithGemini,
        Boolean(fresh),
        req.idToken,
      );
      res.json(status);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/whatsapp/disconnect', verifyFirebaseToken, async (req: AuthedRequest, res: Response) => {
    try {
      const userId = req.userId!;
      const status = await disconnectWhatsApp(userId, req.idToken);
      res.json(status);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/whatsapp/settings', verifyFirebaseToken, (req: AuthedRequest, res: Response) => {
    const userId = req.userId!;
    const body = (req.body ?? {}) as {
      autoAskCard?: boolean;
      autoCaptureCard?: boolean;
      autoSaveTextLeads?: boolean;
      customAskCardMsg?: string;
    };
    const status = updateWhatsAppSettings(userId, body, req.idToken);
    res.json(status);
  });

  app.post('/api/whatsapp/ack-leads', verifyFirebaseToken, (req: AuthedRequest, res: Response) => {
    const userId = req.userId!;
    const { eventIds } = (req.body ?? {}) as { eventIds?: unknown };
    const safeIds = Array.isArray(eventIds)
      ? eventIds.filter((id): id is string => typeof id === 'string').slice(0, 500)
      : [];
    acknowledgeCapturedLeads(userId, safeIds);
    res.json({ ok: true });
  });

  app.post('/api/whatsapp/send', verifyFirebaseToken, async (req: AuthedRequest, res: Response) => {
    try {
      const userId = req.userId!;
      const { phone, message, recipientName } = (req.body ?? {}) as {
        phone?: string;
        message?: string;
        recipientName?: string;
      };
      if (typeof phone !== 'string' || typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'Phone number and message are required.' });
        return;
      }
      const result = await sendDirectWhatsAppMessage(
        userId,
        phone,
        message,
        typeof recipientName === 'string' ? recipientName : undefined,
        req.idToken,
        extractVisitingCardWithGemini,
      );
      res.json({ ok: true, fromNumber: result.fromNumber, toPhone: result.toPhone });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to send WhatsApp message.',
      });
    }
  });

  app.post('/api/whatsapp/scan-all-cards', verifyFirebaseToken, (req: AuthedRequest, res: Response) => {
    try {
      const userId = req.userId!;
      const { rescanAll, maxImages } = (req.body ?? {}) as {
        rescanAll?: boolean;
        maxImages?: number;
      };
      const status = startWhatsAppHistoryCardScan(userId, extractVisitingCardWithGemini, {
        rescanAll: Boolean(rescanAll),
        maxImages: typeof maxImages === 'number' ? maxImages : 2500,
        extractBatch: extractVisitingCardBatchWithGemini,
      });
      res.json(status);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to start WhatsApp history scan.',
      });
    }
  });

  app.post('/api/whatsapp/fetch-more-history', verifyFirebaseToken, async (req: AuthedRequest, res: Response) => {
    try {
      const userId = req.userId!;
      const status = await fetchOlderWhatsAppHistory(userId);
      res.json(status);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to load older WhatsApp chats.',
      });
    }
  });

  app.post('/api/whatsapp/stop-scan', verifyFirebaseToken, (req: AuthedRequest, res: Response) => {
    const userId = req.userId!;
    const status = stopWhatsAppBulkScan(userId);
    res.json(status);
  });

  app.post('/api/whatsapp/sync-known-leads', verifyFirebaseToken, (req: AuthedRequest, res: Response) => {
    const userId = req.userId!;
    const { leads } = (req.body ?? {}) as { leads?: unknown };
    const safeLeads: KnownCrmLeadSignature[] = Array.isArray(leads)
      ? leads
          .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
          .slice(0, 2000)
          .map((item) => ({
            phone: typeof item.phone === 'string' ? item.phone.slice(0, 32) : '',
            name: typeof item.name === 'string' ? item.name.slice(0, 120) : '',
            firmName: typeof item.firmName === 'string' ? item.firmName.slice(0, 140) : '',
            hasCard: Boolean(item.hasCard),
            notes: typeof item.notes === 'string' ? item.notes.slice(0, 600) : '',
          }))
      : [];
    syncKnownCrmLeads(userId, safeLeads);
    res.json({ ok: true, count: safeLeads.length });
  });

  // =========================================================================
  // AI Endpoint 1: Visiting Card OCR Extractor (Name, Firm, Phone, City, GST)
  // =========================================================================
  app.post('/api/ai/scan-visiting-card', verifyFirebaseToken, async (req: AuthedRequest, res: Response) => {
    try {
      const { imageBase64, imageMimeType, senderPhoneHint } = req.body as {
        imageBase64?: string;
        imageMimeType?: string;
        senderPhoneHint?: string;
      };

      const allowedMimes = ['image/png', 'image/jpeg', 'image/webp'];
      if (
        typeof imageBase64 !== 'string' ||
        imageBase64.length < 20 ||
        typeof imageMimeType !== 'string' ||
        !allowedMimes.includes(imageMimeType)
      ) {
        res.status(400).json({ error: 'Please upload a valid Visiting Card photo (PNG, JPG, or WEBP).' });
        return;
      }

      const parsed = await extractVisitingCardWithGemini({
        imageBase64,
        imageMimeType,
        senderPhoneHint,
      });
      res.json(parsed);
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // =========================================================================
  // AI Endpoint 2: Auto-Scan WhatsApp Chats or Screenshots to Find Leads
  // =========================================================================
  app.post('/api/ai/scan-whatsapp', verifyFirebaseToken, async (req: AuthedRequest, res: Response) => {
    try {
      const { rawText, imageBase64, imageMimeType, campaignNames } = req.body as {
        rawText?: string;
        imageBase64?: string;
        imageMimeType?: string;
        campaignNames?: string[];
      };

      const cleanText = typeof rawText === 'string' ? rawText.trim().slice(0, 30000) : '';
      const allowedMimes = ['image/png', 'image/jpeg', 'image/webp'];
      const hasImage =
        typeof imageBase64 === 'string' &&
        imageBase64.length > 20 &&
        typeof imageMimeType === 'string' &&
        allowedMimes.includes(imageMimeType);

      if (!cleanText && !hasImage) {
        res.status(400).json({
          error: 'Paste WhatsApp messages, upload a chat .txt export, or upload a WhatsApp Web screenshot.',
        });
        return;
      }

      const campaignsList = Array.isArray(campaignNames)
        ? campaignNames
            .filter((c): c is string => typeof c === 'string')
            .slice(0, 20)
            .join(', ')
        : '';

      const systemPrompt = `You are an expert Indian SMB CRM Lead Extraction Agent for Facebook/Instagram Click-to-WhatsApp ads.
Scan WhatsApp Web chat logs, exported WhatsApp .txt chats, or screenshots of WhatsApp Web chats and AUTOMATICALLY FIND genuine prospective customer leads.
Ignore personal chatter, spam, OTPs, or outgoing messages from the business owner.
Known active Facebook/Meta Ad campaigns: ${campaignsList || 'None provided'}.
IMPORTANT VISITING CARD RULE:
- For each detected lead, check whether they have ALREADY shared their visiting card / full firm details (set hasVisitingCard: true or false).
- If hasVisitingCard is false, set suggestedReply to a polite Hinglish message automatically requesting their Visiting Card (e.g., "Namaste {name} ji! Aapke message ke liye dhanyavaad. Kripya apna Visiting Card yahan photo bhej dijiye taaki hum aapki firm details save karke best rate share kar sakein.").
- If hasVisitingCard is true (or visiting card details are visible), extract firmName too and write a warm confirmation reply.`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (hasImage && imageBase64 && imageMimeType) {
        parts.push({
          inlineData: {
            mimeType: imageMimeType,
            data: imageBase64,
          },
        });
      }
      parts.push({
        text: cleanText
          ? `Scan the following WhatsApp Web chat content and extract all genuine customer leads:\n\n${cleanText}`
          : 'Scan this WhatsApp Web screenshot and extract all visible genuine customer inquiries/leads.',
      });

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: { parts },
        config: {
          systemInstruction: systemPrompt,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              leads: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    name: { type: Type.STRING },
                    firmName: { type: Type.STRING },
                    phone: { type: Type.STRING },
                    city: { type: Type.STRING },
                    campaignHint: { type: Type.STRING },
                    requirement: { type: Type.STRING },
                    lastMessage: { type: Type.STRING },
                    estimatedBudget: { type: Type.NUMBER },
                    priority: { type: Type.STRING },
                    hasVisitingCard: { type: Type.BOOLEAN },
                    suggestedReply: { type: Type.STRING },
                  },
                  required: [
                    'name',
                    'firmName',
                    'phone',
                    'city',
                    'campaignHint',
                    'requirement',
                    'lastMessage',
                    'estimatedBudget',
                    'priority',
                    'hasVisitingCard',
                    'suggestedReply',
                  ],
                },
              },
            },
            required: ['summary', 'leads'],
          },
        },
      });

      const jsonText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(jsonText) as {
        summary?: string;
        leads?: Array<Record<string, unknown>>;
      };

      res.json({
        summary: parsed.summary ?? 'Scan completed.',
        leads: Array.isArray(parsed.leads) ? parsed.leads : [],
      });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // =========================================================================
  // AI Endpoint 3: Conversational CRM AI Sales Agent
  // =========================================================================
  app.post('/api/ai/agent-chat', verifyFirebaseToken, async (req: AuthedRequest, res: Response) => {
    try {
      const { message, history, crmContext } = req.body as {
        message?: string;
        history?: Array<{ role: 'user' | 'model'; text: string }>;
        crmContext?: Record<string, unknown>;
      };

      const userPrompt = typeof message === 'string' ? message.trim().slice(0, 4000) : '';
      if (!userPrompt) {
        res.status(400).json({ error: 'Please type a question or instruction for the AI Agent.' });
        return;
      }

      const contextText = JSON.stringify(crmContext ?? {}, null, 0).slice(0, 8000);
      const systemInstruction = `You are AdFlow AI Sales Agent — an expert sales manager for an Indian business running Facebook & Instagram Ads that bring leads directly to WhatsApp and Meta Lead Forms.
You have live read-only visibility into the user's current CRM snapshot: ${contextText}
Rules:
- Reply in the same language the user writes in (Hindi, Hinglish, or English).
- Keep responses crisp, actionable, and structured with clear next steps or ready-to-copy WhatsApp messages.
- Reference real lead names, firm names, deal values (₹ INR), and campaign names from the CRM snapshot.`;

      const safeHistory = Array.isArray(history)
        ? history
            .filter(
              (h) =>
                (h.role === 'user' || h.role === 'model') &&
                typeof h.text === 'string' &&
                h.text.trim().length > 0,
            )
            .slice(-10)
            .map((h) => ({
              role: h.role,
              parts: [{ text: h.text.slice(0, 2000) }],
            }))
        : [];

      const ai = getAiClient();
      const chat = ai.chats.create({
        model: MODEL_NAME,
        history: safeHistory,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const response = await chat.sendMessage({ message: userPrompt });
      res.json({ reply: (response.text ?? '').trim() });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // =========================================================================
  // AI Endpoint 4: Instant Personalized WhatsApp Reply Generator
  // =========================================================================
  app.post('/api/ai/draft-reply', verifyFirebaseToken, async (req: AuthedRequest, res: Response) => {
    try {
      const { lead, goal, language } = req.body as {
        lead?: {
          name?: string;
          firmName?: string;
          city?: string;
          campaignName?: string;
          stage?: string;
          dealValue?: number;
          lastMessage?: string;
          notes?: string;
        };
        goal?: string;
        language?: 'hinglish' | 'hindi' | 'english';
      };

      if (!lead?.name) {
        res.status(400).json({ error: 'Lead details are required.' });
        return;
      }

      const langLabel =
        language === 'hindi'
          ? 'natural conversational Hindi (Devanagari)'
          : language === 'english'
            ? 'warm professional Indian English'
            : 'friendly natural Hinglish (Roman Hindi + English)';

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: `Write ONE short, high-converting WhatsApp reply message in ${langLabel}.
Goal: ${(goal || 'follow up politely and move lead toward closing').slice(0, 200)}
Lead Details:
- Name: ${String(lead.name).slice(0, 120)}
- Firm Name: ${String(lead.firmName || 'Not provided yet').slice(0, 140)}
- City: ${String(lead.city || 'Not specified').slice(0, 80)}
- Ad Campaign: ${String(lead.campaignName || 'Facebook Ad').slice(0, 120)}
- Stage: ${String(lead.stage || 'new').slice(0, 40)}
- Deal Value: ₹${Number(lead.dealValue || 0)}
- Customer's Last Message: ${String(lead.lastMessage || 'None').slice(0, 500)}
- Sales Notes: ${String(lead.notes || 'None').slice(0, 500)}

Return ONLY the ready-to-send WhatsApp message text without quotes or commentary.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      res.json({ draft: (response.text ?? '').trim() });
    } catch (err) {
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // =========================================================================
  // Frontend Serving (Vite Dev Middleware or Production Static Dist)
  // =========================================================================
  const distDir = path.resolve(__dirname, 'dist');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && fs.existsSync(path.join(distDir, 'index.html')));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AdFlow WA CRM server listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
  });
}

void startServer();
