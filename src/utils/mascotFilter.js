// Shared between CheckilaMascot.jsx (which builds a "Bax" link carrying the
// exact args a find_products/find_listings/find_orders/find_tracking_entries
// tool call used) and each destination page (ProductsPage/ListingsPage/
// OrdersPage/TrackingPage), which reads that same {source, args} shape from
// navigate(..., { state: { mascotFilter } }) to reproduce the mascot's own
// result on the real page — full table, search/sort, pagination included —
// instead of trying to cram every match into the narrow chat panel.

const MONEY_FMT = (value) => `$${Number(value).toFixed(2)}`;

// One human-readable sentence (Azerbaijani) describing an active mascot
// filter, shown in the banner each page renders while one is applied.
export function describeMascotFilter(source, args = {}) {
  const parts = [];
  if (args.query) parts.push(`axtarış: "${args.query}"`);

  if (source === 'products') {
    if (args.maxProfit != null && args.maxProfit !== '') parts.push(`mənfəət ≤ ${MONEY_FMT(args.maxProfit)}`);
    if (args.minProfit != null && args.minProfit !== '') parts.push(`mənfəət ≥ ${MONEY_FMT(args.minProfit)}`);
    if (args.availabilityStatus) {
      const labels = { in_stock: 'stokda var', out_of_stock: 'Amazon-da bitib', out_for_delivery: 'çatdırılmada', unknown: 'naməlum' };
      parts.push(`stok statusu: ${labels[args.availabilityStatus] || args.availabilityStatus}`);
    }
    if (args.sortBy) {
      const fieldLabels = { currentAmazonPrice: 'Amazon qiyməti', currentEbayPrice: 'eBay qiyməti', profit: 'mənfəət' };
      const dirLabel = args.sortOrder === 'asc' ? 'artan' : 'azalan';
      parts.push(`sıralama: ${fieldLabels[args.sortBy] || args.sortBy} (${dirLabel})`);
    }
  } else if (source === 'listings') {
    if (args.onlyDeadStock) parts.push('yalnız donmuş (dead stock) listinglər');
  } else if (source === 'orders') {
    if (args.dateFrom) parts.push(`başlanğıc: ${args.dateFrom}`);
    if (args.dateTo) parts.push(`son: ${args.dateTo}`);
  } else if (source === 'tracking') {
    if (args.onlyDelayed || args.deliveryIssueType) {
      const typeLabels = { attempted: 'uğursuz çatdırılma cəhdi', delay: 'gecikmə', undeliverable: 'çatdırıla bilməyən', returning: 'geri qaytarılan' };
      parts.push(args.deliveryIssueType ? `problem növü: ${typeLabels[args.deliveryIssueType] || args.deliveryIssueType}` : 'yalnız gecikənlər');
    }
  }

  return parts.length ? parts.join(' · ') : 'Checkila köməkçisinin axtarışı';
}

// Products: query/sortBy/sortOrder are reapplied via the page's own existing
// search box + sort dropdown (see ProductsPage.jsx) — this only covers the
// two dimensions that page has no native control for.
export function matchesProductMascotFilter(product, args = {}) {
  if (args.maxProfit != null && args.maxProfit !== '') {
    const profit = Number(product?.profit);
    if (!Number.isFinite(profit) || profit > Number(args.maxProfit)) return false;
  }
  if (args.minProfit != null && args.minProfit !== '') {
    const profit = Number(product?.profit);
    if (!Number.isFinite(profit) || profit < Number(args.minProfit)) return false;
  }
  if (args.availabilityStatus) {
    const raw = String(product?.amazonAvailabilityStatus || '').toLowerCase();
    const normalized = /out of stock|currently unavailable|temporarily out of stock/.test(raw)
      ? 'out_of_stock'
      : /out for delivery/.test(raw)
      ? 'out_for_delivery'
      : /in stock/.test(raw)
      ? 'in_stock'
      : 'unknown';
    if (normalized !== args.availabilityStatus) return false;
  }
  return true;
}

// Orders: query is reapplied via the page's own search box — this only
// covers the date-range dimension, which OrdersPage has no native control for.
export function matchesOrderMascotFilter(order, args = {}, getIsoDate) {
  if (!args.dateFrom && !args.dateTo) return true;
  const iso = String(getIsoDate(order) || '').slice(0, 10);
  if (!iso) return false;
  if (args.dateFrom && iso < args.dateFrom) return false;
  if (args.dateTo && iso > args.dateTo) return false;
  return true;
}

// Tracking: query is reapplied via the page's own search box — this only
// covers onlyDelayed/deliveryIssueType, which TrackingPage has no native
// control for.
export function matchesTrackingMascotFilter(row, args = {}) {
  if (!args.onlyDelayed && !args.deliveryIssueType) return true;
  if (!row?.deliveryIssue) return false;
  if (args.deliveryIssueType) return String(row.deliveryIssue.type || '').toLowerCase() === args.deliveryIssueType;
  return true;
}
