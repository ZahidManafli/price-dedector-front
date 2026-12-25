/**
 * EbayBucket.jsx
 *
 * A floating bucket panel for bulk eBay listing.
 *
 * Features:
 *  - Floating bucket icon with item count badge
 *  - Slide-in drawer showing all bucket items
 *  - Click item → open ListOnEbayModal with scraped data pre-filled
 *  - Edit / delete items in bucket
 *  - "List All" bulk button
 *  - Successful listing IDs panel — click to open eBay item in new tab
 */

import React, { useState, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { ShoppingBasket, X, Trash2, ExternalLink, Loader2, CheckCircle2, Package, ChevronRight, AlertCircle, Settings, Store } from 'lucide-react';
import ListOnEbayModal from './ListOnEbayModal';

// ─── useBucket hook ─────────────────────────────────────────────────────────────
// Exposes bucket state + actions. Import this in MarketAnalysisPage and pass down.
// Persisted server-side (routes/ebay.js's /ebay/bucket/* — see
// migrations/159_create_ebay_bucket_tables.sql), not in localStorage, so the
// bucket survives a cleared browser and is visible from any device the user
// signs into. Writes are fire-and-forget against already-updated local state
// (the UI never blocks on them) — a failed write just means the change won't
// have persisted past this browser session, which fails the same way
// localStorage silently did before.

// One-time migration key: the bucket used to live only in localStorage under
// these keys (see git history) — the first load after this change pushes
// whatever was sitting there up to the server, then clears them, so nobody
// loses an in-progress bucket just because persistence moved to SQL.
const LEGACY_BUCKET_STORAGE_KEY = 'checkilaEbayBucket:v1';
const LEGACY_SUCCESS_STORAGE_KEY = 'checkilaEbayBucketSuccess:v1';

function readLegacyLocalStorage(key) {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? parsed : null;
  } catch {
    return null;
  }
}

