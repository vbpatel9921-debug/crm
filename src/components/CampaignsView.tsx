import React, { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  Copy,
  Edit3,
  ExternalLink,
  Link2,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BLUEPRINT_LIMITS,
  PLATFORM_LABELS,
  type Campaign,
  type CampaignPlatform,
  type CampaignStatus,
  type Lead,
} from '../types/crm';
import {
  createCampaign,
  deleteCampaign,
  updateCampaign,
  updateCampaignStatus,
} from '../services/crmService';
import { buildWhatsAppUrl, formatINR } from '../utils/whatsapp';

interface Props {
  uid: string;
  campaigns: Campaign[];
  leads: Lead[];
  onNotify: (msg: string) => void;
}

export function CampaignsView({ uid, campaigns, leads, onNotify }: Props) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Campaign | null>(null);

  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<CampaignPlatform>('facebook_ctwa');
  const [adSpend, setAdSpend] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [prefillMessage, setPrefillMessage] = useState('');
  const [status, setStatus] = useState<CampaignStatus>('active');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const campaignStats = useMemo(() => {
    return campaigns.map((camp) => {
      const campLeads = leads.filter((l) => l.campaignId === camp.id);
      const totalLeads = campLeads.length;
      const wonLeads = campLeads.filter((l) => l.stage === 'won');
      const wonCount = wonLeads.length;
      const revenue = wonLeads.reduce((s, l) => s + (l.dealValue || 0), 0);
      const cpl = totalLeads > 0 ? Math.round(camp.adSpend / totalLeads) : 0;
      const convRate = totalLeads > 0 ? Math.round((wonCount / totalLeads) * 100) : 0;
      const roas = camp.adSpend > 0 ? (revenue / camp.adSpend).toFixed(1) : '—';
      const ctwaUrl = camp.whatsappNumber
        ? buildWhatsAppUrl(camp.whatsappNumber, camp.prefillMessage)
        : '';
      return {
        camp,
        totalLeads,
        wonCount,
        revenue,
        cpl,
        convRate,
        roas,
        ctwaUrl,
      };
    });
  }, [campaigns, leads]);

  const totals = useMemo(() => {
    const spend = campaigns.reduce((s, c) => s + (c.adSpend || 0), 0);
    const attributedLeads = leads.filter((l) => Boolean(l.campaignId)).length;
    const revenue = leads
      .filter((l) => Boolean(l.campaignId) && l.stage === 'won')
      .reduce((s, l) => s + (l.dealValue || 0), 0);
    const avgCpl = attributedLeads > 0 ? Math.round(spend / attributedLeads) : 0;
    return { spend, attributedLeads, revenue, avgCpl };
  }, [campaigns, leads]);

  const chartData = useMemo(
    () =>
      campaignStats.slice(0, 6).map((item) => ({
        name:
          item.camp.name.length > 22
            ? `${item.camp.name.slice(0, 22)}…`
            : item.camp.name,
        Leads: item.totalLeads,
        Won: item.wonCount,
      })),
    [campaignStats],
  );

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setPlatform('facebook_ctwa');
    setAdSpend('');
    setWhatsappNumber('+91 ');
    setPrefillMessage('Hi, I saw your Facebook ad and want pricing details.');
    setStatus('active');
    setError(null);
    setModalOpen(true);
  };

  const openEditModal = (camp: Campaign) => {
    if (camp.status === 'archived') {
      onNotify('Archived campaigns are locked from edits.');
      return;
    }
    setEditing(camp);
    setName(camp.name);
    setPlatform(camp.platform);
    setAdSpend(String(camp.adSpend || ''));
    setWhatsappNumber(camp.whatsappNumber);
    setPrefillMessage(camp.prefillMessage);
    setStatus(camp.status);
    setError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name,
        platform,
        adSpend: Number(adSpend) || 0,
        whatsappNumber,
        prefillMessage,
        status,
      };
      if (editing) {
        await updateCampaign(editing.id, payload);
        onNotify(`Updated campaign "${name.trim()}".`);
      } else {
        await createCampaign(uid, payload);
        onNotify(`Created campaign "${name.trim()}".`);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save campaign.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopyLink = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
      onNotify('Copied Click-to-WhatsApp ad link.');
    } catch {
      onNotify('Could not copy link to clipboard.');
    }
  };

  const handleArchive = async (camp: Campaign) => {
    await updateCampaignStatus(camp.id, 'archived');
    onNotify(`Archived "${camp.name}".`);
  };

  const handleDelete = async (camp: Campaign) => {
    await deleteCampaign(camp.id);
    setDeletingId(null);
    onNotify(`Deleted campaign "${camp.name}".`);
  };

  const previewUrl = whatsappNumber.replace(/\D/g, '').length >= 6
    ? buildWhatsAppUrl(whatsappNumber, prefillMessage)
    : '';

  return (
    <div className="space-y-6">
      {/* Campaign Summary KPIs */}
      <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Total Ad Spend</p>
          <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1.5">
            {formatINR(totals.spend)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Across {campaigns.length} campaigns
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Tracked Ad Leads</p>
          <p className="font-mono-tabular text-2xl font-semibold text-blue-700 mt-1.5">
            {totals.attributedLeads}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Linked to Meta campaigns
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Avg. Cost Per Lead</p>
          <p className="font-mono-tabular text-2xl font-semibold text-slate-900 mt-1.5">
            {totals.avgCpl > 0 ? formatINR(totals.avgCpl) : '—'}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Spend ÷ tracked leads
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500">Campaign Revenue</p>
          <p className="font-mono-tabular text-2xl font-semibold text-emerald-700 mt-1.5">
            {formatINR(totals.revenue)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {totals.spend > 0
              ? `${(totals.revenue / totals.spend).toFixed(1)}x blended ROAS`
              : 'Add spend to see ROAS'}
          </p>
        </div>
      </div>

      {/* Header Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            Facebook &amp; Instagram Click-to-WhatsApp Campaigns
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Generate unique pre-filled WhatsApp ad links so you instantly know which Facebook Ad sent every inquiry.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Campaign &amp; WA Link
        </button>
      </div>

      {/* Chart + Table */}
      {campaigns.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <h3 className="font-display text-base font-semibold text-slate-900">
            No Facebook Ad campaigns added yet
          </h3>
          <p className="text-sm text-slate-600 mt-1.5 max-w-md mx-auto">
            Create your first campaign to track ad spend, calculate Cost Per Lead (CPL), and build a custom Click-to-WhatsApp tracking URL for Meta Ads Manager.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Create First Campaign
          </button>
        </div>
      ) : (
        <>
          {/* Leads vs Won Chart */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Leads vs. Closed Deals by Campaign
              </h3>
              <div className="flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-blue-600 inline-block" />
                  Total Leads
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                  Won Deals
                </span>
              </div>
            </div>
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} barGap={6}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12, fill: '#64748b' }}
                    axisLine={{ stroke: '#e2e8f0' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 12, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#ffffff',
                      border: '1px solid #e2e8f0',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="Leads" fill="#1d4ed8" radius={[4, 4, 0, 0]} maxBarSize={36} />
                  <Bar dataKey="Won" fill="#15803d" radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Campaign Performance & Tracking Links Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 pl-5 pr-3">Campaign &amp; Tracking Link</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3 text-right">Spend</th>
                    <th className="py-3 px-3 text-right">Leads</th>
                    <th className="py-3 px-3 text-right">CPL</th>
                    <th className="py-3 px-3 text-right">Won / Conv.</th>
                    <th className="py-3 px-3 text-right">Revenue</th>
                    <th className="py-3 pl-3 pr-5 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {campaignStats.map(
                    ({
                      camp,
                      totalLeads,
                      wonCount,
                      revenue,
                      cpl,
                      convRate,
                      roas,
                      ctwaUrl,
                    }) => (
                      <tr key={camp.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 pl-5 pr-3 max-w-[300px]">
                          <div className="font-medium text-slate-900 truncate">
                            {camp.name}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 truncate">
                            {PLATFORM_LABELS[camp.platform]}
                          </div>
                          {ctwaUrl && (
                            <div className="flex items-center gap-2 mt-1.5">
                              <button
                                type="button"
                                onClick={() => void handleCopyLink(camp.id, ctwaUrl)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 cursor-pointer"
                              >
                                {copiedId === camp.id ? (
                                  <>
                                    <Check className="w-3.5 h-3.5" />
                                    Copied WA Ad Link
                                  </>
                                ) : (
                                  <>
                                    <Link2 className="w-3.5 h-3.5" />
                                    Copy WA Ad Link
                                  </>
                                )}
                              </button>
                              <a
                                href={ctwaUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-xs text-slate-500 hover:text-slate-800"
                              >
                                Test
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-3 whitespace-nowrap text-xs font-semibold">
                          {camp.status === 'active' && (
                            <span className="text-emerald-700">Active</span>
                          )}
                          {camp.status === 'paused' && (
                            <span className="text-amber-700">Paused</span>
                          )}
                          {camp.status === 'archived' && (
                            <span className="text-slate-500">Archived (Locked)</span>
                          )}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono-tabular text-slate-700 whitespace-nowrap">
                          {formatINR(camp.adSpend)}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono-tabular font-medium text-slate-900 whitespace-nowrap">
                          {totalLeads}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono-tabular text-slate-700 whitespace-nowrap">
                          {cpl > 0 ? formatINR(cpl) : '—'}
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono-tabular text-slate-700 whitespace-nowrap">
                          {wonCount} ({convRate}%)
                        </td>

                        <td className="py-3.5 px-3 text-right font-mono-tabular whitespace-nowrap">
                          <div className="font-semibold text-emerald-700">
                            {formatINR(revenue)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            ROAS: {roas === '—' ? '—' : `${roas}x`}
                          </div>
                        </td>

                        <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                          {deletingId === camp.id ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDeletingId(null)}
                                className="px-2 py-1 text-xs text-slate-600 border border-slate-200 rounded cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDelete(camp)}
                                className="px-2 py-1 text-xs font-semibold text-white bg-rose-600 rounded cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              {camp.status !== 'archived' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(camp)}
                                    title="Edit campaign"
                                    className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleArchive(camp)}
                                    title="Archive campaign"
                                    className="p-1.5 text-slate-500 hover:text-amber-700 rounded hover:bg-slate-100 cursor-pointer"
                                  >
                                    <Archive className="w-4 h-4" />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => setDeletingId(camp.id)}
                                title="Delete campaign"
                                className="p-1.5 text-slate-500 hover:text-rose-700 rounded hover:bg-slate-100 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Campaign Create/Edit + CTWA Link Builder Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="campaign-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl my-8 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 id="campaign-modal-title" className="font-display text-base font-semibold text-slate-900">
                {editing ? 'Edit Ad Campaign' : 'New Facebook / Meta Ad Campaign'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              {error && (
                <div className="px-3 py-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Campaign Name *
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.campaignNameMax}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Diwali Discount — Gujarat CTWA"
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Ad Platform
                  </label>
                  <select
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value as CampaignPlatform)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  >
                    {(Object.keys(PLATFORM_LABELS) as CampaignPlatform[]).map((p) => (
                      <option key={p} value={p}>
                        {PLATFORM_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Ad Spend (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={BLUEPRINT_LIMITS.maxAmount}
                    value={adSpend}
                    onChange={(e) => setAdSpend(e.target.value)}
                    placeholder="15000"
                    className="w-full px-3 py-2 text-sm font-mono-tabular text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Status
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as CampaignStatus)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  >
                    <option value="active">Active</option>
                    <option value="paused">Paused</option>
                    <option value="archived">Archived (Lock)</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 space-y-3">
                <p className="text-xs font-semibold text-slate-800">
                  Click-to-WhatsApp Ad Link Builder
                </p>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Your Business WhatsApp Number
                  </label>
                  <input
                    type="tel"
                    maxLength={BLUEPRINT_LIMITS.leadPhoneMax}
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    placeholder="+91 98250 11223"
                    className="w-full px-3 py-2 text-sm font-mono-tabular text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Pre-filled WhatsApp Greeting (for Meta Ad CTA)
                  </label>
                  <textarea
                    rows={2}
                    maxLength={BLUEPRINT_LIMITS.prefillMessageMax}
                    value={prefillMessage}
                    onChange={(e) => setPrefillMessage(e.target.value)}
                    placeholder="Hi, I saw your Facebook ad for [Offer]. Please send details."
                    className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>

                {previewUrl && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-600">
                        Generated Ad Destination URL
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyLink('preview', previewUrl)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedId === 'preview' ? 'Copied' : 'Copy URL'}
                      </button>
                    </div>
                    <p className="text-xs font-mono-tabular text-slate-700 break-all">
                      {previewUrl}
                    </p>
                  </div>
                )}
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
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Campaign'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
