/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bot,
  CalendarClock,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Inbox,
  LogOut,
  Megaphone,
  Menu,
  Plus,
  QrCode,
  Receipt,
  Settings,
  X,
} from 'lucide-react';
import { auth, signOutUser } from './firebase';
import {
  addLeadActivity,
  createLead,
  seedSampleWorkspace,
  subscribeCampaigns,
  subscribeInvoices,
  subscribeLeadForms,
  subscribeLeads,
  subscribeTemplates,
  subscribeWorkspaceSettings,
  updateLeadDetails,
} from './services/crmService';
import {
  ackWhatsAppCapturedLeads,
  fetchWhatsAppStatus,
  sendDirectWhatsAppMsg,
  syncKnownLeadsToWhatsAppBridge,
  type SendWhatsAppRequest,
  type WhatsAppBridgeStatus,
} from './services/whatsappBridgeService';
import { syncAiProviderPreference } from './services/aiService';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  type Campaign,
  type Invoice,
  type Lead,
  type LeadForm,
  type ReplyTemplate,
  type WorkspaceSettings,
} from './types/crm';
import { cleanPhoneForWhatsApp, getFollowUpStatus, getTodayISO } from './utils/whatsapp';
import { findDuplicateLead, mergeUniqueNotes } from './utils/leadDedupe';
import { AuthGate } from './components/AuthGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LeadsView } from './components/LeadsView';
import { PipelineView } from './components/PipelineView';
import { WhatsAppQrView } from './components/WhatsAppQrView';
import { AiAgentView } from './components/AiAgentView';
import { AdFormsView } from './components/AdFormsView';
import { InvoicesView } from './components/InvoicesView';
import { FollowUpsView } from './components/FollowUpsView';
import { CampaignsView } from './components/CampaignsView';
import { TemplatesView } from './components/TemplatesView';
import { SettingsView } from './components/SettingsView';
import { PublicLeadFormPage } from './components/PublicLeadFormPage';
import { QuickAddLeadModal } from './components/QuickAddLeadModal';
import { LeadDetailDrawer } from './components/LeadDetailDrawer';

type NavTab =
  | 'leads'
  | 'pipeline'
  | 'whatsapp_qr'
  | 'ai'
  | 'forms'
  | 'invoices'
  | 'followups'
  | 'campaigns'
  | 'templates'
  | 'settings';

const NAV_ITEMS: { id: NavTab; label: string; breadcrumb: string; icon: typeof Inbox }[] = [
  { id: 'leads', label: 'Leads Inbox', breadcrumb: 'Leads Inbox', icon: Inbox },
  { id: 'pipeline', label: 'Pipeline', breadcrumb: 'Sales Pipeline', icon: GitBranch },
  { id: 'whatsapp_qr', label: 'WhatsApp Web QR', breadcrumb: 'WhatsApp Web QR Connect & Auto-Reply', icon: QrCode },
  { id: 'ai', label: 'AI & Visiting Cards', breadcrumb: 'AI Agent, Visiting Cards & WA Web', icon: Bot },
  { id: 'forms', label: 'FB Ad Forms', breadcrumb: 'Facebook / Meta Ad Lead Forms', icon: FileSpreadsheet },
  { id: 'invoices', label: 'Invoices', breadcrumb: 'GST Invoices & Quotations', icon: Receipt },
  { id: 'followups', label: 'Follow-ups', breadcrumb: 'Daily Follow-ups', icon: CalendarClock },
  { id: 'campaigns', label: 'FB Campaigns', breadcrumb: 'Facebook Campaigns & Links', icon: Megaphone },
  { id: 'templates', label: 'WA Templates', breadcrumb: 'WhatsApp Reply Templates', icon: FileText },
  { id: 'settings', label: 'Settings', breadcrumb: 'CRM Branding, Invoice Design & Settings', icon: Settings },
];

function getPublicFormIdFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const queryFormId = params.get('form');
  if (queryFormId && /^[a-zA-Z0-9_-]{3,128}$/.test(queryFormId)) {
    return queryFormId;
  }
  const pathMatch = window.location.pathname.match(/^\/f\/([a-zA-Z0-9_-]{3,128})\/?$/);
  return pathMatch ? pathMatch[1] : null;
}

