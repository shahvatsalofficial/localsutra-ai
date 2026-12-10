// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Renders the offline what-if calculator as ONE self-contained HTML string (inline CSS, inline module script).
// The lead wires it into documents/build.mjs (write to documents/html/whatif.html). The page links nothing
// external except the project's own pages, makes no network calls, and stores nothing.
import fs from 'node:fs';
import path from 'node:path';

const HERE = import.meta.dirname;
const CALC = path.resolve(HERE, '../../packages/core/whatif-calc.mjs');
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
// Keep JSON safe inside <script>: no closing tag, no HTML comment opener, no U+2028/9.
const safeJson = v => JSON.stringify(v).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');

// Same design tokens as documents/site/site.css (light default, dark through prefers-color-scheme).
const CSS = `
:root{color-scheme:light dark;--bg:#F7F8FC;--soft:#EDEFF9;--surface:#fff;--text:#14161F;--muted:#3E4468;--border:#DDE1F0;--border-strong:#C4D2FF;--brand:#2B3A9E;--brand-2:#4F55D6;--brand-soft:#EDEFF9;--on-brand:#fff;--ok:#0b7a43;--ok-bg:#e2f6eb;--warn:#8a5a00;--warn-bg:#fff1d2;--bad:#b4231a;--bad-bg:#fde6e3;--code:#EDEFF9;--shadow:0 1px 2px rgba(20,22,31,.05),0 10px 30px rgba(20,22,31,.07)}
@media (prefers-color-scheme:dark){:root{--bg:#0E1120;--soft:#12162c;--surface:#171B33;--text:#EDEFF9;--muted:#C4D2FF;--border:#2A3060;--border-strong:#3A4278;--brand:#9DB0FF;--brand-2:#C4D2FF;--brand-soft:#171B33;--on-brand:#0E1120;--ok:#4cd18a;--ok-bg:#0f2b1e;--warn:#f2c14e;--warn-bg:#2d2410;--bad:#ff8a80;--bad-bg:#341816;--code:#12162c;--shadow:0 1px 2px rgba(0,0,0,.3),0 10px 30px rgba(0,0,0,.35)}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--brand)}
:focus-visible{outline:3px solid var(--brand);outline-offset:2px;border-radius:6px}
.skip{position:absolute;left:-999px;top:8px;background:var(--surface);padding:8px 14px;border-radius:8px;border:1px solid var(--border)}.skip:focus{left:8px}
header.bar{border-bottom:1px solid var(--border);background:var(--surface)}
.bar-in{max-width:1100px;margin:0 auto;padding:12px 16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.brand{font-weight:800;text-decoration:none;color:var(--text)}.brand b{color:var(--brand)}
.bar-in nav{display:flex;gap:4px;flex-wrap:wrap;margin-left:auto}.bar-in nav a{padding:6px 10px;border-radius:8px;text-decoration:none;color:var(--muted);font-weight:600;font-size:.94rem}.bar-in nav a:hover,.bar-in nav a[aria-current=page]{background:var(--soft);color:var(--text)}
main{max-width:1100px;margin:0 auto;padding:20px 16px 56px}
h1{font-size:clamp(1.6rem,5vw,2.4rem);line-height:1.15;letter-spacing:-.02em;margin:8px 0 10px}
h2{font-size:1.2rem;margin:0 0 12px}
.lede{color:var(--muted);margin:0 0 20px;max-width:70ch}
.grid{display:grid;gap:16px;grid-template-columns:1fr}
.card{background:var(--surface);border:1px solid var(--border);border-radius:16px;padding:16px;box-shadow:var(--shadow);min-width:0}
fieldset{border:0;margin:0 0 14px;padding:0}legend{font-weight:700;margin-bottom:6px;padding:0}
.field{display:flex;flex-direction:column;gap:4px;margin-bottom:12px}.field label{font-weight:600;font-size:.94rem}.hint{color:var(--muted);font-size:.84rem}
input,select,button{font:inherit;color:var(--text)}
input,select{min-height:44px;padding:8px 12px;border:1px solid var(--border-strong);border-radius:10px;background:var(--bg);width:100%}
button{min-height:44px;padding:8px 16px;border-radius:10px;border:1px solid var(--brand);background:var(--brand);color:var(--on-brand);font-weight:700;cursor:pointer}
button.alt{background:var(--surface);color:var(--brand)}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.tw{overflow-x:auto;border:1px solid var(--border);border-radius:12px}
table{border-collapse:collapse;width:100%;font-size:.92rem;min-width:420px}th,td{padding:10px 12px;text-align:left;border-bottom:1px solid var(--border);vertical-align:top}th{background:var(--soft);font-size:.74rem;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}tr:last-child td{border-bottom:0}
.tag{display:inline-block;padding:2px 10px;border-radius:999px;font-weight:700;font-size:.8rem;border:1px solid var(--border-strong);background:var(--soft)}
.tag.ok{background:var(--ok-bg);border-color:var(--ok);color:var(--ok)}.tag.warn{background:var(--warn-bg);border-color:var(--warn);color:var(--warn)}.tag.bad{background:var(--bad-bg);border-color:var(--bad);color:var(--bad)}
.note{background:var(--brand-soft);border:1px solid var(--border-strong);border-radius:12px;padding:12px 14px;margin:12px 0;font-size:.92rem}
code{background:var(--code);border:1px solid var(--border);border-radius:6px;padding:1px 6px;font-size:.88em;overflow-wrap:anywhere}
ol.opts{padding-left:22px;margin:8px 0}ol.opts li{margin:6px 0}
.err{color:var(--bad);font-weight:600;min-height:1.4em}
footer{max-width:1100px;margin:0 auto;padding:0 16px 40px;color:var(--muted);font-size:.86rem}
@media (min-width:900px){.grid{grid-template-columns:minmax(300px,380px) minmax(0,1fr);align-items:start}.card{padding:22px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
`;

