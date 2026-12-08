// Search logic shared by the Node server (live API) and the static GitHub Pages build
// (pre-downloaded JSON dumps). It has no Node-only imports; the data source is injected.
import { parseModelQuery, buildModelFilter, buildProvisionedFilter } from './filterBuilder.js';
import { classify, isExactModel, providerKey, SCOPES, TIERS } from './skuParser.js';

export class ValidationError extends Error {}

/** Deployment types offered in the UI. value = "<scope>:<tier>", "any" means don't filter. */
export const DEPLOYMENT_TYPES = [
  { value: 'any:any', label: 'Any deployment type' },
  { value: 'global:standard', label: 'Global Standard' },
  { value: 'global:batch', label: 'Global Batch' },
  { value: 'global:priority', label: 'Global Priority Processing' },
  { value: 'global:flex', label: 'Global Flex' },
  { value: 'global:provisioned', label: 'Global Provisioned (PTU)' },
  { value: 'datazone:standard', label: 'Data Zone Standard' },
  { value: 'datazone:batch', label: 'Data Zone Batch' },
  { value: 'datazone:priority', label: 'Data Zone Priority Processing' },
  { value: 'datazone:flex', label: 'Data Zone Flex' },
  { value: 'datazone:provisioned', label: 'Data Zone Provisioned (PTU)' },
  { value: 'regional:standard', label: 'Regional Standard' },
  { value: 'regional:provisioned', label: 'Regional Provisioned (PTU)' },
];

function parseDeployment(value = 'any:any') {
  const [scope = 'any', tier = 'any'] = String(value).toLowerCase().split(':');
  if (scope !== 'any' && !SCOPES.includes(scope)) throw new ValidationError(`Unknown deployment scope "${scope}"`);
  if (tier !== 'any' && !TIERS.includes(tier)) throw new ValidationError(`Unknown deployment tier "${tier}"`);
  return { scope: scope === 'any' ? null : scope, tier: tier === 'any' ? null : tier };
}

function validate({ model, region, currencyCode }) {
  if (!model || !String(model).trim()) throw new ValidationError('model is required');
  if (String(model).length > 120) throw new ValidationError('model is too long');
  if (!region || !/^[a-z0-9]+$/.test(region)) throw new ValidationError('region must be an ARM region name, e.g. eastus');
  if (currencyCode && !/^[A-Z]{3}$/.test(currencyCode)) throw new ValidationError('currencyCode must be a 3-letter code, e.g. USD');
}

function toRow(item, cls, exact) {
  return {
    skuId: item.skuId,
    meterId: item.meterId,
    productId: item.productId,
    productName: item.productName,
    skuName: item.skuName,
    meterName: item.meterName,
    armRegionName: item.armRegionName,
    location: item.location,
    priceType: item.type,
    reservationTerm: item.reservationTerm ?? null,
    retailPrice: item.retailPrice,
    unitPrice: item.unitPrice,
    currencyCode: item.currencyCode,
    unitOfMeasure: item.unitOfMeasure,
    tierMinimumUnits: item.tierMinimumUnits,
    effectiveStartDate: item.effectiveStartDate,
    isPrimaryMeterRegion: item.isPrimaryMeterRegion,
    savingsPlan: item.savingsPlan ?? null,
    ...cls,
    exact,
  };
}

const matchesDeployment = (cls, { scope, tier }) =>
  (!scope || cls.scope === scope) && (!tier || cls.tier === tier);

/**
 * Run the model-token query, relaxing (dropping trailing tokens) if the API returns nothing.
 * Every attempt is a server-side filtered query.
 */
async function modelQueryWithRelaxation(queryAll, { region, tokens, scope, tier, currencyCode, log }) {
  for (let n = tokens.length; n >= 1; n--) {
    const used = tokens.slice(0, n);
    const filter = buildModelFilter({ region, tokens: used, scope, tier });
    const res = await queryAll(filter, { currencyCode, region });
    log.push({ purpose: n === tokens.length ? 'model search' : `model search (relaxed to: ${used.join(' ')})`, filter, url: res.url, pages: res.pages, items: res.items.length, truncated: res.truncated, cached: res.cached });
    if (res.items.length) return { items: res.items, usedTokens: used, relaxed: n < tokens.length };
  }
  return { items: [], usedTokens: tokens, relaxed: false };
}

function sortRows(rows) {
  const meterOrder = { input: 0, 'cached-input': 1, 'cached-write': 2, output: 3, other: 4, ptu: 5 };
  return rows.sort(
    (a, b) =>
      (a.modelLabel ?? '').localeCompare(b.modelLabel ?? '') ||
      (b.version ?? '').localeCompare(a.version ?? '') ||
      a.scope.localeCompare(b.scope) ||
      a.tier.localeCompare(b.tier) ||
      (a.context ?? '').localeCompare(b.context ?? '') ||
      (a.modality ?? '').localeCompare(b.modality ?? '') ||
      (meterOrder[a.meterKind] ?? 9) - (meterOrder[b.meterKind] ?? 9) ||
      a.skuName.localeCompare(b.skuName),
  );
}

