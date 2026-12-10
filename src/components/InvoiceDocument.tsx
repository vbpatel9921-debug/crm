import type {
  Invoice,
  InvoiceAccentColor,
  InvoiceTemplateId,
  WorkspaceSettings,
} from '../types/crm';
import { formatINR, formatShortDate } from '../utils/whatsapp';

interface AccentTheme {
  bg: string;
  bgSoft: string;
  text: string;
  border: string;
}

const ACCENT_THEMES: Record<InvoiceAccentColor, AccentTheme> = {
  '#047857': {
    bg: 'bg-emerald-700',
    bgSoft: 'bg-emerald-50',
    text: 'text-emerald-700',
    border: 'border-emerald-700',
  },
  '#0f172a': {
    bg: 'bg-slate-900',
    bgSoft: 'bg-slate-100',
    text: 'text-slate-900',
    border: 'border-slate-900',
  },
  '#1d4ed8': {
    bg: 'bg-blue-700',
    bgSoft: 'bg-blue-50',
    text: 'text-blue-700',
    border: 'border-blue-700',
  },
  '#4338ca': {
    bg: 'bg-indigo-700',
    bgSoft: 'bg-indigo-50',
    text: 'text-indigo-700',
    border: 'border-indigo-700',
  },
  '#b45309': {
    bg: 'bg-amber-700',
    bgSoft: 'bg-amber-50',
    text: 'text-amber-700',
    border: 'border-amber-700',
  },
  '#be123c': {
    bg: 'bg-rose-700',
    bgSoft: 'bg-rose-50',
    text: 'text-rose-700',
    border: 'border-rose-700',
  },
};

interface Props {
  invoice: Pick<
    Invoice,
    | 'invoiceNumber'
    | 'customerName'
    | 'customerPhone'
    | 'customerCity'
    | 'businessName'
    | 'businessGstin'
    | 'upiId'
    | 'items'
    | 'subtotal'
    | 'gstRate'
    | 'taxAmount'
    | 'totalAmount'
    | 'issueDate'
    | 'dueDate'
    | 'notes'
  >;
  settings: WorkspaceSettings;
  templateOverride?: InvoiceTemplateId;
  accentOverride?: InvoiceAccentColor;
  compact?: boolean;
}

