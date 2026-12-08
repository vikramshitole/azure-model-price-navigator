import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queryAll, clearCache, buildUrl } from '../src/pricesClient.js';

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('follows NextPageLink until null', async () => {
  clearCache();
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (calls.length === 1) return json({ Items: [{ skuId: 'a' }, { skuId: 'b' }], NextPageLink: 'https://prices.azure.com/p2' });
    if (calls.length === 2) return json({ Items: [{ skuId: 'c' }], NextPageLink: 'https://prices.azure.com/p3' });
    return json({ Items: [{ skuId: 'd' }], NextPageLink: null });
  };
  const res = await queryAll("serviceName eq 'Foundry Models'", { fetchImpl });
  assert.equal(res.pages, 3);
  assert.deepEqual(res.items.map((i) => i.skuId), ['a', 'b', 'c', 'd']);
  assert.equal(res.truncated, false);
  assert.equal(calls[1], 'https://prices.azure.com/p2');
});

test('retries on 429 then succeeds', async () => {
  clearCache();
  let n = 0;
  const fetchImpl = async () => (++n === 1 ? json({}, 429, { 'retry-after': '0' }) : json({ Items: [{ skuId: 'x' }], NextPageLink: null }));
  const res = await queryAll("armRegionName eq 'retrytest'", { fetchImpl });
  assert.equal(n, 2);
  assert.equal(res.items.length, 1);
});

test('caches complete results', async () => {
  clearCache();
  let n = 0;
  const fetchImpl = async () => (n++, json({ Items: [{ skuId: 'x' }], NextPageLink: null }));
  await queryAll("armRegionName eq 'cachetest'", { fetchImpl });
  const second = await queryAll("armRegionName eq 'cachetest'", { fetchImpl });
  assert.equal(n, 1);
  assert.equal(second.cached, true);
});

test('URL carries api-version, encoded $filter and currency', () => {
  const u = new URL(buildUrl("armRegionName eq 'eastus'", { currencyCode: 'EUR' }));
  assert.equal(u.searchParams.get('api-version'), '2023-01-01-preview');
  assert.equal(u.searchParams.get('$filter'), "armRegionName eq 'eastus'");
  assert.equal(u.searchParams.get('currencyCode'), "'EUR'");
});
