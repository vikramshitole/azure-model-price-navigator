// Downloads every Foundry Models retail price row, one JSON file per region, for the
// static GitHub Pages build (the browser can't call prices.azure.com because of CORS).
//
//   node scripts/dump-prices.mjs [outDir] [region ...]
//
// Output (default outDir: docs/data):
//   regions.json            { generatedAt, regions: [{ name, location, items, stale? }] }
//   regions/<region>.json   { region, location, currencyCode, items: [...] }
//
// Prices are USD only. Rows are sorted and trimmed so that a run with no price changes
// changes only the generatedAt line in regions.json (the region files stay byte-identical).

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { queryAll } from '../src/pricesClient.js';
import { baseClauses, buildRegionDiscoveryFilter } from '../src/filterBuilder.js';

const outDir = path.resolve(process.argv[2] ?? 'docs/data');
const onlyRegions = process.argv.slice(3);
const CONCURRENCY = 4;

// Fields used by searchCore / skuParser / the UI. Everything else is dropped to keep files small.
const FIELDS = [
  'skuId', 'meterId', 'productId', 'productName', 'skuName', 'meterName', 'armRegionName', 'location', 'type',
  'reservationTerm', 'retailPrice', 'unitPrice', 'unitOfMeasure', 'tierMinimumUnits', 'effectiveStartDate',
  'isPrimaryMeterRegion', 'savingsPlan',
];

const trim = (item) => {
  const o = {};
  for (const f of FIELDS) if (item[f] !== undefined && item[f] !== null) o[f] = item[f];
  return o;
};

const sortKey = (i) => [i.productName, i.skuName, i.skuId, i.meterId, i.type, i.reservationTerm ?? '', String(i.tierMinimumUnits).padStart(12, '0')].join('\u0000');

async function discoverRegions() {
  const res = await queryAll(buildRegionDiscoveryFilter());
  const map = new Map();
  for (const i of res.items) if (i.armRegionName) map.set(i.armRegionName, i.location);
  return [...map.entries()].map(([name, location]) => ({ name, location })).sort((a, b) => a.name.localeCompare(b.name));
}

async function dumpRegion(region) {
  const res = await queryAll(baseClauses(region.name).join(' and '));
  if (res.truncated) throw new Error(`result truncated after ${res.pages} pages (raise PRICE_MAX_PAGES)`);
  const items = res.items.map(trim).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const body = { region: region.name, location: region.location, currencyCode: 'USD', items };
  await writeFile(path.join(outDir, 'regions', `${region.name}.json`), JSON.stringify(body));
  return items.length;
}

async function main() {
  await mkdir(path.join(outDir, 'regions'), { recursive: true });
  const generatedAt = new Date().toISOString();
  const prev = await readFile(path.join(outDir, 'regions.json'), 'utf8').then(JSON.parse, () => null);
  const prevByName = new Map((prev?.regions ?? []).map((r) => [r.name, r]));

  let regions = await discoverRegions();
  if (onlyRegions.length) regions = regions.filter((r) => onlyRegions.includes(r.name));
  console.log(`Dumping ${regions.length} region(s) to ${outDir}`);

  const results = [];
  const queue = [...regions];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let r; (r = queue.shift()); ) {
        try {
          const n = await dumpRegion(r);
          results.push({ ...r, items: n });
          console.log(`  ${r.name.padEnd(22)} ${n} rows`);
        } catch (err) {
          // Keep the previous dump (if any) so one flaky region doesn't drop out of the site.
          const old = prevByName.get(r.name);
          results.push(old?.items ? { ...old, stale: true } : { ...r, error: err.message });
          console.log(`::warning::${r.name}: ${err.message} (${old?.items ? 'keeping previous dump' : 'no previous dump'})`);
        }
      }
    }),
  );

  const ok = results.filter((r) => !r.error && !r.stale);
  if (!ok.length) throw new Error('No region could be downloaded');

  // Remove dumps for regions that no longer offer Foundry Models (full runs only).
  if (!onlyRegions.length) {
    const keep = new Set(regions.map((r) => `${r.name}.json`));
    for (const f of await readdir(path.join(outDir, 'regions'))) {
      if (f.endsWith('.json') && !keep.has(f)) await rm(path.join(outDir, 'regions', f));
    }
  }

  // Partial runs keep the other regions from the existing index.
  if (onlyRegions.length) {
    for (const r of prev?.regions ?? []) if (!results.some((x) => x.name === r.name)) results.push(r);
  }

  const index = {
    generatedAt,
    currencyCode: 'USD',
    source: 'https://prices.azure.com/api/retail/prices',
    regions: results
      .filter((r) => !r.error)
      .map(({ name, location, items, stale }) => ({ name, location, items, ...(stale ? { stale: true } : {}) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
  await writeFile(path.join(outDir, 'regions.json'), JSON.stringify(index, null, 2) + '\n');
  console.log(`Done: ${ok.length}/${results.length} regions, ${ok.reduce((n, r) => n + r.items, 0)} rows.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
