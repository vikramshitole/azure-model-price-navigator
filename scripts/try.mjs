import { searchSkus } from '../src/search.js';
const cases = process.argv.slice(2).map(s => s.split('|'));
for (const [model, region, deployment] of cases) {
  const r = await searchSkus({ model, region, deployment });
  console.log(`\n### ${model} | ${region} | ${deployment}  -> exact=${r.results.length} relatedGroups=${r.related.length} calls=${r.apiCalls.map(c=>c.items+'/'+c.pages+'p').join(',')}`);
  for (const x of r.results.slice(0, 14)) console.log('  ', x.skuId.padEnd(18), x.scope.padEnd(10), x.tier.padEnd(11), x.meterKind.padEnd(13), String(x.modality).padEnd(6), String(x.version).padEnd(8), x.retailPrice, x.unitOfMeasure, '|', x.skuName);
  if (r.results.length > 14) console.log('   ...', r.results.length - 14, 'more');
  console.log('   related:', r.related.slice(0, 12).map(g => `${g.modelLabel}(${g.rows.length})`).join(', '));
  r.notes.forEach(n => console.log('   note:', n));
}
