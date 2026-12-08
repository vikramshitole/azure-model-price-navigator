// Builds OData $filter expressions for the Azure Retail Prices API.
//
// Verified operator support (2023-01-01-preview): eq, and, or, contains, startswith,
// endswith, tolower. NOT supported: not, in, matchesPattern.
// Filter values are case sensitive, so text matching uses contains(tolower(field), 'lowercase').

export const SERVICE_NAME = 'Foundry Models';

/** Escape a value for an OData string literal (single quotes are doubled). */
export const esc = (v) => String(v).replace(/'/g, "''");

const contains = (field, value) => `contains(tolower(${field}), '${esc(String(value).toLowerCase())}')`;
const anyOf = (clauses) => (clauses.length === 1 ? clauses[0] : `(${clauses.join(' or ')})`);

/**
 * Turn a user supplied model name into search tokens.
 *  "gpt-4o-mini"            -> tokens ["4o","mini"]
 *  "gpt-4o-2024-11-20"      -> tokens ["4o"], version "1120"
 *  "DeepSeek-V3"            -> tokens ["deepseek","v3"]
 * The "gpt" token is dropped because Microsoft frequently omits it (e.g. "5.4 mini pp Inp Dz").
 */
export function parseModelQuery(model) {
  let s = String(model ?? '').trim().toLowerCase();
  let version = null;
  const date = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (date) {
    version = date[2] + date[3]; // MMDD as used in skuNames, e.g. 1120
    s = s.replace(date[0], ' ');
  }
  // Only keep characters that occur in model names; the API rejects quotes even when escaped.
  s = s.replace(/[^a-z0-9.\s\-_/]/g, ' ');
  let tokens = s
    .split(/[\s\-_/]+/)
    .map((t) => t.replace(/^gpt(?=[a-z0-9.])/, ''))
    .filter((t) => t && t !== 'gpt');
  if (tokens.length === 0 && s.includes('gpt')) tokens = ['gpt'];
  return { tokens, version };
}

/** Clause matching one model token in skuName or productName (some providers put the model family only in productName). */
export function modelTokenClause(token) {
  const alts = [contains('skuName', token), contains('productName', token)];
  // "5.4" is sometimes written "54" (e.g. "54 pro longco inp Flex Gl")
  if (/^\d+\.\d+$/.test(token)) alts.push(contains('skuName', token.replace('.', '')));
  return anyOf(alts);
}

// Superset clauses for deployment scope / tier (exact classification is done in skuParser).
const SCOPE_CLAUSES = {
  global: [contains('skuName', 'gl')],
  datazone: [contains('skuName', 'dz'), contains('skuName', 'data zone')],
  regional: [contains('skuName', 'reg'), contains('skuName', 'rgnl')],
};
const TIER_CLAUSES = {
  batch: [contains('skuName', 'batch')],
  priority: [contains('skuName', 'pp')],
  flex: [contains('skuName', 'fl')],
  provisioned: [contains('skuName', 'provisioned')],
  standard: null, // cannot be expressed without `not`; refined after fetch
};

export function baseClauses(region) {
  return [`serviceName eq '${esc(SERVICE_NAME)}'`, `armRegionName eq '${esc(region)}'`];
}

/**
 * Filter for model token search in a region, optionally narrowed by deployment scope/tier.
 * @param {{region: string, tokens: string[], scope?: string, tier?: string}} p
 */
export function buildModelFilter({ region, tokens, scope, tier }) {
  const clauses = baseClauses(region);
  for (const t of tokens) clauses.push(modelTokenClause(t));
  if (scope && SCOPE_CLAUSES[scope]) clauses.push(anyOf(SCOPE_CLAUSES[scope]));
  if (tier && TIER_CLAUSES[tier]) clauses.push(anyOf(TIER_CLAUSES[tier]));
  return clauses.join(' and ');
}

/** Filter for provisioned throughput (PTU) SKUs in a region, optionally for one scope. */
export function buildProvisionedFilter({ region, scope }) {
  const clauses = baseClauses(region);
  clauses.push(anyOf(TIER_CLAUSES.provisioned));
  if (scope && SCOPE_CLAUSES[scope]) clauses.push(anyOf(SCOPE_CLAUSES[scope]));
  return clauses.join(' and ');
}

/** Small filter used to discover which regions offer Foundry Models. */
export function buildRegionDiscoveryFilter() {
  return (
    `serviceName eq '${esc(SERVICE_NAME)}' and ` +
    `(skuName eq 'Provisioned Managed Global' or skuName eq 'Provisioned Managed Data Zone' or skuName eq 'Provisioned Managed Regional')`
  );
}
