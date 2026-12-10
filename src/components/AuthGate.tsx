import { useState } from 'react';
import {
  Bot,
  CreditCard,
  FileSpreadsheet,
  GitBranch,
  LogIn,
  MessageCircle,
  Receipt,
} from 'lucide-react';
import { signInWithGoogle } from '../firebase';

export function AuthGate() {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      if (!msg.includes('popup-closed-by-user')) {
        setError(msg);
      }
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6">
      <div className="max-w-4xl w-full mx-auto grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-2xl overflow-hidden">
        {/* Left Feature Summary */}
        <div className="lg:col-span-7 p-8 sm:p-10 bg-slate-900 text-white flex flex-col justify-between gap-8">
          <div className="space-y-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              AdFlow WA CRM
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight leading-snug">
              Facebook Ad &amp; WhatsApp Lead CRM with AI Visiting Card Capture
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Manage every lead coming from Meta Click-to-WhatsApp ads and shareable Ad Forms — automatically request visiting cards, scan cards into leads, move deals across your pipeline, and send GST invoices on WhatsApp.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-200">
            <div className="flex items-start gap-2.5">
              <CreditCard className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-white">Visiting Card Auto-Capture</p>
                <p className="text-slate-400 mt-0.5">
                  Auto-request missing cards &amp; OCR scan Name, Firm, Phone into New Leads
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <Bot className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-white">WhatsApp Web AI Finder</p>
                <p className="text-slate-400 mt-0.5">
                  Extract leads from pasted chats, .txt exports, or screenshots
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-white">Meta Ad Public Lead Forms</p>
                <p className="text-slate-400 mt-0.5">
                  Copy form link into Facebook Ads — submissions land in CRM automatically
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5">
              <GitBranch className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-white">Sales Pipeline &amp; GST Billing</p>
                <p className="text-slate-400 mt-0.5">
                  Drag-and-drop stages, follow-up alerts, and WhatsApp GST invoices
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right Sign-in Box */}
        <div className="lg:col-span-5 p-8 sm:p-10 flex flex-col justify-center space-y-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-emerald-700 font-semibold text-xs">
              <MessageCircle className="w-4 h-4" />
              <span>Workspace Sign In</span>
            </div>
            <h2 className="font-display text-xl font-bold text-slate-900">
              Open your CRM workspace
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Sign in with Google to access your private Firestore leads, Meta Ad Forms, AI Agent, and GST invoices across devices.
            </p>
          </div>

          {error && (
            <div className="p-3 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg">
              {error}
            </div>
          )}

          <button
            type="button"
            disabled={signingIn}
            onClick={() => void handleGoogleSignIn()}
            className="w-full inline-flex items-center justify-center gap-2.5 px-5 py-3 text-sm font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            {signingIn ? 'Signing in...' : 'Continue with Google'}
          </button>

          <div className="pt-4 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-500">
            <Receipt className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>Your leads and invoices remain isolated to your Google account.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
