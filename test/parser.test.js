import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, isExactModel, modelLabel } from '../src/skuParser.js';
import { parseModelQuery, buildModelFilter, buildProvisionedFilter, esc } from '../src/filterBuilder.js';

const c = (skuName) => classify({ skuName });

test('classifies scope from inconsistent abbreviations', () => {
  assert.equal(c('gpt-4o-0806-Outp-glbl').scope, 'global');
  assert.equal(c('5.4 mini pp Inp Gl').scope, 'global');
  assert.equal(c('gpt 4o 0513 Input global').scope, 'global');
  assert.equal(c('gpt 4o mini 0718 Outp Data Zone').scope, 'datazone');
  assert.equal(c('gpt-4o-rt-txt-0603 cchd Inp DZn').scope, 'datazone');
  assert.equal(c('gpt4omini-aud1217 Inp DZone').scope, 'datazone');
  assert.equal(c('gpt-4o-0806-Inp-regnl').scope, 'regional');
  assert.equal(c('gpt-4o-rt-txt-1217 cchd Inp rgnl').scope, 'regional');
  assert.equal(c('Provisioned Managed Data Zone').scope, 'datazone');
});

test('classifies tier and meter kind', () => {
  assert.deepEqual([c('gpt 4o 1120 Batch Outp glbl').tier, c('gpt 4o 1120 Batch Outp glbl').meterKind], ['batch', 'output']);
  assert.deepEqual([c('5.4 mini pp cd Inp Dz').tier, c('5.4 mini pp cd Inp Dz').meterKind], ['priority', 'cached-input']);
  assert.equal(c('56sol ShCo Cd Wr 12hr Fl Gl').tier, 'flex');
  assert.equal(c('56sol ShCo Cd Wr 12hr Fl Gl').meterKind, 'cached-write');
  assert.equal(c('56luna ShCo CdWr12h Dz').meterKind, 'cached-write');
  assert.equal(c('5.6 luna LongCo Cd Inp Std Gl').tier, 'standard');
  assert.equal(c('5.6 luna LongCo Cd Inp Std Gl').context, 'long');
  assert.equal(c('Provisioned Managed Global').tier, 'provisioned');
  assert.equal(c('gpt-4o-0806-Inp-glbl').version, '0806');
});

test('model labels strip deployment/meter tokens but keep modality', () => {
  assert.equal(modelLabel('gpt 4o mini 0718 Outp Data Zone'), 'gpt-4o-mini');
  assert.equal(modelLabel('5.4 mini pp Inp Dz'), '5.4-mini');
  assert.equal(modelLabel('gpt-4o-aud-0603 Outp glbl'), 'gpt-4o-aud');
});

test('exact model matching', () => {
  const ex = (sku, product, q) => isExactModel(classify({ skuName: sku }), product, parseModelQuery(q).tokens);
  assert.ok(ex('gpt 4o 1120 Inp glbl', 'Azure OpenAI', 'gpt-4o'));
  assert.ok(!ex('gpt 4o mini 0718 Outp Data Zone', 'Azure OpenAI', 'gpt-4o'));
  assert.ok(!ex('gpt-4o-aud-0603 Outp glbl', 'Azure OpenAI', 'gpt-4o'), 'audio variant is not plain gpt-4o');
  assert.ok(ex('gpt4omini-aud1217 Inp DZone', 'Azure OpenAI', 'gpt-4o-mini-audio'));
  assert.ok(ex('5.4 mini pp Inp Dz', 'Azure OpenAI GPT5', 'gpt-5.4-mini'));
  assert.ok(ex('54 pro longco inp Flex Gl', 'Azure OpenAI GPT5', 'gpt-5.4-pro'));
  assert.ok(ex('V3 Inp glbl', 'Azure Deepseek Models', 'DeepSeek-V3'));
  assert.ok(!ex('V3.2 Inp glbl', 'Azure Deepseek Models', 'DeepSeek-V3'));
  assert.ok(ex('4.3 Cached Inp DZ L', 'Azure Grok Models', 'grok-4.3'));
});

test('parseModelQuery drops gpt and extracts date version', () => {
  assert.deepEqual(parseModelQuery('gpt-4o-2024-11-20'), { tokens: ['4o'], version: '1120' });
  assert.deepEqual(parseModelQuery('GPT-5.4-mini'), { tokens: ['5.4', 'mini'], version: null });
  assert.deepEqual(parseModelQuery('gpt4o'), { tokens: ['4o'], version: null });
});

test('filters are server-side OData, case-insensitive and escaped', () => {
  const f = buildModelFilter({ region: 'eastus', tokens: ['4o', 'mini'], scope: 'datazone', tier: 'batch' });
  assert.match(f, /^serviceName eq 'Foundry Models' and armRegionName eq 'eastus'/);
  assert.match(f, /contains\(tolower\(skuName\), '4o'\)/);
  assert.match(f, /contains\(tolower\(productName\), 'mini'\)/);
  assert.match(f, /\(contains\(tolower\(skuName\), 'dz'\) or contains\(tolower\(skuName\), 'data zone'\)\)/);
  assert.match(f, /contains\(tolower\(skuName\), 'batch'\)/);
  assert.doesNotMatch(f, /\bnot\b/);
  assert.equal(esc("o'brien"), "o''brien");
  assert.match(buildModelFilter({ region: 'eastus', tokens: ['5.4'] }), /'54'/);
  assert.match(buildProvisionedFilter({ region: 'westus', scope: 'global' }), /'provisioned'.*'gl'/);
});