export function InvoiceDocument({
  invoice,
  settings,
  templateOverride,
  accentOverride,
  compact = false,
}: Props) {
  const template = templateOverride ?? settings.invoiceTemplate ?? 'modern';
  const accentKey = accentOverride ?? settings.invoiceAccentColor ?? '#047857';
  const theme = ACCENT_THEMES[accentKey] ?? ACCENT_THEMES['#047857'];

  const displayCompany = invoice.businessName || settings.companyName || 'Your Business Studio';
  const displayGstin = invoice.businessGstin || settings.companyGstin;
  const displayUpi = invoice.upiId || settings.upiId;
  const logoUrl = settings.companyLogoDataUrl;
  const halfGstRate = invoice.gstRate / 2;
  const cgstAmount = Math.round(invoice.taxAmount / 2);
  const sgstAmount = invoice.taxAmount - cgstAmount;
  const padClass = compact ? 'p-5' : 'p-7 sm:p-8';

  if (template === 'classic') {
    return (
      <div className="bg-white border-2 border-slate-800 rounded-lg overflow-hidden text-slate-900">
        {/* Classic Indian GST Tax Invoice Header */}
        <div className={`${theme.bg} text-white px-6 py-2.5 flex items-center justify-between text-xs font-semibold tracking-wider uppercase`}>
          <span>Tax Invoice</span>
          <span className="font-mono-tabular">{invoice.invoiceNumber}</span>
        </div>

        <div className={`${padClass} space-y-5`}>
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-300">
            <div className="flex items-start gap-3.5 min-w-0">
              {logoUrl && (
                <img
                  src={logoUrl}
                  alt={displayCompany}
                  className="h-12 w-auto max-w-[120px] object-contain shrink-0"
                />
              )}
              <div className="min-w-0">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {displayCompany}
                </h2>
                {settings.companyAddress && (
                  <p className="text-xs text-slate-600 mt-0.5 max-w-xs leading-snug">
                    {settings.companyAddress}
                  </p>
                )}
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] font-mono-tabular text-slate-600 mt-1">
                  {displayGstin && <span>GSTIN: {displayGstin}</span>}
                  {settings.companyPhone && <span>Ph: {settings.companyPhone}</span>}
                  {settings.companyEmail && <span>{settings.companyEmail}</span>}
                </div>
              </div>
            </div>

            <div className="text-xs font-mono-tabular space-y-1 text-right">
              <p>
                <span className="text-slate-500">Invoice Date:</span>{' '}
                <strong>{formatShortDate(invoice.issueDate)}</strong>
              </p>
              {invoice.dueDate && (
                <p>
                  <span className="text-slate-500">Due Date:</span>{' '}
                  <strong>{formatShortDate(invoice.dueDate)}</strong>
                </p>
              )}
            </div>
          </div>

          <div className="border border-slate-300 rounded p-3 bg-slate-50/70">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Bill To (Buyer)
            </p>
            <p className="text-sm font-bold text-slate-900 mt-0.5">{invoice.customerName}</p>
            <p className="text-xs font-mono-tabular text-slate-600">
              {invoice.customerPhone}
              {invoice.customerCity ? ` · ${invoice.customerCity}` : ''}
            </p>
          </div>

          <table className="w-full text-left border-collapse text-xs border border-slate-300">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 font-semibold text-slate-700">
                <th className="py-2 px-3 border-r border-slate-300">#</th>
                <th className="py-2 px-3 border-r border-slate-300">Description of Goods / Services</th>
                <th className="py-2 px-3 text-right border-r border-slate-300">Qty</th>
                <th className="py-2 px-3 text-right border-r border-slate-300">Rate</th>
                <th className="py-2 px-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {invoice.items.map((item, idx) => (
                <tr key={idx}>
                  <td className="py-2 px-3 font-mono-tabular border-r border-slate-200 text-slate-500">
                    {idx + 1}
                  </td>
                  <td className="py-2 px-3 border-r border-slate-200 text-slate-900">
                    {item.description}
                  </td>
                  <td className="py-2 px-3 text-right font-mono-tabular border-r border-slate-200">
                    {item.qty}
                  </td>
                  <td className="py-2 px-3 text-right font-mono-tabular border-r border-slate-200">
                    {formatINR(item.unitPrice)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono-tabular font-semibold">
                    {formatINR(item.qty * item.unitPrice)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start pt-1">
            <div className="text-xs text-slate-600 space-y-1.5">
              {displayUpi && (
                <p>
                  <span className="font-semibold text-slate-800">UPI ID:</span>{' '}
                  <span className="font-mono-tabular">{displayUpi}</span>
                </p>
              )}
              {settings.bankDetails && (
                <p className="whitespace-pre-line">
                  <span className="font-semibold text-slate-800">Bank Details:</span>{' '}
                  {settings.bankDetails}
                </p>
              )}
              {invoice.notes && (
                <p className="text-[11px] text-slate-500 pt-1">{invoice.notes}</p>
              )}
            </div>

            <div className="border border-slate-300 rounded p-3 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Taxable Value</span>
                <span className="font-mono-tabular font-medium">{formatINR(invoice.subtotal)}</span>
              </div>
              {invoice.gstRate > 0 && (
                <>
                  <div className="flex justify-between">
                    <span className="text-slate-600">CGST ({halfGstRate}%)</span>
                    <span className="font-mono-tabular">{formatINR(cgstAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">SGST ({halfGstRate}%)</span>
                    <span className="font-mono-tabular">{formatINR(sgstAmount)}</span>
                  </div>
                </>
              )}
              <div className="flex justify-between font-bold text-sm pt-2 border-t border-slate-300">
                <span>Grand Total</span>
                <span className={`font-mono-tabular ${theme.text}`}>
                  {formatINR(invoice.totalAmount)}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-6 border-t border-slate-200 flex items-end justify-between text-xs">
            <p className="text-[11px] text-slate-500">
              This is a computer-generated GST invoice.
            </p>
            <div className="text-right">
              <p className="font-semibold text-slate-800">For {displayCompany}</p>
              <p className="text-[11px] text-slate-500 mt-5 border-t border-slate-300 pt-1">
                {settings.authorizedSignatory || 'Authorized Signatory'}
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (template === 'minimal') {
    return (
      <div className={`bg-white border border-slate-200 rounded-xl ${padClass} space-y-6 text-slate-900`}>
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="space-y-2">
            {logoUrl && (
              <img
                src={logoUrl}
                alt={displayCompany}
                className="h-10 w-auto max-w-[140px] object-contain"
              />
            )}
            <div>
              <h2 className="font-display text-xl font-bold tracking-tight text-slate-900">
                {displayCompany}
              </h2>
              {settings.companyAddress && (
                <p className="text-xs text-slate-500 mt-0.5 max-w-sm">{settings.companyAddress}</p>
              )}
              <p className="text-[11px] font-mono-tabular text-slate-500 mt-1">
                {[
                  displayGstin ? `GSTIN ${displayGstin}` : '',
                  settings.companyPhone,
                  settings.companyEmail,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>
          </div>

          <div className="text-right space-y-1">
            <p className={`text-xs font-bold uppercase tracking-widest ${theme.text}`}>Invoice</p>
            <p className="font-mono-tabular text-lg font-bold text-slate-900">
              {invoice.invoiceNumber}
            </p>
            <p className="text-xs font-mono-tabular text-slate-500">
              Issued {formatShortDate(invoice.issueDate)}
              {invoice.dueDate ? ` · Due ${formatShortDate(invoice.dueDate)}` : ''}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Billed To
            </p>
            <p className="text-sm font-semibold text-slate-900 mt-1">{invoice.customerName}</p>
            <p className="font-mono-tabular text-slate-600 mt-0.5">
              {invoice.customerPhone}
              {invoice.customerCity ? ` · ${invoice.customerCity}` : ''}
            </p>
          </div>
          {(displayUpi || settings.bankDetails) && (
            <div className="sm:text-right">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Payment Details
              </p>
              {displayUpi && (
                <p className="font-mono-tabular text-slate-800 mt-1">UPI: {displayUpi}</p>
              )}
              {settings.bankDetails && (
                <p className="text-slate-600 mt-0.5 whitespace-pre-line">{settings.bankDetails}</p>
              )}
            </div>
          )}
        </div>

        <table className="w-full text-left border-collapse text-xs sm:text-sm">
          <thead>
            <tr className="border-y border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
              <th className="py-2.5 font-semibold">Item</th>
              <th className="py-2.5 text-right font-semibold">Qty</th>
              <th className="py-2.5 text-right font-semibold">Rate</th>
              <th className="py-2.5 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invoice.items.map((item, i) => (
              <tr key={i}>
                <td className="py-3 text-slate-800">{item.description}</td>
                <td className="py-3 text-right font-mono-tabular text-slate-600">{item.qty}</td>
                <td className="py-3 text-right font-mono-tabular text-slate-600">
                  {formatINR(item.unitPrice)}
                </td>
                <td className="py-3 text-right font-mono-tabular font-semibold text-slate-900">
                  {formatINR(item.qty * item.unitPrice)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="flex justify-end">
          <div className="w-64 space-y-1.5 text-xs sm:text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span className="font-mono-tabular">{formatINR(invoice.subtotal)}</span>
            </div>
            {invoice.gstRate > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>GST ({invoice.gstRate}%)</span>
                <span className="font-mono-tabular">{formatINR(invoice.taxAmount)}</span>
              </div>
            )}
            <div className={`flex justify-between font-bold text-base pt-2.5 border-t-2 ${theme.border}`}>
              <span>Total Payable</span>
              <span className={`font-mono-tabular ${theme.text}`}>
                {formatINR(invoice.totalAmount)}
              </span>
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-100 flex flex-wrap items-end justify-between gap-4 text-xs text-slate-500">
          <p className="max-w-sm">{invoice.notes || settings.invoiceFooterNote}</p>
          {settings.authorizedSignatory && (
            <p className="font-medium text-slate-700">
              Authorized Signatory: {settings.authorizedSignatory}
            </p>
          )}
        </div>
      </div>
    );
  }

  // DEFAULT: 'modern' template
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden text-slate-900">
      {/* Accent Header Band */}
      <div className={`${theme.bg} text-white px-6 py-5 sm:px-8 flex flex-wrap items-center justify-between gap-4`}>
        <div className="flex items-center gap-3.5 min-w-0">
          {logoUrl && (
            <div className="bg-white rounded-lg p-1.5 shrink-0">
              <img
                src={logoUrl}
                alt={displayCompany}
                className="h-10 w-auto max-w-[110px] object-contain"
              />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight truncate">
              {displayCompany}
            </h2>
            {displayGstin && (
              <p className="text-xs font-mono-tabular text-white/80 mt-0.5">
                GSTIN: {displayGstin}
              </p>
            )}
          </div>
        </div>

        <div className="text-right">
          <p className="text-[11px] uppercase tracking-widest font-semibold text-white/75">
            Tax Invoice
          </p>
          <p className="font-mono-tabular text-lg font-bold mt-0.5">{invoice.invoiceNumber}</p>
        </div>
      </div>

      <div className={`${padClass} space-y-6`}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Bill To
            </p>
            <p className="text-sm font-semibold text-slate-900">{invoice.customerName}</p>
            <p className="font-mono-tabular text-slate-600">
              {invoice.customerPhone}
              {invoice.customerCity ? ` · ${invoice.customerCity}` : ''}
            </p>
          </div>
          <div className="sm:text-right space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Invoice Details
            </p>
            <p className="font-mono-tabular text-slate-700">
              Issue Date: <strong>{formatShortDate(invoice.issueDate)}</strong>
            </p>
            {invoice.dueDate && (
              <p className="font-mono-tabular text-slate-700">
                Due Date: <strong>{formatShortDate(invoice.dueDate)}</strong>
              </p>
            )}
            {settings.companyPhone && (
              <p className="font-mono-tabular text-slate-500">Support: {settings.companyPhone}</p>
            )}
          </div>
        </div>

        {settings.companyAddress && (
          <p className="text-xs text-slate-500 border-t border-slate-100 pt-3">
            <strong className="text-slate-700">Office:</strong> {settings.companyAddress}
            {settings.companyEmail ? ` · ${settings.companyEmail}` : ''}
          </p>
        )}

        <table className="w-full text-left border-collapse text-xs sm:text-sm">
          <thead>
            <tr className={`${theme.bgSoft} text-xs font-semibold text-slate-700`}>
              <th className="py-2.5 pl-3 pr-2 rounded-l-md">Description</th>
              <th className="py-2.5 px-2 text-right">Qty</th>
              <th className="py-2.5 px-2 text-right">Rate</th>
              <th className="py-2.5 pl-2 pr-3 text-right rounded-r-md">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {invoice.items.map((item, i) => (
              <tr key={i}>
                <td className="py-3 pl-3 pr-2 text-slate-800">{item.description}</td>
                <td className="py-3 px-2 text-right font-mono-tabular">{item.qty}</td>
                <td className="py-3 px-2 text-right font-mono-tabular">
                  {formatINR(item.unitPrice)}
                </td>
                <td className="py-3 pl-2 pr-3 text-right font-mono-tabular font-semibold">
                  {formatINR(item.qty * item.unitPrice)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end pt-2 border-t border-slate-100">
          <div className="text-xs text-slate-600 space-y-1.5">
            {displayUpi && (
              <p>
                Pay via UPI:{' '}
                <strong className="font-mono-tabular text-slate-900">{displayUpi}</strong>
              </p>
            )}
            {settings.bankDetails && (
              <p className="whitespace-pre-line text-slate-600">{settings.bankDetails}</p>
            )}
            {(invoice.notes || settings.invoiceFooterNote) && (
              <p className="text-[11px] text-slate-500">
                {invoice.notes || settings.invoiceFooterNote}
              </p>
            )}
          </div>

          <div className="sm:ml-auto w-full sm:w-64 space-y-1.5 text-xs sm:text-sm">
            <div className="flex justify-between text-slate-600">
              <span>Subtotal</span>
              <span className="font-mono-tabular">{formatINR(invoice.subtotal)}</span>
            </div>
            {invoice.gstRate > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>
                  GST ({invoice.gstRate}% = {halfGstRate}% + {halfGstRate}%)
                </span>
                <span className="font-mono-tabular">{formatINR(invoice.taxAmount)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-base pt-2 border-t border-slate-200">
              <span>Total</span>
              <span className={`font-mono-tabular ${theme.text}`}>
                {formatINR(invoice.totalAmount)}
              </span>
            </div>
            {settings.authorizedSignatory && (
              <p className="text-[11px] text-slate-500 text-right pt-3">
                Authorized Signatory: <strong>{settings.authorizedSignatory}</strong>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
