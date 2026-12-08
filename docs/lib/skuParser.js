// Classifies Foundry Models retail price rows.
//
// Microsoft encodes deployment type, token direction, etc. inside `skuName` with
// inconsistent abbreviations, e.g.
//   "gpt-4o-0806-Outp-regnl", "gpt 4o mini 0718 Outp Data Zone",
//   "5.4 mini pp Inp Dz", "56sol ShCo Cd Wr 12hr Fl Gl", "gpt4omini-aud1217 Inp DZone"
// The API cannot express negation (`not` is rejected), so the server-side filter is a
// superset and this module performs the precise classification.

const SCOPE_TOKENS = {
  global: new Set(['gl', 'glbl', 'global', 'glb']),
  datazone: new Set(['dz', 'dzn', 'dzone', 'datazone']),
  regional: new Set(['regnl', 'rgnl', 'regional', 'reg']),
};

const TIER_TOKENS = {
  batch: new Set(['batch']),
  priority: new Set(['pp']),
  flex: new Set(['flex', 'fl']),
  provisioned: new Set(['provisioned']),
  standard: new Set(['std', 'standard']),
};

const METER_TOKENS = {
  cached: new Set(['cd', 'cached', 'cchd', 'cched', 'cache']),
  write: new Set(['wr', 'write']),
  input: new Set(['inp', 'input', 'inpt', 'in']),
  output: new Set(['opt', 'outp', 'output', 'outpt', 'out']),
};

const MODALITY_TOKENS = {
  audio: new Set(['aud', 'audio']),
  text: new Set(['txt', 'text']),
  image: new Set(['img', 'image']),
};

const CONTEXT_TOKENS = {
  long: new Set(['longco', 'loco']),
  short: new Set(['shortco', 'shco']),
};

// Tokens that carry no model identity (removed when computing the model label).
// Modality words (aud/txt/img) are kept in the label because they often identify a model
// variant (e.g. "gpt-4o-aud" = gpt-4o audio); compareKey() ignores them for matching.
const NOISE = new Set(['tokens', 'unit', 'units', 'data', 'zone', 'managed', '12hr', '12h', 'l', 'cdwr12h']);

const ALL_CLASSIFIER_TOKENS = new Set([
  ...Object.values(SCOPE_TOKENS).flatMap((s) => [...s]),
  ...Object.values(TIER_TOKENS).flatMap((s) => [...s]),
  ...Object.values(METER_TOKENS).flatMap((s) => [...s]),
  ...Object.values(CONTEXT_TOKENS).flatMap((s) => [...s]),
  ...NOISE,
]);

export function tokenize(s) {
  return String(s ?? '')
    .toLowerCase()
    .split(/[\s\-_/]+/)
    .filter(Boolean);
}

const hasAny = (tokens, set) => tokens.some((t) => set.has(t));

/** e.g. 0806, 1217, 2512 (MMDD/YYMM) or 05052026 (MMDDYYYY) */
const isVersionToken = (t) => /^\d{4}$/.test(t) || /^\d{8}$/.test(t);

export function classifyScope(tokens, skuNameLower) {
  if (skuNameLower.includes('data zone')) return 'datazone';
  for (const [scope, set] of Object.entries(SCOPE_TOKENS)) if (hasAny(tokens, set)) return scope;
  return 'unspecified';
}

export function classifyTier(tokens) {
  for (const tier of ['provisioned', 'batch', 'priority', 'flex']) if (hasAny(tokens, TIER_TOKENS[tier])) return tier;
  return 'standard';
}

export function classifyMeter(tokens, skuNameLower) {
  const cached = hasAny(tokens, METER_TOKENS.cached) || skuNameLower.includes('cdwr');
  const write = hasAny(tokens, METER_TOKENS.write) || skuNameLower.includes('cdwr');
  if (cached && write) return 'cached-write';
  if (cached) return 'cached-input';
  if (hasAny(tokens, METER_TOKENS.input)) return 'input';
  if (hasAny(tokens, METER_TOKENS.output)) return 'output';
  return 'other';
}

function classifyFrom(tokens, groups) {
  for (const [name, set] of Object.entries(groups)) if (hasAny(tokens, set)) return name;
  return null;
}

