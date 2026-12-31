/**
 * components/AdminBlocklistTab.jsx
 *
 * Drop this into AdminPanelPage as:
 *   {!loading && activeTab === 'blocklist' && <AdminBlocklistTab />}
 *
 * Manual admin UI for the IP / eBay-account blocklist (backend:
 * controllers/accessBlockController.js, services/accessBlockService.js). A
 * blocked IP can't sign up, log in, or use any authenticated route
 * (middleware/auth.js); a blocked eBay account can't be connected — and
 * blocking one here immediately catches any account that already has it
 * connected, refunding the unused part of their period and auto-blocking them
 * (services/accountEvasionService.js) — the audit trail for that shows up in
 * the events list below.
 */

import React, { useCallback, useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import { Ban, Globe, KeyRound, Loader2, Plus, RefreshCw, ScrollText, Trash2 } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { adminAPI } from '../services/api';

function formatDate(v) {
  if (!v) return '—';
  try {
    return new Date(v).toLocaleString('az-AZ');
  } catch {
    return v;
  }
}

const EVENT_LABELS = {
  ip_blocked: 'IP bloklandı',
  ip_unblocked: 'IP blokdan çıxarıldı',
  ebay_account_blocked: 'eBay hesabı bloklandı',
  ebay_account_unblocked: 'eBay hesabı blokdan çıxarıldı',
  user_auto_blocked_evasion: 'İstifadəçi avtomatik bloklandı (blok keçmə cəhdi)',
};

const REFUND_LABELS = {
  success: 'geri qaytarıldı',
  failed: 'Epoint rədd etdi',
  error: 'xəta',
  unknown: 'nəticə naməlum — Epoint panelində yoxlayın',
  already_refunded: 'əvvəl geri qaytarılıb',
  skipped_no_expiry: 'planın bitmə tarixi yoxdur',
  skipped_no_payment: 'onlayn plan ödənişi tapılmadı',
  skipped_period_used: 'istifadə olunmamış gün qalmayıb',
  skipped_no_transaction: 'Epoint transaction ID-si yoxdur',
  skipped_no_card: 'saxlanılmış kart yox idi',
};

function describeRefund({ status, amount, response }) {
  if (!status) return '—';
  const label = REFUND_LABELS[status] || status;
  const detail = status === 'success' ? '' : response?.message || response?.body?.message || response?.error || '';
  return `${amount != null ? `${Number(amount).toFixed(2)} AZN — ` : ''}${label}${detail ? `: ${detail}` : ''}`;
}

function SubTabButton({ active, onClick, icon: Icon, label, isDark }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
        active
          ? isDark ? 'bg-blue-500/15 text-blue-300' : 'bg-blue-50 text-blue-700'
          : isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
      }`}
    >
      <Icon size={14} /> {label}
    </button>
  );
}

export default function AdminBlocklistTab() {
  const { isDark } = useTheme();
  const [subTab, setSubTab] = useState('ips'); // ips | ebay | events

  const [ips, setIps] = useState([]);
  const [ipsLoading, setIpsLoading] = useState(true);
  const [newIp, setNewIp] = useState('');
  const [newIpReason, setNewIpReason] = useState('');
  const [addingIp, setAddingIp] = useState(false);

  const [ebayAccounts, setEbayAccounts] = useState([]);
  const [ebayLoading, setEbayLoading] = useState(true);
  const [newEbayProfileUserId, setNewEbayProfileUserId] = useState('');
  const [newEbayUsername, setNewEbayUsername] = useState('');
  const [newEbayReason, setNewEbayReason] = useState('');
  const [addingEbay, setAddingEbay] = useState(false);

  const [events, setEvents] = useState([]);
  const [eventsLoading, setEventsLoading] = useState(true);

  const [error, setError] = useState(null);

  const card = isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200';

  const loadIps = useCallback(async () => {
    setIpsLoading(true);
    setError(null);
    try {
      const res = await adminAPI.listBlockedIps();
      setIps(res?.data?.blockedIps || []);
    } catch (e) {
      setError(e?.response?.data?.error || e.message);
    } finally {
      setIpsLoading(false);
    }
  }, []);

  const loadEbayAccounts = useCallback(async () => {
    setEbayLoading(true);
    setError(null);
    try {
      const res = await adminAPI.listBlockedEbayAccounts();
      setEbayAccounts(res?.data?.blockedEbayAccounts || []);
    } catch (e) {
      setError(e?.response?.data?.error || e.message);
    } finally {
      setEbayLoading(false);
    }
  }, []);

  const loadEvents = useCallback(async () => {
    setEventsLoading(true);
    setError(null);
    try {
      const res = await adminAPI.listAccessBlockEvents({ limit: 200 });
      setEvents(res?.data?.events || []);
    } catch (e) {
      setError(e?.response?.data?.error || e.message);
    } finally {
      setEventsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIps();
    loadEbayAccounts();
    loadEvents();
  }, [loadIps, loadEbayAccounts, loadEvents]);

  const onAddIp = async (e) => {
    e.preventDefault();
    if (!newIp.trim()) return;
    setAddingIp(true);
    setError(null);
    try {
      await adminAPI.addBlockedIp(newIp.trim(), newIpReason.trim() || null);
      setNewIp('');
      setNewIpReason('');
      await loadIps();
    } catch (e) {
      setError(e?.response?.data?.error || e.message);
    } finally {
      setAddingIp(false);
    }
  };

  const onRemoveIp = async (record) => {
    const confirmed = await Swal.fire({
      title: `${record.ipAddress} blokdan çıxarılsın?`,
      text: 'Bu IP yenidən qeydiyyat, giriş və sistemin bütün funksiyalarından istifadə edə biləcək.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Blokdan çıxar',
      confirmButtonColor: '#dc2626',
      cancelButtonText: 'Ləğv et',
    });
    if (!confirmed.isConfirmed) return;
    try {
      await adminAPI.removeBlockedIp(record.id);
      await loadIps();
    } catch (e) {
      Swal.fire('Xəta', e?.response?.data?.error || e.message, 'error');
    }
  };

  const onAddEbayAccount = async (e) => {
    e.preventDefault();
    if (!newEbayProfileUserId.trim() && !newEbayUsername.trim()) {
      setError('eBay istifadəçi ID-si və ya username tələb olunur');
      return;
    }
    setAddingEbay(true);
    setError(null);
    try {
      const res = await adminAPI.addBlockedEbayAccount({
        profileUserId: newEbayProfileUserId.trim() || null,
        username: newEbayUsername.trim() || null,
        reason: newEbayReason.trim() || null,
      });
      const enforced = res?.data?.enforced || [];
      setNewEbayProfileUserId('');
      setNewEbayUsername('');
      setNewEbayReason('');
      await loadEbayAccounts();
      if (Array.isArray(enforced) && enforced.length > 0) {
        const summary = document.createElement('div');
        summary.style.whiteSpace = 'pre-line';
        summary.textContent = [
          `Bu eBay hesabı ${enforced.length} istifadəçidə tapıldı:`,
          ...enforced.map((r) => `${r.email || r.userId} — ${r.blocked ? `bloklandı. Refund: ${describeRefund(r.refund || {})}` : 'bloklanmadı (admin hesabı)'}`),
        ].join('\n\n');
        await Swal.fire({ title: 'Bloklandı', html: summary, icon: 'warning' });
        await loadEvents();
      }
    } catch (e) {
      setError(e?.response?.data?.error || e.message);
    } finally {
      setAddingEbay(false);
    }
  };

  const onRemoveEbayAccount = async (record) => {
    const confirmed = await Swal.fire({
      title: `${record.ebayUsername || record.ebayProfileUserId} blokdan çıxarılsın?`,
      text: 'Bu eBay hesabı yenidən istənilən Checkila hesabına qoşula biləcək.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Blokdan çıxar',
      confirmButtonColor: '#dc2626',
      cancelButtonText: 'Ləğv et',
    });
    if (!confirmed.isConfirmed) return;
    try {
      await adminAPI.removeBlockedEbayAccount(record.id);
      await loadEbayAccounts();
    } catch (e) {
      Swal.fire('Xəta', e?.response?.data?.error || e.message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className={`text-lg font-semibold flex items-center gap-2 ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
            <Ban size={18} className="text-red-500" />
            IP və eBay hesabı blokları
          </h2>
          <p className={`text-xs mt-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            Bloklanmış IP qeydiyyat, giriş və bütün sistemdən istifadəni dayandırır. Bloklanmış eBay hesabı heç bir Checkila hesabına qoşula bilmir — artıq qoşulu idisə, həmin hesab avtomatik bloklanıb qalıq ödənişi geri qaytarılır.
          </p>
        </div>
        <div className="flex items-center gap-1">
          <SubTabButton active={subTab === 'ips'} onClick={() => setSubTab('ips')} icon={Globe} label={`IP-lər (${ips.length})`} isDark={isDark} />
          <SubTabButton active={subTab === 'ebay'} onClick={() => setSubTab('ebay')} icon={KeyRound} label={`eBay hesabları (${ebayAccounts.length})`} isDark={isDark} />
          <SubTabButton active={subTab === 'events'} onClick={() => setSubTab('events')} icon={ScrollText} label="Tarixçə" isDark={isDark} />
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {subTab === 'ips' && (
        <div className="space-y-4">
          <form onSubmit={onAddIp} className={`rounded-xl border p-4 ${card}`}>
            <p className={`text-xs font-semibold mb-2 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>Yeni IP blokla</p>
            <div className="grid grid-cols-1 md:grid-cols-[1fr_2fr_auto] gap-2">
              <input
                value={newIp}
                onChange={(e) => setNewIp(e.target.value)}
                placeholder="IP ünvanı (məs. 1.2.3.4)"
                className={`rounded-lg border px-3 py-2 text-sm ${isDark ? 'bg-slate-800 border-slate-600 text-slate-100' : 'bg-white border-slate-300 text-slate-900'}`}
                required
              />
              <input
                value={newIpReason}
                onChange={(e) => setNewIpReason(e.target.value)}
                placeholder="Səbəb (opsional)"
                className={`rounded-lg border px-3 py-2 text-sm ${isDark ? 'bg-slate-800 border-slate-600 text-slate-100' : 'bg-white border-slate-300 text-slate-900'}`}
              />
              <button
                type="submit"
                disabled={addingIp}
                className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 transition"
              >
                {addingIp ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Blokla
              </button>
            </div>
          </form>

          {ipsLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={24} className="animate-spin text-slate-400" />
            </div>
          ) : ips.length === 0 ? (
            <div className={`rounded-xl border p-8 text-center ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
              <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Hələ bloklanmış IP yoxdur.</p>
            </div>
          ) : (
            <div className={`rounded-xl border overflow-hidden ${card}`}>
              <table className="w-full text-sm">
                <thead>
                  <tr className={`text-left text-xs uppercase ${isDark ? 'text-slate-400 bg-slate-800/40' : 'text-slate-500 bg-slate-50'}`}>
                    <th className="py-2 px-3">IP</th>
                    <th className="py-2 px-3">Səbəb</th>
                    <th className="py-2 px-3">Bloklanma tarixi</th>
                    <th className="py-2 px-3 text-right">Əməliyyat</th>
                  </tr>
                </thead>
                <tbody>
                  {ips.map((record) => (
                    <tr key={record.id} className={`border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                      <td className="py-2 px-3 font-mono text-xs">{record.ipAddress}</td>
                      <td className="py-2 px-3">{record.reason || '—'}</td>
                      <td className="py-2 px-3 text-xs">{formatDate(record.createdAt)}</td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => onRemoveIp(record)}
                          title="Blokdan çıxar"
                          className={`h-8 w-8 rounded-lg inline-flex items-center justify-center transition-colors ${isDark ? 'hover:bg-red-900/30 text-slate-400 hover:text-red-400' : 'hover:bg-red-50 text-slate-400 hover:text-red-500'}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {subTab === 'ebay' && (
        <div className="space-y-4">
          <form onSubmit={onAddEbayAccount} className={`rounded-xl border p-4 ${card}`}>
            <p className={`text-xs font-semibold mb-2 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>Yeni eBay hesabı blokla</p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <input
                value={newEbayProfileUserId}
                onChange={(e) => setNewEbayProfileUserId(e.target.value)}
                placeholder="eBay profileUserId (opsional)"
                className={`rounded-lg border px-3 py-2 text-sm ${isDark ? 'bg-slate-800 border-slate-600 text-slate-100' : 'bg-white border-slate-300 text-slate-900'}`}
              />
              <input
                value={newEbayUsername}
                onChange={(e) => setNewEbayUsername(e.target.value)}
                placeholder="eBay username (opsional)"
                className={`rounded-lg border px-3 py-2 text-sm ${isDark ? 'bg-slate-800 border-slate-600 text-slate-100' : 'bg-white border-slate-300 text-slate-900'}`}
              />
              <input
                value={newEbayReason}
                onChange={(e) => setNewEbayReason(e.target.value)}
                placeholder="Səbəb (opsional)"
                className={`rounded-lg border px-3 py-2 text-sm ${isDark ? 'bg-slate-800 border-slate-600 text-slate-100' : 'bg-white border-slate-300 text-slate-900'}`}
              />
            </div>
            <p className={`text-[11px] mt-1.5 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              Ən azı biri doldurulmalıdır — profileUserId daha etibarlıdır (username dəyişdirilə bilər).
            </p>
            <button
              type="submit"
              disabled={addingEbay}
              className="mt-2 inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-60 transition"
            >
              {addingEbay ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Blokla
            </button>
          </form>

          {ebayLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={24} className="animate-spin text-slate-400" />
            </div>
          ) : ebayAccounts.length === 0 ? (
            <div className={`rounded-xl border p-8 text-center ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
              <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Hələ bloklanmış eBay hesabı yoxdur.</p>
            </div>
          ) : (
            <div className={`rounded-xl border overflow-hidden ${card}`}>
              <table className="w-full text-sm">
                <thead>
                  <tr className={`text-left text-xs uppercase ${isDark ? 'text-slate-400 bg-slate-800/40' : 'text-slate-500 bg-slate-50'}`}>
                    <th className="py-2 px-3">Profile User ID</th>
                    <th className="py-2 px-3">Username</th>
                    <th className="py-2 px-3">Səbəb</th>
                    <th className="py-2 px-3">Bloklanma tarixi</th>
                    <th className="py-2 px-3 text-right">Əməliyyat</th>
                  </tr>
                </thead>
                <tbody>
                  {ebayAccounts.map((record) => (
                    <tr key={record.id} className={`border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                      <td className="py-2 px-3 font-mono text-xs">{record.ebayProfileUserId || '—'}</td>
                      <td className="py-2 px-3 font-mono text-xs">{record.ebayUsername || '—'}</td>
                      <td className="py-2 px-3">{record.reason || '—'}</td>
                      <td className="py-2 px-3 text-xs">{formatDate(record.createdAt)}</td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => onRemoveEbayAccount(record)}
                          title="Blokdan çıxar"
                          className={`h-8 w-8 rounded-lg inline-flex items-center justify-center transition-colors ${isDark ? 'hover:bg-red-900/30 text-slate-400 hover:text-red-400' : 'hover:bg-red-50 text-slate-400 hover:text-red-500'}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {subTab === 'events' && (
        <div className="space-y-3">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={loadEvents}
              className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold transition ${isDark ? 'bg-slate-700 hover:bg-slate-600 text-slate-100' : 'bg-slate-100 hover:bg-slate-200 text-slate-700'}`}
            >
              <RefreshCw size={14} /> Yenilə
            </button>
          </div>
          {eventsLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={24} className="animate-spin text-slate-400" />
            </div>
          ) : events.length === 0 ? (
            <div className={`rounded-xl border p-8 text-center ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-50'}`}>
              <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>Hələ heç bir hadisə qeydə alınmayıb.</p>
            </div>
          ) : (
            <div className={`rounded-xl border overflow-hidden ${card}`}>
              <table className="w-full text-sm">
                <thead>
                  <tr className={`text-left text-xs uppercase ${isDark ? 'text-slate-400 bg-slate-800/40' : 'text-slate-500 bg-slate-50'}`}>
                    <th className="py-2 px-3">Növ</th>
                    <th className="py-2 px-3">Hədəf</th>
                    <th className="py-2 px-3">Səbəb</th>
                    <th className="py-2 px-3">Refund</th>
                    <th className="py-2 px-3">Tarix</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((ev) => (
                    <tr key={ev.id} className={`border-t ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                      <td className="py-2 px-3">
                        <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          ev.eventType === 'user_auto_blocked_evasion'
                            ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                            : isDark ? 'bg-slate-700 text-slate-300' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {EVENT_LABELS[ev.eventType] || ev.eventType}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-xs font-mono">
                        {ev.ipAddress || ev.ebayUsername || ev.ebayProfileUserId || ev.userId || '—'}
                      </td>
                      <td className="py-2 px-3 text-xs max-w-[260px] truncate" title={ev.reason || ''}>{ev.reason || '—'}</td>
                      <td className="py-2 px-3 text-xs max-w-[320px] break-words">
                        {describeRefund({ status: ev.refundStatus, amount: ev.refundAmount, response: ev.refundResponse })}
                      </td>
                      <td className="py-2 px-3 text-xs whitespace-nowrap">{formatDate(ev.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
