import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  History,
  Loader2,
  LogOut,
  MessageCircle,
  QrCode,
  RefreshCw,
  Save,
  ScanSearch,
  Send,
  Smartphone,
  Square,
} from 'lucide-react';
import type { Lead } from '../types/crm';
import {
  connectWhatsAppSession,
  disconnectWhatsAppSession,
  fetchOlderWhatsAppHistory,
  saveWhatsAppAutomationSettings,
  sendDirectWhatsAppMsg,
  startBulkVisitingCardScan,
  stopBulkVisitingCardScan,
  type WhatsAppBridgeStatus,
} from '../services/whatsappBridgeService';
import { cleanPhoneForWhatsApp } from '../utils/whatsapp';

interface Props {
  waStatus: WhatsAppBridgeStatus | null;
  leads: Lead[];
  onRefreshStatus: () => Promise<void>;
  onStatusUpdated: (next: WhatsAppBridgeStatus) => void;
  onSelectLead: (lead: Lead) => void;
  onNotify: (msg: string) => void;
}

export function WhatsAppQrView({
  waStatus,
  leads,
  onRefreshStatus,
  onStatusUpdated,
  onSelectLead,
  onNotify,
}: Props) {
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const [autoAskCard, setAutoAskCard] = useState(waStatus?.autoAskCard ?? true);
  const [autoCaptureCard, setAutoCaptureCard] = useState(waStatus?.autoCaptureCard ?? true);
  const [autoSaveTextLeads, setAutoSaveTextLeads] = useState(
    waStatus?.autoSaveTextLeads ?? true,
  );
  const [customAskCardMsg, setCustomAskCardMsg] = useState(
    waStatus?.customAskCardMsg ??
      'Namaste {name} ji! Aapke WhatsApp message ke liye dhanyavaad. Kripya apna Visiting Card yahan photo bhej dijiye taaki hum aapki firm aur contact details save karke aapko best rate share kar sakein.',
  );
  const [settingsDirty, setSettingsDirty] = useState(false);

  const [quickPhone, setQuickPhone] = useState('');
  const [quickText, setQuickText] = useState('');
  const [sendingQuick, setSendingQuick] = useState(false);
  const [startingScan, setStartingScan] = useState(false);
  const [stoppingScan, setStoppingScan] = useState(false);
  const [loadingOlderHistory, setLoadingOlderHistory] = useState(false);

  useEffect(() => {
    if (waStatus && !settingsDirty) {
      setAutoAskCard(waStatus.autoAskCard);
      setAutoCaptureCard(waStatus.autoCaptureCard);
      setAutoSaveTextLeads(waStatus.autoSaveTextLeads);
      setCustomAskCardMsg(waStatus.customAskCardMsg);
    }
  }, [waStatus, settingsDirty]);

  // Fast 2-second poll while waiting for QR code or pairing scan
  useEffect(() => {
    void onRefreshStatus();
    const interval = setInterval(() => {
      void onRefreshStatus();
    }, 2200);
    return () => clearInterval(interval);
  }, [onRefreshStatus]);

  const handleConnect = async (fresh = false) => {
    setConnecting(true);
    setActionError(null);
    try {
      const next = await connectWhatsAppSession(fresh);
      onStatusUpdated(next);
      onNotify(
        fresh
          ? 'Generating a fresh WhatsApp Web QR code...'
          : 'Starting WhatsApp Web QR session...',
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start QR session.');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setActionError(null);
    try {
      const next = await disconnectWhatsAppSession();
      onStatusUpdated(next);
      onNotify('WhatsApp Web device disconnected.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to disconnect device.');
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setActionError(null);
    try {
      const next = await saveWhatsAppAutomationSettings({
        autoAskCard,
        autoCaptureCard,
        autoSaveTextLeads,
        customAskCardMsg,
      });
      onStatusUpdated(next);
      setSettingsDirty(false);
      onNotify('WhatsApp Web automation rules saved.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSendQuick = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickPhone.trim() || !quickText.trim()) return;
    setSendingQuick(true);
    setActionError(null);
    try {
      await sendDirectWhatsAppMsg(quickPhone, quickText);
      onNotify(`WhatsApp message sent to ${quickPhone}.`);
      setQuickText('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to send WhatsApp message.');
    } finally {
      setSendingQuick(false);
    }
  };

  const handleStartBulkScan = async (rescanAll = false) => {
    setStartingScan(true);
    setActionError(null);
    try {
      const next = await startBulkVisitingCardScan({ rescanAll, maxImages: 2500 });
      onStatusUpdated(next);
      if (next.bulkScan.running) {
        onNotify('Scanning all synced WhatsApp photos for Visiting Cards...');
      } else if (next.bulkScan.lastMessage) {
        onNotify(next.bulkScan.lastMessage);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to start bulk card scan.');
    } finally {
      setStartingScan(false);
    }
  };

  const handleStopBulkScan = async () => {
    setStoppingScan(true);
    try {
      const next = await stopBulkVisitingCardScan();
      onStatusUpdated(next);
      onNotify('Stopping Visiting Card scan...');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to stop scan.');
    } finally {
      setStoppingScan(false);
    }
  };

  const handleFetchOlderHistory = async () => {
    setLoadingOlderHistory(true);
    setActionError(null);
    try {
      const next = await fetchOlderWhatsAppHistory();
      onStatusUpdated(next);
      if (next.bulkScan.lastMessage) {
        onNotify(next.bulkScan.lastMessage);
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Unable to load older WhatsApp chat history.',
      );
    } finally {
      setLoadingOlderHistory(false);
    }
  };

  const isCheckingSession = waStatus === null;
  const status = waStatus?.status ?? 'disconnected';
  const qrDataUrl = waStatus?.qrDataUrl ?? null;
  const bulkScan = waStatus?.bulkScan;
  const scanPercent =
    bulkScan && bulkScan.totalImagesFound > 0
      ? Math.min(100, Math.round((bulkScan.imagesScanned / bulkScan.totalImagesFound) * 100))
      : 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: WhatsApp Web QR Code Link Panel */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                1-Time WhatsApp Web QR Link
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Sirf 1 baar QR scan karein — session cloud mein save rahega aur har restart/refresh par bina dobara scan kiye auto-connect hoga.
              </p>
            </div>
            <span
              className={`text-xs font-semibold shrink-0 ${
                isCheckingSession
                  ? 'text-amber-700'
                  : status === 'connected'
                    ? 'text-emerald-700'
                    : status === 'qr'
                      ? 'text-blue-700'
                      : status === 'connecting'
                        ? 'text-amber-700'
                        : 'text-slate-500'
              }`}
            >
              {isCheckingSession
                ? 'Restoring...'
                : status === 'connected'
                  ? 'Connected'
                  : status === 'qr'
                    ? 'Scan QR Now'
                    : status === 'connecting'
                      ? 'Connecting...'
                      : 'Not Linked'}
            </span>
          </div>

          {(actionError || waStatus?.lastError) && (
            <div className="p-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
              {actionError || waStatus?.lastError}
            </div>
          )}

          {/* QR / Connected Stage */}
          {isCheckingSession ? (
            <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/70 flex flex-col items-center text-center py-12 space-y-3">
              <Loader2 className="w-8 h-8 text-emerald-700 animate-spin" />
              <p className="text-xs font-medium text-slate-700 max-w-xs">
                Checking &amp; restoring your saved WhatsApp session...
              </p>
            </div>
          ) : status === 'connected' ? (
            <div className="border border-emerald-200 bg-emerald-50/50 rounded-xl p-5 space-y-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">
                    WhatsApp Linked &amp; Auto-Reconnect Active
                  </p>
                  <p className="text-xs font-mono-tabular text-slate-700 mt-0.5">
                    {waStatus?.pushName || 'Connected Device'}
                    {waStatus?.phoneNumber ? ` · ${waStatus.phoneNumber}` : ''}
                  </p>
                  <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                    {waStatus?.sessionSavedInCloud
                      ? 'Permanent Cloud Session Saved — ab page refresh ya server restart ke baad bhi aapko 2nd baar QR scan nahi karna padega. Sirf Disconnect karne par hi naya QR lagega.'
                      : 'Session sync ho raha hai — kuch hi seconds mein permanent cloud backup complete ho jayega taaki 2nd baar QR scan na karna pade.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-emerald-200/70">
                <button
                  type="button"
                  disabled={disconnecting}
                  onClick={() => void handleDisconnect()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 bg-white border border-rose-200 rounded-lg hover:bg-rose-50 disabled:opacity-60 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  {disconnecting ? 'Disconnecting...' : 'Disconnect Device'}
                </button>
              </div>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl p-6 bg-slate-50/70 flex flex-col items-center text-center space-y-4">
              {qrDataUrl ? (
                <>
                  <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs">
                    <img
                      src={qrDataUrl}
                      alt="WhatsApp Web QR Code"
                      className="w-[240px] h-[240px] object-contain"
                    />
                  </div>
                  <p className="text-xs text-slate-600 max-w-xs">
                    Sirf 1 baar WhatsApp → <strong>Linked Devices</strong> se scan karein. Link hote hi session permanently save ho jayega.
                  </p>
                </>
              ) : status === 'connecting' ? (
                <div className="py-12 space-y-3 flex flex-col items-center">
                  <Loader2 className="w-8 h-8 text-emerald-700 animate-spin" />
                  <p className="text-xs font-medium text-slate-700 max-w-xs">
                    {waStatus?.hasSavedSession
                      ? 'Saved WhatsApp session mil gaya hai — bina QR scan kiye auto-connect ho raha hai...'
                      : 'Connecting to WhatsApp servers & generating QR code...'}
                  </p>
                </div>
              ) : (
                <div className="py-10 space-y-3 flex flex-col items-center">
                  <QrCode className="w-12 h-12 text-slate-400" />
                  <p className="text-sm font-semibold text-slate-800">
                    {waStatus?.hasSavedSession
                      ? 'Saved WhatsApp Session Available'
                      : 'Ready to Link Your WhatsApp (1-Time QR)'}
                  </p>
                  <p className="text-xs text-slate-500 max-w-xs leading-relaxed">
                    {waStatus?.hasSavedSession
                      ? 'Aapka WhatsApp session pehle se saved hai. Bina dobara QR scan kiye niche button se reconnect karein.'
                      : 'Click the button below to generate a live WhatsApp Web QR code. Ek baar scan karne ke baad dobara scan nahi karna padega.'}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => void handleConnect(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  {connecting
                    ? 'Connecting...'
                    : waStatus?.hasSavedSession
                      ? 'Reconnect Saved Session'
                      : qrDataUrl
                        ? 'Reconnect Session'
                        : 'Generate QR Code'}
                </button>

                {(qrDataUrl || (status === 'connecting' && !waStatus?.hasSavedSession) || waStatus?.hasSavedSession) && (
                  <button
                    type="button"
                    disabled={connecting}
                    onClick={() => void handleConnect(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    {waStatus?.hasSavedSession ? 'Link Different Number' : 'Fresh QR'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* 3-Step Guide */}
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            <h3 className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-slate-500" />
              QR Scan Kaise Karein (3 Simple Steps)
            </h3>
            <ol className="text-xs text-slate-600 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>Apne mobile par <strong>WhatsApp</strong> open karein.</li>
              <li>
                Menu (<strong>⋮</strong>) ya <strong>Settings</strong> mein jaakar{' '}
                <strong>Linked Devices</strong> select karein.
              </li>
              <li>
                <strong>Link a Device</strong> par tap karein aur upar dikh rahe QR code ko scan karein.
              </li>
            </ol>
          </div>

          {/* Direct Message Test Box when Connected */}
          {status === 'connected' && (
            <form
              onSubmit={handleSendQuick}
              className="pt-4 border-t border-slate-200 space-y-2.5"
            >
              <h3 className="text-xs font-semibold text-slate-800">
                Direct WhatsApp Send (via Linked Device)
              </h3>
              <input
                type="tel"
                required
                value={quickPhone}
                onChange={(e) => setQuickPhone(e.target.value)}
                placeholder="+91 98250 12345"
                className="w-full px-3 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                  placeholder="Type a message to send directly..."
                  className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
                <button
                  type="submit"
                  disabled={sendingQuick}
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send
                </button>
              </div>
            </form>
          )}
        </section>

        {/* RIGHT COLUMN: Scan All Numbers + Automation Settings + Live Events */}
        <div className="lg:col-span-7 space-y-6">
          {/* Bulk Scan All WhatsApp Numbers for Visiting Cards */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900 flex items-center gap-2">
                  <ScanSearch className="w-4 h-4 text-emerald-700" />
                  Scan All WhatsApp Numbers → Capture All Visiting Cards
                </h2>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Aapke WhatsApp mein jitne bhi mobile numbers hain un sabki chats scan karke jisne bhi Visiting Card bheja hai, unka Name, Firm Name, Mobile Number, City, GSTIN aur Card Date seedha CRM mein save kar dega.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {bulkScan?.running ? (
                  <button
                    type="button"
                    disabled={stoppingScan}
                    onClick={() => void handleStopBulkScan()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 disabled:opacity-60 cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                    {stoppingScan ? 'Stopping...' : 'Stop Scan'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={status !== 'connected' || startingScan}
                      onClick={() => void handleStartBulkScan(false)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                    >
                      {startingScan ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CreditCard className="w-3.5 h-3.5" />
                      )}
                      {startingScan ? 'Starting...' : 'Scan All Numbers for Cards'}
                    </button>
                    {status === 'connected' && (
                      <button
                        type="button"
                        disabled={
                          loadingOlderHistory || Boolean(bulkScan?.fetchingOlderHistory)
                        }
                        onClick={() => void handleFetchOlderHistory()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-60 cursor-pointer"
                      >
                        {loadingOlderHistory || bulkScan?.fetchingOlderHistory ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <History className="w-3.5 h-3.5" />
                        )}
                        {loadingOlderHistory || bulkScan?.fetchingOlderHistory
                          ? 'Loading Older Chats...'
                          : 'Load Older Chats'}
                      </button>
                    )}
                    {status === 'connected' &&
                      ((bulkScan?.imagesScanned ?? 0) > 0 ||
                        (bulkScan?.totalImagesFound ?? 0) > 0) && (
                        <button
                          type="button"
                          disabled={startingScan}
                          onClick={() => void handleStartBulkScan(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Re-scan All
                        </button>
                      )}
                  </>
                )}
              </div>
            </div>

            {/* Flat 4-Column Sync & Scan Metrics */}
            <div className="border border-slate-200 rounded-lg grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-slate-50/60">
              <div className="p-3.5">
                <p className="text-[11px] font-medium text-slate-500">WhatsApp Numbers Synced</p>
                <p className="font-mono-tabular text-lg font-semibold text-slate-900 mt-0.5">
                  {bulkScan?.totalChatsSynced ?? 0}
                </p>
              </div>
              <div className="p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Chat Photos Found</p>
                <p className="font-mono-tabular text-lg font-semibold text-blue-700 mt-0.5">
                  {bulkScan?.totalImagesFound ?? 0}
                </p>
              </div>
              <div className="p-3.5">
                <p className="text-[11px] font-medium text-slate-500">Saved Cards in CRM</p>
                <p className="font-mono-tabular text-lg font-semibold text-emerald-700 mt-0.5">
                  {leads.filter((l) => l.visitingCardStatus === 'card_received').length}
                </p>
              </div>
              <div className="p-3.5">
                <p className="text-[11px] font-medium text-slate-500">New Cards This Scan</p>
                <p className="font-mono-tabular text-lg font-semibold text-indigo-700 mt-0.5">
                  +{bulkScan?.cardsCaptured ?? 0}
                </p>
              </div>
            </div>

            {/* Active Scan Progress Bar */}
            {bulkScan?.running && (
              <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-lg space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-700" />
                    Scanning {bulkScan.imagesScanned} / {bulkScan.totalImagesFound} photos
                    {bulkScan.currentContact ? ` · Checking ${bulkScan.currentContact}` : ''}
                  </span>
                  <span className="font-mono-tabular font-semibold text-emerald-800">
                    {scanPercent}%
                  </span>
                </div>
                <progress
                  max={100}
                  value={Math.max(4, scanPercent)}
                  className="w-full h-2 overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-emerald-100 [&::-webkit-progress-value]:bg-emerald-600 [&::-moz-progress-bar]:bg-emerald-600"
                />
                <p className="text-[11px] text-emerald-800">
                  {bulkScan.cardsCaptured} new Visiting Cards saved to CRM
                  {(bulkScan.duplicatesSkipped ?? 0) > 0
                    ? ` · ${bulkScan.duplicatesSkipped} duplicate already in CRM skipped`
                    : ''}
                  {' · '}
                  {bulkScan.skippedNonCards} non-card photos skipped
                  {bulkScan.errorsCount > 0 ? ` · ${bulkScan.errorsCount} errors` : ''}
                </p>
              </div>
            )}

            {/* Status / Guidance Message */}
            {!bulkScan?.running && bulkScan?.lastMessage && (
              <div className="p-3 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg">
                {bulkScan.lastMessage}
              </div>
            )}

            {/* Visible Scan Error Details (never fail silently) */}
            {bulkScan && (bulkScan.lastError || bulkScan.errorsCount > 0) && (
              <div className="p-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">
                    {bulkScan.errorsCount > 0
                      ? `${bulkScan.errorsCount} photo(s) scan error: `
                      : 'Scan notice: '}
                  </span>
                  {bulkScan.lastError ||
                    'Kuch purani WhatsApp photos phone par expired/unavailable thi. "Load Older Chats" ya "Re-scan All" try karein.'}
                </div>
              </div>
            )}

            {/* Helper note while waiting for history or live photos */}
            {status === 'connected' && (bulkScan?.totalImagesFound ?? 0) === 0 && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 leading-relaxed">
                {bulkScan && bulkScan.historySyncProgress > 0 && !bulkScan.historySyncComplete ? (
                  <span>
                    WhatsApp chat history sync ho rahi hai ({bulkScan.historySyncProgress}%) — kuch seconds mein photos yahan dikh jayengi.
                  </span>
                ) : (
                  <span>
                    WhatsApp linked aur active hai — jab bhi koi client Visiting Card photo bhejega ya purani chat sync hogi, wo automatically yahan capture aur CRM mein save ho jayegi.
                  </span>
                )}
              </div>
            )}
          </section>

          {/* Automation Controls */}
          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Automatic Visiting Card Rules
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure what happens automatically when a client messages your linked WhatsApp.
                </p>
              </div>
              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 shrink-0 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSettings ? 'Saving...' : 'Save Rules'}
              </button>
            </div>

            <div className="space-y-3 pt-1">
              <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoAskCard}
                  onChange={(e) => {
                    setAutoAskCard(e.target.checked);
                    setSettingsDirty(true);
                  }}
                  className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <div className="text-xs">
                  <p className="font-semibold text-slate-900">
                    Auto-Request Visiting Card on Text Messages
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    Agar client ne visiting card send nahi kiya hai, toh system automatically WhatsApp par visiting card maangne ka message bhej dega (12h anti-spam cooldown per contact).
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoCaptureCard}
                  onChange={(e) => {
                    setAutoCaptureCard(e.target.checked);
                    setSettingsDirty(true);
                  }}
                  className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <div className="text-xs">
                  <p className="font-semibold text-slate-900">
                    Auto-Scan Visiting Card Photo → Save as New Lead
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    Jab client apna Visiting Card photo bheje, AI uska Name, Firm Name, Phone, City aur GSTIN capture karke seedha CRM mein New Lead save kar dega.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSaveTextLeads}
                  onChange={(e) => {
                    setAutoSaveTextLeads(e.target.checked);
                    setSettingsDirty(true);
                  }}
                  className="mt-0.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                />
                <div className="text-xs">
                  <p className="font-semibold text-slate-900">
                    Also Save New Text Inquiries (Before Card Arrives)
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    Text message aate hi lead ko "Card Requested" status ke saath save karein, aur card aane par usi lead mein Firm Name &amp; details auto-update ho jayenge.
                  </p>
                </div>
              </label>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Automatic Visiting Card Request Message (supports {'{name}'})
              </label>
              <textarea
                rows={3}
                value={customAskCardMsg}
                onChange={(e) => {
                  setCustomAskCardMsg(e.target.value);
                  setSettingsDirty(true);
                }}
                className="w-full px-3 py-2 text-xs text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
              />
            </div>
          </form>

          {/* Live Incoming Activity Log */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Live WhatsApp Automation Feed
              </h2>
              <span className="text-xs font-mono-tabular text-slate-500">
                {(waStatus?.recentEvents ?? []).length} events
              </span>
            </div>

            {!waStatus || waStatus.recentEvents.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                <MessageCircle className="w-6 h-6 text-slate-400 mx-auto" />
                <p className="text-xs font-medium text-slate-700">No live WhatsApp events yet</p>
                <p className="text-xs text-slate-500">
                  Scan the QR code on the left — incoming client messages, auto Visiting Card requests, and scanned Visiting Cards will appear here in real time.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
                {waStatus.recentEvents.map((evt) => {
                  const matchedLead = evt.senderPhone
                    ? leads.find(
                        (l) =>
                          cleanPhoneForWhatsApp(l.phone) ===
                          cleanPhoneForWhatsApp(evt.senderPhone),
                      )
                    : undefined;

                  return (
                    <li
                      key={evt.id}
                      className="py-3 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-slate-900">
                            {evt.senderName}
                          </span>
                          {evt.firmName && (
                            <span className="inline-flex items-center gap-1 text-slate-600">
                              <Building2 className="w-3 h-3 text-slate-400" />
                              {evt.firmName}
                            </span>
                          )}
                          {evt.senderPhone && (
                            <span className="font-mono-tabular text-slate-500">
                              {evt.senderPhone}
                            </span>
                          )}
                          <span
                            className={`font-semibold ${
                              evt.type === 'card_captured' || evt.type === 'sent_message'
                                ? 'text-emerald-700'
                                : evt.type === 'auto_asked_card'
                                  ? 'text-amber-700'
                                  : evt.type === 'bulk_scan'
                                    ? 'text-indigo-700'
                                    : evt.type === 'error'
                                      ? 'text-rose-700'
                                      : 'text-blue-700'
                            }`}
                          >
                            {evt.type === 'card_captured'
                              ? 'Visiting Card Saved'
                              : evt.type === 'sent_message'
                                ? 'Sent via WA Web'
                                : evt.type === 'bulk_scan'
                                  ? 'Bulk Scan'
                                  : evt.type === 'auto_asked_card'
                                    ? 'Auto-Requested Card'
                                    : evt.type === 'connected'
                                      ? 'Linked'
                                      : evt.type === 'error'
                                        ? 'Error'
                                        : 'Message'}
                          </span>
                        </div>
                        <p className="text-slate-700 leading-relaxed">{evt.summary}</p>
                      </div>

                      <div className="shrink-0 text-right space-y-1">
                        <p className="font-mono-tabular text-[11px] text-slate-400">
                          {new Date(evt.timestamp).toLocaleTimeString('en-IN', {
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </p>
                        {matchedLead && (
                          <button
                            type="button"
                            onClick={() => onSelectLead(matchedLead)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer"
                          >
                            <CreditCard className="w-3 h-3" />
                            Open Lead
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
