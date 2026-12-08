# Azure Foundry Models – SKU Finder

Finds the exact `skuId` / `meterId` (plus price) for an AI model by **model name**, **region**
and **deployment type**, using the public, unauthenticated
[Azure Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices).

The `skuId` / `meterId` / `productId` values are the same identifiers used in the
[EA price sheet](https://learn.microsoft.com/en-us/azure/cost-management-billing/dataset-schema/price-sheet-ea)
(`SkuID`, `MeterId`, `ProductID`), so results can be joined to an EA export later.

## Run

```bash
npm install
npm start            # http://localhost:3000  (PORT env var to change)
npm test             # unit tests (parser, filter builder, pagination)
node scripts/try.mjs "gpt-4o|eastus|global:standard"   # quick CLI check
```

Requires Node 22+ (uses global `fetch`).

## How it works

1. **Filtering is done by the API.** Each search becomes one OData `$filter`:
   `serviceName eq 'Foundry Models' and armRegionName eq '<region>'`, plus
   `contains(tolower(skuName|productName), '<token>')` for each model-name token, plus OR-ed
   deployment-type aliases. `tolower()` makes matching case-insensitive, because filter values
   are case sensitive since `2023-01-01-preview`.
2. **Pagination.** The API returns at most 1000 items per page. The client follows
   `NextPageLink` until it is null (capped at `PRICE_MAX_PAGES`, default 25). It retries on
   429/5xx and caches complete results for `PRICE_CACHE_TTL_MS` (default 1 h).
3. **Exact classification happens on the backend.** Microsoft encodes the deployment type and
   meter inside `skuName` with inconsistent abbreviations (`glbl`/`Gl`/`global`,
   `DZone`/`DZn`/`Dz`/`Data Zone`, `regnl`/`rgnl`, `pp` = priority, `Fl`/`Flex`, `Batch`,
   `cd`/`cchd`/`cached`, `Inp`/`Outp`/`Opt` …). The API doesn't support `not`, `in` or
   regex, so the API filter returns a small superset. `src/skuParser.js` then sorts each row
   into scope, tier, meter kind, modality and version, and splits exact model matches from
   related variants.
4. **Provisioned (PTU).** PTU SKUs are per provider and scope, not per model. The app finds the
   model's provider, then returns that provider's `Provisioned Managed <scope>` SKU and the PTU
   reservation SKUs.
5. **Relaxed search.** If nothing matches every word of a long name (e.g.
   `Llama-4-Maverick-17B-128E-Instruct-FP8`), trailing words are dropped one at a time and the
   query is re-run against the API.

The UI's "API calls made" panel shows every `$filter` sent, with page counts and raw URLs.

## API

`GET /api/skus?model=gpt-4o&region=eastus&deployment=global:standard&currency=USD`

`deployment` = `<scope>:<tier>`. Scope is `any|global|datazone|regional`. Tier is
`any|standard|batch|priority|flex|provisioned`.

`GET /api/regions`, `GET /api/deployment-types`

## Static version (GitHub Pages)

Browsers can't call `prices.azure.com` directly (no CORS headers), so the static build uses
pre-downloaded JSON instead of the Node server. Everything for Pages lives in **`docs/`**:

```
docs/
  index.html, app.js, styles.css   UI (copied from public/, marked data-mode="static")
  staticApi.js                     data source that reads the dumps (from site/)
  lib/                             shared search modules (copied from src/)
  data/regions.json                region index + generatedAt timestamp
  data/regions/<region>.json       every Foundry Models price row for that region (USD)
```

The static site runs the same `src/searchCore.js` as the server. It also builds the same OData
`$filter` strings, but `src/odataEval.js` evaluates them locally against the region dump, so
results match the live API. Prices are USD only.

```bash
npm run build:site     # copy UI + shared modules into docs/
npm run dump           # download all regions into docs/data (≈45 regions, ~1 min)
node scripts/dump-prices.mjs docs/data eastus westus   # refresh only some regions
npm run serve:site     # preview docs/ at http://localhost:8080
```

`.github/workflows/pages.yml` runs weekly on Mondays (and on manual dispatch, and on pushes that change the
app). It runs the tests, rebuilds `docs/`, refreshes the dumps, commits them if any price
changed, and deploys `docs/` to Pages. One-time setup: **Settings → Pages → Source: GitHub
Actions**. If a region fails to download, its previous dump is kept and marked `stale`.
