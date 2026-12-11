import type { Lead } from '../types/crm';

const GENERIC_NAMES = new Set([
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

/**
 * Normalizes a phone number to a canonical comparison key so formats like
 * "+91 98250 12345", "09825012345", "919825012345", and "98250-12345"
 * all produce the exact same key ("9825012345").
 */
export function normalizePhoneKey(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  let digits = rawPhone.replace(/\D/g, '');
  // Strip leading zeros (e.g., 09825012345 or 00919825012345)
  digits = digits.replace(/^0+/, '');
  if (digits.length < 6) return '';
  // For standard Indian / international mobile numbers (>= 10 digits), compare last 10 digits
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits;
}

/**
 * Extracts all phone keys found in a string (e.g. primary phone, alt phone, or notes).
 */
export function extractPhoneKeysFromText(text?: string | null): string[] {
  if (!text) return [];
  const matches = text.match(/(?:\+?\d[\d\s\-()]{8,16}\d)/g);
  if (!matches) return [];
  const keys = new Set<string>();
  for (const m of matches) {
    const key = normalizePhoneKey(m);
    if (key.length >= 8) keys.add(key);
  }
  return Array.from(keys);
}

/**
 * Normalizes party name or firm name for case-insensitive, punctuation-insensitive matching.
 */
export function normalizeIdentityText(raw?: string | null): string {
  if (!raw) return '';
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || GENERIC_NAMES.has(cleaned)) return '';
  return cleaned;
}

export interface LeadIdentityCandidate {
  phone?: string;
  altPhone?: string;
  name?: string;
  firmName?: string;
}

export interface DuplicateMatchResult {
  lead: Lead;
  reason: 'phone' | 'name_and_firm' | 'party_name' | 'firm_name';
}

/**
 * Checks whether an incoming Visiting Card / Lead candidate already exists in the CRM
 * by matching mobile number (primary or alternate), Party Name, or Firm Name.
 */
export function findDuplicateLead(
  leads: Lead[],
  candidate: LeadIdentityCandidate,
): DuplicateMatchResult | null {
  const candPhones = new Set<string>();
  const primaryPhoneKey = normalizePhoneKey(candidate.phone);
  const altPhoneKey = normalizePhoneKey(candidate.altPhone);
  if (primaryPhoneKey) candPhones.add(primaryPhoneKey);
  if (altPhoneKey) candPhones.add(altPhoneKey);

  const candName = normalizeIdentityText(candidate.name);
  const candFirm = normalizeIdentityText(candidate.firmName);

  // 1. Strict Mobile Number match (primary phone, or alt phone recorded in notes)
  if (candPhones.size > 0) {
    for (const lead of leads) {
      const leadPhoneKey = normalizePhoneKey(lead.phone);
      if (leadPhoneKey && candPhones.has(leadPhoneKey)) {
        return { lead, reason: 'phone' };
      }
      if (lead.notes) {
        const notePhones = extractPhoneKeysFromText(lead.notes);
        if (notePhones.some((k) => candPhones.has(k))) {
          return { lead, reason: 'phone' };
        }
      }
    }
  }

  // 2. Party Name + Firm Name match (catches duplicate cards even if OCR misread a phone digit or used 2nd SIM)
  for (const lead of leads) {
    const leadName = normalizeIdentityText(lead.name);
    const leadFirm = normalizeIdentityText(lead.firmName);

    if (candName && candFirm && leadName && leadFirm && candName === leadName && candFirm === leadFirm) {
      return { lead, reason: 'name_and_firm' };
    }

    // Same Party Name (>= 4 chars, non-generic) when firm matches or one side doesn't have firm
    if (
      candName &&
      candName.length >= 4 &&
      leadName &&
      candName === leadName &&
      (!candFirm || !leadFirm || candFirm === leadFirm)
    ) {
      return { lead, reason: 'party_name' };
    }

    // Same Firm Name (>= 4 chars) when person name is missing/generic or also matches
    if (
      candFirm &&
      candFirm.length >= 4 &&
      leadFirm &&
      candFirm === leadFirm &&
      (!candName || !leadName || candName === leadName)
    ) {
      return { lead, reason: 'firm_name' };
    }
  }

  return null;
}

/**
 * Merges new visiting card notes into existing notes without ever duplicating lines.
 */
export function mergeUniqueNotes(existingNotes: string, newNoteLine: string): string {
  const existing = (existingNotes || '').trim();
  const addition = (newNoteLine || '').trim();
  if (!addition) return existing;
  if (!existing) return addition;
  if (existing.toLowerCase().includes(addition.toLowerCase())) {
    return existing;
  }
  return `${existing}\n${addition}`;
}
