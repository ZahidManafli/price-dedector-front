import axios from 'axios';

export const API_BASE_URL = import.meta.env.VITE_API_URL || import.meta.env.VITE_BACKEND_URL || 'http://localhost:5000';

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add token to requests and enforce auth presence for protected routes
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('authToken');
  const url = config?.url || '';
  const isAuthOrPublic =
    url.startsWith('/auth') ||
    url.startsWith('/health') ||
    url.startsWith('/referrals/public') ||
    url.startsWith('/settings/plans/public') ||
    url.startsWith('/settings/currency-rates') ||
    url.startsWith('/settings/platform-stats') ||
    url.startsWith('/settings/public-reviews') ||
    url === '/settings/subscription-requests' ||
    url === '/settings/subscription-requests/verify' ||
    url.startsWith('/settings/subscription-requests/update-credits') ||
    url.startsWith('/settings/subscription-requests/reset-credits') ||
    url.startsWith('/settings/subscription-requests/tracking-credits') ||
    url.startsWith('/payments/epoint/checkout/') ||
    url.startsWith('/payments/epoint/widget/') ||
    url.startsWith('/payments/epoint/status/') ||
    url.includes('/exchange-session') ||
    url.startsWith('/payments/luhive/checkout/') ||
    url.startsWith('/payments/luhive/confirm/') ||
    url.startsWith('/api/partners/public') ||
    url.startsWith('/mascot/public') ||
    url.includes('/privacy') ||
    url.includes('/about');

  if (!token && !isAuthOrPublic) {
    if (typeof window !== 'undefined') window.location.href = '/login';
    // Prevent request from going out
    return Promise.reject(new Error('No auth token present'));
  }

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// A page load commonly fires many parallel requests (dashboard widgets,
// status polls, etc.) — if the session has just gone bad (expired plan,
// invalid token), several of them land their 403/401 within the same tick,
// and without this guard EACH one would independently reassign
// window.location.href. Reassigning href to a new URL while a previous
// reassignment's navigation hasn't committed yet cancels and restarts that
// navigation — repeated several times over, this can leave the browser mid-
// teardown of the old page with the new one never finishing its first paint,
// which shows up to the user as a blank/black screen. Once any branch below
// starts a hard redirect, every other response in this same page load must
// no-op instead of firing its own.
let hardRedirectInFlight = false;

// Redirect to login on 401 / invalid token
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (hardRedirectInFlight) return Promise.reject(error);
    const status = error?.response?.status;
    const code = error?.response?.data?.code;
    const isMaintenance = status === 503 && code === 'MAINTENANCE_MODE';
    if (status === 401) {
      try {
        localStorage.removeItem('authToken');
        localStorage.removeItem('authUser');
      } catch {}
      if (typeof window !== 'undefined') {
        hardRedirectInFlight = true;
        window.location.href = '/login';
      }
    } else if (isMaintenance) {
      try {
        localStorage.removeItem('authToken');
        localStorage.removeItem('authUser');
      } catch {}
      if (typeof window !== 'undefined' && window.location.pathname !== '/maintenance') {
        hardRedirectInFlight = true;
        window.location.href = '/maintenance';
      }
    } else if (status === 403 && code === 'PLAN_TAB_ACCESS_DENIED') {
      // A request can opt out (config.skipPlanTabRedirect) when it is only a
      // side widget on a page the user CAN open — e.g. the Trending Niches
      // strip on Checkila Analysis calls Market Insight's endpoint; it shows
      // a "no access" lock instead of bouncing the whole page to /dashboard.
      if (error?.config?.skipPlanTabRedirect) return Promise.reject(error);
      if (typeof window !== 'undefined' && window.location.pathname !== '/dashboard') {
        hardRedirectInFlight = true;
        window.location.href = '/dashboard';
      }
    } else if (status === 403 && code === 'PLAN_EXPIRED') {
      // No hard reload here on purpose (unlike the branches above) — a page
      // commonly has several requests in flight at once, and a burst of these
      // landing together used to each independently reassign
      // window.location.href, cancelling and restarting the navigation over
      // and over until the browser was left showing nothing (the black-screen
      // bug). AuthContext already computes isPlanExpired reactively from
      // user.planExpiresAt on every render, and App.jsx's ProtectedRoute
      // already <Navigate>s to /plan-expired the moment that's true — this
      // event just pushes the authoritative, just-learned expiry into that
      // cached user object so React re-renders and the existing client-side
      // route guard does the (smooth, single, non-reloading) navigation
      // itself. AuthContext's handler is itself idempotent (skips the state
      // update if planExpiresAt already matches), so firing this once per
      // failed request in a burst is harmless.
      const planExpiresAt = error?.response?.data?.planExpiresAt;
      if (typeof window !== 'undefined' && planExpiresAt) {
        window.dispatchEvent(new CustomEvent('auth:planExpired', { detail: { planExpiresAt } }));
      }
    }
    return Promise.reject(error);
  }
);

// Auth APIs
export const authAPI = {
  signup: (email, password, name, referralSlug = '') =>
    api.post('/auth/signup', { email, password, name, referralSlug }),
  login: (email, password) => api.post('/auth/login', { email, password }),
  changePassword: (currentPassword, newPassword) =>
    api.post('/auth/change-password', { currentPassword, newPassword }),
  setInitialPassword: (newPassword, confirmPassword) =>
    api.post('/auth/set-initial-password', { newPassword, confirmPassword }),
  setBirthday: (dateOfBirth) => api.put('/auth/birthday', { dateOfBirth }),
  acceptPrivacyPolicy: (version) => api.put('/auth/privacy-consent', { version }),
  updateOnboardingTourState: (state) => api.post('/auth/onboarding-tour/state', { state }),
  logout: () => api.post('/auth/logout'),
  verifyToken: () => api.get('/auth/verify'),
  getMaintenanceStatus: () => api.get('/auth/maintenance-status'),
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }),
  resetPassword: (token, newPassword) => api.post('/auth/reset-password', { token, newPassword }),
};