/**
 * Normalize a model name for comparison: lowercase, drop "gpt" prefix, drop separators and dots.
 * "gpt-5.4-mini" -> "54mini", "GPT 5.4 mini" -> "54mini", "gpt4omini" -> "4omini"
 */
export function normalizeModel(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/\bgpt/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Derive a human readable model label from a skuName by stripping classifier tokens.
 * Abbreviations glued to other words (e.g. "aud1217") are split first.
 */
export function modelLabel(skuName) {
  const raw = String(skuName ?? '')
    .replace(/(aud|txt|img)(\d{4})\b/gi, '$1 $2');
  const tokens = tokenize(raw);
  const kept = tokens.filter((t) => !ALL_CLASSIFIER_TOKENS.has(t) && !isVersionToken(t));
  return kept.join('-');
}

export function extractVersion(skuName) {
  const v = tokenize(String(skuName).replace(/(aud|txt|img)(\d{4})\b/gi, '$1 $2')).find(isVersionToken);
  return v ?? null;
}

const SYNONYMS = { realtime: 'rt', mn: 'mini', trscb: 'transcribe', preview: '', prvw: '' };
const AUDIOISH = new Set(['aud', 'audio', 'tts', 'transcribe', 'trscb', 'rt', 'realtime']);
const ALL_MODALITY = new Set(Object.values(MODALITY_TOKENS).flatMap((s) => [...s]));
// Generic words in productName that don't identify a model family.
const PRODUCT_STOPWORDS = new Set(['azure', 'models', 'model', 'openai', 'ai', 'foundry']);

/**
 * Comparison key for a list of model tokens: synonyms applied, modality words and "gpt" removed,
 * separators/dots removed. ["gpt","4o","mini"] -> "4omini"; ["5.4","mini"] -> "54mini"
 */
export function compareKey(tokens) {
  return tokens
    .map((t) => (t in SYNONYMS ? SYNONYMS[t] : t))
    .filter((t) => t && !ALL_MODALITY.has(t))
    .join('')
    .replace(/gpt/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/** Family words from productName, e.g. "Azure Deepseek Models" -> ["deepseek"]. Empty for Azure OpenAI products. */
export function productFamilyTokens(productName) {
  if (/^Azure OpenAI/i.test(productName ?? '')) return [];
  return tokenize(productName).filter((t) => !PRODUCT_STOPWORDS.has(t));
}

/**
 * Is a classified row an exact match for the user's model query tokens?
 * @param {{modelLabel: string|null, modality: string|null}} cls
 * @param {string} productName
 * @param {string[]} queryTokens tokens from parseModelQuery (already without "gpt")
 */
export function isExactModel(cls, productName, queryTokens) {
  if (!cls.modelLabel) return false;
  const q = compareKey(queryTokens);
  if (!q) return false;
  // An audio SKU is only "the" model if the user asked for an audio-ish model.
  if (cls.modality === 'audio' && !queryTokens.some((t) => AUDIOISH.has(t))) return false;
  const labelTokens = tokenize(cls.modelLabel);
  if (compareKey(labelTokens) === q) return true;
  const fam = productFamilyTokens(productName);
  if (fam.length && compareKey([...fam, ...labelTokens]) === q) return true;
  return false;
}

/** Provider key used to associate a model's product with its provisioned (PTU) SKUs. */
export function providerKey(productName) {
  if (/^Azure OpenAI/i.test(productName)) return 'Azure OpenAI';
  return productName;
}

/**
 * Classify a single API item.
 */
export function classify(item) {
  const sku = item.skuName ?? '';
  const lower = sku.toLowerCase();
  const tokens = tokenize(sku.replace(/(aud|txt|img)(\d{4})\b/gi, '$1 $2'));
  const tier = classifyTier(tokens);
  return {
    scope: classifyScope(tokens, lower),
    tier,
    meterKind: tier === 'provisioned' ? 'ptu' : classifyMeter(tokens, lower),
    modality: classifyFrom(tokens, MODALITY_TOKENS),
    context: classifyFrom(tokens, CONTEXT_TOKENS),
    version: extractVersion(sku),
    modelLabel: tier === 'provisioned' ? null : modelLabel(sku),
  };
}

export const SCOPES = ['global', 'datazone', 'regional'];
export const TIERS = ['standard', 'batch', 'priority', 'flex', 'provisioned'];
