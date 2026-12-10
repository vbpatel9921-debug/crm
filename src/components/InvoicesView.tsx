import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Eye,
  Loader2,
  MessageCircle,
  Palette,
  Pencil,
  Plus,
  Printer,
  Receipt,
  Trash2,
  X,
} from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  INVOICE_STATUS_LABELS,
  type Invoice,
  type InvoiceLineItem,
  type InvoiceStatus,
  type InvoiceTemplateId,
  type Lead,
  type WorkspaceSettings,
} from '../types/crm';
import {
  createInvoice,
  deleteInvoice,
  updateInvoice,
  updateInvoiceStatus,
} from '../services/crmService';
import type { SendWhatsAppRequest } from '../services/whatsappBridgeService';
import {
  addDaysISO,
  formatINR,
  formatShortDate,
  getTodayISO,
} from '../utils/whatsapp';
import { InvoiceDocument } from './InvoiceDocument';

interface Props {
  uid: string;
  invoices: Invoice[];
  leads: Lead[];
  settings: WorkspaceSettings;
  prefillLead?: Lead | null;
  onClearPrefillLead?: () => void;
  onOpenInvoiceSettings?: () => void;
  onSendWhatsApp: (req: SendWhatsAppRequest) => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export function InvoicesView({
  uid,
  invoices,
  leads,
  settings,
  prefillLead,
  onClearPrefillLead,
  onOpenInvoiceSettings,
  onSendWhatsApp,
  onNotify,
}: Props) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [previewTemplate, setPreviewTemplate] = useState<InvoiceTemplateId>(
    settings.invoiceTemplate,
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [sendingInvId, setSendingInvId] = useState<string | null>(null);
  const [sentInvId, setSentInvId] = useState<string | null>(null);

  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [leadId, setLeadId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerCity, setCustomerCity] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [businessGstin, setBusinessGstin] = useState('');
  const [upiId, setUpiId] = useState('');
  const [items, setItems] = useState<InvoiceLineItem[]>([
    { description: '', qty: 1, unitPrice: 0 },
  ]);
  const [gstRate, setGstRate] = useState(18);
  const [status, setStatus] = useState<InvoiceStatus>('sent');
  const [issueDate, setIssueDate] = useState(getTodayISO());
  const [dueDate, setDueDate] = useState(addDaysISO(7));
  const [notes, setNotes] = useState('Thank you for your business!');

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nextInvoiceNumber = useMemo(() => {
    const prefix = settings.invoicePrefix || `INV-${new Date().getFullYear()}-`;
    const num = String(invoices.length + 1).padStart(3, '0');
    return `${prefix}${num}`;
  }, [invoices.length, settings.invoicePrefix]);

  const metrics = useMemo(() => {
    const paid = invoices
      .filter((i) => i.status === 'paid')
      .reduce((s, i) => s + (i.totalAmount || 0), 0);
    const pending = invoices
      .filter((i) => i.status === 'sent' || i.status === 'overdue')
      .reduce((s, i) => s + (i.totalAmount || 0), 0);
    const overdueCount = invoices.filter((i) => i.status === 'overdue').length;
    return { paid, pending, overdueCount };
  }, [invoices]);

  const openCreateModal = (fromLead?: Lead | null) => {
    const latest = invoices[0];
    setEditingInvoice(null);
    setInvoiceNumber(nextInvoiceNumber);
    setLeadId(fromLead?.id ?? '');
    setCustomerName(
      fromLead
        ? fromLead.firmName
          ? `${fromLead.name} (${fromLead.firmName})`
          : fromLead.name
        : '',
    );
    setCustomerPhone(fromLead?.phone ?? '');
    setCustomerCity(fromLead?.city ?? '');
    setBusinessName(settings.companyName || latest?.businessName || 'Your Business Studio');
    setBusinessGstin(settings.companyGstin || latest?.businessGstin || '');
    setUpiId(settings.upiId || latest?.upiId || '');
    setItems([
      {
        description: fromLead?.campaignName || 'Product / Service Package',
        qty: 1,
        unitPrice: fromLead?.dealValue || 0,
      },
    ]);
    setGstRate(settings.defaultGstRate ?? 18);
    setStatus('sent');
    setIssueDate(getTodayISO());
    setDueDate(addDaysISO(7));
    setNotes(settings.invoiceFooterNote || 'Thank you for your business!');
    setError(null);
    setModalOpen(true);
  };

  useEffect(() => {
    if (prefillLead) {
      openCreateModal(prefillLead);
      onClearPrefillLead?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefillLead]);

  const openEditModal = (inv: Invoice) => {
    setEditingInvoice(inv);
    setInvoiceNumber(inv.invoiceNumber);
    setLeadId(inv.leadId);
    setCustomerName(inv.customerName);
    setCustomerPhone(inv.customerPhone);
    setCustomerCity(inv.customerCity);
    setBusinessName(inv.businessName);
    setBusinessGstin(inv.businessGstin);
    setUpiId(inv.upiId);
    setItems(inv.items.length > 0 ? inv.items : [{ description: '', qty: 1, unitPrice: 0 }]);
    setGstRate(inv.gstRate);
    setStatus(inv.status);
    setIssueDate(inv.issueDate);
    setDueDate(inv.dueDate);
    setNotes(inv.notes);
    setError(null);
    setModalOpen(true);
  };

  const handleSelectLead = (selectedId: string) => {
    setLeadId(selectedId);
    const match = leads.find((l) => l.id === selectedId);
    if (match) {
      setCustomerName(match.firmName ? `${match.name} (${match.firmName})` : match.name);
      setCustomerPhone(match.phone);
      setCustomerCity(match.city);
      if (items.length === 1 && items[0].unitPrice === 0 && match.dealValue > 0) {
        setItems([{ description: items[0].description || match.campaignName || 'Order Item', qty: 1, unitPrice: match.dealValue }]);
      }
    }
  };

  const subtotal = useMemo(
    () => items.reduce((sum, item) => sum + (Number(item.qty) || 0) * (Number(item.unitPrice) || 0), 0),
    [items],
  );
  const taxAmount = Math.round((subtotal * gstRate) / 100);
  const grandTotal = subtotal + taxAmount;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        invoiceNumber,
        leadId,
        customerName,
        customerPhone,
        customerCity,
        businessName,
        businessGstin,
        upiId,
        items,
        gstRate,
        status,
        issueDate,
        dueDate,
        notes,
      };
      if (editingInvoice) {
        await updateInvoice(editingInvoice.id, payload);
        onNotify(`Updated invoice ${invoiceNumber}.`);
      } else {
        await createInvoice(uid, payload);
        onNotify(`Created invoice ${invoiceNumber} (${formatINR(grandTotal)}).`);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save invoice.');
    } finally {
      setSaving(false);
    }
  };