// Product APIs
export const productAPI = {
  getAll: () => api.get('/products'),
  getById: (id) => api.get(`/products/${id}`),
  create: (data) => api.post('/products', data, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  update: (id, data) => api.put(`/products/${id}`, data, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  updateCheckSettings: (id, data) => api.patch(`/products/${id}/check-settings`, data),
  updateAllCheckSettings: (data) => api.patch('/products/check-settings/bulk', data),
  delete: (id) => api.delete(`/products/${id}`),
  getPriceHistory: (id) => api.get(`/products/${id}/history`),
  getShippingInfoHistory: (id) => api.get(`/products/${id}/shipping-info-history`),
  // Queues a background job (Amazon scrape can now take up to ~90s across
  // retries) and returns { jobId } right away — poll it with pollJob below.
  comparePrice: (id) => api.post(`/products/${id}/compare`),
  restock: (id) => api.post(`/products/${id}/restock`),
  markOutOfStock: (id) => api.post(`/products/${id}/mark-out-of-stock`),
  bulkImport: (formData) => api.post('/products/bulk-import', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  }),
  downloadBulkImportTemplate: () => api.get('/products/bulk-import/template', { responseType: 'blob' }),
  pollBulkImport: (jobId) => api.get(`/products/bulk-import/${encodeURIComponent(jobId)}`),
  // Shared poll endpoint for compare/create/update background jobs.
  pollJob: (jobId) => api.get(`/products/jobs/${encodeURIComponent(jobId)}`),
};

// Settings APIs
export const settingsAPI = {
  getPreferences: () => api.get('/settings/preferences'),
  updatePreferences: (data) => api.put('/settings/preferences', data),
  getLimits: () => api.get('/settings/limits'),
  getPublicPlans: () => api.get('/settings/plans/public'),
  getPublicData: () => api.get('/settings/public-data'),
  getCurrencyRates: () => api.get('/settings/currency-rates'),
  getPlatformStats: () => api.get('/settings/platform-stats'),
  getPublicReviews: () => api.get('/settings/public-reviews'),
  submitSubscriptionRequest: (data) => api.post('/settings/subscription-requests', data),
  verifySubscriptionRequest: (data) => api.post('/settings/subscription-requests/verify', data),
  submitUpdateCreditRequest: (data) => api.post('/settings/subscription-requests/update-credits', data),
  submitResetCreditsRequest: (data) => api.post('/settings/subscription-requests/reset-credits', data),
  submitTrackingCreditsRequest: (data) => api.post('/settings/subscription-requests/tracking-credits', data),
  submitMarketAnalysisCreditsRequest: (data) => api.post('/settings/subscription-requests/market-analysis-credits', data),
  listMyRequests: () => api.get('/settings/subscription-requests/mine'),
  cancelSubscriptionRequest: (id) => api.post(`/settings/subscription-requests/${encodeURIComponent(id)}/cancel`),
  // One lifetime "mobile tracking key" per user — powers the Mobile Tracker
  // bookmarklet on the Tracking page (see TrackingPage.jsx).
  getAmazonTrackingKey: () => api.get('/settings/amazon-tracking-key'),
  generateAmazonTrackingKey: () => api.post('/settings/amazon-tracking-key/generate'),
};

// Epoint online payment APIs.
// epointCheckoutUrl/cardRegistrationUrl point at this app's OWN SPA routes
// (EpointRedirectPage.jsx), not the backend — that page fetches the signed
// payload (getCheckoutPayload/getCardRegistrationPayload, below) and submits
// the actual form to Epoint from checkila.com itself. Epoint validates the
// request's origin and the success/error redirect URLs against the domain
// registered as "Veb saytın ünvanı", so the form must be submitted from a
// real checkila.com page, not a page served directly by the backend.
export const paymentsAPI = {
  epointCheckoutUrl: (requestId) => `/payments/epoint/checkout/${encodeURIComponent(requestId)}`,
  cardRegistrationUrl: (attemptId) => `/payments/epoint/card/register/${encodeURIComponent(attemptId)}`,
  getCheckoutPayload: (requestId) => api.get(`/payments/epoint/checkout/${encodeURIComponent(requestId)}`),
  getCardRegistrationPayload: (attemptId) => api.get(`/payments/epoint/card/register/${encodeURIComponent(attemptId)}`),
  startCardRegistration: () => api.post('/payments/epoint/card/register'),
  getHistory: () => api.get('/payments/history'),
  listCards: () => api.get('/payments/cards'),
  setDefaultCard: (cardId) => api.patch(`/payments/cards/${encodeURIComponent(cardId)}/default`),
  deleteCard: (cardId) => api.delete(`/payments/cards/${encodeURIComponent(cardId)}`),
  setAutoRenew: (enabled) => api.patch('/payments/auto-renew', { enabled }),
  payNow: (data) => api.post('/payments/pay-now', data),
  payWithSavedCard: (requestId) => api.post(`/payments/epoint/pay-with-saved-card/${encodeURIComponent(requestId)}`),
  // Google Pay / Apple Pay (Epoint's digital-wallet widget) — getWidgetPayload
  // hands back a widget_url meant to be embedded in an <iframe> (not
  // navigated to, unlike epointCheckoutUrl), and getPaymentStatus lets the
  // page hosting that iframe poll for the async callback result.
  getWidgetPayload: (requestId) => api.get(`/payments/epoint/widget/${encodeURIComponent(requestId)}`),
  getPaymentStatus: (requestId) => api.get(`/payments/epoint/status/${encodeURIComponent(requestId)}`),
  payNowWidget: (data) => api.post('/payments/epoint/pay-now/widget', data),
  getRenewalWidgetStatus: (attemptId) => api.get(`/payments/epoint/pay-now/widget/${encodeURIComponent(attemptId)}/status`),
  // One-time post-payment auto-login (see PaymentSuccessPage.jsx) — public,
  // same trust model as getPaymentStatus above.
  exchangeSession: (requestId) => api.post(`/payments/subscription-requests/${encodeURIComponent(requestId)}/exchange-session`),
};

// Luhive integration — see LUHIVE_INTEGRATION.md. Both routes are public
// (unauthenticated): the payer's own browser calls these directly from a
// link Luhive handed it, exactly like the epoint checkout flow above.
export const luhiveAPI = {
  getCheckoutPayload: (requestId) => api.get(`/payments/luhive/checkout/${encodeURIComponent(requestId)}`),
  confirmPayment: (requestId) => api.post(`/payments/luhive/confirm/${encodeURIComponent(requestId)}`),
};

// Checkila Smart balance (wallet) — balance-funded, not credit/subscription,
// top-up via Epoint. getCheckoutPayload/confirmPayment are public (same
// UUID-as-credential convention as luhiveAPI above); createTopup/getBalance
// require auth since they act on the logged-in user's own wallet.
export const walletAPI = {
  getBalance: () => api.get('/wallet/balance'),
  getTransactions: (limit = 50, offset = 0) => api.get('/wallet/transactions', { params: { limit, offset } }),
  createTopup: (amountAzn) => api.post('/wallet/topup', { amountAzn }),
  getCheckoutPayload: (requestId) => api.get(`/wallet/topup/checkout/${encodeURIComponent(requestId)}`),
  confirmPayment: (requestId) => api.post(`/wallet/topup/confirm/${encodeURIComponent(requestId)}`),
};

// AI Analysis (admin-only, Checkila Analysis page) — backed by
// routes/aiAnalysis.js; a run executes in the background and is polled.
export const aiAnalysisAPI = {
  start: (body = {}) => api.post('/ai-analysis/runs', body),
  getLatest: () => api.get('/ai-analysis/runs/latest'),
  get: (runId) => api.get(`/ai-analysis/runs/${encodeURIComponent(runId)}`),
  cancel: (runId) => api.post(`/ai-analysis/runs/${encodeURIComponent(runId)}/cancel`),
  // Checkila Analysis -> AI settings (used by every new run).
  getSettings: () => api.get('/ai-analysis/settings'),
  saveSettings: (settings) => api.put('/ai-analysis/settings', settings),
  // Every product AI Analysis found for the user (all runs, newest first).
  listOpportunities: (params = {}) => api.get('/ai-analysis/opportunities', { params }),
  // Admin panel -> AI Sellers (the store names a run starts from).
  listSellers: () => api.get('/ai-analysis/sellers'),
  addSeller: (sellerName) => api.post('/ai-analysis/sellers', { sellerName }),
  deleteSeller: (id) => api.delete(`/ai-analysis/sellers/${encodeURIComponent(id)}`),
};

export const ebayAPI = {
  get: (...args) => api.get(...args),
  post: (...args) => api.post(...args),
  // reconnectAccountId: re-consent an existing account (new scopes) — it keeps its id and data.
  getConnectUrl: (reconnectAccountId) => api.get('/ebay/connect', { params: reconnectAccountId ? { reconnectAccountId } : {} }),
  completeCallback: (code, state) => api.post('/ebay/callback', { code, state }),
  getStatus: () => api.get('/ebay/status'),
  setActiveAccount: (ebayAccountId) => api.patch('/ebay/active-account', { ebayAccountId }),
  setAccountName: (ebayAccountId, connectionName) =>
    api.patch(`/ebay/accounts/${encodeURIComponent(ebayAccountId)}/name`, { connectionName }),
  getCountryCodes: () => api.get('/ebay/country-codes'),
  setAccountCountry: (ebayAccountId, country) =>
    api.patch(`/ebay/accounts/${encodeURIComponent(ebayAccountId)}/country`, { country }),
  setAccountLocation: (ebayAccountId, location, postalCode) =>
    api.patch(`/ebay/accounts/${encodeURIComponent(ebayAccountId)}/location`, { location, postalCode }),
  disconnectAccount: (ebayAccountId) => api.patch(`/ebay/accounts/${encodeURIComponent(ebayAccountId)}/disconnect`),
  deleteAccount: (ebayAccountId) => api.delete(`/ebay/accounts/${encodeURIComponent(ebayAccountId)}`),
  refreshAccountToken: (ebayAccountId) => api.post(`/ebay/accounts/${encodeURIComponent(ebayAccountId)}/refresh-token`),
  disconnect: () => api.delete('/ebay/disconnect'),
  getListings: (offset = 0, limit = 25, options = {}) =>
    api.get('/ebay/listings', {
      params: {
        offset,
        limit,
        ...(options?.refresh ? { refresh: 1 } : {}),
      },
    }),
  deleteListing: (listingId, params = {}) =>
    api.delete(`/ebay/listings/${encodeURIComponent(listingId)}`, { params }),
  sendDeadStockNotify: () => api.post('/ebay/dead-stock/notify'),
  updateListing: (listingId, payload) => api.patch(`/ebay/listings/${listingId}`, payload),
  getListingAutoStockRule: (listingId) => api.get(`/ebay/listings/${encodeURIComponent(listingId)}/auto-stock`),
  saveListingAutoStockRule: (listingId, payload) =>
    api.put(`/ebay/listings/${encodeURIComponent(listingId)}/auto-stock`, payload),
  deleteListingAutoStockRule: (listingId) =>
    api.delete(`/ebay/listings/${encodeURIComponent(listingId)}/auto-stock`),
  getAdRates: (listingIds) =>
    api.get('/ebay/listings/ad-rates', { params: { listingIds: (listingIds || []).join(',') } }),
  setAdRate: (legacyItemId, bidPercentage) =>
    api.put(`/ebay/listings/${encodeURIComponent(legacyItemId)}/ad-rate`, { bidPercentage }),
  removeAdRate: (legacyItemId) =>
    api.delete(`/ebay/listings/${encodeURIComponent(legacyItemId)}/ad-rate`),
  getRelistFrequency: (ebayAccountId) =>
    api.get('/ebay/relist-frequency', { params: ebayAccountId ? { ebayAccountId } : undefined }),
  saveRelistFrequency: (relistFrequencyDays, ebayAccountId) =>
    api.put('/ebay/relist-frequency', { relistFrequencyDays, ebayAccountId }),
  getListingFeedback: (listingId, params = {}) =>
    api.get(`/ebay/listings/${encodeURIComponent(listingId)}/feedback`, { params }),
  respondToListingFeedback: (listingId, payload) =>
    api.post(`/ebay/listings/${encodeURIComponent(listingId)}/feedback/respond`, payload),
  draftAiFeedbackReply: (listingId, payload) =>
    api.post(`/ebay/listings/${encodeURIComponent(listingId)}/feedback/ai-reply`, payload),
  getOrderConversations: (params = {}) =>
    api.get('/ebay/messages', { params }),
  getConversationMessages: (conversationId, params = {}) =>
    api.get(`/ebay/messages/${encodeURIComponent(conversationId)}`, { params }),
  sendMessage: (payload) => api.post('/ebay/messages', payload),
  updateConversation: (payload) => api.post('/ebay/messages/update', payload),
  createListingDraft: (payload) => api.post('/ebay/listing/draft', payload),
  updateListingDraft: (draftId, payload) => api.patch(`/ebay/listing/draft/${encodeURIComponent(draftId)}`, payload),
  submitListingDraft: (draftId) => api.post('/ebay/listing/submit', { draftId }),
  getAmazonLookupSettings: (ebayAccountId) => api.get('/ebay/amazon-lookup/settings', { params: { ebayAccountId } }),
  saveAmazonLookupSettings: (payload) => api.put('/ebay/amazon-lookup/settings', payload),
  prepareAmazonAutoListing: (payload) => api.post('/ebay/amazon-lookup/prepare', payload),
  pollAmazonAutoListingPrepare: (jobId) => api.get(`/ebay/amazon-lookup/prepare/${encodeURIComponent(jobId)}`),
  confirmAmazonAutoListing: (payload) => api.post('/ebay/amazon-lookup/confirm', payload),
  pollAmazonAutoListingConfirm: (jobId) => api.get(`/ebay/amazon-lookup/confirm/${encodeURIComponent(jobId)}`),
  sellSimilar: (listingId) => api.post('/ebay/listing/sell-similar', { listingId }),
  getDashboardAnalytics: (days) => api.get('/ebay/analytics/dashboard', days ? { params: { days } } : undefined),
  getOrderEarningsDetail: (orderId) => api.get(`/ebay/finance/order-earnings/${encodeURIComponent(orderId)}`),
  getOrderAdFees: () => api.get('/ebay/finance/order-ad-fees'),
  getOrderDetail: (orderId) => api.get(`/ebay/orders/${encodeURIComponent(orderId)}`),
  getOrderTimeline: (orderId, params = {}) => api.get(`/ebay/orders/${encodeURIComponent(orderId)}/timeline`, { params }),
  getPayoutDetail: (payoutId) => api.get(`/ebay/finance/payout/${encodeURIComponent(payoutId)}`),
  getTransferDetail: (transferId) => api.get(`/ebay/finance/transfer/${encodeURIComponent(transferId)}`),
  getOrders: (offsetOrOptions = 0, limit = 25, options = {}) => {
    const usingOptionsOnly = typeof offsetOrOptions === 'object' && offsetOrOptions !== null;
    const requestOptions = usingOptionsOnly ? offsetOrOptions : options;
    const params = {
      ...(requestOptions?.refresh ? { refresh: 1 } : {}),
      ...(requestOptions?.next ? { next: requestOptions.next } : {}),
    };

    if (!requestOptions?.next && !usingOptionsOnly) {
      params.offset = offsetOrOptions;
      params.limit = limit;
    }

    return api.get('/ebay/orders', { params });
  },
  getOrderTracking: (orderId) => api.get(`/ebay/orders/${encodeURIComponent(orderId)}/tracking`),
  deleteOrderTracking: (orderId) => api.delete(`/ebay/orders/${encodeURIComponent(orderId)}/tracking`),
  registerOrderTracking: (orderId, payload) =>
    api.post(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/register`, payload),
  refreshOrderTracking: (orderId) =>
    api.post(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/refresh`),
  uploadOrderTrackingToEbay: (orderId, payload) =>
    api.post(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/upload-ebay`, payload),
  listTracking: (params = {}) => api.get('/ebay/tracking', { params }),
  // Orders page: tracking per order + adding a USPS/UPS/FedEx number by hand.
  getOrdersTrackingSummary: (orderIds) => api.post('/ebay/orders/tracking-summary', { orderIds }),
  addManualTracking: (orderId, trackingNumber) =>
    api.post(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/manual`, { trackingNumber }),
  getTrackingSettings: () => api.get('/ebay/tracking/settings'),
  updateTrackingSettings: (payload) => api.put('/ebay/tracking/settings', payload),
  submitAmazonOrderId: (orderId, payload) =>
    api.post(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/amazon-order-id`, payload),
  listUnmatchedAmazonOrders: () => api.get('/ebay/tracking/unmatched'),
  resolveUnmatchedAmazonOrder: (id, ebayOrderId) =>
    api.post(`/ebay/tracking/unmatched/${encodeURIComponent(id)}/resolve`, { ebayOrderId }),
  deleteUnmatchedAmazonOrder: (id) => api.delete(`/ebay/tracking/unmatched/${encodeURIComponent(id)}`),
  deleteAllUnmatchedAmazonOrders: () => api.delete('/ebay/tracking/unmatched'),
  getTracking: (orderId) => api.post(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/get-tracking`),
  getManualTracking: (orderId) => api.post(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/get-manual-tracking`),
  convertTrackingCode: (orderId, payload) =>
    api.post(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/convert`, payload),
  updateLabels: (orderId) => api.post(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/update-labels`),
  setAmazonTrackingLink: (orderId, amazonTrackingUrl) =>
    api.put(`/ebay/orders/${encodeURIComponent(orderId)}/tracking/amazon-link`, { amazonTrackingUrl }),
  pollExtensionJob: (jobId) => api.get(`/ebay/extension-scrape/${encodeURIComponent(jobId)}`),
  scrapeItemDetails: (url) => api.post('/ebay/scrape-item-details', { url }),
  quickList: (payload) => api.post('/ebay/quick-list', payload),
  // Background variant: returns { jobId } at once (backend services/listingJobs.js).
  startListingJob: (payload) => api.post('/ebay/quick-list/jobs', payload),
  getListingJob: (jobId) => api.get(`/ebay/quick-list/jobs/${encodeURIComponent(jobId)}`),
  inventoryList: (payload) => api.post('/ebay/inventory-list', payload),
  // EbayBucket.jsx's bulk "List All" — admin-only. Submits every basket item
  // (each with its recorded Amazon ASIN and its own target eBay account) in
  // one call; the backend groups them per account and still makes one real
  // eBay GraphQL request per item (sequentially) under the hood — see
  // routes/ebay.js's doc comment. Priced/described from that item's own
  // account's Amazon Lookup settings (same settings icon as Checkila Smart)
  // while category/item specifics come from each item's own eBay-reference
  // scrape, AI-filled/corrected against eBay's taxonomy the same way.
  bucketBulkList: (payload) => api.post('/ebay/bucket/bulk-list', payload),
  // Listing Bucket persistence (server-side, see routes/ebay.js) — replaces
  // the old localStorage-only bucket.
  getBucketItems: () => api.get('/ebay/bucket/items'),
  saveBucketItem: (payload) => api.post('/ebay/bucket/items', payload),
  deleteBucketItem: (id) => api.delete(`/ebay/bucket/items/${encodeURIComponent(id)}`),
  clearBucketItems: () => api.delete('/ebay/bucket/items'),
  getBucketSuccessHistory: () => api.get('/ebay/bucket/success'),
  addBucketSuccessHistory: (payload) => api.post('/ebay/bucket/success', payload),
  deleteBucketSuccessHistory: (id) => api.delete(`/ebay/bucket/success/${encodeURIComponent(id)}`),
  clearBucketSuccessHistory: () => api.delete('/ebay/bucket/success'),
  // ListOnEbayModal.jsx — same AI item-specifics pipeline Checkila Smart's
  // Amazon Lookup already has, generalized for the plain "List on eBay" flow.
  aiFillItemSpecifics: (payload) => api.post('/ebay/item-specifics/ai-fill', payload),
  scheduleListing: (payload) => api.post('/ebay/scheduled-listings', payload),
  getScheduledListings: () => api.get('/ebay/scheduled-listings'),
  cancelScheduledListing: (id) => api.delete(`/ebay/scheduled-listings/${encodeURIComponent(id)}`),
  listSavedSellers: () => api.get('/ebay/saved-sellers'),
  toggleSavedSeller: (sellerName) => api.post('/ebay/saved-sellers/toggle', { sellerName }),
  listSavedProducts: () => api.get('/ebay/saved-products'),
  toggleSavedProduct: (product) => api.post('/ebay/saved-products/toggle', product),
  getMessageTemplates: (ebayAccountId) =>
    api.get('/ebay/message-templates', { params: ebayAccountId ? { ebayAccountId } : {} }),
  saveMessageTemplates: (payload) => api.put('/ebay/message-templates', payload),
  // Force-refreshes orders + cases (cancellations/cases/inquiries) straight from eBay,
  // caches them in SQL, and reports how many are new since the last call — powers the
  // sidebar's red badge counts. Called once on app load and again on active-account switch.
  bootstrap: () => api.get('/ebay/bootstrap'),
  getActionCenter: () => api.get('/ebay/action-center'),
};

export const studioAPI = {
  listProjects: () => api.get('/studio/projects'),
  createProject: (payload) => api.post('/studio/projects', payload),
  getProject: (id) => api.get(`/studio/projects/${encodeURIComponent(id)}`),
  saveProject: (id, payload) => api.put(`/studio/projects/${encodeURIComponent(id)}`, payload),
  deleteProject: (id) => api.delete(`/studio/projects/${encodeURIComponent(id)}`),
  // Shared element library (admin-imported stock graphics) — searchable by
  // every user with design_studio access; only the import itself is admin-only.
  searchElements: (search) => api.get('/studio/elements', { params: search ? { search } : {} }),
  importElements: (parsedJson) => api.post('/studio/admin/elements/import', parsedJson),
  // Returns { dataUrl } — the backend fetches the element's hosted image
  // server-side and inlines it as base64, so the browser never has to load
  // it as a cross-origin image at all.
  getElementImage: (id) => api.get(`/studio/elements/${encodeURIComponent(id)}/image`),
  // Heals a design saved before element images were embedded as data: URLs —
  // see the matching comment on the backend route.
  proxyImage: (src) => api.get('/studio/proxy-image', { params: { src } }),
};

// eBay Post-Order API (cancellations, case management, inquiries) — gated behind the
// "cases" plan tab, same pattern as ebayAPI above (mounted under /ebay so it shares
// that router's auth + eBay-token resolution). Only exposes endpoints we have exact
// field-level documentation for — no Returns, no Create Cancellation / Appeal Case /
// Escalate Inquiry (their request/response shapes aren't fully verified).
export const casesAPI = {
  // Cancellations
  searchCancellations: (params = {}) => api.get('/ebay/cancellations', { params }),
  checkCancellationEligibility: (legacyOrderId) => api.post('/ebay/cancellations/check-eligibility', { legacyOrderId }),
  getCancellation: (cancelId, fieldgroups) =>
    api.get(`/ebay/cancellations/${encodeURIComponent(cancelId)}`, { params: fieldgroups ? { fieldgroups } : undefined }),
  approveCancellation: (cancelId) => api.post(`/ebay/cancellations/${encodeURIComponent(cancelId)}/approve`),
  rejectCancellation: (cancelId, payload = {}) => api.post(`/ebay/cancellations/${encodeURIComponent(cancelId)}/reject`, payload),
  createCancellation: (payload) => api.post('/ebay/cancellations/create', payload),

  // Case management
  searchCases: (params = {}) => api.get('/ebay/cases', { params }),
  getCase: (caseId) => api.get(`/ebay/cases/${encodeURIComponent(caseId)}`),
  appealCase: (caseId, payload) => api.post(`/ebay/cases/${encodeURIComponent(caseId)}/appeal`, payload),

  // Returns
  searchReturns: (params = {}) => api.get('/ebay/returns', { params }),
  getReturn: (returnId) => api.get(`/ebay/returns/${encodeURIComponent(returnId)}`),
  returnAction: (returnId, action, payload = {}) => api.post(`/ebay/returns/${encodeURIComponent(returnId)}/${action}`, payload),
  getReturnFiles: (returnId) => api.get(`/ebay/returns/${encodeURIComponent(returnId)}/files`),
  getReturnTracking: (returnId, params) => api.get(`/ebay/returns/${encodeURIComponent(returnId)}/tracking`, { params }),
  getReturnPreferences: () => api.get('/ebay/return-preferences'),
  setReturnPreferences: (payload) => api.post('/ebay/return-preferences', payload),

  // Inquiries
  searchInquiries: (params = {}) => api.get('/ebay/inquiries', { params }),
  getInquiry: (inquiryId) => api.get(`/ebay/inquiries/${encodeURIComponent(inquiryId)}`),
  issueInquiryRefund: (inquiryId, payload = {}) => api.post(`/ebay/inquiries/${encodeURIComponent(inquiryId)}/issue-refund`, payload),
  provideInquiryShipmentInfo: (inquiryId, payload) => api.post(`/ebay/inquiries/${encodeURIComponent(inquiryId)}/provide-shipment-info`, payload),
  sendInquiryMessage: (inquiryId, payload) => api.post(`/ebay/inquiries/${encodeURIComponent(inquiryId)}/send-message`, payload),
  escalateInquiry: (inquiryId, payload) => api.post(`/ebay/inquiries/${encodeURIComponent(inquiryId)}/escalate`, payload),
};

export const supportAPI = {
  createTicket: (payload) => api.post('/support/tickets', payload),
  listMine: () => api.get('/support/tickets/mine'),
  listAll: () => api.get('/support/tickets'),
  pendingCount: () => api.get('/support/tickets/pending-count'),
  assignSchedule: (id, payload) => api.put(`/support/tickets/${id}/schedule`, payload),
  listMessages: (id) => api.get(`/support/tickets/${id}/messages`),
  sendMessage: (id, payload) => api.post(`/support/tickets/${id}/messages`, payload),
  sendVoiceMessage: (id, formData) =>
    api.post(`/support/tickets/${id}/messages/voice`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
  getMyConversation: () => api.get('/support/conversations/mine'),
  listConversations: () => api.get('/support/conversations'),
  listConversationMessages: (id) => api.get(`/support/conversations/${id}/messages`),
  sendConversationMessage: (id, payload) => api.post(`/support/conversations/${id}/messages`, payload),
  sendConversationVoiceMessage: (id, formData) =>
    api.post(`/support/conversations/${id}/messages/voice`, formData, { headers: { 'Content-Type': 'multipart/form-data' } }),
};

export const browseAPI = {
  search: (params = {}) => api.get('/ebay/browse/search', { params }),
  getSoldQuantity: (payload) => api.post('/ebay/browse/sold-quantity', payload),
  getItem: (itemId, fieldgroups = '') =>
    api.get(`/ebay/browse/item/${encodeURIComponent(itemId)}`, {
      params: fieldgroups ? { fieldgroups } : undefined,
    }),
  getItemByLegacy: (legacyItemId, fieldgroups = '') =>
    api.get(`/ebay/browse/item-by-legacy/${encodeURIComponent(legacyItemId)}`, {
      params: fieldgroups ? { fieldgroups } : undefined,
    }),
  getSellHistory: (itemId, params = {}) =>
    api.get(`/ebay/browse/item/${encodeURIComponent(itemId)}/sell-history`, { params }),
  getRefinements: (categoryId, q, limit = 20) =>
    api.get(`/ebay/browse/refinements/${encodeURIComponent(categoryId)}`, {
      params: { q, limit },
    }),
  searchByImage: (payload) => api.post('/ebay/browse/search-by-image', payload),
};

// Amazon lookup (title, description, images, and price)
export const amazonAPI = {
  lookup: (amazonAsin) => api.post('/amazon/lookup', { amazonAsin }),
  // Same job the Orders page's "Order on Amazon" button starts (routes/amazon.js).
  autoOrder: (payload) => api.post('/amazon/auto-order', payload),
  getHistory: (limit = 20) => api.get(`/amazon/history?limit=${limit}`),
};

// Amazon OAuth (Login with Amazon)
export const amazonOAuthAPI = {
  getConnectUrl: () => api.get('/amazon/oauth/connect'),
  completeCallback: (code, state) => api.post('/amazon/oauth/callback', { code, state }),
  getStatus: () => api.get('/amazon/oauth/status'),
  disconnect: () => api.post('/amazon/oauth/disconnect'),
  getAccessToken: () => api.post('/amazon/oauth/access-token'),
};

// Aquiline profile (marketplace account + ship-from address Aquiline tracks orders against)
export const aquilineAPI = {
  getProfile: () => api.get('/aquiline/profile'),
  saveProfile: (payload) => api.post('/aquiline/profile', payload),
  resetProfile: () => api.post('/aquiline/profile/reset'),
};

export const dewisoAPI = {
  getHistory: (limit = 20) => api.get('/dewiso/history', { params: { limit } }),
  saveHistory: (payload) => api.post('/dewiso/history', payload),
  deleteHistory: (id) => api.delete(`/dewiso/history/${encodeURIComponent(id)}`),
  uploadImages: (formData) =>
    api.post('/dewiso/images/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  autoBuild: ({ amazonUrl, templateHtml }) => api.post('/dewiso/auto-build', { amazonUrl, templateHtml }),
};

// Checkila mascot — see components/CheckilaMascot.jsx. Available to every
// signed-in user (startChat/getChatStatus/getChatHistory/clearChatHistory/
// getFlavorLines all require a token), plus a separate, tool-free public mode
// (publicChat) for logged-out landing-page visitors — see routes/mascotPublic.js.
export const mascotAPI = {
  // History itself lives in MySQL (mascot_chat_messages), scoped per user —
  // startChat sends only the NEW message text; the backend appends it to
  // that user's own saved history, replies, and saves the reply too.
  startChat: (message) => api.post('/mascot/chat', { message }),
  getChatStatus: (jobId) => api.get(`/mascot/chat/${jobId}`),
  getChatHistory: () => api.get('/mascot/chat-history'),
  clearChatHistory: () => api.delete('/mascot/chat-history'),
  getFlavorLines: () => api.get('/mascot/flavor-lines'),
  // No auth, no history, no tools — a single synchronous call (not the
  // startChat/getChatStatus job+poll pattern, which needs no job here since
  // there's never a slow tool action to wait on). The caller resends the
  // visible conversation each time since nothing is persisted server-side
  // for an anonymous visitor.
  publicChat: (messages) => api.post('/mascot/public/chat', { messages }),
};

export const adminAPI = {
  getOrderNotificationsOverview: () => api.get('/admin/ebay-order-notifications/overview'),
  listNotifiedOrders: (params = {}) => api.get('/admin/ebay-order-notifications/orders', { params }),
  listOrderNotificationSubscriptions: () => api.get('/admin/ebay-order-notifications/subscriptions'),
  listOrderNotificationEvents: (params = {}) => api.get('/admin/ebay-order-notifications/events', { params }),
  listWebhookDeliveries: (params = {}) => api.get('/admin/ebay-order-notifications/inbox', { params }),
  getWebhookDeliveryRaw: (id) => api.get(`/admin/ebay-order-notifications/inbox/${id}/raw`),
  diagnoseOrderNotifications: (body) => api.post('/admin/ebay-order-notifications/diagnose', body),
  resubscribeOrderNotifications: (body) => api.post('/admin/ebay-order-notifications/resubscribe', body),
  listUsers: () => api.get('/admin/users'),
  getUserRenewalForecast: (from, to) => api.get('/admin/users/renewal-forecast', { params: { from, to } }),
  getTrackingAquilineGate: () => api.get('/admin/tracking/aquiline-gate'),
  setTrackingAquilineGate: (enabled) => api.put('/admin/tracking/aquiline-gate', { enabled }),
  blockUser: (userId, reason) => api.post(`/admin/users/${userId}/block`, { block: true, reason }),
  unblockUser: (userId) => api.post(`/admin/users/${userId}/block`, { block: false }),
  getUserIpHistory: (userId) => api.get(`/admin/users/${userId}/ip-history`),
  getUserEbayAccounts: (userId) => api.get(`/admin/users/${userId}/ebay-accounts`),
  deleteUserEbayAccount: (userId, accountId) => api.delete(`/admin/users/${userId}/ebay-accounts/${accountId}`),
  getStats: () => api.get('/admin/stats'),
  getEbayRateLimits: () => api.get('/admin/ebay/rate-limits'),
  createUser: (data) => api.post('/admin/users', data),
  updateUserLimits: (id, data) => api.put(`/admin/users/${id}/limits`, data),
  refreshSubscriptions: (data) => api.post('/admin/users/refresh-subscriptions', data),
  deleteUsers: (data) => api.post('/admin/users/delete', data),
  listPlans: () => api.get('/admin/plans'),
  createPlan: (data) => api.post('/admin/plans', data),
  updatePlan: (id, data) => api.put(`/admin/plans/${id}`, data),
  listSubscriptionRequests: (status) =>
    api.get('/admin/subscription-requests', { params: status ? { status } : undefined }),
  approveSubscriptionRequest: (id, data) => api.post(`/admin/subscription-requests/${id}/approve`, data),
  rejectSubscriptionRequest: (id, data) => api.post(`/admin/subscription-requests/${id}/reject`, data),
  setCustomPlanPrice: (id, data) => api.post(`/admin/subscription-requests/${id}/set-custom-price`, data),
  purgeSearchCache: (data) => api.post('/admin/search-cache/purge', data),
  // notifications
  listNotifications: () => api.get('/admin/notifications'),
  // admin sen dnotification
  sendNotification: (data) => api.post('/admin/notifications/send', data),
  // gifts (Admin panel -> Hədiyyə)
  listGifts: () => api.get('/admin/gifts'),
  previewGift: (data) => api.post('/admin/gifts/preview', data),
  createGift: (data) => api.post('/admin/gifts', data),
  listGiftRecipients: (id) => api.get(`/admin/gifts/${encodeURIComponent(id)}/recipients`),
  retryGift: (id) => api.post(`/admin/gifts/${encodeURIComponent(id)}/retry`),
  // gamification (Admin panel -> Gamification)
  getGamificationSettings: () => api.get('/admin/gamification/settings'),
  saveGamificationSettings: (data) => api.put('/admin/gamification/settings', data),
  listGamificationWeeks: () => api.get('/admin/gamification/weeks'),
  finalizeGamificationWeek: () => api.post('/admin/gamification/finalize'),
  listMaintenanceWindows: () => api.get('/admin/maintenance'),
  createMaintenanceWindow: (data) => api.post('/admin/maintenance', data),
  updateMaintenanceFlag: (data) => api.patch('/admin/maintenance/flag', data),
  // Zik accounts management
  listZikAccounts: () => api.get('/admin/zik-accounts'),
  createZikAccount: (data) => api.post('/admin/zik-accounts', data),
  updateZikAccount: (id, data) => api.put(`/admin/zik-accounts/${encodeURIComponent(id)}`, data),
  deleteZikAccount: (id) => api.delete(`/admin/zik-accounts/${encodeURIComponent(id)}`),
  setActiveZikAccount: (id) => api.post(`/admin/zik-accounts/${encodeURIComponent(id)}/set-active`),
  listReferrals: () => api.get('/admin/referrals'),
  getReferral: (id) => api.get(`/admin/referrals/${encodeURIComponent(id)}`),
  createReferral: (data) => api.post('/admin/referrals', data),
  updateReferral: (id, data) => api.put(`/admin/referrals/${encodeURIComponent(id)}`, data),
  deleteReferral: (id) => api.delete(`/admin/referrals/${encodeURIComponent(id)}`),
  addReferralUser: (id, data) => api.post(`/admin/referrals/${encodeURIComponent(id)}/users`, data),
  removeReferralUser: (id, userId) => api.delete(`/admin/referrals/${encodeURIComponent(id)}/users/${encodeURIComponent(userId)}`),
  recordReferralPayout: (id, data) => api.post(`/admin/referrals/${encodeURIComponent(id)}/payouts`, data),
  getSignups: (range) => api.get('/admin/analytics/signups', { params: { range } }),
  getExpectedRenewals: () => api.get('/admin/analytics/expected-renewals'),
  listExpenses: () => api.get('/admin/expenses'),
  createExpense: (data) => api.post('/admin/expenses', data),
  deleteExpense: (id) => api.delete(`/admin/expenses/${id}`),
  payExpense: (id) => api.post(`/admin/expenses/${id}/pay`),
  getBalance: () => api.get('/admin/balance'),
  updateBalance: (balance) => api.put('/admin/balance', { balance }),
  // Price duplicates diagnostics (eyni eBay qiyməti olan məhsullar)
  listPriceDuplicateUsers: (minCount) =>
    api.get('/admin/price-duplicates', { params: minCount ? { minCount } : undefined }),
  getUserPriceDuplicateProducts: (userId) =>
    api.get(`/admin/price-duplicates/${encodeURIComponent(userId)}/products`),
  getProductPriceHistory: (productId) =>
    api.get(`/admin/products/${encodeURIComponent(productId)}/price-history`),
  healPriceDuplicates: () => api.post('/admin/price-duplicates/heal'),
  // IP / eBay account blocklist (see backend controllers/accessBlockController.js)
  listBlockedIps: () => api.get('/admin/blocklist/ips'),
  addBlockedIp: (ipAddress, reason) => api.post('/admin/blocklist/ips', { ipAddress, reason }),
  removeBlockedIp: (id) => api.delete(`/admin/blocklist/ips/${encodeURIComponent(id)}`),
  listBlockedEbayAccounts: () => api.get('/admin/blocklist/ebay-accounts'),
  addBlockedEbayAccount: (payload) => api.post('/admin/blocklist/ebay-accounts', payload),
  removeBlockedEbayAccount: (id) => api.delete(`/admin/blocklist/ebay-accounts/${encodeURIComponent(id)}`),
  listAccessBlockEvents: (params = {}) => api.get('/admin/blocklist/events', { params }),
};

export const referralAPI = {
  getPublicBySlug: (slug) => api.get(`/referrals/public/${encodeURIComponent(slug)}`),
  getMe: () => api.get('/referrals/me'),
};

export const maintenanceAPI = {
  getStatus: () => api.get('/auth/maintenance-status'),
};

export const profitAPI = {
  list: (range) => api.get('/profits', { params: range ? { range } : {} }),
  create: (data) => api.post('/profits', data),
  remove: (id) => api.delete(`/profits/${id}`),
  recentOrderIds: () => api.get('/profits/recent-order-ids'),
};

// Partners APIs
export const partnerAPI = {
  getPublic: () => api.get('/api/partners/public'),
  getAll: () => api.get('/api/partners'),
  getById: (id) => api.get(`/api/partners/${id}`),
  create: (data) => {
    const formData = new FormData();
    formData.append('name', data.name);
    if (data.website_url !== undefined) formData.append('website_url', data.website_url);
    if (data.display_order !== undefined) formData.append('display_order', data.display_order);
    if (data.logo) formData.append('logo', data.logo);
    return api.post('/api/partners', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  update: (id, data) => {
    const formData = new FormData();
    if (data.name) formData.append('name', data.name);
    if (data.website_url !== undefined) formData.append('website_url', data.website_url);
    if (data.display_order !== undefined) formData.append('display_order', data.display_order);
    if (data.logo) formData.append('logo', data.logo);
    return api.put(`/api/partners/${id}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
  delete: (id) => api.delete(`/api/partners/${id}`),
  toggleStatus: (id, is_active) => api.patch(`/api/partners/${id}/status`, { is_active }),
};

export const zikAPI = {
  requestMarketInsights: (config = {}) => api.get('/zik/market-insights', config),
  requestTrendingNiches: () => api.get('/zik/trending-niches'),
  requestAmazonFinder: (asin, ebayId) => api.get('/zik/amazon-finder', { params: { asin, ebayId } }),
  requestUpcomingEvents: (globalId = 'US') => api.get('/zik/upcoming-events', { params: { globalId } }),
  pollJob: (jobId) => api.get(`/ebay/extension-scrape/${encodeURIComponent(jobId)}`),
};

export const learningAPI = {
  list:   ()     => api.get('/api/learning-videos'),
  get:    (id)   => api.get(`/api/learning-videos/${id}`),
  // { links: { [pageKey]: videoId } } — backs TutorialVideoButton.jsx.
  getPageLinks: () => api.get('/api/learning-videos/page-links'),

  // Always send as multipart/form-data so the backend can receive
  // either a video_url string OR a video_file upload (same for thumbnail).
  create: (formData) =>
    api.post('/api/learning-videos', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),
  update: (id, formData) =>
    api.put(`/api/learning-videos/${id}`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    }),

  remove:        (id)              => api.delete(`/api/learning-videos/${id}`),
  toggleLike:    (id)              => api.post(`/api/learning-videos/${id}/like`),
  addComment:    (id, body)        => api.post(`/api/learning-videos/${id}/comments`, { body }),
  deleteComment: (videoId, commentId) =>
    api.delete(`/api/learning-videos/${videoId}/comments/${commentId}`),

  // Paywall — one-time Epoint purchase granting lifetime access to one video.
  // checkout/confirm are public (UUID-as-credential), same convention as walletAPI.
  createPurchase:   (id)        => api.post(`/api/learning-videos/${id}/purchase`),
  getPurchaseCheckout: (requestId) => api.get(`/api/learning-videos/purchase/checkout/${encodeURIComponent(requestId)}`),
  confirmPurchase:  (requestId) => api.post(`/api/learning-videos/purchase/confirm/${encodeURIComponent(requestId)}`),
};

// Admin panel "Rəylər" (reviews/testimonials) tab — admin-only.
export const reviewsAPI = {
  list: () => api.get('/api/reviews'),
  create: (data) => api.post('/api/reviews', data),
  update: (id, data) => api.put(`/api/reviews/${id}`, data),
  remove: (id) => api.delete(`/api/reviews/${id}`),
};

export const buyersAPI = {
  list: () => api.get('/buyers'),
  get: (username) => api.get(`/buyers/${encodeURIComponent(username)}`),
  addNote: (username, note) =>
    api.post(`/buyers/${encodeURIComponent(username)}/notes`, { note }),
  deleteNote: (username, noteId) =>
    api.delete(`/buyers/${encodeURIComponent(username)}/notes/${noteId}`),
  addTag: (username, tag, color) =>
    api.post(`/buyers/${encodeURIComponent(username)}/tags`, { tag, color }),
  deleteTag: (username, tag) =>
    api.delete(`/buyers/${encodeURIComponent(username)}/tags/${encodeURIComponent(tag)}`),
};

// Bell icon + Notifications page — the in-app log of everything the system
// has told the user (migration 122), separate from email/Telegram.
export const notificationsAPI = {
  list: (limit, offset) => api.get('/notifications', { params: { limit, offset } }),
  unreadCount: () => api.get('/notifications/unread-count'),
  markRead: (id) => api.post(`/notifications/${encodeURIComponent(id)}/read`),
  markAllRead: () => api.post('/notifications/mark-all-read'),
};

// Dashboard daily to-do list (backend routes/dailyTasks.js).
export const dailyTasksAPI = {
  today: () => api.get('/daily-tasks/today'),
  refresh: () => api.post('/daily-tasks/refresh'),
  setDone: (id, done) => api.patch(`/daily-tasks/${encodeURIComponent(id)}`, { done }),
};

// "What's new" panel (backend routes/whatsNew.js).
// Gamification: weekly leaderboard (admin-only while locked) and the user's own certificates.
export const gamificationAPI = {
  leaderboard: (league) => api.get('/gamification/leaderboard', { params: league ? { league } : {} }),
  achievements: () => api.get('/gamification/achievements'),
  profile: (publicId) => api.get(`/gamification/profile/${encodeURIComponent(publicId)}`),
  certificates: () => api.get('/gamification/certificates'),
  level: () => api.get('/gamification/level'),
};

export const whatsNewAPI = {
  list: () => api.get('/whats-new'),
  unseenCount: () => api.get('/whats-new/unseen-count'),
  markSeen: () => api.post('/whats-new/seen'),
  adminList: () => api.get('/whats-new/admin/posts'),
  adminCreate: (payload) => api.post('/whats-new/admin/posts', payload),
  adminUpdate: (id, payload) => api.put(`/whats-new/admin/posts/${encodeURIComponent(id)}`, payload),
  adminDelete: (id) => api.delete(`/whats-new/admin/posts/${encodeURIComponent(id)}`),
};

export default api;