export function useBucket() {
  const [items, setItems] = useState([]);
  const [successfulListings, setSuccessfulListings] = useState([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { ebayAPI } = await import('../services/api');
        const [itemsRes, successRes] = await Promise.all([
          ebayAPI.getBucketItems(),
          ebayAPI.getBucketSuccessHistory(),
        ]);
        if (cancelled) return;
        let serverItems = Array.isArray(itemsRes?.data?.items) ? itemsRes.data.items : [];
        let serverSuccess = Array.isArray(successRes?.data?.listings) ? successRes.data.listings : [];

        // Migrate any pre-existing localStorage bucket exactly once, only
        // when the server bucket is empty (never overwrites real server data).
        if (serverItems.length === 0 && serverSuccess.length === 0) {
          const legacyItems = readLegacyLocalStorage(LEGACY_BUCKET_STORAGE_KEY);
          const legacySuccess = readLegacyLocalStorage(LEGACY_SUCCESS_STORAGE_KEY);
          if (legacyItems || legacySuccess) {
            try {
              await Promise.all([
                ...(legacyItems || []).map((entry) =>
                  ebayAPI.saveBucketItem({ id: entry.id, item: entry.item, scrapedData: entry.scrapedData, asin: entry.asin, ebayAccountId: entry.ebayAccountId })
                ),
                ...(legacySuccess || []).map((entry) => ebayAPI.addBucketSuccessHistory(entry)),
              ]);
              serverItems = legacyItems || [];
              serverSuccess = legacySuccess || [];
              window.localStorage.removeItem(LEGACY_BUCKET_STORAGE_KEY);
              window.localStorage.removeItem(LEGACY_SUCCESS_STORAGE_KEY);
            } catch (migrateErr) {
              console.warn('[bucket] Failed to migrate localStorage bucket to server:', migrateErr?.message);
            }
          }
        }

        setItems(serverItems);
        setSuccessfulListings(serverSuccess);
      } catch (err) {
        console.warn('[bucket] Failed to load bucket from server:', err?.message);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const addToBucket = useCallback((item, scrapedData) => {
    setItems((prev) => {
      const exists = prev.find((b) => b.id === item.id);
      if (exists) return prev.map((b) => b.id === item.id ? { ...b, scrapedData } : b);
      return [...prev, { id: item.id, item, scrapedData, addedAt: Date.now() }];
    });
    (async () => {
      try {
        const { ebayAPI } = await import('../services/api');
        await ebayAPI.saveBucketItem({ id: item.id, item, scrapedData });
      } catch (err) {
        console.warn('[bucket] Failed to save item:', err?.message);
      }
    })();
  }, []);

  const updateBucketItem = useCallback((id, updates) => {
    setItems((prev) => prev.map((b) => b.id === id ? { ...b, ...updates } : b));
    (async () => {
      try {
        const { ebayAPI } = await import('../services/api');
        await ebayAPI.saveBucketItem({ id, ...updates });
      } catch (err) {
        console.warn('[bucket] Failed to save item update:', err?.message);
      }
    })();
  }, []);

  const removeFromBucket = useCallback((id) => {
    setItems((prev) => prev.filter((b) => b.id !== id));
    (async () => {
      try {
        const { ebayAPI } = await import('../services/api');
        await ebayAPI.deleteBucketItem(id);
      } catch (err) {
        console.warn('[bucket] Failed to delete item:', err?.message);
      }
    })();
  }, []);

  const clearBucket = useCallback(() => {
    setItems([]);
    (async () => {
      try {
        const { ebayAPI } = await import('../services/api');
        await ebayAPI.clearBucketItems();
      } catch (err) {
        console.warn('[bucket] Failed to clear bucket:', err?.message);
      }
    })();
  }, []);

  const addSuccessfulListing = useCallback((listing) => {
    const id = listing?.id || (window.crypto?.randomUUID ? window.crypto.randomUUID() : `local-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const entry = { ...listing, id, addedAt: Date.now() };
    setSuccessfulListings((prev) => [entry, ...prev]);
    (async () => {
      try {
        const { ebayAPI } = await import('../services/api');
        await ebayAPI.addBucketSuccessHistory(entry);
      } catch (err) {
        console.warn('[bucket] Failed to record successful listing:', err?.message);
      }
    })();
  }, []);

  // Removes one entry from the "✅ Successfully Listed" history panel — just
  // a reminder list, not a listing-management action, so this never touches
  // the live eBay listing itself.
  const removeSuccessfulListing = useCallback((id) => {
    setSuccessfulListings((prev) => prev.filter((l) => l.id !== id));
    (async () => {
      try {
        const { ebayAPI } = await import('../services/api');
        await ebayAPI.deleteBucketSuccessHistory(id);
      } catch (err) {
        console.warn('[bucket] Failed to delete history entry:', err?.message);
      }
    })();
  }, []);

  const clearSuccessfulListings = useCallback(() => {
    setSuccessfulListings([]);
    (async () => {
      try {
        const { ebayAPI } = await import('../services/api');
        await ebayAPI.clearBucketSuccessHistory();
      } catch (err) {
        console.warn('[bucket] Failed to clear history:', err?.message);
      }
    })();
  }, []);

  return {
    items,
    successfulListings,
    loaded,
    addToBucket,
    updateBucketItem,
    removeFromBucket,
    clearBucket,
    addSuccessfulListing,
    removeSuccessfulListing,
    clearSuccessfulListings,
  };
}

// ─── BucketIcon button ───────────────────────────────────────────────────────────
// Floating action button shown on the page. Click → opens drawer.

export function BucketTrigger({ count, onClick, isDark }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      title={t('bucket.triggerTitle', { count })}
      className={`
        fixed bottom-6 right-6 z-40
        flex items-center gap-2
        px-4 py-3 rounded-2xl shadow-2xl
        font-semibold text-sm
        transition-all duration-200
        hover:scale-105 active:scale-95
        ${isDark
          ? 'bg-blue-600 hover:bg-blue-500 text-white'
          : 'bg-blue-600 hover:bg-blue-700 text-white'
        }
      `}
      aria-label={t('bucket.triggerAriaLabel', { count })}
    >
      <ShoppingBasket size={18} />
      <span>{t('bucket.label')}</span>
      {count > 0 && (
        <span className="
          inline-flex items-center justify-center
          min-w-[20px] h-5 px-1.5
          rounded-full bg-white text-blue-600
          text-xs font-bold leading-none
        ">
          {count}
        </span>
      )}
    </button>
  );
}

// ─── AddToBucketButton ────────────────────────────────────────────────────────
// Small bucket icon button shown per row. Scrapes then adds to bucket.

export function AddToBucketButton({ item, onAdd, isDark, isInBucket, isScraping }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={() => onAdd(item)}
      title={isInBucket ? t('bucket.alreadyInBucket') : t('bucket.addToBucket')}
      disabled={isScraping}
      className={`
        inline-flex items-center justify-center
        w-8 h-8 rounded-lg border
        transition-all duration-150
        disabled:opacity-60 disabled:cursor-not-allowed
        ${isInBucket
          ? isDark
            ? 'bg-blue-900/60 border-blue-500 text-blue-300'
            : 'bg-blue-50 border-blue-400 text-blue-600'
          : isDark
            ? 'bg-slate-700 border-slate-600 text-slate-300 hover:border-blue-400 hover:text-blue-300'
            : 'bg-white border-slate-300 text-slate-500 hover:border-blue-400 hover:text-blue-600'
        }
      `}
      aria-label={isInBucket ? t('bucket.updateBucketItem') : t('bucket.addToBucket')}
    >
      {isScraping ? (
        <Loader2 size={14} className="animate-spin" />
      ) : (
        <ShoppingBasket size={14} />
      )}
    </button>
  );
}

// ─── BucketDrawer ────────────────────────────────────────────────────────────────
// Full drawer component.

export function BucketDrawer({
  open,
  onClose,
  items,
  successfulListings,
  onRemove,
  onClear,
  onAddSuccessfulListing,
  onRemoveSuccessfulListing,
  onUpdateItem,
  isDark,
  isAdmin = false,
}) {
  const [activeModal, setActiveModal] = useState(null); // bucketEntry
  const [bulkListingIds, setBulkListingIds] = useState([]); // item ids currently being bulk listed
  const [bulkErrors, setBulkErrors] = useState({}); // id → error string

  // ── Bulk-list settings (shared with Checkila Smart's Amazon Lookup settings —
  // same ebay_account_amazon_lookup_settings row, keyed per eBay account, see
  // routes/ebay.js) ──────────────────────────────────────────────────────────
  const [ebayAccounts, setEbayAccounts] = useState([]); // every connected eBay account
  const [activeEbayAccountId, setActiveEbayAccountId] = useState(null);
  const [settingsAccountId, setSettingsAccountId] = useState(null); // which account the settings modal is showing/editing
  const [autoListSettings, setAutoListSettings] = useState(null); // full stored settings object, kept around so saving only the 3 fields below never resets the others (adRatePercent, cover image, etc.)
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsForm, setSettingsForm] = useState(null);
  const [dewisoTemplates, setDewisoTemplates] = useState([]);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    if (!open || !isAdmin) return undefined; // bulk-listing (and its settings) is admin-only
    let cancelled = false;
    (async () => {
      try {
        const { ebayAPI } = await import('../services/api');
        const res = await ebayAPI.getStatus();
        if (cancelled) return;
        setEbayAccounts(Array.isArray(res?.data?.ebayAccounts) ? res.data.ebayAccounts.filter((a) => a.connected) : []);
        setActiveEbayAccountId(res?.data?.activeEbayAccountId || null);
      } catch {
        // Bulk-listing will just show "eBay not connected" per item if this never resolves.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const loadSettingsForAccount = useCallback(async (ebayAccountId) => {
    if (!ebayAccountId) return;
    setLoadingSettings(true);
    try {
      const { ebayAPI, dewisoAPI } = await import('../services/api');
      const [settingsRes, templatesRes] = await Promise.all([
        ebayAPI.getAmazonLookupSettings(ebayAccountId),
        dewisoTemplates.length ? Promise.resolve(null) : dewisoAPI.getHistory(50),
      ]);
      const settings = settingsRes?.data?.settings || null;
      setAutoListSettings(settings);
      setSettingsForm({
        defaultStockQty: String(settings?.defaultStockQty ?? 1),
        defaultProfitUsd: String(settings?.defaultProfitUsd ?? 5),
        defaultDewisoTemplateId: settings?.defaultDewisoTemplateId || '',
      });
      if (templatesRes) {
        setDewisoTemplates(Array.isArray(templatesRes?.data?.items) ? templatesRes.data.items : []);
      }
    } catch {
      setSettingsForm({ defaultStockQty: '1', defaultProfitUsd: '5', defaultDewisoTemplateId: '' });
    } finally {
      setLoadingSettings(false);
    }
  }, [dewisoTemplates.length]);

  const openSettings = useCallback(async () => {
    setSettingsOpen(true);
    const accountId = activeEbayAccountId;
    setSettingsAccountId(accountId);
    await loadSettingsForAccount(accountId);
  }, [activeEbayAccountId, loadSettingsForAccount]);

  // Switching accounts inside the open modal re-fetches THAT account's own
  // settings — each connected eBay account keeps independent margin/stock/
  // Deviso-template defaults, same as Checkila Smart's own settings panel.
  const handleSettingsAccountChange = useCallback(async (accountId) => {
    setSettingsAccountId(accountId);
    await loadSettingsForAccount(accountId);
  }, [loadSettingsForAccount]);

  const saveSettings = useCallback(async () => {
    if (!settingsAccountId || !settingsForm) return;
    setSavingSettings(true);
    try {
      const { ebayAPI } = await import('../services/api');
      // Merge onto the full previously-fetched settings object so fields this
      // lean modal doesn't expose (previewBeforeList, adRatePercent, cover
      // image prompt/Design Studio toggle — all configurable from Checkila
      // Smart's own settings panel) are preserved, not silently reset.
      const res = await ebayAPI.saveAmazonLookupSettings({
        ...(autoListSettings || {}),
        ebayAccountId: settingsAccountId,
        defaultStockQty: Math.max(1, Math.round(Number(settingsForm.defaultStockQty)) || 1),
        defaultProfitUsd: Math.max(0, Number(settingsForm.defaultProfitUsd) || 0),
        defaultDewisoTemplateId: settingsForm.defaultDewisoTemplateId || null,
      });
      setAutoListSettings(res?.data?.settings || null);
      setSettingsOpen(false);
    } finally {
      setSavingSettings(false);
    }
  }, [settingsAccountId, settingsForm, autoListSettings]);

  // Open modal for a single bucket item
  const handleOpenItem = (entry) => {
    setActiveModal(entry);
  };

  // Called when ListOnEbayModal successfully lists an item (single)
  const handleSingleListSuccess = (entry, result) => {
    onAddSuccessfulListing({
      itemId: result.itemId,
      listingUrl: result.listingUrl,
      title: entry.item?.title || 'Listing',
    });
    onRemove(entry.id);
    setActiveModal(null);
  };

  // Admin-only. Lists every basket item in ONE request to the backend; eBay's
  // GraphQL gateway only allows one root mutation field per request though
  // (see POST /ebay/bucket/bulk-list's doc comment in routes/ebay.js), so the
  // backend still makes one real eBay request per item under the hood —
  // sequential, but invisible to this UI, which only waits on its own single call.
  // Price/stock/description come from each item's recorded Amazon ASIN + THAT
  // item's own eBay account's Amazon Lookup settings (items can target
  // different connected accounts in the same click); category/item specifics
  // stay from the item's own eBay-reference scrape.
  // Each item lists to its own chosen eBay account (per-row selector below),
  // falling back to the active account when the item never had one picked.
  const resolveItemEbayAccountId = useCallback(
    (entry) => entry.ebayAccountId || activeEbayAccountId || null,
    [activeEbayAccountId]
  );

  const handleListAll = async () => {
    if (!isAdmin || items.length === 0) return;

    const missingAsin = items.filter((e) => !String(e.asin || '').trim());
    const candidates = items.filter((e) => String(e.asin || '').trim());
    const missingAccount = candidates.filter((e) => !resolveItemEbayAccountId(e));
    const listable = candidates.filter((e) => resolveItemEbayAccountId(e));

    if (missingAsin.length) {
      setBulkErrors((prev) => {
        const next = { ...prev };
        missingAsin.forEach((e) => {
          next[e.id] = 'Amazon ASIN daxil edin';
        });
        return next;
      });
    }
    if (missingAccount.length) {
      setBulkErrors((prev) => {
        const next = { ...prev };
        missingAccount.forEach((e) => {
          next[e.id] = 'eBay hesabı tapılmadı — əvvəlcə eBay-i qoşun';
        });
        return next;
      });
    }
    if (!listable.length) return;

    const ids = listable.map((e) => e.id);
    setBulkListingIds(ids);
    setBulkErrors((prev) => {
      const next = { ...prev };
      listable.forEach((e) => {
        delete next[e.id];
      });
      return next;
    });

    try {
      const { ebayAPI } = await import('../services/api');

      const payloadItems = listable.map((entry) => {
        const scraped = entry.scrapedData || {};

        // Normalize itemSpecifics to object (not array)
        let itemSpecificsObj = null;
        if (Array.isArray(scraped.itemSpecifics)) {
          const EXCLUDED_SPECIFICS = new Set(['condition', 'item condition']);
          itemSpecificsObj = {};
          scraped.itemSpecifics.forEach(({ name, label, value }) => {
            const key = name || label;
            if (key && value && !EXCLUDED_SPECIFICS.has(String(key).toLowerCase().trim())) {
              itemSpecificsObj[key] = value;
            }
          });
          if (Object.keys(itemSpecificsObj).length === 0) itemSpecificsObj = null;
        } else if (scraped.itemSpecifics && typeof scraped.itemSpecifics === 'object') {
          itemSpecificsObj = scraped.itemSpecifics;
        }

        // Manual "general info" edits (see ListOnEbayModal.jsx's handleSubmit)
        // are only sent for fields actually flagged in manualOverrides — an
        // untouched field is left for the backend to keep computing fresh
        // from the Amazon ASIN, exactly as before.
        const manualOverrides = scraped.manualOverrides && typeof scraped.manualOverrides === 'object' ? scraped.manualOverrides : {};
        const overrides = {};
        if (manualOverrides.title && scraped.title) overrides.title = scraped.title;
        if (manualOverrides.description && scraped.description) overrides.description = scraped.description;
        if (manualOverrides.price && scraped.price != null) overrides.price = Number(scraped.price);
        if (manualOverrides.quantity && scraped.quantity != null) overrides.quantity = Number(scraped.quantity);
        if (manualOverrides.categoryId && scraped.categoryId) overrides.categoryId = scraped.categoryId;
        if (manualOverrides.conditionId && scraped.conditionId != null) overrides.conditionId = Number(scraped.conditionId);

        return {
          asin: entry.asin,
          categoryId: scraped.categoryId || '',
          itemSpecifics: itemSpecificsObj,
          conditionId: scraped.conditionId ?? 1000,
          ebayAccountId: resolveItemEbayAccountId(entry),
          overrides,
        };
      });

      const res = await ebayAPI.bucketBulkList({ items: payloadItems });
      const results = Array.isArray(res?.data?.results) ? res.data.results : [];

      listable.forEach((entry, i) => {
        const result = results[i] || {};
        if (result.success && result.itemId) {
          onAddSuccessfulListing({
            itemId: result.itemId,
            listingUrl: result.listingUrl,
            title: entry.item?.title || 'Listing',
          });
          onRemove(entry.id);
        } else {
          setBulkErrors((prev) => ({
            ...prev,
            [entry.id]: result?.error || 'Listing failed',
          }));
        }
      });
    } catch (err) {
      const message = err?.response?.data?.error || err?.message || 'Error';
      setBulkErrors((prev) => {
        const next = { ...prev };
        listable.forEach((e) => {
          next[e.id] = message;
        });
        return next;
      });
    } finally {
      setBulkListingIds([]);
    }
  };

  const isAnyBulkRunning = bulkListingIds.length > 0;

  const base = isDark ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-900';
  const border = isDark ? 'border-slate-700' : 'border-slate-200';
  const subText = isDark ? 'text-slate-400' : 'text-slate-500';
  const cardBg = isDark ? 'bg-slate-800 border-slate-700' : 'bg-slate-50 border-slate-200';
  const dangerBtn = isDark
    ? 'text-red-400 hover:text-red-300 hover:bg-red-900/30'
    : 'text-red-500 hover:text-red-700 hover:bg-red-50';

  if (!open) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Drawer */}
      <div
        className={`
          fixed top-0 right-0 z-50
          h-full w-full max-w-md
          flex flex-col shadow-2xl
          ${base}
          border-l ${border}
          animate-[slideInRight_0.22s_ease-out]
        `}
        style={{ animation: 'slideInRight 0.22s ease-out' }}
      >
        {/* Header */}
        <div className={`flex items-center justify-between px-5 py-4 border-b ${border} shrink-0`}>
          <div className="flex items-center gap-2.5">
            <ShoppingBasket size={20} className="text-blue-500" />
            <div>
              <h2 className="font-bold text-base leading-tight">Listing Bucket</h2>
              <p className={`text-xs ${subText}`}>
                {items.length} item{items.length !== 1 ? 's' : ''} ready to list
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {items.length > 0 && (
              <button
                type="button"
                onClick={onClear}
                className={`text-xs px-2 py-1 rounded-lg transition-colors ${dangerBtn}`}
                title="Clear all bucket items"
              >
                Clear all
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={openSettings}
                className={`p-1.5 rounded-lg transition-colors ${isDark ? 'hover:bg-slate-700 text-slate-300' : 'hover:bg-slate-100 text-slate-600'}`}
                title="Default margin, stock & description template"
                aria-label="Bulk-listing settings"
              >
                <Settings size={17} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className={`p-1.5 rounded-lg transition-colors ${isDark ? 'hover:bg-slate-700' : 'hover:bg-slate-100'}`}
              aria-label="Close bucket"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">

          {/* ── Bucket items ── */}
          {items.length === 0 && successfulListings.length === 0 && (
            <div className={`flex flex-col items-center justify-center py-16 gap-3 ${subText}`}>
              <Package size={40} className="opacity-30" />
              <p className="text-sm text-center">
                Your bucket is empty.<br />
                Click the <ShoppingBasket size={13} className="inline-block" /> icon on any row to add items.
              </p>
            </div>
          )}

          {items.length > 0 && (
            <section>
              <p className={`text-xs font-semibold uppercase tracking-wider mb-2 ${subText}`}>
                Items to List ({items.length})
              </p>
              <div className="space-y-2">
                {items.map((entry) => {
                  const isRunning = bulkListingIds.includes(entry.id);
                  const err = bulkErrors[entry.id];
                  return (
                    <div
                      key={entry.id}
                      className={`rounded-xl border p-3 flex items-center gap-3 group ${cardBg}`}
                    >
                      {/* Thumbnail */}
                      <div className="w-11 h-11 rounded-lg overflow-hidden shrink-0 bg-slate-200 dark:bg-slate-700">
                        {entry.item?.imageUrl ? (
                          <img
                            src={entry.item.imageUrl}
                            alt={entry.item.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400">
                            N/A
                          </div>
                        )}
                      </div>

                      {/* Info */}
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium line-clamp-2 leading-snug">
                          {entry.item?.title || 'Untitled'}
                        </p>
                        {entry.item?.sellerName && (
                          <button
                            type="button"
                            onClick={() => {
                              const query = new URLSearchParams({ openSearch: '1', sellerUsername: entry.item.sellerName, offset: '0' });
                              window.open(`/market-analysis?${query.toString()}`, '_blank', 'noopener,noreferrer');
                            }}
                            title="Bu satıcının Checkila Analiz-də elanlarına bax"
                            className={`mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium hover:underline ${isDark ? 'text-blue-400' : 'text-blue-600'}`}
                          >
                            <Store size={10} /> {entry.item.sellerName}
                          </button>
                        )}
                        <div className={`flex items-center gap-2 mt-0.5 text-xs ${subText}`}>
                          {entry.scrapedData?.price != null && (
                            <span className="font-semibold text-emerald-500">
                              ${Number(entry.scrapedData.price).toFixed(2)}
                            </span>
                          )}
                          {entry.scrapedData?.categoryName && (
                            <span className="truncate">{entry.scrapedData.categoryName}</span>
                          )}
                        </div>
                        {/* Amazon ASIN this item is sourced from — required before bulk
                            listing (price/stock/description are computed from it).
                            Bulk listing is admin-only, so non-admins never need this. */}
                        {isAdmin && (
                        <input
                          type="text"
                          value={entry.asin || ''}
                          onChange={(e) => onUpdateItem(entry.id, { asin: e.target.value.trim().toUpperCase().slice(0, 10) })}
                          placeholder="Amazon ASIN (B0...)"
                          disabled={isRunning}
                          className={`
                            mt-1 w-full text-xs rounded-lg border px-2 py-1
                            disabled:opacity-60
                            ${isDark
                              ? 'bg-slate-900 border-slate-700 text-slate-200 placeholder-slate-500'
                              : 'bg-white border-slate-300 text-slate-700 placeholder-slate-400'
                            }
                          `}
                        />
                        )}
                        {/* Which connected eBay account THIS item lists to — only
                            shown once there's more than one to choose between;
                            defaults to the active account until overridden. */}
                        {isAdmin && ebayAccounts.length > 1 && (
                        <select
                          value={resolveItemEbayAccountId(entry) || ''}
                          onChange={(e) => onUpdateItem(entry.id, { ebayAccountId: e.target.value })}
                          disabled={isRunning}
                          className={`
                            mt-1 w-full text-xs rounded-lg border px-2 py-1
                            disabled:opacity-60
                            ${isDark
                              ? 'bg-slate-900 border-slate-700 text-slate-200'
                              : 'bg-white border-slate-300 text-slate-700'
                            }
                          `}
                        >
                          {ebayAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.connectionName || acc.username || acc.profileUserId || acc.id}
                              {acc.id === activeEbayAccountId ? ' (aktiv)' : ''}
                            </option>
                          ))}
                        </select>
                        )}
                        {err && (
                          <div className="flex items-center gap-1 mt-1 text-xs text-red-400">
                            <AlertCircle size={11} />
                            {err}
                          </div>
                        )}
                      </div>

                      {/* Actions */}
                      <div className="flex items-center gap-1 shrink-0">
                        {isRunning ? (
                          <Loader2 size={16} className="animate-spin text-blue-400" />
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => handleOpenItem(entry)}
                              title="Edit & list this item"
                              className={`
                                p-1.5 rounded-lg transition-colors
                                ${isDark
                                  ? 'hover:bg-blue-800/50 text-blue-400'
                                  : 'hover:bg-blue-50 text-blue-600'
                                }
                              `}
                            >
                              <ChevronRight size={16} />
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemove(entry.id)}
                              title="Remove from bucket"
                              className={`
                                p-1.5 rounded-lg transition-colors
                                ${dangerBtn}
                              `}
                            >
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ── Successful listings ── */}
          {successfulListings.length > 0 && (
            <section className="mt-2">
              <div className="flex items-center justify-between mb-2">
                <p className={`text-xs font-semibold uppercase tracking-wider ${subText}`}>
                  ✅ Successfully Listed ({successfulListings.length})
                </p>
                {typeof onRemoveSuccessfulListing === 'function' && (
                  <button
                    type="button"
                    onClick={async () => {
                      for (const l of successfulListings) {
                        await onRemoveSuccessfulListing(l.id);
                      }
                    }}
                    className={`text-[11px] px-2 py-0.5 rounded-lg transition-colors ${dangerBtn}`}
                    title="Clear listing history"
                  >
                    Clear history
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {successfulListings.map((listing, idx) => (
                  <div
                    key={listing.id || `${listing.itemId}-${idx}`}
                    className={`
                      w-full rounded-xl border p-3
                      flex items-center gap-3
                      transition-colors group
                      ${isDark
                        ? 'bg-emerald-950/30 border-emerald-800/50 hover:bg-emerald-900/30'
                        : 'bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                      }
                    `}
                  >
                    <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />
                    <button
                      type="button"
                      onClick={() => {
                        const url = listing.listingUrl || `https://www.ebay.com/itm/${listing.itemId}`;
                        window.open(url, '_blank', 'noopener,noreferrer');
                      }}
                      title="Open on eBay"
                      className="flex-1 min-w-0 text-left"
                    >
                      <p className="text-xs font-medium line-clamp-1">{listing.title}</p>
                      <p className={`text-xs font-mono ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
                        #{listing.itemId}
                      </p>
                    </button>
                    <ExternalLink
                      size={13}
                      className={`shrink-0 opacity-0 group-hover:opacity-100 transition-opacity ${
                        isDark ? 'text-emerald-400' : 'text-emerald-600'
                      }`}
                    />
                    {typeof onRemoveSuccessfulListing === 'function' && (
                      <button
                        type="button"
                        onClick={() => onRemoveSuccessfulListing(listing.id)}
                        title="Remove from history"
                        className={`p-1 rounded-lg transition-colors shrink-0 ${dangerBtn}`}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>

        {/* Footer — List All (bulk-listing is admin-only) */}
        {isAdmin && items.length > 0 && (
          <div className={`px-4 py-4 border-t ${border} shrink-0`}>
            <button
              type="button"
              onClick={handleListAll}
              disabled={isAnyBulkRunning}
              className="
                w-full py-3 rounded-xl
                bg-blue-600 hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed
                text-white font-semibold text-sm
                flex items-center justify-center gap-2
                transition-colors
              "
            >
              {isAnyBulkRunning ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  Listing {bulkListingIds.length} remaining…
                </>
              ) : (
                <>
                  <ShoppingBasket size={16} />
                  List All ({items.length}) on eBay
                </>
              )}
            </button>
            <p className={`text-xs text-center mt-2 ${subText}`}>
              Qiymət/stok/təsvir Amazon ASIN-ə və ayarlarınıza görə hesablanır.
            </p>
          </div>
        )}
      </div>

      {/* Single-item ListOnEbayModal */}
      {activeModal && (
        <ListOnEbayModal
          item={activeModal.item}
          scrapedOverride={activeModal.scrapedData}
          asin={activeModal.asin}
          isDark={isDark}
          onClose={() => setActiveModal(null)}
          onSuccess={(result) => handleSingleListSuccess(activeModal, result)}
          onUpdateItem={(updates) => {
            // Only update if there are changes
            if (updates && typeof onUpdateItem === 'function') {
              onUpdateItem(activeModal.id, updates);
            }
          }}
        />
      )}

      {/* Bulk-listing settings modal — default margin/stock/Dewiso template,
          shared with Checkila Smart's own Amazon Lookup settings. */}
      {isAdmin && settingsOpen && (
        <>
          <div
            className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm"
            onClick={() => setSettingsOpen(false)}
            aria-hidden="true"
          />
          <div
            className={`
              fixed z-[61] top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
              w-full max-w-sm rounded-2xl shadow-2xl p-5 space-y-4
              ${base} border ${border}
            `}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">Bulk-listing ayarları</h3>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className={`p-1 rounded-lg ${isDark ? 'hover:bg-slate-700' : 'hover:bg-slate-100'}`}
                aria-label="Close settings"
              >
                <X size={16} />
              </button>
            </div>

            {!settingsAccountId && (
              <p className="text-xs text-amber-500">eBay hesabı tapılmadı — əvvəlcə eBay-i qoşun.</p>
            )}

            {/* Each connected eBay account has its own margin/stock/Deviso
                defaults — switching here reloads that account's own row. */}
            {ebayAccounts.length > 1 && (
              <div>
                <label className={`block text-xs font-medium mb-1 ${subText}`}>eBay hesabı</label>
                <select
                  value={settingsAccountId || ''}
                  onChange={(e) => handleSettingsAccountChange(e.target.value)}
                  className={`w-full text-sm rounded-lg border px-3 py-2 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-300'}`}
                >
                  {ebayAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.connectionName || acc.username || acc.profileUserId || acc.id}
                      {acc.id === activeEbayAccountId ? ' (aktiv)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {loadingSettings || !settingsForm ? (
              <div className="flex justify-center py-6">
                <Loader2 size={20} className="animate-spin text-blue-500" />
              </div>
            ) : (
              <>
                <div>
                  <label className={`block text-xs font-medium mb-1 ${subText}`}>
                    Default marja (Amazon qiymətinə əlavə edilən profit, $)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={settingsForm.defaultProfitUsd}
                    onChange={(e) => setSettingsForm((prev) => ({ ...prev, defaultProfitUsd: e.target.value }))}
                    className={`w-full text-sm rounded-lg border px-3 py-2 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-300'}`}
                  />
                </div>
                <div>
                  <label className={`block text-xs font-medium mb-1 ${subText}`}>Default stok</label>
                  <input
                    type="number"
                    min="1"
                    step="1"
                    value={settingsForm.defaultStockQty}
                    onChange={(e) => setSettingsForm((prev) => ({ ...prev, defaultStockQty: e.target.value }))}
                    className={`w-full text-sm rounded-lg border px-3 py-2 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-300'}`}
                  />
                </div>
                <div>
                  <label className={`block text-xs font-medium mb-1 ${subText}`}>Default Deviso şablonu</label>
                  <select
                    value={settingsForm.defaultDewisoTemplateId}
                    onChange={(e) => setSettingsForm((prev) => ({ ...prev, defaultDewisoTemplateId: e.target.value }))}
                    className={`w-full text-sm rounded-lg border px-3 py-2 ${isDark ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-300'}`}
                  >
                    <option value="">Şablon yoxdur (sadə mətn)</option>
                    {dewisoTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name || `Şablon ${tpl.id}`}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={saveSettings}
                  disabled={savingSettings || !settingsAccountId}
                  className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  {savingSettings && <Loader2 size={14} className="animate-spin" />}
                  Yadda saxla
                </button>
              </>
            )}
          </div>
        </>
      )}

      <style>{`
        @keyframes slideInRight {
          from { transform: translateX(100%); opacity: 0; }
          to   { transform: translateX(0);    opacity: 1; }
        }
      `}</style>
    </>
  );
}
