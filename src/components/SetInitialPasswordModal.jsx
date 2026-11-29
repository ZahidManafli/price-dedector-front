import React, { useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { authAPI } from '../services/api';

// Mandatory one-time onboarding step — mounted once in App.jsx, shown
// whenever a logged-in user's account has password_reset_required set
// (every brand-new account created after a plan payment gets an
// auto-generated password it never chose itself; see
// adminController.js's runApproveSubscriptionRequest and
// routes/payments.js's post-payment auto-login exchange, which is how most
// of these users reach the dashboard in the first place). Deliberately has
// no close button and no backdrop-dismiss, same as BirthdayModal. Once set,
// AuthContext.patchUser() updates the cached user object directly so this
// never shows again this session.
export default function SetInitialPasswordModal() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { patchUser } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      setError(t('setInitialPasswordModal.tooShort'));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('setInitialPasswordModal.mismatch'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await authAPI.setInitialPassword(newPassword, confirmPassword);
      patchUser({ passwordResetRequired: false });
    } catch (err) {
      setError(err?.response?.data?.error || t('setInitialPasswordModal.failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 px-4">
      <div className={`w-full max-w-sm rounded-2xl border p-6 text-center shadow-2xl ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
        <div className={`mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl ${isDark ? 'bg-indigo-500/10 text-indigo-300' : 'bg-indigo-50 text-indigo-600'}`}>
          <KeyRound size={26} />
        </div>
        <h2 className={`text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
          {t('setInitialPasswordModal.title')}
        </h2>
        <p className={`mt-1.5 text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {t('setInitialPasswordModal.description')}
        </p>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3 text-left">
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            disabled={saving}
            placeholder={t('setInitialPasswordModal.newPasswordPlaceholder')}
            className="input-base"
            autoComplete="new-password"
            minLength={8}
            required
          />
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            disabled={saving}
            placeholder={t('setInitialPasswordModal.confirmPasswordPlaceholder')}
            className="input-base"
            autoComplete="new-password"
            minLength={8}
            required
          />
          {error && <p className="text-xs text-red-500">{error}</p>}
          <button
            type="submit"
            disabled={saving}
            className="btn-primary w-full inline-flex items-center justify-center gap-2"
          >
            {saving && <Loader2 size={15} className="animate-spin" />}
            {saving ? t('setInitialPasswordModal.saving') : t('setInitialPasswordModal.save')}
          </button>
        </form>
      </div>
    </div>
  );
}
