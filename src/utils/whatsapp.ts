import type { Lead } from '../types/crm';

export const DEFAULT_VISITING_CARD_REQUEST_MSG =
  'Namaste {name} ji! Aapke WhatsApp message ke liye dhanyavaad. Kripya apna Visiting Card yahan photo bhej dijiye taaki hum aapki firm aur contact details save karke aapko best rate share kar sakein.';

export function cleanPhoneForWhatsApp(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 10) {
    return `91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return `91${digits.slice(1)}`;
  }
  return digits;
}

export function buildWhatsAppUrl(phone: string, message?: string): string {
  const cleanDigits = cleanPhoneForWhatsApp(phone);
  if (!cleanDigits) return 'https://wa.me/';
  if (message && message.trim().length > 0) {
    return `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message.trim())}`;
  }
  return `https://wa.me/${cleanDigits}`;
}

export function interpolateTemplate(
  body: string,
  lead: Pick<Lead, 'name' | 'campaignName' | 'city' | 'adName'> & { firmName?: string },
): string {
  const firstName = lead.name.trim().split(/\s+/)[0] || 'there';
  return body
    .replace(/\{name\}/gi, firstName)
    .replace(/\{fullname\}/gi, lead.name.trim() || 'there')
    .replace(/\{firm\}/gi, lead.firmName?.trim() || 'your business')
    .replace(/\{campaign\}/gi, lead.campaignName.trim() || 'our Facebook ad')
    .replace(/\{city\}/gi, lead.city.trim() || 'your area')
    .replace(/\{ad\}/gi, lead.adName.trim() || 'our offer');
}

export function formatINR(amount: number): string {
  if (!Number.isFinite(amount)) return '₹0';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysISO(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export type FollowUpUrgency = 'overdue' | 'today' | 'upcoming' | 'none';

export function getFollowUpStatus(dateStr: string): FollowUpUrgency {
  if (!dateStr) return 'none';
  const today = getTodayISO();
  if (dateStr < today) return 'overdue';
  if (dateStr === today) return 'today';
  return 'upcoming';
}

export function formatShortDate(dateStr: string): string {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  });
}

export function formatTimestamp(ts?: { toDate?: () => Date } | null): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Just now';
  const date = ts.toDate();
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export interface ParsedWhatsAppLead {
  name: string;
  phone: string;
  city: string;
  campaignHint: string;
  message: string;
}

export function parseWhatsAppSnippet(rawText: string): ParsedWhatsAppLead {
  const text = rawText.trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const phoneMatch = text.match(/(?:\+?\d{1,3}[\s-]?)?(?:\d[\s-]?){10,12}/);
  let phone = '';
  if (phoneMatch) {
    const digitsOnly = phoneMatch[0].replace(/\D/g, '');
    if (digitsOnly.length === 10) {
      phone = `+91 ${digitsOnly.slice(0, 5)} ${digitsOnly.slice(5)}`;
    } else if (digitsOnly.length === 12 && digitsOnly.startsWith('91')) {
      phone = `+91 ${digitsOnly.slice(2, 7)} ${digitsOnly.slice(7)}`;
    } else {
      phone = phoneMatch[0].trim();
    }
  }

  const nameLabel = text.match(/(?:name|naam|from|customer)\s*[:-]\s*([^\n|,]+)/i);
  const cityLabel = text.match(/(?:city|location|area|shahar)\s*[:-]\s*([^\n|,]+)/i);
  const campaignLabel = text.match(/(?:ad|campaign|offer|source|ref)\s*[:-]\s*([^\n|,]+)/i);

  let name = nameLabel ? nameLabel[1].trim() : '';
  if (!name) {
    const waExportMatch = text.match(/\]\s*([^:+\d][^:]{1,40}):/);
    if (waExportMatch) {
      name = waExportMatch[1].trim();
    } else if (lines.length > 0) {
      const candidate = lines.find(
        (l) => l.length <= 45 && !/\d{6,}/.test(l) && !/^(hi|hello|hey|price|details)/i.test(l),
      );
      if (candidate) name = candidate;
    }
  }

  const city = cityLabel ? cityLabel[1].trim() : '';
  const campaignHint = campaignLabel ? campaignLabel[1].trim() : '';

  const cleanedMessage = text
    .replace(/^\[[^\]]+\]\s*[^:]+:\s*/gm, '')
    .trim()
    .slice(0, 500);

  return {
    name: name.slice(0, 120),
    phone: phone.slice(0, 24),
    city: city.slice(0, 80),
    campaignHint: campaignHint.slice(0, 120),
    message: cleanedMessage,
  };
}

export function exportLeadsToCsv(leads: Lead[]): void {
  const headers = [
    'Name',
    'Firm Name',
    'WhatsApp Phone',
    'City',
    'Visiting Card Status',
    'Source',
    'Campaign',
    'Ad Creative',
    'Stage',
    'Deal Value (INR)',
    'Next Follow-up',
    'Last WhatsApp Message',
    'Notes',
  ];

  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = leads.map((lead) =>
    [
      lead.name,
      lead.firmName ?? '',
      lead.phone,
      lead.city,
      lead.visitingCardStatus ?? 'pending_card',
      lead.source,
      lead.campaignName,
      lead.adName,
      lead.stage,
      lead.dealValue,
      lead.nextFollowUp,
      lead.lastMessage,
      lead.notes,
    ]
      .map(escapeCsv)
      .join(','),
  );

  const csvContent = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `adflow-whatsapp-leads-${getTodayISO()}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
