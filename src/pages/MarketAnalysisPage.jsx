import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, Bot, DollarSign, Heart, History, Info, LayoutGrid, List, RefreshCw, Search, SearchCheck, ShoppingBag, Tag, Trash2, TrendingUp, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import Swal from 'sweetalert2';
import Alert from '../components/Alert';
import LoadingSpinner from '../components/LoadingSpinner';
import MarketSearchBar from '../components/MarketSearchBar';
import TrendingNichesBar from '../components/TrendingNichesBar';
import MarketItemCard from '../components/MarketItemCard';
import MarketComparePanel from '../components/MarketComparePanel';
import useBrowseSearch from '../hooks/useBrowseSearch';
import { calculateProfit, formatCurrency } from '../utils/helpers';
import { browseAPI, ebayAPI, settingsAPI } from '../services/api';
import ListOnEbayModal from '../components/ListOnEbayModal';
import TutorialVideoButton from '../components/TutorialVideoButton';
import ListOnInventoryModal from '../components/ListOnInventoryModal';
import PurchaseHistoryModal from '../components/PurchaseHistoryModal';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { AiAnalysisButton, AiAnalysisResults, AiFoundProductsDrawer, AiSettingsButton, useAiAnalysisRun } from '../components/AiAnalysisPanel';
import AiAnalysisSettingsModal from '../components/AiAnalysisSettingsModal';
import { calculateLast7DaysSoldCount, calculateLast15DaysSoldCount, fetchPurchaseHistoryRows, normalizeNumericItemId } from '../utils/purchaseHistory';
// ── Bucket ────────────────────────────────────────────────────────────────────
import { useBucket, BucketTrigger, BucketDrawer, AddToBucketButton } from '../components/EbayBucket';
import TitleWarningBadges, { HighlightedTitle } from '../components/TitleWarningBadges';

const RECENT_SEARCH_STORAGE_KEY = 'checkilaRecentSearches:v1';
const RECENT_SEARCH_LIMIT = 8;
const AMAZON_ICON_URL = 'https://www.amazon.com/favicon.ico';

function loadRecentSearches() {
  if (typeof window === 'undefined') return { sellers: [], titles: [] };
  const raw = window.localStorage.getItem(RECENT_SEARCH_STORAGE_KEY);
  if (!raw) return { sellers: [], titles: [] };
  try {
    const parsed = JSON.parse(raw);
    return {
      sellers: Array.isArray(parsed?.sellers) ? parsed.sellers.filter(Boolean) : [],
      titles: Array.isArray(parsed?.titles) ? parsed.titles.filter(Boolean) : [],
    };
  } catch {
    return { sellers: [], titles: [] };
  }
}

function normalizeSellerName(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function isPureSellerOnlySearch(params = {}) {
  return (
    String(params?.sellerUsername || '').trim() !== '' &&
    String(params?.q || '').trim() === '' &&
    String(params?.categoryId || '').trim() === '' &&
    String(params?.condition || 'ALL').trim().toUpperCase() === 'ALL' &&
    String(params?.minPrice || '').trim() === '' &&
    String(params?.maxPrice || '').trim() === '' &&
    String(params?.buyingOptions || '').trim() === '' &&
    params?.freeShipping !== true
  );
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[middle - 1] + sorted[middle]) / 2;
  }
  return sorted[middle];
}

function buildAmazonSearchUrlFromTitle(title) {
  const query = String(title || '').trim();
  if (!query) return '';
  return `https://www.amazon.com/s?k=${encodeURIComponent(query)}`;
}

function resolveLegacyListingId(source) {
  const candidates = [
    source?.legacyId,
    source?.legacyItemId,
    source?.raw?.legacyItemId,
    source?.itemId,
    source?.raw?.itemId,
    source?.id,
  ];

  for (const candidate of candidates) {
    const normalized = String(candidate || '')
      .trim()
      .replace(/^v1\|/, '')
      .replace(/\|0$/, '');
    if (/^\d{9,15}$/.test(normalized)) {
      return normalized;
    }
  }
  return null;
}

function toNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(String(value).replace(/[$,%\s,]/g, ''));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatStatNumber(value) {
  return Math.round(toNumber(value)).toLocaleString();
}

function formatStatPercent(value) {
  return `${Math.round(toNumber(value))}%`;
}

// Zik's uploadDate is always midnight (date-only, no real time component) —
// format as a plain DD/MM/YYYY date so we don't display a misleading "12:00 AM".
function formatUploadDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  const day = String(parsed.getDate()).padStart(2, '0');
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const year = parsed.getFullYear();
  return `${day}/${month}/${year}`;
}

function getSearchSiteLabel(rawStats) {
  const site = String(rawStats?.site || '.com').trim();
  return `ebay${site.startsWith('.') ? site : `.${site}`}`;
}

const MARKET_SHARE_COLORS = ['#7c3aed', '#6366f1', '#a78bfa', '#22d3ee', '#c4b5fd', '#06b6d4', '#8b5cf6', '#67e8f9'];

const STAT_CARD_THEME = {
  blue: 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300',
  violet: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
  rose: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300',
  emerald: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300',
  pink: 'bg-pink-50 text-pink-600 dark:bg-pink-500/15 dark:text-pink-300',
};

function getSellThroughQuality(value) {
  const n = toNumber(value);
  if (n >= 70) return { text: 'Excellent', className: 'text-emerald-600 dark:text-emerald-400' };
  if (n >= 40) return { text: 'Good', className: 'text-amber-600 dark:text-amber-400' };
  return { text: 'Needs work', className: 'text-rose-600 dark:text-rose-400' };
}

function buildMarketShareGradient(items) {
  const positiveItems = items.filter((item) => toNumber(item.value) > 0).slice(-8);
  const totalValue = positiveItems.reduce((sum, item) => sum + toNumber(item.value), 0);
  if (!positiveItems.length || totalValue <= 0) {
    return 'conic-gradient(#6366f1 0deg 360deg)';
  }

  let cursor = 0;
  return `conic-gradient(${positiveItems.map((item, index) => {
    const next = cursor + (toNumber(item.value) / totalValue) * 360;
    const segment = `${MARKET_SHARE_COLORS[index % MARKET_SHARE_COLORS.length]} ${cursor}deg ${next}deg`;
    cursor = next;
    return segment;
  }).join(', ')})`;
}

