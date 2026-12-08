const $ = (s) => document.querySelector(s);

const SUGGESTIONS = [
  'gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'gpt-4.1-nano', 'gpt-5', 'gpt-5-mini', 'gpt-5-nano', 'gpt-5-chat',
  'gpt-5.1', 'gpt-5.1-codex', 'gpt-5.2', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-5.4-pro', 'gpt-5.5',
  'o1', 'o3', 'o3-mini', 'o4-mini', 'gpt-oss-120b', 'gpt-4o-mini-tts', 'gpt-4o-transcribe', 'gpt-image-1',
  'DeepSeek-V3', 'DeepSeek-R1', 'grok-4', 'Llama-4-Maverick-17B', 'Phi-4', 'Mistral-Large', 'Cohere-command-a', 'Kimi-K2.5',
];

const SCOPE = { global: 'Global', datazone: 'Data Zone', regional: 'Regional', unspecified: '—' };
const TIER = { standard: 'Standard', batch: 'Batch', priority: 'Priority', flex: 'Flex', provisioned: 'Provisioned' };
const METER = {
  input: 'Input', output: 'Output', 'cached-input': 'Cached input', 'cached-write': 'Cache write', ptu: 'PTU', other: 'Other',
};

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function getJson(url) {
  const res = await fetch(url);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

// Static build (GitHub Pages): <html data-mode="static">. Data comes from JSON dumps in data/
// instead of the Node server, because the Retail Prices API doesn't allow browser (CORS) calls.
const STATIC = document.documentElement.dataset.mode === 'static';
const api = STATIC
  ? await import('./staticApi.js')
  : {
      deploymentTypes: () => getJson('/api/deployment-types'),
      regions: () => getJson('/api/regions'),
      search: (params) => getJson(`/api/skus?${params}`),
    };

async function initStatic() {
  // Dumps are USD only.
  $('#currency').innerHTML = '<option>USD</option>';
  $('#currency').disabled = true;
  $('#apicalls summary').textContent = 'Filters applied (same OData $filter as the live API, run on the JSON snapshot)';
  try {
    const idx = await api.index();
    $('#snapshot').innerHTML = `Price snapshot from <b>${esc(new Date(idx.generatedAt).toUTCString())}</b> (USD).`;
  } catch {
    /* region loading below reports the error */
  }
}

async function init() {
  $('#model-suggestions').innerHTML = SUGGESTIONS.map((m) => `<option value="${esc(m)}">`).join('');
  if (STATIC) await initStatic();

  const types = await api.deploymentTypes();
  $('#deployment').innerHTML = types.map((t) => `<option value="${esc(t.value)}">${esc(t.label)}</option>`).join('');

  try {
    const regions = await api.regions();
    $('#region').innerHTML = regions
      .map((r) => `<option value="${esc(r.name)}" ${r.name === 'eastus' ? 'selected' : ''}>${esc(r.name)} (${esc(r.location)})${r.stale ? ' – stale' : ''}</option>`)
      .join('');
  } catch (e) {
    $('#region').outerHTML = `<input id="region" name="region" value="eastus" required title="ARM region name" />`;
    setStatus(`Could not load regions (${e.message}). Type an ARM region name such as eastus.`, 'warn');
  }

  // Restore from URL so searches are shareable
  const p = new URLSearchParams(location.search);
  if (p.get('model')) $('#model').value = p.get('model');
  if (p.get('region')) $('#region').value = p.get('region');
  if (p.get('deployment')) $('#deployment').value = p.get('deployment');
  if (p.get('currency') && !STATIC) $('#currency').value = p.get('currency');
  if (p.get('model')) search();
}

function setStatus(msg, kind = '') {
  $('#status').className = kind;
  $('#status').innerHTML = msg;
}

function priceCell(r) {
  const term = r.reservationTerm ? ` <span class="muted">(${esc(r.reservationTerm)})</span>` : '';
  const sp = r.savingsPlan?.length
    ? `<div class="muted small">Savings plan: ${r.savingsPlan.map((s) => `${esc(s.term)} ${s.retailPrice}`).join(', ')}</div>`
    : '';
  return `${r.retailPrice} ${esc(r.currencyCode)} / ${esc(r.unitOfMeasure)}${term}${sp}`;
}

function table(rows) {
  return `<table>
    <thead><tr>
      <th>SKU ID</th><th>Meter ID</th><th>Deployment</th><th>Meter</th><th>Version</th>
      <th>SKU name</th><th>Product</th><th>Price type</th><th>Retail price</th>
    </tr></thead>
    <tbody>${rows
      .map(
        (r) => `<tr>
        <td class="mono nowrap">${esc(r.skuId)} <button class="copy" data-copy="${esc(r.skuId)}" title="Copy SKU ID">⧉</button></td>
        <td class="mono small">${esc(r.meterId)} <button class="copy" data-copy="${esc(r.meterId)}" title="Copy meter ID">⧉</button></td>
        <td class="nowrap">${esc(SCOPE[r.scope])} ${esc(TIER[r.tier])}</td>
        <td>${esc(METER[r.meterKind] ?? r.meterKind)}${r.modality ? ` <span class="tag">${esc(r.modality)}</span>` : ''}${
          r.context ? ` <span class="tag">${esc(r.context)} ctx</span>` : ''
        }</td>
        <td>${esc(r.version ?? '')}</td>
        <td>${esc(r.skuName)}</td>
        <td class="small">${esc(r.productName)}<div class="muted mono">${esc(r.productId)}</div></td>
        <td>${esc(r.priceType)}</td>
        <td class="nowrap">${priceCell(r)}</td>
      </tr>`,
      )
      .join('')}</tbody></table>`;
}

function toCsv(rows) {
  const cols = ['skuId', 'meterId', 'productId', 'productName', 'skuName', 'meterName', 'armRegionName', 'scope', 'tier', 'meterKind',
    'modality', 'context', 'version', 'priceType', 'reservationTerm', 'retailPrice', 'currencyCode', 'unitOfMeasure', 'effectiveStartDate'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return [cols.join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\r\n');
}

let lastRows = [];

function render(data) {
  $('#notes').innerHTML = data.notes.map((n) => `<p class="note">${esc(n)}</p>`).join('');

  lastRows = data.results;
  $('#results').innerHTML = data.results.length
    ? `<div class="bar"><h2>Exact matches <span class="count">${data.results.length}</span></h2>
         <span><button id="copy-all">Copy all SKU IDs</button> <button id="csv">Download CSV</button></span></div>
       ${table(data.results)}`
    : '';

  $('#related').innerHTML = data.related.length
    ? `<h2>Related variants <span class="count">${data.related.reduce((n, g) => n + g.rows.length, 0)}</span></h2>
       <p class="muted">These SKUs matched the API filter, but their model name or version differs from your search.</p>
       ${data.related
         .map(
           (g) => `<details><summary><b>${esc(g.modelLabel)}</b>${g.version ? ` <span class="tag">${esc(g.version)}</span>` : ''}
             <span class="muted">· ${esc(g.productName)} · ${g.rows.length} SKU${g.rows.length > 1 ? 's' : ''}</span></summary>${table(g.rows)}</details>`,
         )
         .join('')}`
    : '';

  $('#apicalls').hidden = false;
  $('#apicalls-body').innerHTML = data.apiCalls
    .map(
      (c) => `<div class="call"><b>${esc(c.purpose)}</b> · ${c.items} items${STATIC ? '' : ` · ${c.pages} page(s)`}${c.cached ? ' · cached' : ''}${
        c.truncated ? ' · <b>truncated</b>' : ''
      }<pre>$filter=${esc(c.filter)}</pre><a class="small" href="${esc(c.url)}" target="_blank" rel="noopener">open raw API URL</a></div>`,
    )
    .join('');
}

async function search(ev) {
  ev?.preventDefault();
  const params = new URLSearchParams({
    model: $('#model').value.trim(),
    region: $('#region').value.trim(),
    deployment: $('#deployment').value,
    currency: $('#currency').value,
  });
  if (!params.get('model') || !params.get('region')) return;
  history.replaceState(null, '', `?${params}`);

  $('#go').disabled = true;
  setStatus(
    STATIC
      ? '<span class="spinner"></span> Loading the price snapshot for this region…'
      : '<span class="spinner"></span> Querying the Azure Retail Prices API and following all result pages…',
  );
  $('#notes').innerHTML = $('#results').innerHTML = $('#related').innerHTML = '';
  try {
    const t0 = performance.now();
    const data = await api.search(params);
    render(data);
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    const pages = data.apiCalls.reduce((n, c) => n + c.pages, 0);
    setStatus(
      STATIC
        ? `${data.results.length} exact SKU(s) found in ${secs}s (${data.apiCalls.length} filter(s) on the snapshot).`
        : `${data.results.length} exact SKU(s) found in ${secs}s (${data.apiCalls.length} API call(s), ${pages} page(s)).`,
      'ok',
    );
  } catch (e) {
    setStatus(`Error: ${esc(e.message)}`, 'err');
  } finally {
    $('#go').disabled = false;
  }
}

document.addEventListener('click', async (e) => {
  const t = e.target;
  if (t.matches('button.copy')) {
    await navigator.clipboard.writeText(t.dataset.copy);
    t.textContent = '✓';
    setTimeout(() => (t.textContent = '⧉'), 1000);
  } else if (t.id === 'copy-all') {
    await navigator.clipboard.writeText([...new Set(lastRows.map((r) => r.skuId))].join('\n'));
    t.textContent = 'Copied!';
    setTimeout(() => (t.textContent = 'Copy all SKU IDs'), 1200);
  } else if (t.id === 'csv') {
    const blob = new Blob([toCsv(lastRows)], { type: 'text/csv' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `skus-${$('#model').value}-${$('#region').value}.csv` });
    a.click();
    URL.revokeObjectURL(a.href);
  }
});

$('#search').addEventListener('submit', search);
init();
