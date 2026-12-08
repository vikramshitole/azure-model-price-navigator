// Thin client for the Azure Retail Prices API.
// - All filtering is pushed to the API via OData $filter.
// - Follows NextPageLink until exhausted (API returns max 1000 items per page).
// - Retries on 429 / 5xx with exponential backoff (honours Retry-After).
// - Caches complete (all-pages) results in memory for a short TTL.

const BASE_URL = 'https://prices.azure.com/api/retail/prices';
// 2023-01-01-preview: includes savings plan data; filter values are case sensitive
// (we use tolower() in filters to get case-insensitive matching server-side).
const API_VERSION = '2023-01-01-preview';

const CACHE_TTL_MS = Number(process.env.PRICE_CACHE_TTL_MS ?? 60 * 60 * 1000);
const MAX_PAGES = Number(process.env.PRICE_MAX_PAGES ?? 25);
const MAX_RETRIES = 4;

const cache = new Map(); // key -> { expires, value }
const inFlight = new Map(); // key -> Promise

/**
 * Build the first-page URL for a filter.
 * @param {string} filter OData filter expression
 * @param {{currencyCode?: string}} [opts]
 */
export function buildUrl(filter, { currencyCode } = {}) {
  const params = new URLSearchParams();
  params.set('api-version', API_VERSION);
  if (currencyCode && currencyCode !== 'USD') params.set('currencyCode', `'${currencyCode}'`);
  params.set('$filter', filter);
  // URLSearchParams encodes spaces as '+', which the API accepts, but use %20 to be safe.
  return `${BASE_URL}?${params.toString().replace(/\+/g, '%20')}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, fetchImpl) {
  let attempt = 0;
  for (;;) {
    let res;
    try {
      res = await fetchImpl(url, { headers: { Accept: 'application/json' } });
    } catch (err) {
      if (attempt >= MAX_RETRIES) throw new Error(`Network error calling Retail Prices API: ${err.message}`);
      await sleep(500 * 2 ** attempt++);
      continue;
    }
    if (res.ok) return res.json();

    const retriable = res.status === 429 || res.status >= 500;
    if (!retriable || attempt >= MAX_RETRIES) {
      const body = await res.text().catch(() => '');
      const err = new Error(`Retail Prices API returned ${res.status}: ${body.slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }
    const retryAfter = Number(res.headers.get('retry-after'));
    await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** attempt);
    attempt++;
  }
}

/**
 * Fetch every page for an OData filter.
 * @param {string} filter
 * @param {{currencyCode?: string, fetchImpl?: typeof fetch}} [opts]
 * @returns {Promise<{items: object[], pages: number, truncated: boolean, url: string, cached: boolean}>}
 */
export async function queryAll(filter, { currencyCode = 'USD', fetchImpl = globalThis.fetch } = {}) {
  const url = buildUrl(filter, { currencyCode });
  const hit = cache.get(url);
  if (hit && hit.expires > Date.now()) return { ...hit.value, cached: true };
  if (inFlight.has(url)) return inFlight.get(url);

  const p = (async () => {
    const items = [];
    let next = url;
    let pages = 0;
    while (next && pages < MAX_PAGES) {
      const page = await fetchJson(next, fetchImpl);
      pages++;
      if (Array.isArray(page.Items)) items.push(...page.Items);
      next = page.NextPageLink || null;
    }
    const value = { items, pages, truncated: Boolean(next), url };
    cache.set(url, { expires: Date.now() + CACHE_TTL_MS, value });
    return { ...value, cached: false };
  })().finally(() => inFlight.delete(url));

  inFlight.set(url, p);
  return p;
}

export function clearCache() {
  cache.clear();
}
