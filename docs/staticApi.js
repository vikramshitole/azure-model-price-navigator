// Data source for the static (GitHub Pages) build. Instead of calling the Retail Prices API
// (blocked by CORS in browsers), it loads per-region JSON dumps made by
// scripts/dump-prices.mjs and evaluates the same OData filters locally.
import { createSearch, DEPLOYMENT_TYPES } from './lib/searchCore.js';
import { compileFilter } from './lib/odataEval.js';
import { SERVICE_NAME } from './lib/filterBuilder.js';

const API = 'https://prices.azure.com/api/retail/prices?api-version=2023-01-01-preview&$filter=';
const regionData = new Map(); // region -> Promise<items[]>
let indexPromise;

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url} (HTTP ${res.status})`);
  return res.json();
}

export const index = () => (indexPromise ??= getJson('data/regions.json'));

function loadRegion(region) {
  if (!regionData.has(region)) {
    const p = getJson(`data/regions/${encodeURIComponent(region)}.json`).then((d) =>
      // The dump drops fields that are the same on every row; restore them for the filters.
      d.items.map((i) => ({ serviceName: SERVICE_NAME, currencyCode: d.currencyCode, ...i })),
    );
    p.catch(() => regionData.delete(region));
    regionData.set(region, p);
  }
  return regionData.get(region);
}

async function queryAll(filter, { region }) {
  const cached = regionData.has(region);
  const items = (await loadRegion(region)).filter(compileFilter(filter));
  return { items, pages: 1, truncated: false, url: API + encodeURIComponent(filter), cached };
}

const searchSkus = createSearch(queryAll);

export const deploymentTypes = async () => DEPLOYMENT_TYPES;

export const regions = async () => (await index()).regions;

/** @param {URLSearchParams} params */
export const search = (params) =>
  searchSkus({
    model: params.get('model') ?? '',
    region: (params.get('region') ?? '').toLowerCase(),
    deployment: params.get('deployment') || undefined,
    currencyCode: 'USD',
  });
