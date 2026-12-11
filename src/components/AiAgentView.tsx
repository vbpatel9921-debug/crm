import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Building2,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  CreditCard,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  ScanLine,
  Send,
  Sparkles,
  Upload,
  UserPlus,
  Webhook,
} from 'lucide-react';
import {
  VISITING_CARD_LABELS,
  type Campaign,
  type Invoice,
  type Lead,
} from '../types/crm';
import {
  createLead,
  updateLeadDetails,
  updateLeadVisitingCardStatus,
} from '../services/crmService';
import {
  scanVisitingCardImage,
  scanWhatsAppForLeads,
  sendAiAgentMessage,
  type AgentChatMessage,
  type ExtractedWhatsAppLead,
  type VisitingCardScanResult,
} from '../services/aiService';
import type { SendWhatsAppRequest } from '../services/whatsappBridgeService';
import {
  cleanPhoneForWhatsApp,
  DEFAULT_VISITING_CARD_REQUEST_MSG,
  getTodayISO,
  interpolateTemplate,
} from '../utils/whatsapp';
import { findDuplicateLead, mergeUniqueNotes } from '../utils/leadDedupe';

interface Props {
  uid: string;
  leads: Lead[];
  campaigns: Campaign[];
  invoices: Invoice[];
  defaultVisitingCardRequestMsg?: string;
  onSelectLead: (lead: Lead) => void;
  onSendWhatsApp: (req: SendWhatsAppRequest) => Promise<boolean>;
  onNotify: (msg: string) => void;
}

type SubTab = 'visiting_card' | 'wa_scanner' | 'ai_chat';

function fileToBase64(file: File): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Could not read image file.'));
        return;
      }
      resolve({
        base64: result.slice(commaIdx + 1),
        mimeType: file.type || 'image/jpeg',
      });
    };
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