function FastStatCard({ icon: Icon, label, value, color = 'blue', quality }) {
  const theme = STAT_CARD_THEME[color] || STAT_CARD_THEME.blue;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:shadow-md dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-3">
        <span className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${theme}`}>
          <Icon size={18} />
        </span>
        <Info size={13} className="shrink-0 text-slate-300 dark:text-slate-600" />
      </div>
      <p className="mt-3 text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">{value}</p>
      {quality && <p className={`mt-0.5 text-xs font-semibold ${quality.className}`}>{quality.text}</p>}
    </div>
  );
}

function FastSearchInfoCard({ label, query }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-300">
          <Search size={18} />
        </span>
        <Info size={13} className="shrink-0 text-slate-300 dark:text-slate-600" />
      </div>
      <p className="mt-3 text-xs font-medium text-slate-500 dark:text-slate-400">
        Searched on: <span className="font-semibold text-slate-900 dark:text-white">{label}</span>
      </p>
      <p className="mt-1 line-clamp-2 text-sm font-semibold leading-5 text-slate-700 dark:text-slate-200" title={query}>
        {query || 'Fast search'}
      </p>
    </div>
  );
}

function ProfitCalculatorPanel({
  amazonPrice,
  ebayPrice,
  adRate,
  profit,
  onAmazonPriceChange,
  onEbayPriceChange,
  onAdRateChange,
  t,
  compact = false,
}) {
  return (
    <div className={`rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 ${compact ? 'h-full' : ''}`}>
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('marketAnalysisPage.profitCalc')}</p>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <input
          type="number"
          min="0"
          step="0.01"
          value={amazonPrice}
          onChange={(e) => onAmazonPriceChange(e.target.value)}
          placeholder={t('marketAnalysisPage.profitAmazon')}
          className="input-base h-9 text-xs"
        />
        <input
          type="number"
          min="0"
          step="0.01"
          value={ebayPrice}
          onChange={(e) => onEbayPriceChange(e.target.value)}
          placeholder={t('marketAnalysisPage.profitEbay')}
          className="input-base h-9 text-xs"
        />
        <input
          type="number"
          min="0"
          step="0.01"
          value={adRate}
          onChange={(e) => onAdRateChange(e.target.value)}
          placeholder={t('marketAnalysisPage.profitRate')}
          className="input-base h-9 text-xs"
        />
      </div>
      <div className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800">
        <p className="text-2xl font-bold text-slate-900 dark:text-white">
          {profit === null ? '—' : formatCurrency(profit)}
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('marketAnalysisPage.profitLabel')}</p>
      </div>
    </div>
  );
}

function FastMarketShareChart({ data }) {
  const visible = data.filter((item) => toNumber(item.value) > 0).slice(-8);
  const featured = visible[visible.length - 1] || data[data.length - 1] || null;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <p className="text-sm font-bold text-slate-900 dark:text-white">Market Share</p>
      <div className="mt-3 flex items-center gap-5">
        <div className="relative flex h-36 w-36 shrink-0 items-center justify-center rounded-full" style={{ background: buildMarketShareGradient(data) }}>
          <div className="flex h-[5.5rem] w-[5.5rem] flex-col items-center justify-center rounded-full bg-white text-center dark:bg-slate-900">
            <span className="max-w-[70px] truncate text-[11px] font-extrabold text-slate-800 dark:text-slate-100">{featured?.label || 'seller'}</span>
            <span className="text-[11px] font-bold text-violet-600 dark:text-violet-300">{toNumber(featured?.value).toFixed(1)}%</span>
          </div>
        </div>
        <ul className="min-w-0 flex-1 space-y-1.5">
          {visible.map((item, index) => (
            <li key={item.label || index} className="flex items-center gap-2 text-xs">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: MARKET_SHARE_COLORS[index % MARKET_SHARE_COLORS.length] }}
              />
              <span className="truncate font-medium text-slate-600 dark:text-slate-300">{item.label || 'seller'}</span>
              <span className="ml-auto pl-2 font-semibold text-slate-900 dark:text-white">{toNumber(item.value).toFixed(1)}%</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function FastSalesTrendChart({ data, isDark }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <p className="mb-2 text-sm font-bold text-slate-900 dark:text-white">Sales Trend</p>
      <div className="h-40">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 6, right: 12, left: -20, bottom: 0 }}>
            <defs>
              <linearGradient id="fastSalesTrend" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#818cf8" stopOpacity={0.85} />
                <stop offset="95%" stopColor="#6366f1" stopOpacity={0.12} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={isDark ? '#1e293b' : '#e2e8f0'} vertical={false} />
            <XAxis dataKey="date" tick={{ fill: isDark ? '#94a3b8' : '#475569', fontSize: 10 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: isDark ? '#94a3b8' : '#475569', fontSize: 10 }} axisLine={false} tickLine={false} />
            <Tooltip
              contentStyle={{
                background: isDark ? '#0f172a' : '#ffffff',
                border: `1px solid ${isDark ? '#334155' : '#cbd5e1'}`,
                borderRadius: 8,
                color: isDark ? '#f8fafc' : '#0f172a',
              }}
              labelStyle={{ color: isDark ? '#f8fafc' : '#0f172a' }}
            />
            <Area type="monotone" dataKey="sales" stroke="#6366f1" strokeWidth={2} fill="url(#fastSalesTrend)" />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export default function MarketAnalysisPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const aiAnalysis = useAiAnalysisRun({ enabled: isAdmin });
  const [aiFoundOpen, setAiFoundOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const {
    params,
    setParams,
    results,
    total,
    nextOffset,
    refinement,
    loading,
    error,
    setError,
    setResults,
    searchNow,
    clearCache,
    credits,
    searchRaw,
  } = useBrowseSearch({
    fieldgroups: 'ASPECT_REFINEMENTS,MATCHING_ITEMS',
  });
  const [selectedIds, setSelectedIds] = useState([]);
  const [viewMode, setViewMode] = useState('list');
  const [sortConfig, setSortConfig] = useState({ key: 'soldQuantity', direction: 'desc' });
  const [marketCreditsState, setMarketCreditsState] = useState(null);
  const [recentSearches, setRecentSearches] = useState(() => loadRecentSearches());
  const [savedSellers, setSavedSellers] = useState([]);
  const [savedSellersLoading, setSavedSellersLoading] = useState(false);
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [favoritesMounted, setFavoritesMounted] = useState(false);
  const [favoritesVisible, setFavoritesVisible] = useState(false);
  const [favoritesTab, setFavoritesTab] = useState('sellers');
  const [savedProducts, setSavedProducts] = useState([]);
  const [savedProductsLoading, setSavedProductsLoading] = useState(false);
  const [savedProductSaving, setSavedProductSaving] = useState('');
  const [savedSellerSaving, setSavedSellerSaving] = useState('');
  const [calcAmazonPrice, setCalcAmazonPrice] = useState('');
  const [calcEbayPrice, setCalcEbayPrice] = useState('');
  const [calcAdRate, setCalcAdRate] = useState('0');
  // Search type: 'slow' uses extension scraping / existing flows, 'fast' uses ZIK via extension
  const [searchType, setSearchType] = useState(params.type || 'fast');
  const [soldQuantityByKey, setSoldQuantityByKey] = useState({});
  const [soldQuantity15dByKey, setSoldQuantity15dByKey] = useState({});
  const [soldLoadingByKey, setSoldLoadingByKey] = useState({});
  const [ebayListModal, setEbayListModal] = useState(null);
  const [inventoryListModal, setInventoryListModal] = useState(null);
  const [historyModal, setHistoryModal] = useState(null);
  const purchaseHistoryQueueRef = useRef(false);
  const { isDark } = useTheme();

  // ── Bucket state ─────────────────────────────────────────────────────────────
  const bucket = useBucket();
  const [bucketOpen, setBucketOpen] = useState(false);
  // Track which item ids are currently being scraped for the bucket
  const [scrapingIds, setScrapingIds] = useState(new Set());

  // handleListOnEbay is called when user clicks "List on eBay" button for a specific item.
  const handleListOnEbay = (item) => {
    setEbayListModal(item);
  };

  // handleListOnInventory is called when user clicks "List on Inventory" button for a specific item.
  const handleListOnInventory = (item) => {
    setInventoryListModal(item);
  };

  // ── Add to bucket: scrape then store ────────────────────────────────────────
  const handleAddToBucket = useCallback(async (item) => {
    const itemId = item?.id;
    if (!itemId) return;

    // Mark as scraping
    setScrapingIds((prev) => new Set([...prev, itemId]));

    try {
      let scrapedData = {
        title: item.title || '',
        price: item.priceValue || 0,
        pictureUrls: item.imageUrl ? [item.imageUrl] : [],
        categoryId: '',
        categoryName: '',
        itemSpecifics: [],
        conditionId: 1000,
        quantity: 1,
        currency: 'USD',
        freeShipping: true,
        dispatchTimeMax: 3,
      };

      // Attempt to scrape full item details from eBay listing page
      if (item.itemWebUrl) {
        try {
          const res = await ebayAPI.scrapeItemDetails(item.itemWebUrl );
          const scraped = res?.data || {};
          if (scraped.success) {
            scrapedData = {
              ...scrapedData,
              categoryId: scraped.categoryId || '',
              categoryName: scraped.categoryName || '',
              itemSpecifics: scraped.itemSpecifics || [],
              pictureUrls: scraped.pictureUrls?.length ? scraped.pictureUrls : scrapedData.pictureUrls,
            };
          }
        } catch (scrapeErr) {
          console.warn('[bucket] Scrape failed, using basic item data:', scrapeErr?.message);
          // Continue with basic data — don't block the user
        }
      }

      bucket.addToBucket(item, scrapedData);
      setBucketOpen(true); // Open bucket drawer to confirm add
    } finally {
      setScrapingIds((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
    }
  }, [bucket]);

  const saveRecentSearches = useCallback((nextValue) => {
    setRecentSearches(nextValue);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(RECENT_SEARCH_STORAGE_KEY, JSON.stringify(nextValue));
    }
  }, []);

  const rememberRecentValue = useCallback(
    (key, value) => {
      const normalized = String(value || '').trim();
      if (!normalized) return;
      const current = Array.isArray(recentSearches[key]) ? recentSearches[key] : [];
      const nextList = [normalized, ...current.filter((entry) => entry !== normalized)].slice(0, RECENT_SEARCH_LIMIT);
      saveRecentSearches({ ...recentSearches, [key]: nextList });
    },
    [recentSearches, saveRecentSearches]
  );

  const rememberSearch = useCallback(
    (nextParams) => {
      const seller = String(nextParams?.sellerUsername || '').trim();
      const title = String(nextParams?.q || '').trim();
      if (seller) rememberRecentValue('sellers', seller);
      if (title) rememberRecentValue('titles', title);
    },
    [rememberRecentValue]
  );

  useEffect(() => {
    const loadLimits = async () => {
      try {
        const limitsRes = await settingsAPI.getLimits();
        const market = limitsRes?.data?.marketAnalysis || null;
        if (market) {
          setMarketCreditsState({
            limit: market.creditsLimit,
            used: market.creditsUsed,
            remaining: market.creditsRemaining,
          });
        }
      } catch {
        // Non-blocking
      }
    };
    loadLimits();
  }, []);

  useEffect(() => {
    if (!credits) return;
    setMarketCreditsState({
      limit: credits.limit,
      used: credits.used,
      remaining: credits.remaining,
    });
  }, [credits]);

  const loadSavedSellers = useCallback(async () => {
    try {
      setSavedSellersLoading(true);
      const response = await ebayAPI.listSavedSellers();
      setSavedSellers(Array.isArray(response?.data?.savedSellers) ? response.data.savedSellers : []);
    } catch (loadError) {
      console.warn('[market-analysis] failed to load saved sellers:', loadError?.message || loadError);
    } finally {
      setSavedSellersLoading(false);
    }
  }, []);

  const loadSavedProducts = useCallback(async () => {
    try {
      setSavedProductsLoading(true);
      const response = await ebayAPI.listSavedProducts();
      setSavedProducts(Array.isArray(response?.data?.savedProducts) ? response.data.savedProducts : []);
    } catch (loadError) {
      console.warn('[market-analysis] failed to load saved products:', loadError?.message || loadError);
    } finally {
      setSavedProductsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSavedSellers();
    loadSavedProducts();
  }, [loadSavedSellers, loadSavedProducts]);

  // "Favorites" drawer — shared open/mount/visible state drives both the
  // Sellers and Products tabs inside it.
  useEffect(() => {
    let closeTimer = null;

    if (favoritesOpen) {
      setFavoritesMounted(true);
      const animationFrame = window.requestAnimationFrame(() => {
        setFavoritesVisible(true);
      });

      return () => {
        window.cancelAnimationFrame(animationFrame);
      };
    }

    if (favoritesMounted) {
      setFavoritesVisible(false);
      closeTimer = window.setTimeout(() => {
        setFavoritesMounted(false);
      }, 260);
    }

    return () => {
      if (closeTimer) window.clearTimeout(closeTimer);
    };
  }, [favoritesMounted, favoritesOpen]);

  useEffect(() => {
    if (!favoritesOpen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [favoritesOpen]);

  const searchCost = String(params.sellerUsername || '').trim() ? 2 : 1;

  const inlineProfit = useMemo(() => {
    const amazonPrice = Number.parseFloat(calcAmazonPrice);
    const ebayPrice = Number.parseFloat(calcEbayPrice);
    const adRate = Number.parseFloat(calcAdRate);
    if (!Number.isFinite(amazonPrice) || !Number.isFinite(ebayPrice)) return null;
    return calculateProfit(ebayPrice, amazonPrice, {
      adRate: Number.isFinite(adRate) ? adRate / 100 : 0,
    });
  }, [calcAmazonPrice, calcEbayPrice, calcAdRate]);

  const currentPageSize = Array.isArray(results) ? results.length : 0;
  const canNextPage =
    !loading &&
    (Number.isFinite(Number(nextOffset)) || currentPageSize >= Number(params.limit || 12) || params.offset + params.limit < (total || 0));

  const runSearch = async (nextParams, { force = false } = {}) => {
    const nextWithType = { ...nextParams, type: nextParams.type ?? searchType };
    rememberSearch(nextWithType);
    await searchNow(nextWithType, { force });
  };

  const serializeSearchParams = (nextParams = {}) => {
    const query = new URLSearchParams({ openSearch: '1' });
    const assign = (key, value) => {
      if (value === undefined || value === null) return;
      if (typeof value === 'string' && value.trim() === '') return;
      query.set(key, String(value));
    };

    assign('q', nextParams.q);
    assign('categoryId', nextParams.categoryId);
    assign('condition', nextParams.condition);
    assign('minPrice', nextParams.minPrice);
    assign('maxPrice', nextParams.maxPrice);
    assign('sort', nextParams.sort);
    assign('buyingOptions', nextParams.buyingOptions);
    assign('sellerUsername', nextParams.sellerUsername);
    assign('limit', nextParams.limit);
    assign('offset', nextParams.offset);
    // include slow/fast type in serialized queries
    if (nextParams.type) query.set('type', String(nextParams.type));
    if (nextParams.freeShipping === true) query.set('freeShipping', 'true');
    return query;
  };

  const openSearchInNewTab = (nextParams) => {
    const query = serializeSearchParams(nextParams);
    window.open(`/market-analysis?${query.toString()}`, '_blank', 'noopener,noreferrer');
  };

  const resolvePurchaseHistoryItemId = useCallback((item) => {
    const candidates = [
      item?.listingId,
      item?.legacyId,
      item?.legacyItemId,
      item?.raw?.legacyItemId,
      item?.raw?.listingId,
      item?.id,
      item?.raw?.itemId,
      item?.raw?.itemID,
      item?.itemWebUrl,
      item?.raw?.itemWebUrl,
      item?.raw?.productUrl,
    ];

    for (const candidate of candidates) {
      const normalized = normalizeNumericItemId(candidate);
      if (normalized) return normalized;
    }

    return '';
  }, []);

  const handleViewHistory = useCallback(async (item) => {
    const itemId = resolvePurchaseHistoryItemId(item);
    if (!itemId) return;

    setHistoryModal({ loading: true, jobId: null, data: null, error: null });

    try {
      const data = await fetchPurchaseHistoryRows(itemId);
      setHistoryModal({
        loading: false,
        jobId: itemId,
        data: Array.isArray(data) ? data : [],
        soldQuantity7d: calculateLast7DaysSoldCount(data || []),
        soldQuantity15d: calculateLast15DaysSoldCount(data || []),
        error: null,
      });
    } catch (error) {
      setHistoryModal({
        loading: false,
        jobId: null,
        data: null,
        error: error?.response?.data?.error || error?.message || 'Request failed',
      });
    }
  }, [resolvePurchaseHistoryItemId]);

  function getFlagUrl(countryCode) {
    const code = String(countryCode || '').trim().toLowerCase();
    if (!/^[a-z]{2}$/.test(code)) return '';
    return `https://flagcdn.com/24x18/${code}.png`;
  }

  const renderSellerCountryFlag = (countryCode) => {
    const flagUrl = getFlagUrl(countryCode);
    if (!flagUrl) return null;
    const label = String(countryCode || '').trim().toUpperCase();
    return (
      <img
        src={flagUrl}
        alt={label ? `${label} flag` : 'Country flag'}
        title={label}
        aria-label={`Seller country ${label}`}
        className="ml-2 inline-block align-middle h-[18px] w-6 rounded-[2px] border border-slate-200 dark:border-slate-700"
        loading="lazy"
      />
    );
  };

  useEffect(() => {
    const presetSearch = location.state?.presetSearch;
    if (!presetSearch) return;
    const nextParams = {
      ...params,
      q: String(presetSearch.q || '').trim(),
      categoryId: String(presetSearch.categoryId || ''),
      sellerUsername: String(presetSearch.sellerUsername || '').trim(),
      offset: 0,
    };
    setParams(nextParams);
    runSearch(nextParams);
    navigate(location.pathname, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.state]);

  useEffect(() => {
    const query = new URLSearchParams(location.search || '');
    if (query.get('openSearch') !== '1') return;

    const qFromQuery = String(query.get('q') || '').trim();
    const categoryFromQuery = String(query.get('categoryId') || '').trim();
    const sellerFromQuery = String(query.get('sellerUsername') || '').trim();
    const conditionFromQuery = String(query.get('condition') || '').trim();
    const minPriceFromQuery = String(query.get('minPrice') || '').trim();
    const maxPriceFromQuery = String(query.get('maxPrice') || '').trim();
    const sortFromQuery = String(query.get('sort') || '').trim();
    const buyingOptionsFromQuery = String(query.get('buyingOptions') || '').trim();
    const freeShippingFromQuery = query.get('freeShipping') === 'true';
    const isSellerOnlyHandoff =
      !!sellerFromQuery &&
      !qFromQuery &&
      !categoryFromQuery &&
      !conditionFromQuery &&
      !minPriceFromQuery &&
      !maxPriceFromQuery &&
      !sortFromQuery &&
      !buyingOptionsFromQuery &&
      !freeShippingFromQuery;

    const nextParams = {
      ...params,
      q: isSellerOnlyHandoff ? '' : qFromQuery,
      categoryId: isSellerOnlyHandoff ? '' : categoryFromQuery,
      condition: isSellerOnlyHandoff ? 'ALL' : String(conditionFromQuery || params.condition || 'ALL').trim(),
      minPrice: isSellerOnlyHandoff ? '' : minPriceFromQuery,
      maxPrice: isSellerOnlyHandoff ? '' : maxPriceFromQuery,
      sort: isSellerOnlyHandoff ? '' : sortFromQuery,
      buyingOptions: isSellerOnlyHandoff ? '' : buyingOptionsFromQuery,
      sellerUsername: sellerFromQuery,
      // propagate slow/fast type from query or keep existing
      type: String(query.get('type') || params.type || searchType).trim() || undefined,
      freeShipping: isSellerOnlyHandoff ? false : freeShippingFromQuery,
      limit: Math.max(1, Number(query.get('limit') || params.limit || 12)),
      offset: Math.max(0, Number(query.get('offset') || 0)),
    };
    // ensure UI reflects type
    if (nextParams.type) setSearchType(nextParams.type);

    setParams(nextParams);
    runSearch(nextParams, { force: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search]);

  const getResultKey = useCallback((item) => {
    const rawId = String(item?.id || '').trim();
    const normalizedId = rawId.replace(/^v1\|/, '').replace(/\|0$/, '');
    const legacyId = String(item?.legacyId || item?.raw?.legacyItemId || '').trim();
    const webUrl = String(item?.itemWebUrl || item?.raw?.itemWebUrl || '').trim();
    const title = String(item?.title || '').trim();

    if (normalizedId && normalizedId !== '0') return `id:${normalizedId}`;
    if (legacyId) return `legacy:${legacyId}`;

    const urlMatch = webUrl.match(/\/itm\/(?:[^/]+\/)?(\d{8,})/);
    if (urlMatch?.[1]) return `url-id:${urlMatch[1]}`;

    return `title:${title}:${Number(item?.priceValue || 0).toFixed(2)}`;
  }, []);

  useEffect(() => {
    if (searchType === 'fast') return;
    if (!Array.isArray(results) || !results.length) return;
    if (purchaseHistoryQueueRef.current) return; // already running, don't restart
  
    const pending = [];
    for (const item of results) {
      const key = getResultKey(item);
      if (!key) continue;
      // Skip items already fetched OR currently loading
      if (
        Object.prototype.hasOwnProperty.call(soldQuantityByKey, key) ||
        soldLoadingByKey[key]
      ) continue;
  
      const itemId = resolvePurchaseHistoryItemId(item);
      if (!itemId) continue;
  
      pending.push({ key, itemId });
    }
  
    if (!pending.length) return;
  
    let cancelled = false;
    purchaseHistoryQueueRef.current = true;
  
    // Mark all pending as loading immediately
    setSoldLoadingByKey((prev) => {
      const next = { ...prev };
      for (const entry of pending) next[entry.key] = true;
      return next;
    });
  
    (async () => {
      for (const task of pending) {
        if (cancelled) break;
        try {
          const rows = await fetchPurchaseHistoryRows(task.itemId);
          const soldCount7d = calculateLast7DaysSoldCount(rows);
          const soldCount15d = calculateLast15DaysSoldCount(rows);
          
          if (!cancelled) {
            setSoldQuantityByKey((prev) => ({
              ...prev,
              [task.key]: soldCount7d,
            }));
          
            setSoldQuantity15dByKey((prev) => ({
              ...prev,
              [task.key]: soldCount15d,
            }));
          }
        } catch {
          if (!cancelled) {
            setSoldQuantityByKey((prev) => ({
              ...prev,
              [task.key]: 0,
            }));
            
            setSoldQuantity15dByKey((prev) => ({
              ...prev,
              [task.key]: 0,
            }));
          }
        } finally {
          if (!cancelled) {
            setSoldLoadingByKey((prev) => ({ ...prev, [task.key]: false }));
          }
        }
      }
      purchaseHistoryQueueRef.current = false;
    })().catch(() => {
      purchaseHistoryQueueRef.current = false;
    });
  
    return () => {
      cancelled = true;
      purchaseHistoryQueueRef.current = false;
    };
    // ✅ Remove soldQuantityByKey from deps — it was causing infinite re-trigger
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results, getResultKey, resolvePurchaseHistoryItemId, searchType]);

  // Confirm this is still in your hydratedResults (should be — don't change it):
  const hydratedResults = useMemo(() => {
    return (Array.isArray(results) ? results : []).map((item) => {
      const key = getResultKey(item);
      const isFastMode = String(searchType || '').trim().toLowerCase() === 'fast';
      const hasOverride = !isFastMode && Object.prototype.hasOwnProperty.call(soldQuantityByKey, key);
      return {
        ...item,
      
        soldQuantity: hasOverride
          ? soldQuantityByKey[key]
          : item.soldQuantity,
      
        soldQuantity15d:
          (!isFastMode && soldQuantity15dByKey[key] != null ? soldQuantity15dByKey[key] : undefined) ??
          item.soldQuantity15d ??
          0,
      
        soldLoading: !isFastMode && Boolean(soldLoadingByKey[key]),
      };
    });
  }, [results, soldQuantityByKey, soldLoadingByKey, getResultKey, searchType]);

  const filteredResults = useMemo(() => {
    const seller = String(params.sellerUsername || '').trim().toLowerCase();
    if (!seller) return hydratedResults;
    return hydratedResults.filter((item) => String(item.sellerName || '').toLowerCase().includes(seller));
  }, [params.sellerUsername, hydratedResults]);

  const selectedItems = useMemo(() => {
    const map = new Map(filteredResults.map((item) => [item.id, item]));
    return selectedIds.map((id) => map.get(id)).filter(Boolean);
  }, [filteredResults, selectedIds]);

  const sortedResults = useMemo(() => {
    const seen = new Set();
    const data = filteredResults.filter((item) => {
      const stableKey = getResultKey(item);
      if (seen.has(stableKey)) return false;
      seen.add(stableKey);
      return true;
    });

    const { key, direction } = sortConfig;
    if (!key) return data;

    const getValue = (item) => {
      switch (key) {
        case 'title': return String(item.title || '').toLowerCase();
        case 'seller': return String(item.sellerName || '').toLowerCase();
        case 'soldQuantity': return Number(item.soldQuantity || 0);
        case 'priceValue': return Number(item.priceValue || 0);
        default: return '';
      }
    };

    data.sort((a, b) => {
      const av = getValue(a);
      const bv = getValue(b);
      let cmp = 0;
      if (typeof av === 'number' && typeof bv === 'number') {
        cmp = av - bv;
      } else {
        cmp = String(av).localeCompare(String(bv));
      }
      return direction === 'asc' ? cmp : -cmp;
    });

    return data;
  }, [filteredResults, sortConfig, getResultKey]);

  const toggleSort = (key) => {
    setSortConfig((prev) => {
      if (prev.key === key) {
        return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
      }
      return { key, direction: 'asc' };
    });
  };

  const renderSortLabel = (label, key) => {
    if (sortConfig.key !== key) return label;
    return `${label} ${sortConfig.direction !== 'asc' ? '▲' : '▼'}`;
  };

  const metrics = useMemo(() => {
    if (!filteredResults.length) {
      return { averagePrice: 0, medianPrice: 0, minPrice: 0, maxPrice: 0, withFreeShipping: 0 };
    }
    const prices = filteredResults.map((r) => Number(r.priceValue || 0));
    const freeShippingCount = filteredResults.filter((r) => Number(r.shippingValue || 0) === 0).length;
    return {
      averagePrice: prices.reduce((sum, n) => sum + n, 0) / prices.length,
      medianPrice: median(prices),
      minPrice: Math.min(...prices),
      maxPrice: Math.max(...prices),
      withFreeShipping: Math.round((freeShippingCount / filteredResults.length) * 100),
    };
  }, [filteredResults]);

  const handleSelect = (item) => {
    setSelectedIds((prev) => {
      if (prev.includes(item.id)) return prev;
      if (prev.length >= 5) return prev;
      return [...prev, item.id];
    });
  };

  const handleInspect = (item) => {
    const query = new URLSearchParams();
    if (params.q) query.set('q', params.q);
    if (params.categoryId) query.set('categoryId', params.categoryId);
    if (searchType === 'fast') {
      query.set('type', 'fast');
      query.set('sellerUsername', String(item?.sellerName || params.sellerUsername || '').trim());
    } else if (params.sellerUsername) {
      query.set('sellerUsername', params.sellerUsername);
    }
    navigate(`/market-analysis/item/${encodeURIComponent(item.id)}${query.toString() ? `?${query.toString()}` : ''}`);
  };

  const handleSellerClick = (sellerName) => {
    const seller = String(sellerName || '').trim();
    if (!seller) return;
    rememberRecentValue('sellers', seller);
    const query = new URLSearchParams({ openSearch: '1', sellerUsername: seller, offset: '0' });
    window.open(`/market-analysis?${query.toString()}`, '_blank', 'noopener,noreferrer');
  };

  const handleToggleSavedSeller = useCallback(async (sellerName) => {
    const seller = String(sellerName || '').replace(/\s+/g, ' ').trim();
    if (!seller) return;

    const sellerKey = normalizeSellerName(seller);
    setSavedSellerSaving(sellerKey);

    try {
      const response = await ebayAPI.toggleSavedSeller(seller);
      setSavedSellers(Array.isArray(response?.data?.savedSellers) ? response.data.savedSellers : []);
      setFavoritesTab('sellers');
      setFavoritesOpen(true);
    } catch (toggleError) {
      setError(toggleError?.response?.data?.error || toggleError?.message || 'Failed to update saved sellers');
    } finally {
      setSavedSellerSaving('');
    }
  }, [setError]);

  const handleOpenSavedSeller = (sellerName) => {
    const seller = String(sellerName || '').trim();
    if (!seller) return;
    handleSellerClick(seller);
  };

  const openSavedProductUrl = (product) => {
    let url = String(product?.itemWebUrl || '').trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  // `item` is normally a raw search-result row, whose itemId is derived via
  // getResultKey. The Favorites drawer instead passes an already-saved product
  // row (shape: { id, itemId, title, ... } — `id` there is the saved row's own
  // UUID, not the eBay item) — `overrideItemId` lets it pass that row's real,
  // already-canonical itemId straight through instead of getResultKey
  // recomputing a different (wrong) key from the mismatched shape, which
  // previously made "remove" insert a duplicate instead of deleting.
  const handleToggleSavedProduct = useCallback(async (item, overrideItemId) => {
    const itemId = overrideItemId || getResultKey(item);
    if (!itemId) return;

    setSavedProductSaving(itemId);
    try {
      const response = await ebayAPI.toggleSavedProduct({
        itemId,
        title: item?.title || '',
        priceValue: Number.isFinite(Number(item?.priceValue)) ? Number(item?.priceValue) : null,
        priceCurrency: item?.priceCurrency || '',
        imageUrl: item?.imageUrl || '',
        itemWebUrl: item?.itemWebUrl || '',
        sellerName: item?.sellerName || '',
        condition: item?.condition || '',
      });
      setSavedProducts(Array.isArray(response?.data?.savedProducts) ? response.data.savedProducts : []);
      setFavoritesTab('products');
      setFavoritesOpen(true);
    } catch (toggleError) {
      setError(toggleError?.response?.data?.error || toggleError?.message || 'Failed to update saved products');
    } finally {
      setSavedProductSaving('');
    }
  }, [getResultKey, setError]);

  const handleTitleSearch = (item) => {
    const titleQuery = String(item?.title || '').trim();
    if (!titleQuery) return;
    rememberRecentValue('titles', titleQuery);
    const nextParams = { ...params, q: titleQuery, sellerUsername: '', offset: 0 };
    openSearchInNewTab(nextParams);
  };

  const handleSellSimilar = async (source) => {
    const listingId = resolveLegacyListingId(source);
    if (!listingId) {
      setError('Sell Similar requires a live numeric eBay listing ID (Item ID).');
      return;
    }

    const result = await Swal.fire({
      title: t('marketListingDetailPage.openEbaySellSimilarTitle'),
      text: t('marketListingDetailPage.openEbaySellSimilarText'),
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: t('marketListingDetailPage.proceedToEbay'),
      cancelButtonText: t('marketListingDetailPage.cancel'),
      reverseButtons: true,
      focusCancel: true,
    });

    if (!result.isConfirmed) return;

    const url = `https://www.ebay.com/lstng?mode=SellLikeItem&itemId=${encodeURIComponent(listingId)}&sr=wn`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const onNextPage = () => {
    const nextPageOffset = Number.isFinite(Number(nextOffset))
      ? Number(nextOffset)
      : Number(params.offset || 0) + Number(params.limit || 12);
    const nextParams = {
      ...params,
      offset: nextPageOffset,
    };
    setParams(nextParams);
    runSearch(nextParams);
  };

  const onPrevPage = () => {
    const nextParams = {
      ...params,
      offset: Math.max(0, Number(params.offset || 0) - Number(params.limit || 12)),
    };
    setParams(nextParams);
    runSearch(nextParams);
  };

  // ── Bucket helpers ───────────────────────────────────────────────────────────
  const bucketItemIds = useMemo(() => new Set(bucket.items.map((b) => b.id)), [bucket.items]);
  const savedSellerKeys = useMemo(
    () => new Set(savedSellers.map((entry) => normalizeSellerName(entry.sellerName))),
    [savedSellers]
  );
  const sortedSavedSellers = useMemo(
    () => [...savedSellers].sort((a, b) => String(a.sellerName || '').localeCompare(String(b.sellerName || ''))),
    [savedSellers]
  );
  const savedProductKeys = useMemo(
    () => new Set(savedProducts.map((entry) => entry.itemId)),
    [savedProducts]
  );
  const typeButtonBase = 'rounded-lg px-4 py-2 text-sm font-semibold transition border border-slate-200 dark:border-slate-700';
  const typeButtonActive = 'bg-blue-600 text-white border-blue-600 shadow-sm';
  const typeButtonInactive = 'bg-white text-slate-700 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800';
  const isFastProductNameSearch = (
    String(searchType || '').trim().toLowerCase() === 'fast' &&
    Boolean(String(params?.q || '').trim()) &&
    !Boolean(String(params?.sellerUsername || '').trim())
  );
  const isFastSellerSearch = (
    String(searchType || '').trim().toLowerCase() === 'fast' &&
    Boolean(String(params?.sellerUsername || '').trim()) &&
    !Boolean(String(params?.q || '').trim())
  );
  const showFastStatisticsPanel = isFastSellerSearch || isFastProductNameSearch;
  const fastStatistics = useMemo(() => {
    if (String(searchType || '').trim().toLowerCase() !== 'fast' || !searchRaw) return null;
    const isProduct = Boolean(String(params?.q || '').trim()) && !Boolean(String(params?.sellerUsername || '').trim());
    const listings = isProduct ? searchRaw?.totalListings : searchRaw?.activeListings;
    const soldItems = isProduct ? searchRaw?.totalSales : searchRaw?.quantitySold;
    const averagePrice = isProduct ? searchRaw?.averageProductPrice : searchRaw?.averagePrice;
    const successfulListings = searchRaw?.succcessfulListingsPercentage ?? searchRaw?.successfulListingsPercentage;
    const fallbackSuccessfulListings = listings
      ? (toNumber(searchRaw?.recordsFiltered || searchRaw?.recordsTotal) / Math.max(1, toNumber(listings))) * 100
      : 0;
    const searchLabel = getSearchSiteLabel(searchRaw);
    const searchQuery = isProduct
      ? String(params?.q || '').trim()
      : String(searchRaw?.sellerName || params?.sellerUsername || '').trim();

    const cards = isProduct
      ? [
          { label: 'Sell through', value: formatStatPercent(searchRaw?.sellThrough), icon: Activity, color: 'blue' },
          { label: 'Listings', value: formatStatNumber(listings), icon: List, color: 'violet' },
          { label: 'Sold Items', value: formatStatNumber(soldItems), icon: ShoppingBag, color: 'rose' },
          { label: 'Sale Earnings', value: formatCurrency(toNumber(searchRaw?.totalEarnings)), icon: DollarSign, color: 'emerald' },
          { label: 'Successful Listings', value: formatStatPercent(successfulListings ?? fallbackSuccessfulListings), icon: Tag, color: 'pink' },
          { label: 'Average Price', value: formatCurrency(toNumber(averagePrice)), icon: TrendingUp, color: 'pink' },
        ]
      : [
          { label: 'Sell through', value: formatStatPercent(searchRaw?.sellThrough), icon: Activity, color: 'blue' },
          { label: 'Active Listings', value: formatStatNumber(listings), icon: List, color: 'violet' },
          { label: 'Sold Items', value: formatStatNumber(soldItems), icon: ShoppingBag, color: 'rose' },
          { label: 'Revenue', value: formatCurrency(toNumber(searchRaw?.totalEarnings)), icon: DollarSign, color: 'emerald' },
          { label: 'Successful Listings', value: formatStatPercent(successfulListings ?? fallbackSuccessfulListings), icon: Tag, color: 'pink' },
          { label: 'Feedback score', value: formatStatNumber(searchRaw?.feedback), icon: Tag, color: 'violet' },
          { label: 'Average Price', value: formatCurrency(toNumber(averagePrice)), icon: TrendingUp, color: 'pink' },
        ];

    return {
      isProduct,
      searchLabel,
      searchQuery,
      cards,
      marketShare: Array.isArray(searchRaw?.pieData) ? searchRaw.pieData : [],
      salesTrend: Array.isArray(searchRaw?.lineGraph)
        ? searchRaw.lineGraph.map((point) => ({
            date: String(point?.date || point?.transactionDate || '').slice(0, 10),
            sales: toNumber(point?.quantityPurchased),
          })).filter((point) => point.date)
        : [],
    };
  }, [params?.q, params?.sellerUsername, searchRaw, searchType]);

  return (
    <div className="page-shell space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('marketAnalysisPage.title')}</h1>
          <p className="page-subtitle">
            {t('marketAnalysisPage.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => searchNow(params)} className="btn-secondary flex items-center gap-2">
            <RefreshCw size={14} />
            {t('marketAnalysisPage.refresh')}
          </button>
          <button type="button" onClick={clearCache} className="btn-secondary flex items-center gap-2">
            <Trash2 size={14} />
            {t('marketAnalysisPage.clearCache')}
          </button>
          <button
            type="button"
            onClick={() => setFavoritesOpen((prev) => !prev)}
            className="btn-secondary flex items-center gap-2"
          >
            <Heart size={14} fill="currentColor" className="text-rose-500" />
            {t('marketAnalysisPage.favorites')} ({savedSellers.length + savedProducts.length})
          </button>
          {isAdmin && (
            <button type="button" onClick={() => setAiFoundOpen(true)} className="btn-secondary flex items-center gap-2">
              <Bot size={14} className="text-emerald-600" />
              {t('aiAnalysis.foundButton')}
            </button>
          )}
          <TutorialVideoButton />
        </div>
      </header>

      {favoritesMounted && (
        <div className="fixed inset-0 z-50">
          <button
            type="button"
            className={`absolute inset-0 bg-slate-950/45 backdrop-blur-[2px] transition-opacity duration-300 ease-out ${favoritesVisible ? 'opacity-100' : 'opacity-0'}`}
            onClick={() => setFavoritesOpen(false)}
            aria-label={t('marketAnalysisPage.closeFavorites')}
          />

          <aside className={`absolute right-0 top-0 h-full w-full max-w-[420px] border-l border-slate-200 bg-white shadow-[0_28px_80px_rgba(15,23,42,0.28)] transition-transform duration-300 ease-out will-change-transform dark:border-slate-800 dark:bg-slate-950 ${favoritesVisible ? 'translate-x-0' : 'translate-x-full'}`}>
            <div className="flex h-full flex-col">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <Heart size={18} fill="currentColor" className="text-rose-500" />
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {t('marketAnalysisPage.favorites')}
                  </h2>
                </div>
                <button
                  type="button"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-white"
                  onClick={() => setFavoritesOpen(false)}
                  aria-label={t('marketAnalysisPage.closeFavorites')}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex gap-1.5 border-b border-slate-200 px-5 pt-3 dark:border-slate-800">
                {[
                  { key: 'sellers', label: t('marketAnalysisPage.sellersTab'), count: savedSellers.length },
                  { key: 'products', label: t('marketAnalysisPage.productsTab'), count: savedProducts.length },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFavoritesTab(tab.key)}
                    className={`relative -mb-px flex items-center gap-1.5 rounded-t-lg border border-b-0 px-3.5 py-2 text-sm font-semibold transition ${
                      favoritesTab === tab.key
                        ? 'border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-950 dark:text-white'
                        : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                    <span className={`rounded-full px-1.5 text-[11px] ${favoritesTab === tab.key ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>
                      {tab.count}
                    </span>
                  </button>
                ))}
              </div>

              {favoritesTab === 'sellers' ? (
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" className="btn-secondary" onClick={loadSavedSellers} disabled={savedSellersLoading}>
                      {savedSellersLoading ? t('marketAnalysisPage.savedSellersLoading') : t('marketAnalysisPage.refresh')}
                    </button>
                    <span className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400 dark:text-slate-500">
                      {savedSellers.length}
                    </span>
                  </div>
                  <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">{t('marketAnalysisPage.savedSellersHint')}</p>

                  {savedSellersLoading ? (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                      {t('marketAnalysisPage.savedSellersLoading')}
                    </div>
                  ) : sortedSavedSellers.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-5 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                      {t('marketAnalysisPage.savedSellersEmpty')}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {sortedSavedSellers.map((seller) => {
                        const sellerName = String(seller.sellerName || '').trim();
                        const sellerKey = normalizeSellerName(sellerName);
                        const isSaved = savedSellerKeys.has(sellerKey);
                        const busy = savedSellerSaving === sellerKey;
                        return (
                          <div
                            key={seller.id || sellerKey}
                            className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 transition hover:-translate-y-[1px] hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
                          >
                            <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl ${isSaved ? 'bg-rose-100 text-rose-600 dark:bg-rose-950/70 dark:text-rose-300' : 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-300'}`}>
                              <Heart size={16} fill={isSaved ? 'currentColor' : 'none'} strokeWidth={2} />
                            </div>
                            <div className="min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() => handleOpenSavedSeller(sellerName)}
                                className="block w-full truncate text-left text-sm font-semibold text-blue-700 transition hover:underline dark:text-blue-400"
                                title={sellerName}
                              >
                                {sellerName}
                              </button>
                              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                                {t('marketAnalysisPage.openSavedSeller')}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleToggleSavedSeller(sellerName)}
                              className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border transition ${isSaved ? 'border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300 dark:hover:bg-rose-950' : 'border-slate-200 bg-slate-50 text-slate-400 hover:bg-slate-100 hover:text-rose-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400 dark:hover:text-rose-300'}`}
                              aria-label={isSaved ? t('marketItemCard.unsaveSeller') : t('marketItemCard.saveSeller')}
                              title={isSaved ? t('marketItemCard.unsaveSeller') : t('marketItemCard.saveSeller')}
                              disabled={busy}
                            >
                              <Heart size={16} fill={isSaved ? 'currentColor' : 'none'} strokeWidth={2} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <button type="button" className="btn-secondary" onClick={loadSavedProducts} disabled={savedProductsLoading}>
                      {savedProductsLoading ? t('marketAnalysisPage.savedProductsLoading') : t('marketAnalysisPage.refresh')}
                    </button>
                    <span className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-400 dark:text-slate-500">
                      {savedProducts.length}
                    </span>
                  </div>
                  <p className="text-xs leading-5 text-slate-500 dark:text-slate-400">{t('marketAnalysisPage.savedProductsHint')}</p>

                  {savedProductsLoading ? (
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                      {t('marketAnalysisPage.savedProductsLoading')}
                    </div>
                  ) : savedProducts.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-5 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
                      {t('marketAnalysisPage.savedProductsEmpty')}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {savedProducts.map((product) => {
                        const busy = savedProductSaving === product.itemId;
                        return (
                          <div
                            key={product.id || product.itemId}
                            className="group flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3 py-3 transition hover:-translate-y-[1px] hover:shadow-md dark:border-slate-800 dark:bg-slate-900"
                          >
                            <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
                              {product.imageUrl ? (
                                <img src={product.imageUrl} alt={product.title} className="h-full w-full object-cover" />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-slate-400">
                                  <ShoppingBag size={16} />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <button
                                type="button"
                                onClick={() => openSavedProductUrl(product)}
                                className="block w-full truncate text-left text-sm font-semibold text-blue-700 transition hover:underline dark:text-blue-400"
                                title={product.title}
                                disabled={!product.itemWebUrl}
                              >
                                {product.title}
                              </button>
                              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                                <span className="font-semibold text-slate-700 dark:text-slate-300">{formatCurrency(product.priceValue)}</span>
                                {product.sellerName && <span className="truncate">· {product.sellerName}</span>}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleToggleSavedProduct(product, product.itemId)}
                              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 text-rose-600 transition hover:bg-rose-100 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-300 dark:hover:bg-rose-950"
                              aria-label={t('marketItemCard.unsaveProduct')}
                              title={t('marketItemCard.unsaveProduct')}
                              disabled={busy}
                            >
                              <Heart size={16} fill="currentColor" strokeWidth={2} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {error && (
        <Alert
          type="error"
          message={error}
          autoClose={false}
          actionLabel={t('marketAnalysisPage.retrySearch')}
          onAction={() => searchNow(params)}
          onClose={() => setError(null)}
        />
      )}

      <div data-tour="market-analysis-search">
        <div className="mb-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (searchType === 'slow') return;
              setSearchType('slow');
              const next = { ...params, type: 'slow', offset: 0 };
              setParams(next);
              runSearch(next, { force: true });
            }}
            className={`${typeButtonBase} ${searchType === 'slow' ? typeButtonActive : typeButtonInactive}`}
          >
            Slow but new datas
          </button>
          <button
            type="button"
            onClick={() => {
              if (searchType === 'fast') return;
              setSearchType('fast');
              const next = { ...params, type: 'fast', offset: 0 };
              setParams(next);
              runSearch(next, { force: true });
            }}
            className={`${typeButtonBase} ${searchType === 'fast' ? typeButtonActive : typeButtonInactive}`}
          >
            Fast but last 3 day datas
          </button>
        </div>

        <TrendingNichesBar
          disabled={loading}
          onPick={(keyword) => {
            const next = { ...params, q: keyword, sellerUsername: '', type: searchType, offset: 0 };
            setParams(next);
            runSearch(next, { force: true });
          }}
          onPickSeller={(sellerUsername) => {
            const next = { ...params, q: '', sellerUsername, type: searchType, offset: 0 };
            setParams(next);
            runSearch(next, { force: true });
          }}
        />

        <MarketSearchBar
          params={params}
          searchType={searchType}
          onChange={(updater) => setParams((prev) => {
            const next = typeof updater === 'function' ? updater(prev) : updater;
            return { ...(next || {}), type: searchType };
          })}
          onSubmit={() => runSearch({ ...params, type: searchType }, { force: true })}
          disabled={loading}
          marketCreditsRemaining={marketCreditsState?.remaining ?? null}
          searchCost={searchCost}
          recentSellers={recentSearches.sellers}
          recentTitles={recentSearches.titles}
          extraAction={(
            <div className="flex gap-2">
              <AiAnalysisButton
                isAdmin={isAdmin}
                run={aiAnalysis.run}
                starting={aiAnalysis.starting}
                onStart={aiAnalysis.start}
                onShow={aiAnalysis.show}
              />
              <AiSettingsButton isAdmin={isAdmin} onClick={() => setAiSettingsOpen(true)} />
            </div>
          )}
        />
      </div>

      {isAdmin && aiAnalysis.error && !aiAnalysis.visible && (
        <Alert type="error" message={aiAnalysis.error} autoClose={false} onClose={() => aiAnalysis.setError('')} />
      )}

      {isAdmin && aiAnalysis.visible && (
        <AiAnalysisResults
          run={aiAnalysis.run}
          error={aiAnalysis.error}
          onCancel={aiAnalysis.cancel}
          onDismiss={aiAnalysis.dismiss}
          renderSalesTrend={(data) => <FastSalesTrendChart data={data} isDark={isDark} />}
        />
      )}

      {isAdmin && (
        <AiAnalysisSettingsModal open={aiSettingsOpen} onClose={() => setAiSettingsOpen(false)} />
      )}

      {isAdmin && (
        <AiFoundProductsDrawer
          open={aiFoundOpen}
          onClose={() => setAiFoundOpen(false)}
          renderSalesTrend={(data) => <FastSalesTrendChart data={data} isDark={isDark} />}
        />
      )}

      {showFastStatisticsPanel && loading ? (
        <section className="flex min-h-[148px] items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
          <div className="flex items-center gap-3 text-sm font-semibold text-slate-600 dark:text-slate-200">
            <span className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
            {t('marketAnalysisPage.loading')}
          </div>
        </section>
      ) : fastStatistics && showFastStatisticsPanel ? (
        <section className="rounded-2xl border border-slate-200 bg-slate-50 p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900/40">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {fastStatistics.cards.slice(0, 4).map((card) => (
              <FastStatCard
                key={card.label}
                icon={card.icon}
                label={card.label}
                value={card.value}
                color={card.color}
                quality={card.label === 'Sell through' ? getSellThroughQuality(searchRaw?.sellThrough) : null}
              />
            ))}
            {fastStatistics.cards.slice(4).map((card) => (
              <FastStatCard key={card.label} icon={card.icon} label={card.label} value={card.value} color={card.color} />
            ))}
            {fastStatistics.isProduct && (
              <FastSearchInfoCard label={fastStatistics.searchLabel} query={fastStatistics.searchQuery} />
            )}
            <div className={fastStatistics.isProduct ? '' : 'xl:col-span-1'}>
              <ProfitCalculatorPanel
                amazonPrice={calcAmazonPrice}
                ebayPrice={calcEbayPrice}
                adRate={calcAdRate}
                profit={inlineProfit}
                onAmazonPriceChange={setCalcAmazonPrice}
                onEbayPriceChange={setCalcEbayPrice}
                onAdRateChange={setCalcAdRate}
                t={t}
                compact
              />
            </div>
          </div>

          {fastStatistics.isProduct && (fastStatistics.marketShare.length > 0 || fastStatistics.salesTrend.length > 0) && (
            <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-12">
              {fastStatistics.marketShare.length > 0 && (
                <div className="lg:col-span-4 xl:col-span-3">
                  <FastMarketShareChart data={fastStatistics.marketShare} />
                </div>
              )}
              {fastStatistics.salesTrend.length > 0 && (
                <div className={fastStatistics.marketShare.length > 0 ? 'lg:col-span-8 xl:col-span-9' : 'lg:col-span-12'}>
                  <FastSalesTrendChart data={fastStatistics.salesTrend} isDark={isDark} />
                </div>
              )}
            </div>
          )}
        </section>
      ) : (
        <section className="grid grid-cols-2 md:grid-cols-5 gap-2">
          <div className="glass-card p-3">
            <p className="text-xs text-slate-500 dark:text-slate-300">{t('marketAnalysisPage.results')}</p>
            <p className="text-lg font-semibold">{filteredResults.length || 0}</p>
          </div>
          <div className="glass-card p-3">
            <p className="text-xs text-slate-500 dark:text-slate-300">{t('marketAnalysisPage.averageItem')}</p>
            <p className="text-lg font-semibold">{formatCurrency(metrics.averagePrice)}</p>
          </div>
          <div className="glass-card p-3">
            <p className="text-xs text-slate-500 dark:text-slate-300">{t('marketAnalysisPage.median')}</p>
            <p className="text-lg font-semibold">{formatCurrency(metrics.medianPrice)}</p>
          </div>
          <div className="glass-card p-3">
            <p className="text-xs text-slate-500 dark:text-slate-300">{t('marketAnalysisPage.range')}</p>
            <p className="text-lg font-semibold">{formatCurrency(metrics.minPrice)} - {formatCurrency(metrics.maxPrice)}</p>
          </div>
          <div className="glass-card p-3">
            <p className="text-xs text-slate-500 dark:text-slate-300">{t('marketAnalysisPage.freeShipping')}</p>
            <p className="text-lg font-semibold">{metrics.withFreeShipping}%</p>
          </div>
        </section>
      )}

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-12 space-y-4">
          <div className="flex justify-end gap-2">
            {!showFastStatisticsPanel && (
              <ProfitCalculatorPanel
                amazonPrice={calcAmazonPrice}
                ebayPrice={calcEbayPrice}
                adRate={calcAdRate}
                profit={inlineProfit}
                onAmazonPriceChange={setCalcAmazonPrice}
                onEbayPriceChange={setCalcEbayPrice}
                onAdRateChange={setCalcAdRate}
                t={t}
              />
            )}
            <button
              type="button"
              onClick={() => setViewMode('card')}
              className={`btn-secondary flex items-center gap-1 ${viewMode === 'card' ? 'ring-2 ring-blue-300' : ''}`}
            >
              <LayoutGrid size={14} /> Card
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`btn-secondary flex items-center gap-1 ${viewMode === 'list' ? 'ring-2 ring-blue-300' : ''}`}
            >
              <List size={14} /> List
            </button>
          </div>

          {loading ? (
            <LoadingSpinner message={t('marketAnalysisPage.loading')} />
          ) : sortedResults.length === 0 ? (
            <div className="glass-card p-10 text-center">
              <SearchCheck size={28} className="mx-auto text-slate-400" />
              <p className="mt-3 text-slate-600 dark:text-slate-300">
                {t('marketAnalysisPage.emptyResults')}
              </p>
            </div>
          ) : (
            <>
              {viewMode === 'card' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {sortedResults.map((item, index) => (
                    <div key={getResultKey(item, index)} className="relative">
                      <MarketItemCard
                        item={item}
                        isSelected={selectedIds.includes(item.id)}
                        isSellerSaved={savedSellerKeys.has(normalizeSellerName(item.sellerName))}
                        isProductSaved={savedProductKeys.has(getResultKey(item))}
                        productSaving={savedProductSaving === getResultKey(item)}
                        onSelect={handleSelect}
                        onInspect={handleInspect}
                        onSellerClick={handleSellerClick}
                        onSearchTitle={handleTitleSearch}
                        onSellSimilar={handleSellSimilar}
                        onToggleSeller={handleToggleSavedSeller}
                        onToggleProduct={handleToggleSavedProduct}
                      />
                      <TitleWarningBadges title={item.title} className="px-3 pb-2 text-[11px]" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="glass-card overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700">
                        <th className="text-left p-3">{t('marketAnalysisPage.imageHeader')}</th>
                        <th className="text-left p-3">
                          <button type="button" onClick={() => toggleSort('title')} className="hover:underline">
                            {renderSortLabel(t('marketAnalysisPage.titleHeader'), 'title')}
                          </button>
                        </th>
                        <th className="text-left p-3">
                          <button type="button" onClick={() => toggleSort('seller')} className="hover:underline">
                            {renderSortLabel(t('marketAnalysisPage.sellerHeader'), 'seller')}
                          </button>
                        </th>
                        <th className="text-left p-3">F/Score</th>
                        <th className="text-left p-3">
                          <button type="button" onClick={() => toggleSort('soldQuantity')} className="hover:underline">
                            {renderSortLabel('Last 7d', 'soldQuantity')}
                          </button>
                        </th>
                        {searchType === 'fast' ? (
                          <>
                            {isFastProductNameSearch ? (
                              <th className="text-left p-3">Total Sold</th>
                            ) : (
                              <>
                                <th className="text-left p-3">Last 14d</th>
                                <th className="text-left p-3">Last 30d</th>
                                <th className="text-left p-3">Upload Date</th>
                              </>
                            )}
                          </>
                        ) : (
                          <th className="text-left p-3">
                            Last 15d
                          </th>
                        )}
                        <th className="text-left p-3">{t('marketAnalysisPage.historyHeader')}</th>
                        <th className="text-left p-3">
                          <button type="button" onClick={() => toggleSort('priceValue')} className="hover:underline">
                            {renderSortLabel(t('marketAnalysisPage.priceHeader'), 'priceValue')}
                          </button>
                        </th>
                        <th className="text-left p-3">{t('marketAnalysisPage.actionsHeader')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortedResults.map((item, index) => (
                        <tr key={getResultKey(item, index)} className="border-b border-slate-100 dark:border-slate-800">
                          <td className="p-3">
                            <div className="w-12 h-12 rounded-md overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                              {item.imageUrl ? (
                                <img src={item.imageUrl} alt={item.title} className="w-full h-full object-cover" />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[10px] text-slate-400">{t('marketAnalysisPage.noImage')}</div>
                              )}
                            </div>
                          </td>
                          <td className="p-3 max-w-[260px] text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                if (!item.itemWebUrl) return;
                                // Fast product-name search returns URLs without the protocol (e.g. "www.ebay.com/itm/...")
                                // Normalise to a proper absolute URL before opening so the browser doesn't prepend the app origin.
                                let url = String(item.itemWebUrl).trim();
                                if (url && !/^https?:\/\//i.test(url)) {
                                  url = 'https://' + url.replace(/^\/+/, '');
                                }
                                window.open(url, '_blank', 'noopener,noreferrer');
                              }}
                              className="text-left hover:underline w-full"
                              title={item.itemWebUrl ? t('marketAnalysisPage.openOnEbay') : t('marketAnalysisPage.ebayLinkUnavailable')}
                            >
                              <HighlightedTitle title={item.title} />
                            </button>
                          </td>
                          <td className="p-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={() => handleSellerClick(item.sellerName)}
                                className="text-blue-700 dark:text-blue-400 hover:underline"
                              >
                                {item.sellerName || t('marketAnalysisPage.unknownSeller')}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleSavedSeller(item.sellerName)}
                                className={`inline-flex items-center justify-center rounded-full transition ${savedSellerKeys.has(normalizeSellerName(item.sellerName)) ? 'text-rose-600 hover:text-rose-700' : 'text-slate-400 hover:text-rose-600'}`}
                                aria-label={savedSellerKeys.has(normalizeSellerName(item.sellerName)) ? t('marketItemCard.unsaveSeller') : t('marketItemCard.saveSeller')}
                                title={savedSellerKeys.has(normalizeSellerName(item.sellerName)) ? t('marketItemCard.unsaveSeller') : t('marketItemCard.saveSeller')}
                                disabled={savedSellerSaving === normalizeSellerName(item.sellerName)}
                              >
                                <Heart size={14} fill={savedSellerKeys.has(normalizeSellerName(item.sellerName)) ? 'currentColor' : 'none'} strokeWidth={2} />
                              </button>
                              {renderSellerCountryFlag(item.sellerCountryCode)}
                            </div>
                          </td>
                          <td className="p-3 font-medium">{Number(item.sellerFeedback || 0)}</td>
                          <td className="p-3 font-medium">
                            {item?.soldLoading ? (
                              <span
                                className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent align-middle"
                                aria-label={t('marketAnalysisPage.loadingSoldQuantity')}
                                title={t('marketAnalysisPage.loadingSoldQuantity')}
                              />
                            ) : (
                              Number(item.soldQuantity || 0)
                            )}
                          </td>
                          
                          {searchType === 'fast' ? (
                            <>
                              {isFastProductNameSearch ? (
                                <td className="p-3 font-medium">
                                  {item?.soldLoading ? (
                                    <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-violet-500 border-t-transparent align-middle" />
                                  ) : (
                                    Number(item.totalSoldQuantity || 0)
                                  )}
                                </td>
                              ) : (
                                <>
                                  <td className="p-3 font-medium">
                                    {item?.soldLoading ? (
                                      <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-blue-500 border-t-transparent align-middle" />
                                    ) : (
                                      Number(item.soldQuantity14d || 0)
                                    )}
                                  </td>
                                  <td className="p-3 font-medium">
                                    {item?.soldLoading ? (
                                      <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-blue-500 border-t-transparent align-middle" />
                                    ) : (
                                      Number(item.soldQuantity30d || 0)
                                    )}
                                  </td>
                                  <td className="p-3">
                                    {formatUploadDate(item.uploadDate) || '—'}
                                  </td>
                                </>
                              )}
                            </>
                          ) : (
                            <td className="p-3 font-medium">
                              {item?.soldLoading ? (
                                <span
                                  className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-blue-500 border-t-transparent align-middle"
                                />
                              ) : (
                                Number(item.soldQuantity15d || item.soldQuantity14d || 0)
                              )}
                            </td>
                          )}
                          <td className="p-3">
                            <button
                              type="button"
                              className="btn-secondary inline-flex items-center justify-center"
                              onClick={() => handleViewHistory(item)}
                              title={t('marketAnalysisPage.seeHistory')}
                              aria-label={t('marketAnalysisPage.seeHistory')}
                            >
                              <History size={14} />
                            </button>
                          </td>
                          <td className="p-3">{formatCurrency(item.priceValue)}</td>
                          <td className="p-3">
                            {(() => {
                              const amazonSearchUrl = buildAmazonSearchUrlFromTitle(item?.title);
                              return (
                                <div className="flex gap-2 flex-wrap items-center">
                                  <button
                                    type="button"
                                    className={`btn-secondary ${savedProductKeys.has(getResultKey(item)) ? 'text-rose-600' : ''}`}
                                    onClick={() => handleToggleSavedProduct(item)}
                                    aria-label={savedProductKeys.has(getResultKey(item)) ? t('marketItemCard.unsaveProduct') : t('marketItemCard.saveProduct')}
                                    title={savedProductKeys.has(getResultKey(item)) ? t('marketItemCard.unsaveProduct') : t('marketItemCard.saveProduct')}
                                    disabled={savedProductSaving === getResultKey(item)}
                                  >
                                    <Heart size={14} fill={savedProductKeys.has(getResultKey(item)) ? 'currentColor' : 'none'} strokeWidth={2} />
                                  </button>
                                  {amazonSearchUrl && (
                                    <a
                                      href={amazonSearchUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="btn-secondary"
                                      title={t('marketAnalysisPage.searchOnAmazon')}
                                      aria-label={t('marketAnalysisPage.searchOnAmazon')}
                                    >
                                      <img src={AMAZON_ICON_URL} alt="Amazon" className="h-3.5 w-3.5" loading="lazy" />
                                    </a>
                                  )}

                                  <AddToBucketButton
                                    item={item}
                                    onAdd={handleAddToBucket}
                                    isDark={isDark}
                                    isInBucket={bucketItemIds.has(item.id)}
                                    isScraping={scrapingIds.has(item.id)}
                                  />

                                  <button
                                    type="button"
                                    className="btn-secondary"
                                    onClick={() => handleTitleSearch(item)}
                                    title={t('marketAnalysisPage.searchTitleNewTab')}
                                  >
                                    <Search size={14} />
                                  </button>
                                  <button
                                    type="button"
                                    className="btn-secondary"
                                    onClick={() => handleSellSimilar(item)}
                                  >
                                    {t('marketListingDetailPage.sellSimilar')}
                                  </button>
                                  {false && (<button type="button" className="btn-primary" onClick={() => handleInspect(item)}>
                                    {t('marketAnalysisPage.details')}
                                  </button>)}
                                  {false && (<button
                                    type="button"
                                    className="btn-secondary"
                                    onClick={() => handleListOnInventory(item)}
                                    title="List on Inventory"
                                  >
                                    List on Inventory
                                  </button>)}
                                  <button
                                    type="button"
                                    className="btn-primary"
                                    onClick={() => handleListOnEbay(item)}
                                    title={t('marketAnalysisPage.listOnEbayTitle')}
                                  >
                                    {t('marketAnalysisPage.listOnEbay')}
                                  </button>
                                </div>
                              );
                            })()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-slate-500 dark:text-slate-300">
                  {t('marketAnalysisPage.showingResults', { count: sortedResults.length })}
                </p>
                <div className="flex gap-2">
                  <button type="button" className="btn-secondary" onClick={onPrevPage} disabled={params.offset <= 0}>
                    {t('marketAnalysisPage.previous')}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onNextPage}
                    disabled={!canNextPage}
                  >
                    {t('marketAnalysisPage.next')}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      <MarketComparePanel
        items={selectedItems}
        onRemove={(id) => setSelectedIds((prev) => prev.filter((x) => x !== id))}
        onClear={() => setSelectedIds([])}
      />

      {/* ── Single-item ListOnEbayModal (unchanged flow) ── */}
      {ebayListModal && (
        <ListOnEbayModal
          item={ebayListModal}
          isDark={isDark}
          onClose={() => setEbayListModal(null)}
        />
      )}

      {/* ── Single-item ListOnInventoryModal (Inventory API flow, SKU-based) ── */}
      {inventoryListModal && (
        <ListOnInventoryModal
          item={inventoryListModal}
          isDark={isDark}
          onClose={() => setInventoryListModal(null)}
        />
      )}

      {historyModal && (
        <PurchaseHistoryModal
          state={historyModal}
          onClose={() => setHistoryModal(null)}
        />
      )}

      {/* ── Floating bucket trigger ── */}
      <BucketTrigger
        count={bucket.items.length}
        onClick={() => setBucketOpen(true)}
        isDark={isDark}
      />

      {/* ── Bucket drawer ── */}
      <BucketDrawer
        open={bucketOpen}
        onClose={() => setBucketOpen(false)}
        items={bucket.items}
        successfulListings={bucket.successfulListings}
        onRemove={bucket.removeFromBucket}
        onClear={bucket.clearBucket}
        onAddSuccessfulListing={bucket.addSuccessfulListing}
        onRemoveSuccessfulListing={bucket.removeSuccessfulListing}
        onUpdateItem={bucket.updateBucketItem}
        isDark={isDark}
        isAdmin={isAdmin}
      />
    </div>
  );
}
