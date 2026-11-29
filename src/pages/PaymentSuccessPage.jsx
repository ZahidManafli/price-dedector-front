import React, { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2, Mail } from 'lucide-react';
import { paymentsAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

// How long to keep polling exchange-session for before giving up and
// falling back to the old "check your email, go log in" messaging — the
// Epoint webhook that actually approves the request (routes/payments.js's
// applySubscriptionRequestPaymentResult) races this page's own redirect
// here, so it may not have landed yet on the very first try.
const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 15; // ~30s total

export default function PaymentSuccessPage() {
  const [searchParams] = useSearchParams();
  const isCard = searchParams.get('type') === 'card';
  const requestId = searchParams.get('rid');
  const navigate = useNavigate();
  const { setSession } = useAuth();

  // 'skipped' (card success, or no rid — nothing to exchange) | 'pending' |
  // 'done' (redirecting) | 'failed' (fall back to the old static message)
  const [autoLoginState, setAutoLoginState] = useState(isCard || !requestId ? 'skipped' : 'pending');
  const attemptRef = useRef(0);
  const cancelledRef = useRef(false);

  useEffect(() => {
    if (isCard || !requestId) return undefined;
    cancelledRef.current = false;

    const tryExchange = async () => {
      if (cancelledRef.current) return;
      attemptRef.current += 1;
      try {
        const res = await paymentsAPI.exchangeSession(requestId);
        if (cancelledRef.current) return;
        const data = res?.data || {};
        if (data.status === 'ready' && data.token) {
          setSession(data.user, data.token);
          setAutoLoginState('done');
          navigate('/dashboard', { replace: true });
          return;
        }
        if (data.status === 'pending' && attemptRef.current < MAX_POLL_ATTEMPTS) {
          setTimeout(tryExchange, POLL_INTERVAL_MS);
          return;
        }
        setAutoLoginState('failed');
      } catch {
        if (!cancelledRef.current) setAutoLoginState('failed');
      }
    };

    tryExchange();
    return () => {
      cancelledRef.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestId, isCard]);

  const showAutoLoginProgress = autoLoginState === 'pending' || autoLoginState === 'done';

  return (
    <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg rounded-[2rem] border border-white/10 bg-white/5 p-8 text-center shadow-[0_30px_80px_rgba(15,23,42,0.35)] backdrop-blur">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-300">
          <CheckCircle2 size={34} />
        </div>

        {isCard ? (
          <>
            <h1 className="mt-6 text-2xl font-semibold">Kart uğurla əlavə edildi</h1>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Kartınız Checkila hesabınıza əlavə olundu. İndi Ayarlar bölməsindən avtomatik yeniləməni aktivləşdirə bilərsiniz.
            </p>
          </>
        ) : showAutoLoginProgress ? (
          <>
            <h1 className="mt-6 text-2xl font-semibold">Ödənişiniz uğurla tamamlandı</h1>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Hesabınız hazırlanır, sizi avtomatik daxil edib idarə panelinə yönləndiririk...
            </p>
            <div className="mt-6 flex justify-center">
              <Loader2 size={24} className="animate-spin text-cyan-300" />
            </div>
          </>
        ) : (
          <>
            <h1 className="mt-6 text-2xl font-semibold">Ödənişiniz uğurla tamamlandı</h1>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Sorğunuz avtomatik olaraq təsdiqləndi. Növbəti addımlar barədə ətraflı təlimat email ünvanınıza göndərildi.
            </p>
            <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs text-slate-300">
              <Mail size={14} />
              Zəhmət olmasa email qutunuzu (spam qovluğu daxil olmaqla) yoxlayın
            </div>
          </>
        )}

        {!showAutoLoginProgress && (
          <Link
            to={isCard ? '/settings' : '/login'}
            className="mt-8 inline-flex items-center justify-center gap-2 rounded-full bg-cyan-400 px-6 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-300"
          >
            {isCard ? 'Ayarlara qayıt' : 'Daxil olun'}
          </Link>
        )}
      </div>
    </div>
  );
}
