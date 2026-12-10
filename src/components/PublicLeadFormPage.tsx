import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, MessageCircle, Send } from 'lucide-react';
import { getPublicLeadForm, submitPublicFormLead } from '../services/crmService';
import { BLUEPRINT_LIMITS, type LeadForm } from '../types/crm';
import { buildWhatsAppUrl } from '../utils/whatsapp';

interface Props {
  formId: string;
}

export function PublicLeadFormPage({ formId }: Props) {
  const [form, setForm] = useState<LeadForm | null>(null);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState('');
  const [firmName, setFirmName] = useState('');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [requirement, setRequirement] = useState('');
  const [customAnswer, setCustomAnswer] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    getPublicLeadForm(formId)
      .then((data) => {
        if (!active) return;
        setForm(data && data.active ? data : null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [formId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setSubmitting(true);
    setError(null);
    try {
      await submitPublicFormLead(form, {
        name,
        firmName,
        phone,
        city,
        requirement,
        customAnswer,
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit form. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <p className="text-sm text-slate-500">Loading inquiry form...</p>
      </div>
    );
  }

  if (!form) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-8 text-center space-y-2">
          <h1 className="font-display text-lg font-bold text-slate-900">
            This inquiry form is unavailable
          </h1>
          <p className="text-sm text-slate-600">
            The link may have been paused or removed by the business owner.
          </p>
        </div>
      </div>
    );
  }

  const waRedirectUrl = form.whatsappNumber
    ? buildWhatsAppUrl(
        form.whatsappNumber,
        `Namaste ${form.businessName}! Maine aapka "${form.title}" form fill kiya hai.\nName: ${name}${
          firmName ? `\nFirm: ${firmName}` : ''
        }${city ? `\nCity: ${city}` : ''}${requirement ? `\nRequirement: ${requirement}` : ''}`,
      )
    : '';

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4 flex items-center justify-center">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full overflow-hidden">
        <div className="px-6 py-6 sm:px-8 border-b border-slate-200 bg-slate-900 text-white space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
            {form.businessName}
          </p>
          <h1 className="font-display text-xl sm:text-2xl font-bold leading-snug">
            {form.headline}
          </h1>
          {form.description && (
            <p className="text-sm text-slate-300 leading-relaxed pt-1">{form.description}</p>
          )}
        </div>

        {submitted ? (
          <div className="p-8 text-center space-y-5">
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
            <div className="space-y-1.5">
              <h2 className="font-display text-lg font-bold text-slate-900">
                Inquiry Submitted Successfully
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">{form.thankYouMessage}</p>
            </div>

            {form.redirectToWhatsapp && waRedirectUrl && (
              <div className="pt-2">
                <a
                  href={waRedirectUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 w-full px-5 py-3 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  Continue on WhatsApp Now
                  <ExternalLink className="w-3.5 h-3.5 opacity-80" />
                </a>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-4">
            {error && (
              <div className="p-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
                {error}
              </div>
            )}

            <div>
              <label htmlFor="pub-name" className="block text-xs font-medium text-slate-700 mb-1">
                Full Name *
              </label>
              <input
                id="pub-name"
                type="text"
                required
                maxLength={BLUEPRINT_LIMITS.leadNameMax}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Enter your name"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
            </div>

            <div>
              <label htmlFor="pub-firm" className="block text-xs font-medium text-slate-700 mb-1">
                Firm / Business Name (optional)
              </label>
              <input
                id="pub-firm"
                type="text"
                maxLength={BLUEPRINT_LIMITS.firmNameMax}
                value={firmName}
                onChange={(e) => setFirmName(e.target.value)}
                placeholder="e.g. Patel Traders"
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
            </div>

            <div>
              <label htmlFor="pub-phone" className="block text-xs font-medium text-slate-700 mb-1">
                WhatsApp Mobile Number *
              </label>
              <input
                id="pub-phone"
                type="tel"
                required
                maxLength={BLUEPRINT_LIMITS.leadPhoneMax}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98250 12345"
                className="w-full px-3.5 py-2.5 text-sm font-mono-tabular text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
              />
            </div>

            {form.askCity && (
              <div>
                <label htmlFor="pub-city" className="block text-xs font-medium text-slate-700 mb-1">
                  City / Location
                </label>
                <input
                  id="pub-city"
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.leadCityMax}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="e.g. Ahmedabad, Surat, Mumbai"
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
            )}

            {form.askRequirement && (
              <div>
                <label htmlFor="pub-req" className="block text-xs font-medium text-slate-700 mb-1">
                  Your Requirement / Inquiry
                </label>
                <textarea
                  id="pub-req"
                  rows={3}
                  maxLength={300}
                  value={requirement}
                  onChange={(e) => setRequirement(e.target.value)}
                  placeholder="Tell us what you are looking for..."
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
            )}

            {form.customQuestion && (
              <div>
                <label htmlFor="pub-custom" className="block text-xs font-medium text-slate-700 mb-1">
                  {form.customQuestion}
                </label>
                <input
                  id="pub-custom"
                  type="text"
                  maxLength={180}
                  value={customAnswer}
                  onChange={(e) => setCustomAnswer(e.target.value)}
                  placeholder="Your answer..."
                  className="w-full px-3.5 py-2.5 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors disabled:opacity-60 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {submitting ? 'Submitting...' : form.submitButtonText || 'Submit Inquiry'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