export function AiAgentView({
  uid,
  leads,
  campaigns,
  invoices,
  defaultVisitingCardRequestMsg,
  onSelectLead,
  onSendWhatsApp,
  onNotify,
}: Props) {
  const [subTab, setSubTab] = useState<SubTab>('visiting_card');
  const [sendingWaKey, setSendingWaKey] = useState<string | null>(null);
  const [sentWaKey, setSentWaKey] = useState<string | null>(null);

  // =========================================================================
  // TAB 1: Visiting Card Auto-Capture & Missing-Card Auto-Request State
  // =========================================================================
  const cardInputRef = useRef<HTMLInputElement | null>(null);
  const [autoSaveCardLead, setAutoSaveCardLead] = useState(true);
  const [cardPreviewUrl, setCardPreviewUrl] = useState<string | null>(null);
  const [senderPhoneHint, setSenderPhoneHint] = useState('');
  const [scanningCard, setScanningCard] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const [cardResult, setCardResult] = useState<VisitingCardScanResult | null>(null);
  const [cardSavedLeadId, setCardSavedLeadId] = useState<string | null>(null);
  const [cardDuplicateLead, setCardDuplicateLead] = useState<Lead | null>(null);
  const [manualPhoneForCard, setManualPhoneForCard] = useState('');
  const [savingCardLead, setSavingCardLead] = useState(false);

  const [cardRequestTemplate, setCardRequestTemplate] = useState(
    defaultVisitingCardRequestMsg || DEFAULT_VISITING_CARD_REQUEST_MSG,
  );

  useEffect(() => {
    if (defaultVisitingCardRequestMsg) {
      setCardRequestTemplate(defaultVisitingCardRequestMsg);
    }
  }, [defaultVisitingCardRequestMsg]);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const missingCardLeads = useMemo(
    () =>
      leads.filter(
        (l) =>
          l.stage !== 'won' &&
          l.stage !== 'lost' &&
          l.visitingCardStatus !== 'card_received',
      ),
    [leads],
  );

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/webhooks/whatsapp`
      : '/api/webhooks/whatsapp';

  const buildVisitingCardNotes = (res: VisitingCardScanResult): string => {
    const parts: string[] = ['Auto-captured from WhatsApp Visiting Card'];
    if (res.businessType) parts.push(`Business: ${res.businessType}`);
    if (res.gstin) parts.push(`GSTIN: ${res.gstin}`);
    if (res.email) parts.push(`Email: ${res.email}`);
    if (res.altPhone) parts.push(`Alt Phone: ${res.altPhone}`);
    if (res.address) parts.push(`Address: ${res.address}`);
    return parts.join(' | ');
  };

  const saveExtractedCardAsLead = async (
    res: VisitingCardScanResult,
    overridePhone?: string,
  ) => {
    const finalPhone = (overridePhone || res.phone || senderPhoneHint).trim();
    const finalName = (res.name || res.firmName || 'WhatsApp Client').trim();

    if (cleanPhoneForWhatsApp(finalPhone).length < 6) {
      setManualPhoneForCard(finalPhone);
      setCardError(
        'Visiting card details extracted, but no valid phone number was printed on the card. Enter their WhatsApp number below and click Save as New Lead.',
      );
      return;
    }

    const dupMatch = findDuplicateLead(leads, {
      phone: finalPhone,
      altPhone: res.altPhone,
      name: finalName,
      firmName: res.firmName,
    });
    if (dupMatch) {
      setCardDuplicateLead(dupMatch.lead);
      onNotify(
        `Duplicate blocked — "${dupMatch.lead.name}" (${dupMatch.lead.phone}) pehle se CRM mein saved hai.`,
      );
      return;
    }

    setSavingCardLead(true);
    setCardError(null);
    try {
      const id = await createLead(uid, {
        name: finalName,
        firmName: res.firmName,
        phone: finalPhone,
        city: res.city,
        source: 'direct_whatsapp',
        campaignName: 'WhatsApp Visiting Card Capture',
        visitingCardStatus: 'card_received',
        stage: 'new',
        dealValue: 0,
        nextFollowUp: getTodayISO(),
        lastMessage: res.firmName
          ? `Sent Visiting Card — ${res.firmName}`
          : 'Sent Visiting Card on WhatsApp',
        notes: buildVisitingCardNotes(res),
      });
      setCardSavedLeadId(id);
      onNotify(
        `New Lead saved automatically: ${finalName}${res.firmName ? ` (${res.firmName})` : ''}!`,
      );
    } catch (err) {
      setCardError(err instanceof Error ? err.message : 'Unable to save lead.');
    } finally {
      setSavingCardLead(false);
    }
  };

  const handleUpdateExistingFromCard = async () => {
    if (!cardDuplicateLead || !cardResult) return;
    if (cardDuplicateLead.visitingCardStatus === 'card_received') {
      onNotify(`"${cardDuplicateLead.name}" ka Visiting Card pehle se CRM mein saved hai.`);
      return;
    }
    setSavingCardLead(true);
    try {
      const mergedNotes = mergeUniqueNotes(
        cardDuplicateLead.notes,
        buildVisitingCardNotes(cardResult),
      );
      await updateLeadDetails(cardDuplicateLead.id, {
        name: cardResult.name || cardDuplicateLead.name,
        firmName: cardResult.firmName || cardDuplicateLead.firmName,
        phone: cardDuplicateLead.phone,
        city: cardResult.city || cardDuplicateLead.city,
        source: cardDuplicateLead.source,
        campaignId: cardDuplicateLead.campaignId,
        campaignName: cardDuplicateLead.campaignName,
        adName: cardDuplicateLead.adName,
        visitingCardStatus: 'card_received',
        stage: cardDuplicateLead.stage,
        dealValue: cardDuplicateLead.dealValue,
        nextFollowUp: cardDuplicateLead.nextFollowUp,
        lastMessage: cardDuplicateLead.lastMessage,
        notes: mergedNotes,
      });
      setCardSavedLeadId(cardDuplicateLead.id);
      setCardDuplicateLead(null);
      onNotify(`Updated existing lead "${cardDuplicateLead.name}" with Visiting Card details!`);
    } catch (err) {
      setCardError(err instanceof Error ? err.message : 'Unable to update existing lead.');
    } finally {
      setSavingCardLead(false);
    }
  };

  const processVisitingCardFile = async (file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setCardError('Please upload a PNG, JPG, or WEBP visiting card photo.');
      return;
    }
    setCardError(null);
    setCardResult(null);
    setCardSavedLeadId(null);
    setCardDuplicateLead(null);
    setManualPhoneForCard('');
    setCardPreviewUrl(URL.createObjectURL(file));
    setScanningCard(true);

    try {
      const { base64, mimeType } = await fileToBase64(file);
      const extracted = await scanVisitingCardImage({
        imageBase64: base64,
        imageMimeType: mimeType,
        senderPhoneHint: senderPhoneHint.trim() || undefined,
      });
      setCardResult(extracted);
      setManualPhoneForCard(extracted.phone || senderPhoneHint.trim());

      if (autoSaveCardLead) {
        await saveExtractedCardAsLead(extracted);
      }
    } catch (err) {
      setCardError(err instanceof Error ? err.message : 'Failed to scan visiting card.');
    } finally {
      setScanningCard(false);
    }
  };

  const handleVisitingCardPaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void processVisitingCardFile(file);
          return;
        }
      }
    }
  };

  const handleRequestCardOnWhatsApp = async (lead: Lead, msg: string) => {
    const key = `req_${lead.id}`;
    if (sendingWaKey) return;
    setSendingWaKey(key);
    try {
      const ok = await onSendWhatsApp({
        phone: lead.phone,
        message: msg,
        recipientName: lead.name,
      });
      if (ok) {
        await updateLeadVisitingCardStatus(
          uid,
          lead.id,
          'card_requested',
          'Sent automated Visiting Card request message on WhatsApp.',
        );
        setSentWaKey(key);
        setTimeout(() => setSentWaKey((prev) => (prev === key ? null : prev)), 2200);
      }
    } finally {
      setSendingWaKey(null);
    }
  };

  const handleDirectAiWhatsAppSend = async (
    key: string,
    phone: string,
    message: string,
    recipientName?: string,
  ) => {
    if (sendingWaKey) return;
    setSendingWaKey(key);
    try {
      const ok = await onSendWhatsApp({ phone, message, recipientName });
      if (ok) {
        setSentWaKey(key);
        setTimeout(() => setSentWaKey((prev) => (prev === key ? null : prev)), 2200);
      }
    } finally {
      setSendingWaKey(null);
    }
  };

  // =========================================================================
  // TAB 2: WhatsApp Web Auto-Lead Finder State
  // =========================================================================
  const waFileInputRef = useRef<HTMLInputElement | null>(null);
  const [waRawText, setWaRawText] = useState('');
  const [waImageData, setWaImageData] = useState<{
    base64: string;
    mimeType: string;
    name: string;
  } | null>(null);
  const [scanningWa, setScanningWa] = useState(false);
  const [waError, setWaError] = useState<string | null>(null);
  const [waSummary, setWaSummary] = useState<string | null>(null);
  const [foundLeads, setFoundLeads] = useState<ExtractedWhatsAppLead[]>([]);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [importingLeads, setImportingLeads] = useState(false);

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setWaError('Clipboard is empty. Copy a WhatsApp Web chat first.');
        return;
      }
      setWaRawText(text);
      setWaError(null);
      onNotify('Pasted WhatsApp text from clipboard.');
    } catch {
      setWaError('Browser blocked clipboard read — click inside the text box and press Ctrl+V.');
    }
  };

  const handleWaFileUpload = async (file: File) => {
    setWaError(null);
    if (file.type === 'text/plain' || file.name.endsWith('.txt')) {
      const text = await file.text();
      setWaRawText(text.slice(0, 30000));
      setWaImageData(null);
      onNotify(`Loaded WhatsApp export "${file.name}".`);
    } else if (['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      const { base64, mimeType } = await fileToBase64(file);
      setWaImageData({ base64, mimeType, name: file.name });
      onNotify(`Loaded screenshot "${file.name}".`);
    } else {
      setWaError('Upload a WhatsApp .txt export or PNG/JPG/WEBP screenshot.');
    }
  };

  const handleScanWhatsApp = async () => {
    if (!waRawText.trim() && !waImageData) {
      setWaError('Paste WhatsApp Web messages or upload a screenshot/.txt export first.');
      return;
    }
    setScanningWa(true);
    setWaError(null);
    setWaSummary(null);
    try {
      const res = await scanWhatsAppForLeads({
        rawText: waRawText.trim() || undefined,
        imageBase64: waImageData?.base64,
        imageMimeType: waImageData?.mimeType,
        campaignNames: campaigns.map((c) => c.name),
      });
      setWaSummary(res.summary);
      setFoundLeads(res.leads);
      // Pre-select ONLY leads not already present in CRM (skip duplicates automatically)
      const uniqueIndices = new Set<number>();
      const seenBatch: Lead[] = [...leads];
      res.leads.forEach((item, idx) => {
        const dup = findDuplicateLead(seenBatch, {
          phone: item.phone,
          name: item.name,
          firmName: item.firmName,
        });
        if (!dup) {
          uniqueIndices.add(idx);
          seenBatch.push({
            id: `preview_${idx}`,
            ownerId: uid,
            name: item.name || '',
            firmName: item.firmName || '',
            phone: item.phone || '',
            city: item.city || '',
            source: 'direct_whatsapp',
            campaignId: '',
            campaignName: '',
            adName: '',
            stage: 'new',
            dealValue: 0,
            nextFollowUp: '',
            lastMessage: '',
            notes: '',
          });
        }
      });
      setSelectedIndices(uniqueIndices);
    } catch (err) {
      setWaError(err instanceof Error ? err.message : 'Failed to scan WhatsApp content.');
    } finally {
      setScanningWa(false);
    }
  };

  const handleImportFoundLeads = async () => {
    const toImport = foundLeads.filter((_, idx) => selectedIndices.has(idx));
    if (toImport.length === 0) return;

    setImportingLeads(true);
    let added = 0;
    let skippedDuplicates = 0;
    const workingLeads: Lead[] = [...leads];
    try {
      for (const item of toImport) {
        if (cleanPhoneForWhatsApp(item.phone).length < 6) continue;
        if (
          findDuplicateLead(workingLeads, {
            phone: item.phone,
            name: item.name,
            firmName: item.firmName,
          })
        ) {
          skippedDuplicates += 1;
          continue;
        }
        const matchedCampaign = campaigns.find(
          (c) =>
            item.campaignHint &&
            c.name.toLowerCase().includes(item.campaignHint.toLowerCase()),
        );
        const newId = await createLead(uid, {
          name: item.name || 'WhatsApp Lead',
          firmName: item.firmName || '',
          phone: item.phone,
          city: item.city || '',
          source: matchedCampaign ? matchedCampaign.platform : 'direct_whatsapp',
          campaignId: matchedCampaign?.id ?? '',
          campaignName: matchedCampaign?.name || item.campaignHint || 'WhatsApp Web AI Scan',
          visitingCardStatus: item.hasVisitingCard ? 'card_received' : 'pending_card',
          stage: 'new',
          dealValue: Number(item.estimatedBudget) || 0,
          nextFollowUp: getTodayISO(),
          lastMessage: item.lastMessage || item.requirement,
          notes: item.requirement ? `AI Requirement: ${item.requirement}` : '',
        });
        workingLeads.push({
          id: newId,
          ownerId: uid,
          name: item.name || 'WhatsApp Lead',
          firmName: item.firmName || '',
          phone: item.phone,
          city: item.city || '',
          source: matchedCampaign ? matchedCampaign.platform : 'direct_whatsapp',
          campaignId: matchedCampaign?.id ?? '',
          campaignName: matchedCampaign?.name || item.campaignHint || 'WhatsApp Web AI Scan',
          adName: '',
          visitingCardStatus: item.hasVisitingCard ? 'card_received' : 'pending_card',
          stage: 'new',
          dealValue: Number(item.estimatedBudget) || 0,
          nextFollowUp: getTodayISO(),
          lastMessage: item.lastMessage || item.requirement,
          notes: item.requirement ? `AI Requirement: ${item.requirement}` : '',
        });
        added += 1;
      }
      onNotify(
        skippedDuplicates > 0
          ? `Imported ${added} new lead${added === 1 ? '' : 's'} (${skippedDuplicates} duplicate skipped).`
          : `Imported ${added} new lead${added === 1 ? '' : 's'} into CRM.`,
      );
      setFoundLeads([]);
      setSelectedIndices(new Set());
      setWaRawText('');
      setWaImageData(null);
    } catch (err) {
      setWaError(err instanceof Error ? err.message : 'Failed while importing leads.');
    } finally {
      setImportingLeads(false);
    }
  };

  // =========================================================================
  // TAB 3: AI Sales Agent Chat State
  // =========================================================================
  const [chatHistory, setChatHistory] = useState<AgentChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const handleSendChat = async (promptOverride?: string) => {
    const text = (promptOverride ?? chatInput).trim();
    if (!text || chatLoading) return;

    const nextHistory: AgentChatMessage[] = [...chatHistory, { role: 'user', text }];
    setChatHistory(nextHistory);
    setChatInput('');
    setChatLoading(true);
    setChatError(null);
    try {
      const res = await sendAiAgentMessage({
        message: text,
        history: chatHistory,
        leads,
        campaigns,
        invoices,
      });
      setChatHistory([...nextHistory, { role: 'model', text: res.reply }]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'AI Agent could not reply.');
    } finally {
      setChatLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center p-1 bg-slate-100 rounded-lg gap-1">
          <button
            type="button"
            onClick={() => setSubTab('visiting_card')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subTab === 'visiting_card'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5 text-emerald-700" />
            Visiting Card Auto-Capture
            {missingCardLeads.length > 0 && (
              <span className="font-mono-tabular text-amber-700">({missingCardLeads.length})</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubTab('wa_scanner')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subTab === 'wa_scanner'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ScanLine className="w-3.5 h-3.5" />
            WhatsApp Web Lead Finder
          </button>

          <button
            type="button"
            onClick={() => setSubTab('ai_chat')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              subTab === 'ai_chat'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            AI Sales Agent Chat
          </button>
        </div>

        <a
          href="https://web.whatsapp.com"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 transition-colors"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          Open WhatsApp Web
          <ExternalLink className="w-3 h-3 opacity-80" />
        </a>
      </div>

      {/* ================================================================= */}
      {/* SUB-TAB 1: VISITING CARD AUTO-CAPTURE & MISSING-CARD AUTO-REQUEST */}
      {/* ================================================================= */}
      {subTab === 'visiting_card' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT: Visiting Card OCR -> Direct New Lead */}
          <section
            onPaste={handleVisitingCardPaste}
            className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Visiting Card → Auto New Lead
                </h2>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Jab client WhatsApp par Visiting Card bheje, photo upload ya paste (<kbd className="font-mono-tabular">Ctrl+V</kbd>) karein — AI Name, Firm Name, Number, City &amp; GSTIN read karke seedha New Lead save kar dega.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 shrink-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSaveCardLead}
                  onChange={(e) => setAutoSaveCardLead(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                Auto-save Lead
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Fallback WhatsApp Number (optional)
                </label>
                <input
                  type="tel"
                  value={senderPhoneHint}
                  onChange={(e) => setSenderPhoneHint(e.target.value)}
                  placeholder="+91 98250 12345"
                  className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>
              <div className="flex items-end">
                <input
                  ref={cardInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void processVisitingCardFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={scanningCard}
                  onClick={() => cardInputRef.current?.click()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {scanningCard ? 'Scanning Visiting Card...' : 'Upload Visiting Card Photo'}
                </button>
              </div>
            </div>

            {/* Drop / Paste Zone */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) void processVisitingCardFile(file);
              }}
              onClick={() => cardInputRef.current?.click()}
              className="border border-dashed border-slate-300 rounded-xl p-6 text-center bg-slate-50/70 hover:bg-slate-50 transition-colors cursor-pointer space-y-2"
            >
              {cardPreviewUrl ? (
                <img
                  src={cardPreviewUrl}
                  alt="Uploaded visiting card"
                  className="max-h-44 mx-auto rounded-lg border border-slate-200 object-contain"
                />
              ) : (
                <>
                  <ImageIcon className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-xs font-medium text-slate-700">
                    Drop Visiting Card photo here, click to browse, or press Ctrl+V from WhatsApp Web
                  </p>
                  <p className="text-[11px] text-slate-500">Supports PNG, JPG, WEBP</p>
                </>
              )}
            </div>

            {cardError && (
              <div className="p-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
                {cardError}
              </div>
            )}

            {/* Duplicate party / phone blocked notice */}
            {cardDuplicateLead && cardResult && (
              <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg space-y-2.5 text-xs">
                <p className="font-semibold text-amber-900">
                  {cardDuplicateLead.visitingCardStatus === 'card_received'
                    ? `Duplicate Blocked: "${cardDuplicateLead.name}"${cardDuplicateLead.firmName ? ` (${cardDuplicateLead.firmName})` : ''} · ${cardDuplicateLead.phone} ka Visiting Card pehle se CRM mein saved hai.`
                    : `Party "${cardDuplicateLead.name}" (${cardDuplicateLead.phone}) pehle se CRM mein hai.`}
                </p>
                <p className="text-amber-800">
                  {cardDuplicateLead.visitingCardStatus === 'card_received'
                    ? 'Ek hi party/mobile number ki details CRM mein sirf 1 baar save hoti hain — dobara add nahi ki jayegi.'
                    : `Nayi duplicate entry nahi banegi. Kya is existing lead mein Firm Name (${cardResult.firmName || '—'}) aur Visiting Card details update karein?`}
                </p>
                <div className="flex items-center gap-2">
                  {cardDuplicateLead.visitingCardStatus !== 'card_received' && (
                    <button
                      type="button"
                      disabled={savingCardLead}
                      onClick={() => void handleUpdateExistingFromCard()}
                      className="px-3 py-1.5 font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 cursor-pointer"
                    >
                      Update Existing Lead
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectLead(cardDuplicateLead)}
                    className="px-3 py-1.5 font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                  >
                    Open Existing Lead
                  </button>
                </div>
              </div>
            )}

            {/* Extracted Card Result */}
            {cardResult && (
              <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/50">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Extracted Visiting Card Details
                  </h3>
                  {cardSavedLeadId ? (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Saved in CRM
                    </span>
                  ) : (
                    <span className="text-xs font-medium text-amber-700">Review &amp; Save</span>
                  )}
                </div>

                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  <div>
                    <dt className="text-slate-500">Contact Name</dt>
                    <dd className="font-semibold text-slate-900">{cardResult.name || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Firm / Company</dt>
                    <dd className="font-semibold text-slate-900">{cardResult.firmName || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">WhatsApp / Phone</dt>
                    <dd className="font-mono-tabular font-semibold text-slate-900">
                      {cardResult.phone || manualPhoneForCard || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">City</dt>
                    <dd className="text-slate-800">{cardResult.city || '—'}</dd>
                  </div>
                  {cardResult.gstin && (
                    <div>
                      <dt className="text-slate-500">GSTIN</dt>
                      <dd className="font-mono-tabular text-slate-800">{cardResult.gstin}</dd>
                    </div>
                  )}
                  {cardResult.email && (
                    <div>
                      <dt className="text-slate-500">Email</dt>
                      <dd className="text-slate-800 truncate">{cardResult.email}</dd>
                    </div>
                  )}
                  {cardResult.address && (
                    <div className="col-span-2">
                      <dt className="text-slate-500">Address</dt>
                      <dd className="text-slate-800">{cardResult.address}</dd>
                    </div>
                  )}
                </dl>

                {!cardSavedLeadId && !cardDuplicateLead && (
                  <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center gap-2">
                    <input
                      type="tel"
                      value={manualPhoneForCard}
                      onChange={(e) => setManualPhoneForCard(e.target.value)}
                      placeholder="Confirm phone number"
                      className="flex-1 min-w-[160px] px-3 py-1.5 text-xs font-mono-tabular bg-white border border-slate-300 rounded-lg"
                    />
                    <button
                      type="button"
                      disabled={savingCardLead}
                      onClick={() => void saveExtractedCardAsLead(cardResult, manualPhoneForCard)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      {savingCardLead ? 'Saving...' : 'Save as New Lead'}
                    </button>
                  </div>
                )}

                {cardResult.welcomeReply && (cardResult.phone || manualPhoneForCard) && (
                  <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                    <p className="text-[11px] text-slate-600 line-clamp-2 flex-1">
                      “{cardResult.welcomeReply}”
                    </p>
                    <button
                      type="button"
                      disabled={sendingWaKey !== null}
                      onClick={() =>
                        void handleDirectAiWhatsAppSend(
                          'card_welcome',
                          cardResult.phone || manualPhoneForCard,
                          cardResult.welcomeReply,
                          cardResult.name || cardResult.firmName,
                        )
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-60 shrink-0 cursor-pointer"
                    >
                      {sendingWaKey === 'card_welcome' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : sentWaKey === 'card_welcome' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <MessageCircle className="w-3.5 h-3.5" />
                      )}
                      {sendingWaKey === 'card_welcome'
                        ? 'Sending...'
                        : sentWaKey === 'card_welcome'
                          ? 'Sent!'
                          : 'Thank on WA'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* RIGHT: Missing Visiting Card Auto-Request Queue + Webhook */}
          <section className="lg:col-span-6 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Missing Visiting Card Queue ({missingCardLeads.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Jin WhatsApp leads ne abhi tak Visiting Card send nahi kiya hai, unhe 1-click me Visiting Card request bhejein.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Auto-Request Message Template (supports {'{name}'})
                </label>
                <textarea
                  rows={2}
                  value={cardRequestTemplate}
                  onChange={(e) => setCardRequestTemplate(e.target.value)}
                  className="w-full px-3 py-2 text-xs text-slate-800 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>

              {missingCardLeads.length === 0 ? (
                <div className="p-6 text-center bg-slate-50 rounded-lg border border-slate-200">
                  <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto" />
                  <p className="text-xs font-medium text-slate-700 mt-2">
                    All active leads already have their Visiting Card saved!
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
                  {missingCardLeads.map((lead) => {
                    const statusKey = lead.visitingCardStatus ?? 'pending_card';
                    const statusMeta = VISITING_CARD_LABELS[statusKey];
                    const msg = interpolateTemplate(cardRequestTemplate, lead);

                    return (
                      <li
                        key={lead.id}
                        className="py-3 flex items-center justify-between gap-3"
                      >
                        <div
                          onClick={() => onSelectLead(lead)}
                          className="min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-semibold text-slate-900 truncate">
                              {lead.name}
                            </p>
                            <span className={`text-[11px] font-semibold shrink-0 ${statusMeta.textColor}`}>
                              {statusMeta.label}
                            </span>
                          </div>
                          <p className="text-xs font-mono-tabular text-slate-500 truncate">
                            {lead.phone}
                            {lead.city ? ` · ${lead.city}` : ''}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={sendingWaKey !== null}
                          onClick={() => void handleRequestCardOnWhatsApp(lead, msg)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-60 shrink-0 cursor-pointer"
                        >
                          {sendingWaKey === `req_${lead.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : sentWaKey === `req_${lead.id}` ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <MessageCircle className="w-3.5 h-3.5" />
                          )}
                          {sendingWaKey === `req_${lead.id}`
                            ? 'Sending...'
                            : sentWaKey === `req_${lead.id}`
                              ? 'Sent!'
                              : statusKey === 'card_requested'
                                ? 'Remind Card'
                                : 'Request Card'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Meta WhatsApp Cloud API Unattended Webhook Box */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2">
                <Webhook className="w-4 h-4 text-slate-700" />
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  24×7 Automatic WhatsApp Reply Webhook (Meta Cloud API)
                </h3>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Agar aap chahte hain ki bina click kiye har incoming WhatsApp text message par system khud Visiting Card maang le, toh Meta WhatsApp Cloud API secrets (<code className="font-mono-tabular">WHATSAPP_ACCESS_TOKEN</code>, <code className="font-mono-tabular">WHATSAPP_PHONE_NUMBER_ID</code>, <code className="font-mono-tabular">WHATSAPP_VERIFY_TOKEN</code>) Settings → Secrets me add karein aur niche diya Webhook URL Meta Developer Console me paste karein:
              </p>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 flex items-center justify-between gap-2">
                <code className="text-xs font-mono-tabular text-slate-700 truncate">
                  {webhookUrl}
                </code>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(webhookUrl);
                    setCopiedWebhook(true);
                    onNotify('WhatsApp Webhook URL copied.');
                    setTimeout(() => setCopiedWebhook(false), 1800);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 shrink-0 cursor-pointer"
                >
                  {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedWebhook ? 'Copied' : 'Copy URL'}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 2: WHATSAPP WEB AUTO-LEAD FINDER                          */}
      {/* ================================================================= */}
      {subTab === 'wa_scanner' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Auto-Find Leads from WhatsApp Web Chats or Screenshots
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Paste copied WhatsApp Web messages, upload a chat .txt export, or drop a WhatsApp Web screenshot. AI automatically detects customer leads, Firm Name, and flags missing Visiting Cards.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePasteClipboard()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Paste Clipboard
                </button>
                <input
                  ref={waFileInputRef}
                  type="file"
                  accept=".txt,image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleWaFileUpload(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => waFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload .txt / Screenshot
                </button>
              </div>
            </div>

            <textarea
              rows={6}
              value={waRawText}
              onChange={(e) => setWaRawText(e.target.value)}
              placeholder={`Paste WhatsApp Web chat messages here...\nExample:\n[11:10 AM] +91 98250 77889: Hi saw your Facebook ad for wholesale boxes, Surat delivery rate kya hai?\n[11:14 AM] Rameshbhai: Need 200 pcs quote for Mehta Traders, Vadodara.`}
              className="w-full px-3.5 py-2.5 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
            />

            {waImageData && (
              <div className="flex items-center justify-between text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                <span className="text-slate-700 truncate">
                  Attached screenshot: <strong>{waImageData.name}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setWaImageData(null)}
                  className="text-rose-700 hover:underline cursor-pointer"
                >
                  Remove
                </button>
              </div>
            )}

            {waError && (
              <div className="p-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
                {waError}
              </div>
            )}

            <div className="flex items-center justify-end">
              <button
                type="button"
                disabled={scanningWa}
                onClick={() => void handleScanWhatsApp()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                {scanningWa ? 'AI Scanning WhatsApp...' : 'Auto-Find Leads with AI'}
              </button>
            </div>
          </div>

          {/* Scan Results */}
          {waSummary && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-semibold text-slate-900">
                    Detected Leads ({foundLeads.length})
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">{waSummary}</p>
                </div>
                {foundLeads.length > 0 && (
                  <button
                    type="button"
                    disabled={importingLeads || selectedIndices.size === 0}
                    onClick={() => void handleImportFoundLeads()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    {importingLeads
                      ? 'Saving to CRM...'
                      : `Save ${selectedIndices.size} Selected to CRM`}
                  </button>
                )}
              </div>

              {foundLeads.length > 0 && (
                <div className="divide-y divide-slate-100">
                  {foundLeads.map((item, idx) => {
                    const existingDup = findDuplicateLead(leads, {
                      phone: item.phone,
                      name: item.name,
                      firmName: item.firmName,
                    });
                    const checked = !existingDup && selectedIndices.has(idx);
                    return (
                      <div key={idx} className="py-3.5 flex items-start gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={Boolean(existingDup)}
                          onChange={(e) => {
                            const next = new Set(selectedIndices);
                            if (e.target.checked) next.add(idx);
                            else next.delete(idx);
                            setSelectedIndices(next);
                          }}
                          className="mt-1 rounded border-slate-300 text-emerald-700 disabled:opacity-40"
                        />
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-sm font-semibold text-slate-900">
                                {item.name}
                              </span>
                              {item.firmName && (
                                <span className="text-xs text-slate-600 inline-flex items-center gap-1">
                                  <Building2 className="w-3 h-3 text-slate-400" />
                                  {item.firmName}
                                </span>
                              )}
                              <span className="text-xs font-mono-tabular text-slate-500">
                                {item.phone || 'No phone found'}
                              </span>
                            </div>
                            <span
                              className={`text-xs font-semibold ${
                                existingDup
                                  ? 'text-slate-500'
                                  : item.hasVisitingCard
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {existingDup
                                ? 'Already in CRM (Duplicate Skipped)'
                                : item.hasVisitingCard
                                  ? 'Visiting Card Info Found'
                                  : 'No Visiting Card — Auto-Request Ready'}
                            </span>
                          </div>

                          <p className="text-xs text-slate-700">{item.requirement || item.lastMessage}</p>

                          {item.suggestedReply && item.phone && (
                            <div className="pt-1 flex items-center justify-between gap-2">
                              <p className="text-[11px] text-slate-500 italic truncate flex-1">
                                Reply: “{item.suggestedReply}”
                              </p>
                              <button
                                type="button"
                                disabled={sendingWaKey !== null}
                                onClick={() =>
                                  void handleDirectAiWhatsAppSend(
                                    `scan_${idx}`,
                                    item.phone,
                                    item.suggestedReply,
                                    item.name,
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-60 shrink-0 cursor-pointer"
                              >
                                {sendingWaKey === `scan_${idx}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : sentWaKey === `scan_${idx}` ? (
                                  <Check className="w-3 h-3" />
                                ) : (
                                  <MessageCircle className="w-3 h-3" />
                                )}
                                {sendingWaKey === `scan_${idx}`
                                  ? 'Sending...'
                                  : sentWaKey === `scan_${idx}`
                                    ? 'Sent!'
                                    : item.hasVisitingCard
                                      ? 'Send WA'
                                      : 'Ask Visiting Card'}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* SUB-TAB 3: CONVERSATIONAL AI SALES AGENT CHAT                     */}
      {/* ================================================================= */}
      {subTab === 'ai_chat' && (
        <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-[580px] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                AdFlow AI Sales Agent
              </h2>
              <p className="text-xs text-slate-500">
                Ask in Hindi, Hinglish, or English — connected live to your {leads.length} leads, {campaigns.length} campaigns, and {invoices.length} invoices.
              </p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {chatHistory.length === 0 ? (
              <div className="space-y-4 py-6 max-w-lg mx-auto text-center">
                <Bot className="w-8 h-8 text-emerald-700 mx-auto" />
                <p className="text-sm font-medium text-slate-800">
                  Try asking your CRM Sales Agent:
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {[
                    'Kin leads ne abhi tak visiting card nahi bheja? Unke liye Hinglish message banao.',
                    'Aaj ke overdue follow-ups ki priority list aur WhatsApp replies do.',
                    'Meri kaunsi Facebook Ad campaign sabse best ROI de rahi hai?',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void handleSendChat(prompt)}
                      className="text-left text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 hover:border-emerald-400 hover:bg-emerald-50/40 transition-colors cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              chatHistory.map((msg, i) => (
                <div
                  key={i}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[82%] rounded-xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-slate-100 text-slate-900'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              ))
            )}
            {chatLoading && (
              <p className="text-xs text-slate-500">AI Agent is analyzing your CRM...</p>
            )}
            {chatError && (
              <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {chatError}
              </p>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendChat();
            }}
            className="p-4 border-t border-slate-200 flex items-center gap-2"
          >
            <input
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask anything about your leads, visiting cards, ads, or invoices..."
              className="flex-1 px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
            />
            <button
              type="submit"
              disabled={chatLoading || !chatInput.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