const BRANDING_CACHE_KEY = 'adflow_crm_branding_v1';
const DEFAULT_FAVICON_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23047857'/%3E%3Cpath d='M32 14c-9.94 0-18 7.64-18 17.07 0 3.24.96 6.27 2.63 8.85L14 50l10.6-2.78A18.7 18.7 0 0 0 32 48.14c9.94 0 18-7.64 18-17.07S41.94 14 32 14zm-6 12.5h12a2 2 0 1 1 0 4H26a2 2 0 1 1 0-4zm0 8h8a2 2 0 1 1 0 4h-8a2 2 0 1 1 0-4z' fill='%23ffffff'/%3E%3C/svg%3E";

function isSafeLogoDataUrl(url: string): boolean {
  const trimmed = url.trim();
  return (
    trimmed.startsWith('data:image/png;base64,') ||
    trimmed.startsWith('data:image/jpeg;base64,') ||
    trimmed.startsWith('data:image/webp;base64,')
  );
}

function setDocumentFaviconHref(href: string, type: string): void {
  if (typeof document === 'undefined') return;
  const head = document.head;
  if (!head) return;

  // Replace icon links cleanly so Chrome refreshes the tab icon immediately
  const existingIcons = head.querySelectorAll(
    'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]',
  );
  existingIcons.forEach((node) => node.remove());

  const iconLink = document.createElement('link');
  iconLink.id = 'app-favicon';
  iconLink.rel = 'icon';
  iconLink.type = type;
  iconLink.href = href;
  head.appendChild(iconLink);

  const shortcutLink = document.createElement('link');
  shortcutLink.rel = 'shortcut icon';
  shortcutLink.type = type;
  shortcutLink.href = href;
  head.appendChild(shortcutLink);

  const appleLink = document.createElement('link');
  appleLink.rel = 'apple-touch-icon';
  appleLink.href = href;
  head.appendChild(appleLink);
}

function applyBrowserTabBranding(crmName: string, crmLogoDataUrl: string): void {
  if (typeof document === 'undefined') return;
  const safeName = (crmName || '').trim() || 'AdFlow WA CRM';
  document.title = safeName;

  if (!crmLogoDataUrl || !isSafeLogoDataUrl(crmLogoDataUrl)) {
    setDocumentFaviconHref(DEFAULT_FAVICON_DATA_URI, 'image/svg+xml');
    return;
  }

  // Render uploaded logo centered inside a crisp 64x64 square PNG so Chrome never stretches wide logos
  const img = new Image();
  img.onload = () => {
    try {
      const size = 64;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setDocumentFaviconHref(crmLogoDataUrl, 'image/png');
        return;
      }
      ctx.clearRect(0, 0, size, size);
      const pad = 4;
      const maxDim = size - pad * 2;
      const scale = Math.min(maxDim / img.width, maxDim / img.height);
      const drawW = Math.max(1, Math.round(img.width * scale));
      const drawH = Math.max(1, Math.round(img.height * scale));
      const offsetX = Math.round((size - drawW) / 2);
      const offsetY = Math.round((size - drawH) / 2);
      ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
      const squarePng = canvas.toDataURL('image/png');
      setDocumentFaviconHref(squarePng, 'image/png');
    } catch {
      setDocumentFaviconHref(crmLogoDataUrl, 'image/png');
    }
  };
  img.onerror = () => {
    setDocumentFaviconHref(DEFAULT_FAVICON_DATA_URI, 'image/svg+xml');
  };
  img.src = crmLogoDataUrl;
}