  const buildInvoiceWhatsAppText = (inv: Invoice) => {
    const lines = [
      `Namaste ${inv.customerName} ji,`,
      `Here is your Invoice *${inv.invoiceNumber}* from *${inv.businessName}*:`,
      '',
      ...inv.items.map(
        (it) => `• ${it.description} (${it.qty} × ${formatINR(it.unitPrice)}) = ${formatINR(it.qty * it.unitPrice)}`,
      ),
      '',
      `Subtotal: ${formatINR(inv.subtotal)}`,
      inv.gstRate > 0 ? `GST (${inv.gstRate}%): ${formatINR(inv.taxAmount)}` : null,
      `*Total Payable: ${formatINR(inv.totalAmount)}*`,
      inv.dueDate ? `Due Date: ${formatShortDate(inv.dueDate)}` : null,
      inv.upiId ? `UPI ID: ${inv.upiId}` : null,
      '',
      inv.notes || 'Thank you for your business!',
    ].filter((l) => l !== null);

    return lines.join('\n');
  };

  const handleSendInvoiceOnWhatsApp = async (inv: Invoice) => {
    if (sendingInvId) return;
    setSendingInvId(inv.id);
    try {
      const ok = await onSendWhatsApp({
        phone: inv.customerPhone,
        message: buildInvoiceWhatsAppText(inv),
        recipientName: inv.customerName,
        leadId: inv.leadId || undefined,
        activityLabel: `Sent GST Invoice ${inv.invoiceNumber} (${formatINR(inv.totalAmount)}) on WhatsApp.`,
      });
      if (ok) {
        setSentInvId(inv.id);
        setTimeout(() => setSentInvId((prev) => (prev === inv.id ? null : prev)), 2200);
      }
    } finally {
      setSendingInvId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Header Strip */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Collected / Paid</p>
          <p className="font-mono-tabular text-2xl font-semibold text-emerald-700 mt-1.5">
            {formatINR(metrics.paid)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {invoices.filter((i) => i.status === 'paid').length} paid invoices
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Pending Payment</p>
          <p className="font-mono-tabular text-2xl font-semibold text-amber-700 mt-1.5">
            {formatINR(metrics.pending)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {metrics.overdueCount > 0 ? `${metrics.overdueCount} overdue` : 'Sent & awaiting UPI/bank transfer'}
          </p>
        </div>
        <div className="p-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">Total Invoices</p>
            <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1.5">
              {invoices.length}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenInvoiceSettings && (
              <button
                type="button"
                onClick={onOpenInvoiceSettings}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <Palette className="w-3.5 h-3.5" />
                Template &amp; Logo
              </button>
            )}
            <button
              type="button"
              onClick={() => openCreateModal(null)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              New GST Invoice
            </button>
          </div>
        </div>
      </div>

      {/* Invoices Table */}
      {invoices.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-xl mx-auto space-y-3">
          <Receipt className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="font-display text-base font-semibold text-slate-900">
            No GST invoices created yet
          </h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            Generate GST-ready bills for your CRM leads with UPI payment details and share them directly on WhatsApp in one click.
          </p>
          <div className="pt-2">
            <button
              type="button"
              onClick={() => openCreateModal(null)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Create First Invoice
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 pl-5 pr-3">Invoice #</th>
                  <th className="py-3 px-3">Customer</th>
                  <th className="py-3 px-3">Issue / Due</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3 text-right">Total (incl. GST)</th>
                  <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {invoices.map((inv) => {
                  const statusMeta = INVOICE_STATUS_LABELS[inv.status];
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 pl-5 pr-3 font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                        {inv.invoiceNumber}
                      </td>
                      <td className="py-3.5 px-3 max-w-[240px]">
                        <div className="font-medium text-slate-900 truncate">{inv.customerName}</div>
                        <div className="text-xs font-mono-tabular text-slate-500 truncate">
                          {inv.customerPhone}
                          {inv.customerCity ? ` · ${inv.customerCity}` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-xs font-mono-tabular text-slate-600 whitespace-nowrap">
                        {formatShortDate(inv.issueDate)}
                        {inv.dueDate ? ` → ${formatShortDate(inv.dueDate)}` : ''}
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">
                        <select
                          aria-label={`Status for ${inv.invoiceNumber}`}
                          value={inv.status}
                          onChange={(e) =>
                            void updateInvoiceStatus(inv.id, e.target.value as InvoiceStatus).then(
                              () => onNotify(`${inv.invoiceNumber} marked as ${e.target.value}.`),
                            )
                          }
                          className={`text-xs font-semibold bg-transparent border border-slate-200 rounded-md px-2 py-1 cursor-pointer ${statusMeta.textColor}`}
                        >
                          {(Object.keys(INVOICE_STATUS_LABELS) as InvoiceStatus[]).map((key) => (
                            <option key={key} value={key} className="text-slate-900">
                              {INVOICE_STATUS_LABELS[key].label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                        <div>{formatINR(inv.totalAmount)}</div>
                        {inv.gstRate > 0 && (
                          <div className="text-[11px] font-normal text-slate-500">
                            GST {inv.gstRate}%
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={sendingInvId !== null}
                            onClick={() => void handleSendInvoiceOnWhatsApp(inv)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 disabled:opacity-60 cursor-pointer"
                          >
                            {sendingInvId === inv.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : sentInvId === inv.id ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <MessageCircle className="w-3.5 h-3.5" />
                            )}
                            {sendingInvId === inv.id
                              ? 'Sending...'
                              : sentInvId === inv.id
                                ? 'Sent'
                                : 'Send WA'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPreviewTemplate(settings.invoiceTemplate);
                              setPreviewInvoice(inv);
                            }}
                            title="Preview / Print PDF"
                            className="p-1.5 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(inv)}
                            title="Edit invoice"
                            className="p-1.5 text-slate-600 hover:text-slate-900 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeleteId === inv.id ? (
                            <button
                              type="button"
                              onClick={() =>
                                void deleteInvoice(inv.id).then(() => {
                                  setConfirmDeleteId(null);
                                  onNotify(`Deleted invoice ${inv.invoiceNumber}.`);
                                })
                              }
                              className="px-2 py-1 text-xs font-semibold text-white bg-rose-600 rounded-md hover:bg-rose-700 cursor-pointer"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(inv.id)}
                              title="Delete invoice"
                              className="p-1.5 text-rose-600 hover:text-rose-800 bg-white border border-slate-200 rounded-md hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Invoice Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl my-8 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {editingInvoice ? `Edit ${editingInvoice.invoiceNumber}` : 'Create GST Invoice / Quotation'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4">
              {error && (
                <div className="p-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Number *</label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.invoiceNumberMax}
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Link CRM Lead</label>
                  <select
                    value={leadId}
                    onChange={(e) => handleSelectLead(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  >
                    <option value="">Manual Customer</option>
                    {leads.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}{l.firmName ? ` — ${l.firmName}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as InvoiceStatus)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  >
                    {(Object.keys(INVOICE_STATUS_LABELS) as InvoiceStatus[]).map((k) => (
                      <option key={k} value={k}>
                        {INVOICE_STATUS_LABELS[k].label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Customer / Firm Name *</label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.leadNameMax}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp Number *</label>
                  <input
                    type="tel"
                    required
                    maxLength={BLUEPRINT_LIMITS.leadPhoneMax}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.leadCityMax}
                    value={customerCity}
                    onChange={(e) => setCustomerCity(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Your Business Name *</label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.businessNameMax}
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Your GSTIN (optional)</label>
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.gstinMax}
                    value={businessGstin}
                    onChange={(e) => setBusinessGstin(e.target.value)}
                    placeholder="24ABCDE1234F1Z5"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">UPI ID (optional)</label>
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.upiIdMax}
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="business@okaxis"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              {/* Line Items */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-700">Line Items</label>
                  {items.length < BLUEPRINT_LIMITS.maxInvoiceItems && (
                    <button
                      type="button"
                      onClick={() => setItems([...items, { description: '', qty: 1, unitPrice: 0 }])}
                      className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                    >
                      + Add Item
                    </button>
                  )}
                </div>

                {items.map((item, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      required
                      placeholder="Item / Service description"
                      value={item.description}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...next[idx], description: e.target.value };
                        setItems(next);
                      }}
                      className="col-span-6 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                    />
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={item.qty}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...next[idx], qty: Number(e.target.value) || 1 };
                        setItems(next);
                      }}
                      aria-label="Quantity"
                      className="col-span-2 px-2.5 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                    />
                    <input
                      type="number"
                      min={0}
                      value={item.unitPrice}
                      onChange={(e) => {
                        const next = [...items];
                        next[idx] = { ...next[idx], unitPrice: Number(e.target.value) || 0 };
                        setItems(next);
                      }}
                      aria-label="Unit price"
                      placeholder="₹ Price"
                      className="col-span-3 px-2.5 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                    />
                    <div className="col-span-1 text-right">
                      {items.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setItems(items.filter((_, i) => i !== idx))}
                          className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">GST Rate</label>
                  <select
                    value={gstRate}
                    onChange={(e) => setGstRate(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  >
                    {[0, 5, 12, 18, 28].map((r) => (
                      <option key={r} value={r}>
                        {r}% GST
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Issue Date</label>
                  <input
                    type="date"
                    value={issueDate}
                    onChange={(e) => setIssueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Due Date</label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4 text-sm">
                <div className="space-y-0.5 text-xs text-slate-600">
                  <p>
                    Subtotal: <strong className="font-mono-tabular text-slate-900">{formatINR(subtotal)}</strong>
                  </p>
                  <p>
                    GST ({gstRate}%): <strong className="font-mono-tabular text-slate-900">{formatINR(taxAmount)}</strong>
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500">Grand Total</p>
                  <p className="font-mono-tabular text-xl font-bold text-emerald-700">
                    {formatINR(grandTotal)}
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Notes / Terms</label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.invoiceNotesMax}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? 'Saving...' : editingInvoice ? 'Update Invoice' : 'Save Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Invoice Preview Modal */}
      {previewInvoice && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-slate-50 border border-slate-200 rounded-xl w-full max-w-3xl my-8 overflow-hidden">
            <div className="bg-white px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="flex items-center gap-3">
                <h3 className="font-display text-base font-semibold text-slate-900">
                  {previewInvoice.invoiceNumber}
                </h3>
                <select
                  aria-label="Invoice design template"
                  value={previewTemplate}
                  onChange={(e) => setPreviewTemplate(e.target.value as InvoiceTemplateId)}
                  className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 cursor-pointer"
                >
                  <option value="modern">Modern Design</option>
                  <option value="classic">Classic GST Tax</option>
                  <option value="minimal">Minimal Executive</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={sendingInvId !== null}
                  onClick={() => void handleSendInvoiceOnWhatsApp(previewInvoice)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                >
                  {sendingInvId === previewInvoice.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : sentInvId === previewInvoice.id ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <MessageCircle className="w-3.5 h-3.5" />
                  )}
                  {sendingInvId === previewInvoice.id
                    ? 'Sending...'
                    : sentInvId === previewInvoice.id
                      ? 'Sent!'
                      : 'Send on WhatsApp'}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewInvoice(null)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-6">
              <InvoiceDocument
                invoice={previewInvoice}
                settings={settings}
                templateOverride={previewTemplate}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
