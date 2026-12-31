import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ShieldAlert, X } from 'lucide-react';

// Shown instead of a normal error when a plan/subscription request comes back
// with { code: 'IP_BLOCKED' } (settings.js's /subscription-requests — the
// admin-managed IP blocklist, see services/accessBlockService.js). Surfaces
// the admin's block reason and a way out to the Privacy Policy page, rather
// than a generic "failed to send request" message.
export default function IpBlockedModal({ reason, onClose }) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="relative w-full max-w-sm rounded-2xl border border-slate-200/80 bg-white p-6 text-center shadow-2xl shadow-slate-950/40 dark:border-white/10 dark:bg-slate-900">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X size={15} />
        </button>

        <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-red-100 dark:bg-red-950/40">
          <ShieldAlert className="h-6 w-6 text-red-600 dark:text-red-400" />
        </span>

        <h3 className="text-base font-bold text-slate-900 dark:text-white">{t('ipBlockedModal.title')}</h3>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{t('ipBlockedModal.message')}</p>

        {reason && (
          <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2.5 text-left text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
            <span className="font-semibold">{t('ipBlockedModal.reasonLabel')}:</span> {reason}
          </p>
        )}

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => navigate('/privacy')}
            className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 py-2.5 text-sm font-semibold text-white shadow-lg shadow-cyan-500/20 transition hover:opacity-90"
          >
            {t('ipBlockedModal.goToPolicy')}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-50 dark:border-white/10 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {t('ipBlockedModal.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