const PAGE_JS = `
const $ = id => document.getElementById(id);
const GPUS = JSON.parse($('gpu-data').textContent);
const fields = ['ram', 'vram', 'modelParams', 'modelBits', 'quant', 'context'];
const QUANTS = Object.keys(QUANT_BITS);
const fmt = (v, d = 1) => (v == null || !Number.isFinite(v) ? 'unknown' : v.toFixed(d));
const mk = (tag, text, cls) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };
const catTag = c => { const k = c === 'fits_comfortably' ? 'ok' : c === 'tight' ? 'warn' : c === 'does_not_fit' ? 'bad' : ''; return mk('span', String(c).replaceAll('_', ' '), 'tag ' + k); };

function readState() {
  const s = {ram: Number($('ram').value), vram: Number($('vram').value), modelParams: Number($('modelParams').value), modelBits: Number($('modelBits').value), quant: $('quant').value, context: Number($('context').value)};
  return s;
}
function writeState(s) {
  $('ram').value = s.ram ?? 16; $('vram').value = s.vram ?? 0; $('modelParams').value = s.modelParams ?? 7;
  $('modelBits').value = String(s.modelBits ?? QUANT_BITS.q8_0); $('quant').value = s.quant ?? 'q4_k_m'; $('context').value = s.context ?? 8192;
}
const hw = (ramGB, vramGB, bw) => ({profile: {os: 'user-supplied', architecture: 'user-supplied', ramBytes: ramGB * 1e9, freeRamBytes: ramGB * 1e9, gpu: vramGB > 0 ? {status: 'detected', vramBytes: vramGB * 1e9, freeVramBytes: vramGB * 1e9, ...(bw ? {bandwidthGBs: bw} : {})} : {status: 'none'}}});

function render() {
  const err = $('err'); err.textContent = '';
  const s = readState();
  let enc;
  try { enc = encodeShare(s); } catch (e) { err.textContent = 'Check the inputs: ' + e.message; return; }
  history.replaceState(null, '', '#' + enc);
  $('share').value = location.href.split('#')[0] + '#' + enc;
  const model = {id: 'your model', parametersB: s.modelParams, bitsPerWeight: s.modelBits, contextTokens: s.context};
  const gpuSel = GPUS.find(g => g.id === $('gpu').value);
  const addRam = Number($('addram').value);
  const change = {quant: s.quant, ...(addRam ? {ramAddGB: addRam} : {}), ...(gpuSel ? {vramGB: gpuSel.vramGB, gpuBandwidthGBs: gpuSel.bandwidthGBs, gpuId: gpuSel.id} : {})};
  const before = hw(s.ram, s.vram);
  const r = whatIf(model, before, change);
  const bE = r.before.fit.estimate, aE = r.after.fit.estimate, bU = r.before.fit.hardware.usableRamGB, aU = r.after.fit.hardware.usableRamGB;
  const body = $('result'); body.replaceChildren();
  const rows = [
    ['Quantisation (bits per weight)', fmt(r.before.model.bitsPerWeight, 2), fmt(r.after.model.bitsPerWeight, 2)],
    ['Weights', fmt(bE.weightsGB) + ' GB', fmt(aE.weightsGB) + ' GB'],
    ['Memory need, best to worst', fmt(bE.rangeGB.best) + ' to ' + fmt(bE.rangeGB.worst) + ' GB', fmt(aE.rangeGB.best) + ' to ' + fmt(aE.rangeGB.worst) + ' GB'],
    ['Usable RAM (after a 0.5 GB reserve)', fmt(bU) + ' GB', fmt(aU) + ' GB'],
    ['Weights-only indication (KV unknown)', catTag(indicativeCategory(bE, bU)), catTag(indicativeCategory(aE, aU))],
    ['Fit verdict', catTag(bE.fitCategory), catTag(aE.fitCategory)],
    ['Decode speed (estimated)', speedText(r.before.speed), speedText(r.after.speed)]
  ];
  const tbl = mk('table'); const cap = mk('caption', 'Before and after, all values estimated'); cap.className = 'sr'; cap.style.cssText = 'position:absolute;left:-999px';
  tbl.append(cap);
  const hd = mk('tr'); for (const h of ['', 'Now', 'With your change']) { const th = mk('th', h); th.scope = 'col'; hd.append(th); }
  const thead = mk('thead'); thead.append(hd); tbl.append(thead);
  const tb = mk('tbody');
  for (const row of rows) { const tr = mk('tr'); const th = mk('th', row[0]); th.scope = 'row'; tr.append(th); for (const c of row.slice(1)) { const td = mk('td'); if (typeof c === 'string') td.textContent = c; else td.append(c); tr.append(td); } tb.append(tr); }
  tbl.append(tb);
  const wrap = mk('div', null, 'tw'); wrap.append(tbl); body.append(wrap);

  const ch = cheapestChange(model, before, {gpus: GPUS, indicative: true});
  const box = $('cheapest'); box.replaceChildren();
  if (ch.status === 'already_fits') box.append(mk('p', 'On the weights-only indication this model already fits comfortably. No change needed.'));
  else if (ch.status === 'none_found') box.append(mk('p', 'No listed change (smaller quantisation, extra RAM up to 64 GB, or a GPU from the table) reaches comfortable fit on this indication.'));
  else if (ch.status === 'found') {
    box.append(mk('p', 'Smallest change first (' + ch.label.replaceAll('_', ' ') + '). Free changes come before RAM, RAM before a GPU. The order is by size of change; no prices are used.'));
    const ol = mk('ol', null, 'opts');
    for (const o of ch.options.slice(0, 6)) ol.append(mk('li', describe(o) + '. ' + o.note + '.'));
    box.append(ol);
  } else box.append(mk('p', ch.reason));
  $('formula').textContent = SPEED_FORMULA;
}
function speedText(sp) {
  if (sp.status !== 'estimated') return 'unknown';
  const d = sp.decodeTokensPerSecond;
  return fmt(d.low, 0) + ' to ' + fmt(d.high, 0) + ' tok/s (estimated; ' + fmt(sp.bandwidthGBs, 0) + ' GB/s peak)';
}
function describe(o) {
  const c = o.change;
  if (o.kind === 'quant') return 'Use ' + c.quant + ' (' + o.bitsPerWeight + ' bits per weight)';
  if (o.kind === 'context') return 'Shorten context to ' + c.context + ' tokens';
  if (o.kind === 'ram') return 'Add ' + c.ramAddGB + ' GB RAM';
  return 'Use ' + o.gpu + ' (' + c.vramGB + ' GB VRAM, fully offloaded)';
}

// populate controls
for (const q of QUANTS) { const o = mk('option', q + ' (' + QUANT_BITS[q] + ' bits)'); o.value = q; $('quant').append(o); const b = mk('option', q + ' (' + QUANT_BITS[q] + ' bits)'); b.value = String(QUANT_BITS[q]); $('modelBits').append(b); }
for (const g of GPUS) { const o = mk('option', g.name + ', ' + g.vramGB + ' GB, ' + g.bandwidthGBs + ' GB/s'); o.value = g.id; $('gpu').append(o); }
let start = {};
try { if (location.hash.length > 1) start = decodeShare(location.hash); } catch (e) { $('err').textContent = 'The shared link was not valid, so defaults are shown.'; }
writeState(start);
for (const id of [...fields, 'gpu', 'addram']) { $(id).addEventListener('input', render); $(id).addEventListener('change', render); }
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('share').value); $('copied').textContent = 'Link copied.'; }
  catch (e) { $('share').select(); $('copied').textContent = 'Press Ctrl+C to copy the selected link.'; }
});
render();
`;

