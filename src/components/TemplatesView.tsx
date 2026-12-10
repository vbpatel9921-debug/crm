import React, { useState } from 'react';
import { Check, Copy, Edit3, Plus, Trash2, X } from 'lucide-react';
import {
  BLUEPRINT_LIMITS,
  TEMPLATE_CATEGORY_LABELS,
  type ReplyTemplate,
  type TemplateCategory,
} from '../types/crm';
import {
  createTemplate,
  deleteTemplate,
  updateTemplate,
} from '../services/crmService';
import { interpolateTemplate } from '../utils/whatsapp';

interface Props {
  uid: string;
  templates: ReplyTemplate[];
  onNotify: (msg: string) => void;
}

const SAMPLE_PREVIEW_LEAD = {
  name: 'Rajesh Patel',
  campaignName: 'Winter Festival Offer — Gujarat CTWA',
  city: 'Ahmedabad',
  adName: 'Carousel Offer 20%',
};

export function TemplatesView({ uid, templates, onNotify }: Props) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ReplyTemplate | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TemplateCategory>('greeting');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setCategory('greeting');
    setBody(
      'Namaste {name} ji! {campaign} par inquiry karne ke liye dhanyavaad. Main aapko abhi details aur pricing bhejta hu.',
    );
    setError(null);
    setModalOpen(true);
  };

  const openEdit = (tpl: ReplyTemplate) => {
    setEditing(tpl);
    setTitle(tpl.title);
    setCategory(tpl.category);
    setBody(tpl.body);
    setError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = { title, category, body };
      if (editing) {
        await updateTemplate(editing.id, payload);
        onNotify(`Updated template "${title.trim()}".`);
      } else {
        await createTemplate(uid, payload);
        onNotify(`Created template "${title.trim()}".`);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save template.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (tpl: ReplyTemplate) => {
    try {
      await navigator.clipboard.writeText(tpl.body);
      setCopiedId(tpl.id);
      setTimeout(() => setCopiedId(null), 1800);
      onNotify('Copied template text.');
    } catch {
      onNotify('Unable to copy text.');
    }
  };

  const handleDelete = async (tpl: ReplyTemplate) => {
    await deleteTemplate(tpl.id);
    setDeletingId(null);
    onNotify(`Deleted template "${tpl.title}".`);
  };

  const insertToken = (token: string) => {
    setBody((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${token}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">
            WhatsApp Quick-Reply Templates
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Use variables <code className="font-mono-tabular text-slate-700">{'{name}'}</code>,{' '}
            <code className="font-mono-tabular text-slate-700">{'{campaign}'}</code>, and{' '}
            <code className="font-mono-tabular text-slate-700">{'{city}'}</code> to personalize replies automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Template
        </button>
      </div>

      {templates.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <h3 className="font-display text-base font-semibold text-slate-900">
            No WhatsApp templates saved yet
          </h3>
          <p className="text-sm text-slate-600 mt-1.5 max-w-md mx-auto">
            Create reusable English or Hinglish reply scripts so you can respond to every new Facebook Ad lead within seconds.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Create First Template
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {templates.map((tpl) => (
            <article
              key={tpl.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      {tpl.title}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {TEMPLATE_CATEGORY_LABELS[tpl.category]}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopy(tpl)}
                      title="Copy template"
                      className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                    >
                      {copiedId === tpl.id ? (
                        <Check className="w-4 h-4 text-emerald-700" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(tpl)}
                      title="Edit template"
                      className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingId(tpl.id)}
                      title="Delete template"
                      className="p-1.5 text-slate-500 hover:text-rose-700 rounded hover:bg-slate-100 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <p className="text-sm text-slate-700 whitespace-pre-line leading-relaxed bg-slate-50 rounded-lg p-3.5 border border-slate-100">
                  {tpl.body}
                </p>
              </div>

              {deletingId === tpl.id && (
                <div className="flex items-center justify-between pt-3 border-t border-slate-100 text-xs">
                  <span className="text-rose-700 font-medium">Delete this template?</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setDeletingId(null)}
                      className="px-2.5 py-1 text-slate-600 border border-slate-200 rounded cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(tpl)}
                      className="px-2.5 py-1 font-semibold text-white bg-rose-600 rounded cursor-pointer"
                    >
                      Confirm
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Template Create/Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="tpl-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl my-8 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 id="tpl-modal-title" className="font-display text-base font-semibold text-slate-900">
                {editing ? 'Edit Reply Template' : 'New WhatsApp Reply Template'}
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Template Title *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.templateTitleMax}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Instant First Reply"
                    className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as TemplateCategory)}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                  >
                    {(Object.keys(TEMPLATE_CATEGORY_LABELS) as TemplateCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {TEMPLATE_CATEGORY_LABELS[cat]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-medium text-slate-700">
                    Message Body *
                  </label>
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="text-slate-500">Insert:</span>
                    {['{name}', '{campaign}', '{city}'].map((token) => (
                      <button
                        key={token}
                        type="button"
                        onClick={() => insertToken(token)}
                        className="px-2 py-0.5 font-mono-tabular text-slate-700 bg-slate-100 rounded hover:bg-slate-200 cursor-pointer"
                      >
                        {token}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={4}
                  required
                  maxLength={BLUEPRINT_LIMITS.templateBodyMax}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-emerald-700"
                />
              </div>

              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                <p className="text-xs font-medium text-slate-500 mb-1">
                  Live Preview (for sample lead “Rajesh Patel”)
                </p>
                <p className="text-sm text-slate-800 whitespace-pre-line">
                  {interpolateTemplate(body, SAMPLE_PREVIEW_LEAD) || 'Preview will appear here...'}
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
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
                  {saving ? 'Saving...' : editing ? 'Save Template' : 'Create Template'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