function CrmWorkspace({ user }: { user: User }) {
  const [activeTab, setActiveTab] = useState<NavTab>('leads');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [leads, setLeads] = useState<Lead[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [templates, setTemplates] = useState<ReplyTemplate[]>([]);
  const [forms, setForms] = useState<LeadForm[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [settings, setSettings] = useState<WorkspaceSettings>(() => ({
    ownerId: user.uid,
    ...DEFAULT_WORKSPACE_SETTINGS,
  }));
  const [loadingData, setLoadingData] = useState(true);
  const [seeding, setSeeding] = useState(false);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [invoicePrefillLead, setInvoicePrefillLead] = useState<Lead | null>(null);
  const [waStatus, setWaStatus] = useState<WhatsAppBridgeStatus | null>(null);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    variant?: 'default' | 'card_saved';
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);

  const leadsRef = useRef<Lead[]>([]);
  leadsRef.current = leads;
  const syncingWaLeadsRef = useRef(false);
  const lastKnownLeadsSyncKeyRef = useRef('');

  const uid = user.uid;

  // Keep WhatsApp server bridge updated with all existing CRM leads so duplicate visiting cards are NEVER re-detected
  useEffect(() => {
    if (loadingData) return;
    const payload = leads.map((l) => ({
      phone: l.phone,
      name: l.name,
      firmName: l.firmName ?? '',
      hasCard: l.visitingCardStatus === 'card_received',
      notes: l.notes ?? '',
    }));
    const syncKey = JSON.stringify(payload);
    if (syncKey === lastKnownLeadsSyncKeyRef.current) return;
    lastKnownLeadsSyncKeyRef.current = syncKey;
    void syncKnownLeadsToWhatsAppBridge(payload).catch(() => {
      lastKnownLeadsSyncKeyRef.current = '';
    });
  }, [leads, loadingData]);

  useEffect(() => {
    const safeName = settings.crmName || 'AdFlow WA CRM';
    const safeLogo = settings.crmLogoDataUrl || '';
    applyBrowserTabBranding(safeName, safeLogo);
    try {
      window.localStorage.setItem(
        BRANDING_CACHE_KEY,
        JSON.stringify({ name: safeName, logo: safeLogo }),
      );
    } catch {
      // ignore storage quota errors
    }
  }, [settings.crmName, settings.crmLogoDataUrl]);

  useEffect(() => {
    const provider = settings.aiProvider || 'auto';
    void syncAiProviderPreference(provider).catch(() => {
      // ignore transient sync error
    });
  }, [settings.aiProvider]);

  useEffect(() => {
    setLoadingData(true);
    let leadsLoaded = false;

    const unsubLeads = subscribeLeads(uid, (items) => {
      setLeads(items);
      if (!leadsLoaded) {
        leadsLoaded = true;
        setLoadingData(false);
      }
    });
    const unsubCampaigns = subscribeCampaigns(uid, setCampaigns);
    const unsubTemplates = subscribeTemplates(uid, setTemplates);
    const unsubForms = subscribeLeadForms(uid, setForms);
    const unsubInvoices = subscribeInvoices(uid, setInvoices);
    const unsubSettings = subscribeWorkspaceSettings(uid, setSettings);

    return () => {
      unsubLeads();
      unsubCampaigns();
      unsubTemplates();
      unsubForms();
      unsubInvoices();
      unsubSettings();
    };
  }, [uid]);

  const selectedLead = useMemo(
    () => (selectedLeadId ? leads.find((l) => l.id === selectedLeadId) ?? null : null),
    [leads, selectedLeadId],
  );

  const dueFollowUpCount = useMemo(
    () =>
      leads.filter((l) => {
        if (l.stage === 'won' || l.stage === 'lost') return false;
        const urgency = getFollowUpStatus(l.nextFollowUp);
        return urgency === 'overdue' || urgency === 'today';
      }).length,
    [leads],
  );

  const newLeadCount = useMemo(
    () => leads.filter((l) => l.stage === 'new').length,
    [leads],
  );

  const missingCardCount = useMemo(
    () =>
      leads.filter(
        (l) =>
          l.stage !== 'won' &&
          l.stage !== 'lost' &&
          l.visitingCardStatus !== 'card_received',
      ).length,
    [leads],
  );

  const notify = useCallback(
    (
      message: string,
      options?: {
        label?: string;
        onClick?: () => void;
        variant?: 'default' | 'card_saved';
      },
    ) => {
      setToast({
        id: Date.now() + Math.random(),
        message,
        variant: options?.variant ?? 'default',
        actionLabel: options?.label,
        onAction: options?.onClick,
      });
    },
    [],
  );

  const refreshWaStatus = useCallback(async () => {
    try {
      const status = await fetchWhatsAppStatus();
      setWaStatus(status);

      if (status.pendingCapturedLeads.length > 0 && !syncingWaLeadsRef.current) {
        syncingWaLeadsRef.current = true;
        const ackIds: string[] = [];
        // Working list updated inside loop so even 2 identical cards in the SAME batch are never saved twice
        const workingLeads: Lead[] = [...leadsRef.current];
        let savedCardsCount = 0;
        let savedVisitingCardCount = 0;
        let lastSavedSummary = '';
        let lastSavedLeadId: string | null = null;
        try {
          for (const item of status.pendingCapturedLeads) {
            try {
              const firstPhonePart = String(item.phone || '').split(/[/,;\n|]+/)[0] ?? '';
              const safePhone = firstPhonePart
                .replace(/[^0-9+\-\s]/g, ' ')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 24);
              const targetDigits = cleanPhoneForWhatsApp(safePhone);
              if (targetDigits.length < 6) {
                ackIds.push(item.eventId);
                continue;
              }

              const duplicateMatch = findDuplicateLead(workingLeads, {
                phone: safePhone,
                altPhone: item.altPhone,
                name: item.name,
                firmName: item.firmName,
              });
              const existing = duplicateMatch?.lead;

              const cardNotesParts: string[] = [];
              if (item.kind === 'visiting_card') {
                cardNotesParts.push('Auto-captured from WhatsApp Visiting Card');
                if (item.cardSentDate) cardNotesParts.push(`Card Date: ${item.cardSentDate}`);
                if (item.altPhone) cardNotesParts.push(`Alt Phone: ${item.altPhone}`);
                if (item.businessType) cardNotesParts.push(`Business: ${item.businessType}`);
                if (item.gstin) cardNotesParts.push(`GSTIN: ${item.gstin}`);
                if (item.email) cardNotesParts.push(`Email: ${item.email}`);
                if (item.address) cardNotesParts.push(`Address: ${item.address}`);
              }
              const extraNotes = cardNotesParts.join(' | ');

              if (existing) {
                // STRICT SINGLE-ENTRY RULE: If this party/number already has its Visiting Card saved in CRM, NEVER add or overwrite again!
                if (existing.visitingCardStatus === 'card_received') {
                  ackIds.push(item.eventId);
                  continue;
                }

                // If it was previously only a text inquiry (no visiting card yet), upgrade that SINGLE existing lead in-place once
                if (item.kind === 'visiting_card') {
                  const updatedNotes = mergeUniqueNotes(existing.notes, extraNotes);
                  await updateLeadDetails(existing.id, {
                    name: item.name || existing.name,
                    firmName: item.firmName || existing.firmName,
                    phone: existing.phone,
                    city: item.city || existing.city,
                    source: existing.source,
                    campaignId: existing.campaignId,
                    campaignName: existing.campaignName,
                    adName: existing.adName,
                    visitingCardStatus: 'card_received',
                    stage: existing.stage,
                    dealValue: existing.dealValue,
                    nextFollowUp: existing.nextFollowUp,
                    lastMessage: item.lastMessage || existing.lastMessage,
                    notes: updatedNotes,
                  });
                  // Mark as card_received in workingLeads so any 2nd card in this batch is skipped
                  const idx = workingLeads.findIndex((l) => l.id === existing.id);
                  if (idx >= 0) {
                    workingLeads[idx] = {
                      ...workingLeads[idx],
                      name: item.name || existing.name,
                      firmName: item.firmName || existing.firmName,
                      visitingCardStatus: 'card_received',
                      notes: updatedNotes,
                    };
                  }
                  savedCardsCount += 1;
                  savedVisitingCardCount += 1;
                  lastSavedLeadId = existing.id;
                  lastSavedSummary = `Visiting Card auto-saved into lead: ${
                    item.name || existing.name
                  }${item.firmName ? ` (${item.firmName})` : ''}`;
                }
              } else {
                const newId = await createLead(uid, {
                  name: item.name || item.firmName || 'WhatsApp Client',
                  firmName: item.firmName || '',
                  phone: safePhone,
                  city: item.city || '',
                  source: 'direct_whatsapp',
                  campaignName:
                    item.kind === 'visiting_card'
                      ? 'WhatsApp Visiting Card Auto-Capture'
                      : 'WhatsApp Web Live Inquiry',
                  visitingCardStatus: item.visitingCardStatus,
                  stage: 'new',
                  dealValue: 0,
                  nextFollowUp: getTodayISO(),
                  lastMessage: item.lastMessage,
                  notes: extraNotes,
                });
                workingLeads.push({
                  id: newId,
                  ownerId: uid,
                  name: item.name || item.firmName || 'WhatsApp Client',
                  firmName: item.firmName || '',
                  phone: safePhone,
                  city: item.city || '',
                  source: 'direct_whatsapp',
                  campaignId: '',
                  campaignName:
                    item.kind === 'visiting_card'
                      ? 'WhatsApp Visiting Card Auto-Capture'
                      : 'WhatsApp Web Live Inquiry',
                  adName: '',
                  visitingCardStatus: item.visitingCardStatus,
                  stage: 'new',
                  dealValue: 0,
                  nextFollowUp: getTodayISO(),
                  lastMessage: item.lastMessage,
                  notes: extraNotes,
                });
                savedCardsCount += 1;
                if (item.kind === 'visiting_card') {
                  savedVisitingCardCount += 1;
                  lastSavedLeadId = newId;
                }
                lastSavedSummary =
                  item.kind === 'visiting_card'
                    ? `Visiting Card auto-saved: ${item.name || item.firmName}${
                        item.firmName ? ` (${item.firmName})` : ''
                      }`
                    : `New WhatsApp Lead saved & Visiting Card requested: ${item.name}`;
              }
              ackIds.push(item.eventId);
            } catch (itemErr) {
              console.warn('Skipped malformed captured WhatsApp lead:', item.name, itemErr);
              ackIds.push(item.eventId);
            }
          }

          if (ackIds.length > 0) {
            await ackWhatsAppCapturedLeads(ackIds);
          }
          if (savedVisitingCardCount > 1) {
            notify(
              `${savedVisitingCardCount} WhatsApp Visiting Cards auto-saved into CRM!`,
              {
                variant: 'card_saved',
                label: 'View Leads',
                onClick: () => {
                  setActiveTab('leads');
                  setToast(null);
                },
              },
            );
          } else if (savedVisitingCardCount === 1 && lastSavedSummary) {
            const targetLeadId = lastSavedLeadId;
            notify(lastSavedSummary, {
              variant: 'card_saved',
              label: targetLeadId ? 'View Lead' : undefined,
              onClick: targetLeadId
                ? () => {
                    setActiveTab('leads');
                    setSelectedLeadId(targetLeadId);
                    setToast(null);
                  }
                : undefined,
            });
          } else if (savedCardsCount > 0 && lastSavedSummary) {
            notify(lastSavedSummary);
          }
        } finally {
          syncingWaLeadsRef.current = false;
        }
      }
    } catch {
      // ignore transient poll failures
    }
  }, [uid, notify]);

  // Background poll every 5s so Visiting Cards received on WhatsApp auto-save on any tab
  useEffect(() => {
    void refreshWaStatus();
    const timer = setInterval(() => {
      void refreshWaStatus();
    }, 5000);
    return () => clearInterval(timer);
  }, [refreshWaStatus]);

  const handleDirectWhatsAppSend = useCallback(
    async (req: SendWhatsAppRequest): Promise<boolean> => {
      const cleanPhone = req.phone.trim();
      const cleanMsg = req.message.trim();
      if (!cleanPhone || !cleanMsg) {
        notify('Valid WhatsApp number aur message zaroori hai.');
        return false;
      }

      try {
        const res = await sendDirectWhatsAppMsg(cleanPhone, cleanMsg, req.recipientName);
        if (req.leadId) {
          const label =
            req.activityLabel ||
            `Sent on WhatsApp from ${res.fromNumber}: "${cleanMsg.slice(0, 140)}"`;
          await addLeadActivity(uid, req.leadId, 'whatsapp', label);
        }
        notify(
          `WhatsApp message sent to ${req.recipientName || res.toPhone} (from ${res.fromNumber})`,
        );
        void refreshWaStatus();
        return true;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Unable to send WhatsApp message.';
        const notConnected = /not connected|scan the qr/i.test(errMsg);
        if (notConnected) {
          notify('WhatsApp Web connected nahi hai — pehle QR scan karke connect karein.', {
            label: 'Connect WhatsApp QR',
            onClick: () => {
              setSelectedLeadId(null);
              setActiveTab('whatsapp_qr');
              setToast(null);
            },
          });
        } else {
          notify(errMsg);
        }
        return false;
      }
    },
    [uid, notify, refreshWaStatus],
  );

  useEffect(() => {
    if (!toast) return;
    const duration =
      toast.variant === 'card_saved' ? 5200 : toast.actionLabel ? 6000 : 3400;
    const timer = setTimeout(() => setToast(null), duration);
    return () => clearTimeout(timer);
  }, [toast]);

  const handleSeedSample = async () => {
    if (seeding || leads.length > 0) return;
    setSeeding(true);
    try {
      await seedSampleWorkspace(uid);
      notify('Sample campaigns, leads, Meta Ad form, GST invoice, and templates loaded.');
    } finally {
      setSeeding(false);
    }
  };

  const handleCreateInvoiceForLead = (lead: Lead) => {
    setSelectedLeadId(null);
    setInvoicePrefillLead(lead);
    setActiveTab('invoices');
  };

  const currentNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full">
      <div className="px-4 h-16 flex items-center justify-between gap-2 border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {settings.crmLogoDataUrl && (
            <img
              src={settings.crmLogoDataUrl}
              alt={settings.crmName}
              className="h-8 w-8 rounded-md object-contain shrink-0"
            />
          )}
          <div className="min-w-0">
            <span className="block font-display text-sm sm:text-base font-bold tracking-tight text-slate-900 truncate">
              {settings.crmName || 'AdFlow WA CRM'}
            </span>
            {settings.crmTagline && (
              <span className="block text-[10px] text-slate-500 truncate">
                {settings.crmTagline}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer shrink-0"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main workspace navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const count =
            item.id === 'leads'
              ? newLeadCount
              : item.id === 'followups'
                ? dueFollowUpCount
                : item.id === 'ai'
                  ? missingCardCount
                  : 0;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-emerald-50 text-emerald-900'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
              }`}
            >
              <span className="inline-flex items-center gap-2.5 truncate">
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-emerald-700' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'whatsapp_qr' && waStatus?.status === 'connected' ? (
                <span className="text-[11px] font-semibold text-emerald-700">Live</span>
              ) : count > 0 ? (
                <span
                  className={`text-xs font-mono-tabular font-semibold ${
                    item.id === 'followups' || item.id === 'ai'
                      ? 'text-amber-700'
                      : 'text-blue-700'
                  }`}
                >
                  {count}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-200 shrink-0 space-y-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 truncate">
            {user.displayName || 'Workspace Owner'}
          </p>
          <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
        </div>
        <button
          type="button"
          onClick={() => void signOutUser()}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] bg-white h-full border-r border-slate-200 z-10">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500 hidden sm:inline whitespace-nowrap">
                {settings.crmName || 'AdFlow WA CRM'}
              </span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-slate-900 truncate">
                {currentNav.breadcrumb}
              </h1>
            </nav>
          </div>

          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Lead
          </button>
        </header>

        <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-6">
          {activeTab === 'leads' && (
            <LeadsView
              uid={uid}
              leads={leads}
              campaigns={campaigns}
              invoices={invoices}
              templates={templates}
              visitingCardRequestMsg={settings.visitingCardRequestMsg}
              loading={loadingData}
              seeding={seeding}
              onSelectLead={(lead) => setSelectedLeadId(lead.id)}
              onOpenAddLead={() => setAddModalOpen(true)}
              onSeedSample={() => void handleSeedSample()}
              onSendWhatsApp={handleDirectWhatsAppSend}
              onNotify={notify}
            />
          )}

          {activeTab === 'pipeline' && (
            <PipelineView
              uid={uid}
              leads={leads}
              campaigns={campaigns}
              templates={templates}
              visitingCardRequestMsg={settings.visitingCardRequestMsg}
              onSelectLead={(lead) => setSelectedLeadId(lead.id)}
              onCreateInvoiceForLead={handleCreateInvoiceForLead}
              onSendWhatsApp={handleDirectWhatsAppSend}
              onNotify={notify}
            />
          )}

          {activeTab === 'whatsapp_qr' && (
            <WhatsAppQrView
              waStatus={waStatus}
              leads={leads}
              onRefreshStatus={refreshWaStatus}
              onStatusUpdated={setWaStatus}
              onSelectLead={(lead) => setSelectedLeadId(lead.id)}
              onNotify={notify}
            />
          )}

          {activeTab === 'ai' && (
            <AiAgentView
              uid={uid}
              leads={leads}
              campaigns={campaigns}
              invoices={invoices}
              defaultVisitingCardRequestMsg={settings.visitingCardRequestMsg}
              onSelectLead={(lead) => setSelectedLeadId(lead.id)}
              onSendWhatsApp={handleDirectWhatsAppSend}
              onNotify={notify}
            />
          )}

          {activeTab === 'forms' && (
            <AdFormsView
              uid={uid}
              forms={forms}
              campaigns={campaigns}
              leads={leads}
              settings={settings}
              onNotify={notify}
            />
          )}

          {activeTab === 'invoices' && (
            <InvoicesView
              uid={uid}
              invoices={invoices}
              leads={leads}
              settings={settings}
              prefillLead={invoicePrefillLead}
              onClearPrefillLead={() => setInvoicePrefillLead(null)}
              onOpenInvoiceSettings={() => setActiveTab('settings')}
              onSendWhatsApp={handleDirectWhatsAppSend}
              onNotify={notify}
            />
          )}

          {activeTab === 'followups' && (
            <FollowUpsView
              uid={uid}
              leads={leads}
              templates={templates}
              onSelectLead={(lead) => setSelectedLeadId(lead.id)}
              onSendWhatsApp={handleDirectWhatsAppSend}
              onNotify={notify}
            />
          )}

          {activeTab === 'campaigns' && (
            <CampaignsView
              uid={uid}
              campaigns={campaigns}
              leads={leads}
              onNotify={notify}
            />
          )}

          {activeTab === 'templates' && (
            <TemplatesView
              uid={uid}
              templates={templates}
              onNotify={notify}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              uid={uid}
              settings={settings}
              dataCounts={{
                leads: leads.length,
                campaigns: campaigns.length,
                invoices: invoices.length,
                templates: templates.length,
                forms: forms.length,
              }}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Modals & Drawers */}
      {addModalOpen && (
        <QuickAddLeadModal
          uid={uid}
          leads={leads}
          campaigns={campaigns}
          defaultFollowUpDays={settings.defaultFollowUpDays}
          onClose={() => setAddModalOpen(false)}
          onSuccess={notify}
        />
      )}

      {selectedLead && (
        <LeadDetailDrawer
          uid={uid}
          lead={selectedLead}
          campaigns={campaigns}
          templates={templates}
          visitingCardRequestMsg={settings.visitingCardRequestMsg}
          waConnected={waStatus?.status === 'connected'}
          waConnectedPhone={waStatus?.phoneNumber || ''}
          onOpenWhatsAppQr={() => {
            setSelectedLeadId(null);
            setActiveTab('whatsapp_qr');
          }}
          onSendWhatsApp={handleDirectWhatsAppSend}
          onClose={() => setSelectedLeadId(null)}
          onCreateInvoice={handleCreateInvoiceForLead}
          onNotify={notify}
        />
      )}

      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 animate-toast-slide-in text-xs sm:text-sm font-medium px-4 py-3 rounded-xl shadow-xl max-w-md flex items-center gap-3 border ${
            toast.variant === 'card_saved'
              ? 'bg-emerald-950 text-white border-emerald-500/40'
              : 'bg-slate-900 text-white border-slate-700/60'
          }`}
        >
          {toast.variant === 'card_saved' && (
            <span className="w-7 h-7 rounded-full bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0 animate-checkmark-pop">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            </span>
          )}
          <span className="flex-1 leading-snug">{toast.message}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              onClick={toast.onAction}
              className="px-2.5 py-1 text-xs font-semibold text-slate-900 bg-emerald-400 rounded-md hover:bg-emerald-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {toast.actionLabel}
            </button>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="p-1 text-white/60 hover:text-white rounded transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const publicFormId = useMemo(() => getPublicFormIdFromLocation(), []);
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    try {
      const cachedRaw = window.localStorage.getItem(BRANDING_CACHE_KEY);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as { name?: string; logo?: string };
        applyBrowserTabBranding(parsed.name || 'AdFlow WA CRM', parsed.logo || '');
      }
    } catch {
      // ignore invalid cache
    }
  }, []);

  useEffect(() => {
    if (publicFormId) return;
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, [publicFormId]);

  if (publicFormId) {
    return (
      <ErrorBoundary>
        <PublicLeadFormPage formId={publicFormId} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      {!authReady ? (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <p className="text-sm text-slate-500">Loading AdFlow WA CRM...</p>
        </div>
      ) : !user ? (
        <AuthGate />
      ) : (
        <CrmWorkspace user={user} />
      )}
    </ErrorBoundary>
  );
}