export function renderWhatIfPage({gpuTable, version} = {}) {
  if (!gpuTable || !Array.isArray(gpuTable.entries)) throw new Error('gpuTable with entries required');
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) throw new Error('version must look like 1.2.3');
  const gpus = gpuTable.entries.filter(e => e && e.vramGB != null && Number.isFinite(e.bandwidthGBs)).map(e => ({id: String(e.id), name: String(e.name), vramGB: e.vramGB, bandwidthGBs: e.bandwidthGBs}));
  const calc = fs.readFileSync(CALC, 'utf8').replaceAll('</script', '<\\/script');
  const desc = 'Offline what-if calculator: what changes if you add RAM, a GPU or use a smaller quantisation. Estimates only, no prices, no network.';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>What-if calculator | LocalSutra AI</title><meta name="description" content="${esc(desc)}"><meta name="color-scheme" content="light dark"><meta name="author" content="Vatsal Shah"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>${CSS}</style></head><body>
<a class="skip" href="#main">Skip to content</a>
<header class="bar"><div class="bar-in"><a class="brand" href="index.html">Local<b>Sutra</b> AI</a><nav aria-label="Primary"><a href="index.html">Home</a><a href="05-user-guide.html">Docs</a><a href="whatif.html" aria-current="page">What-if</a></nav></div></header>
<main id="main"><h1>What if I add RAM, a GPU or a smaller quantisation?</h1>
<p class="lede">Runs entirely in your browser from the same memory formulas as the <code>fit</code> command. Nothing is sent anywhere and nothing is stored. Every number is an estimate. Unknown stays unknown.</p>
<noscript><p class="note">This calculator needs JavaScript. The command <code>localsutra whatif</code> gives the same answer offline.</p></noscript>
<div class="grid">
<section class="card" aria-labelledby="in-h"><h2 id="in-h">Your machine and model</h2>
<fieldset><legend>Today</legend>
<div class="field"><label for="ram">Free RAM (GB)</label><input id="ram" type="number" inputmode="decimal" min="0" max="16384" step="0.5" value="16" aria-describedby="ram-h"><span class="hint" id="ram-h">Memory free for the model, not installed total.</span></div>
<div class="field"><label for="vram">GPU memory today (GB, 0 = none)</label><input id="vram" type="number" inputmode="decimal" min="0" max="2048" step="1" value="0"></div>
<div class="field"><label for="modelParams">Model size (billions of parameters)</label><input id="modelParams" type="number" inputmode="decimal" min="0.001" max="1000" step="0.1" value="7"></div>
<div class="field"><label for="modelBits">Model quantisation today</label><select id="modelBits"></select></div></fieldset>
<fieldset><legend>Try</legend>
<div class="field"><label for="quant">Quantisation</label><select id="quant"></select></div>
<div class="field"><label for="context">Context (tokens)</label><input id="context" type="number" inputmode="numeric" min="128" max="262144" step="128" value="8192" aria-describedby="ctx-h"><span class="hint" id="ctx-h">No effect on the verdict until the KV cache size is known.</span></div>
<div class="field"><label for="addram">Add RAM</label><select id="addram"><option value="0">No change</option><option value="8">8 GB</option><option value="16">16 GB</option><option value="32">32 GB</option><option value="64">64 GB</option></select></div>
<div class="field"><label for="gpu">GPU from the table</label><select id="gpu"><option value="">No change</option></select><span class="hint">Memory size and bandwidth only. No prices. Not saved in the link.</span></div></fieldset>
<p class="err" id="err" role="alert"></p>
<div class="field"><label for="share">Shareable link</label><input id="share" type="text" readonly aria-describedby="share-h"><span class="hint" id="share-h">Holds only RAM, GPU memory, quantisation, context and model size. No personal data.</span></div>
<div class="row"><button type="button" id="copy" class="alt">Copy link</button><span id="copied" role="status" class="hint"></span></div>
</section>
<section class="card" aria-labelledby="out-h" aria-live="polite"><h2 id="out-h">Before and after</h2><div id="result"></div>
<div class="note">This page has no KV cache size, so the verdict stays <b>unknown</b>. The weights-only line is an indication, not a fit. Add a model descriptor with the command line for a real verdict.</div>
<h2>Cheapest change</h2><div id="cheapest"></div>
<p class="hint">Speed formula: <code id="formula"></code>. Shown only when the model fits fully in GPU memory and a table bandwidth is known.</p>
</section></div></main>
<footer><p>LocalSutra AI v${esc(version)} &middot; Apache-2.0 &middot; Created by Vatsal Shah. Estimates are not guarantees. Added RAM and GPUs are assumed fully free. GPU figures are vendor peaks written from documentation, not measurements.</p></footer>
<script type="application/json" id="gpu-data">${safeJson(gpus)}</script>
<script type="module">
${calc}
${PAGE_JS}
</script></body></html>
`;
}