function groupRelated(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.productName}|${r.modelLabel}|${r.version ?? ''}`;
    if (!groups.has(key)) groups.set(key, { productName: r.productName, modelLabel: r.modelLabel, version: r.version, rows: [] });
    groups.get(key).rows.push(r);
  }
  return [...groups.values()].sort(
    (a, b) => a.modelLabel.localeCompare(b.modelLabel) || (b.version ?? '').localeCompare(a.version ?? ''),
  );
}

/**
 * Create a search function bound to a data source.
 * @param {(filter: string, opts: {currencyCode: string, region: string}) =>
 *   Promise<{items: object[], pages: number, truncated: boolean, url: string, cached: boolean}>} queryAll
 */
export function createSearch(queryAll) {
  return (params) => searchSkus(queryAll, params);
}

/**
 * Find SKU IDs for a model + region + deployment type.
 * @param {Function} queryAll data source, see createSearch
 * @param {{model: string, region: string, deployment?: string, currencyCode?: string}} params
 */
async function searchSkus(queryAll, { model, region, deployment = 'any:any', currencyCode = 'USD' }) {
  validate({ model, region, currencyCode });
  const { scope, tier } = parseDeployment(deployment);
  const { tokens, version } = parseModelQuery(model);
  if (!tokens.length) throw new ValidationError('model must contain at least one searchable word');

  const log = [];
  const notes = [];

  if (tier === 'provisioned') {
    // PTU SKUs are priced per provider + deployment scope, not per model. Find the model's
    // provider(s) first, then fetch the provisioned SKUs for that scope.
    const [modelRes, provRes] = await Promise.all([
      modelQueryWithRelaxation(queryAll, { region, tokens, scope: null, tier: null, currencyCode, log }),
      queryAll(buildProvisionedFilter({ region, scope }), { currencyCode, region }),
    ]);
    log.push({ purpose: 'provisioned SKUs', filter: buildProvisionedFilter({ region, scope }), url: provRes.url, pages: provRes.pages, items: provRes.items.length, truncated: provRes.truncated, cached: provRes.cached });

    const modelRows = modelRes.items.map((i) => ({ item: i, cls: classify(i) }));
    const exactModel = modelRows.filter(({ item, cls }) => isExactModel(cls, item.productName, tokens));
    const source = exactModel.length ? exactModel : modelRows;
    const providers = new Set(source.map(({ item }) => providerKey(item.productName)));

    const rows = provRes.items
      .map((i) => ({ item: i, cls: classify(i) }))
      .filter(({ cls }) => matchesDeployment(cls, { scope, tier }))
      .filter(({ item }) => providers.has(providerKey(item.productName)) || /Provisioned Throughput Reservation/i.test(item.productName))
      .map(({ item, cls }) => toRow(item, cls, true));

    if (!providers.size) notes.push(`No pay-as-you-go SKUs matched "${model}" in ${region}, so its provider could not be determined. Only shared PTU reservation SKUs are shown.`);
    else notes.push(`Provisioned throughput is billed per PTU for the provider (${[...providers].join(', ')}), not per model. The model only determines how many PTUs a deployment needs. Rows with priceType "Reservation" are PTU reservations, which are shared across providers.`);
    if (!exactModel.length && modelRows.length) notes.push(`No exact model match for "${model}". The provider was inferred from partial matches.`);

    return { query: { model, region, deployment, currencyCode, tokens, version }, results: sortRows(rows), related: [], notes, apiCalls: log };
  }

  const res = await modelQueryWithRelaxation(queryAll, { region, tokens, scope, tier, currencyCode, log });
  if (res.relaxed) notes.push(`No SKUs matched every word of "${model}". The search was relaxed to "${res.usedTokens.join(' ')}". Check the related matches below.`);

  const classified = res.items
    .map((i) => ({ item: i, cls: classify(i) }))
    .filter(({ cls }) => cls.tier !== 'provisioned')
    .filter(({ cls }) => matchesDeployment(cls, { scope, tier }));

  const exact = [];
  const related = [];
  for (const { item, cls } of classified) {
    let isExact = isExactModel(cls, item.productName, tokens);
    if (isExact && version && cls.version && cls.version !== version) isExact = false;
    (isExact ? exact : related).push(toRow(item, cls, isExact));
  }

  if (!exact.length && related.length) notes.push(`No SKU matched "${model}" exactly. Related model variants are listed below.`);
  if (!exact.length && !related.length) notes.push(`No SKUs found for "${model}" with this deployment type in ${region}. Try "Any deployment type" or a different region.`);
  if (tier === 'standard') notes.push('"Standard" excludes Batch, Priority Processing, Flex and Provisioned SKUs. The API has no "not" operator, so these are removed after the filtered API call returns.');
  if (log.some((l) => l.truncated)) notes.push('The result set was truncated at the page limit. Narrow the search.');

  return {
    query: { model, region, deployment, currencyCode, tokens, version },
    results: sortRows(exact),
    related: groupRelated(sortRows(related)),
    notes,
    apiCalls: log,
  };
}
