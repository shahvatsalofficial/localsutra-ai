// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import http from 'node:http';
import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {assert, readBounded, parseBounded, verifySeal} from '../core/util.mjs';

const PLACEHOLDER = 'replace-with-your-own-strong-random-24-plus-character-secret';
const LOOPBACK = '127.0.0.1';
const REPORT_MAX = 2_999_999;

export function assertUiToken(token) {
  assert(typeof token === 'string' && token.length >= 24 && token.length <= 256, 'A strong 24+ character token required');
  assert(token !== PLACEHOLDER && !/replace-with|changeme|placeholder|example-token/i.test(token), 'Placeholder token refused. Run serve --init-token to create one.');
  assert(new Set(token).size >= 8, 'Token entropy too low');
}

function mac(key, value) {
  return createHmac('sha256', key).update(String(value).slice(0, 512)).digest();
}

function esc(value) {
  return String(value).replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]));
}

function textField(value, max = 500) {
  if (typeof value === 'string') return value.length > max ? `${value.slice(0, max)}…` : value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return '';
}

export function renderDashboard(report) {
  const verdict = textField(report?.verdict, 200) || 'not present in this report';
  const schema = textField(report?.schema, 120) || 'not present';
  const recorded = textField(report?.recordedAt, 80);
  const seal = verifySeal(report) ? 'matches the report bytes' : 'missing or does not match';
  const rows = [];
  if (report && typeof report === 'object' && !Array.isArray(report)) {
    for (const [key, value] of Object.entries(report)) {
      if (key === 'evidence' || key === 'verdict') continue;
      const shown = textField(value);
      if (!shown) continue;
      rows.push(`<dt>${esc(key)}</dt><dd>${esc(shown)}</dd>`);
      if (rows.length >= 12) break;
    }
  }
  const recordedRow = recorded ? `<p>Recorded: ${esc(recorded)}</p>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>LocalSutra report</title><style>
:root{--bg:#f4f6fc;--ink:#0E1120;--card:#fff;--line:#d4daf0;--brand:#2B3A9E;--focus:#2B3A9E}
html[data-theme="dark"]{--bg:#0E1120;--ink:#e8ecff;--card:#161b2e;--line:#2B3A9E;--brand:#9DB0FF;--focus:#9DB0FF}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
main{max-width:40rem;margin:0 auto;padding:1.25rem}
.skip{position:absolute;left:.5rem;top:.5rem;transform:translateY(-150%);background:var(--card);color:var(--ink);padding:.4rem .7rem}
.skip:focus,.skip:focus-visible{transform:none}
:focus{outline:3px solid var(--focus);outline-offset:3px}
:focus-visible{outline:3px solid var(--focus);outline-offset:3px}
button{font:inherit;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:.45rem .75rem;margin:0 .5rem .5rem 0}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:1rem;margin:1rem 0}
dt{font-weight:700}dd{margin:0 0 .6rem}
</style></head><body>
<a class="skip" href="#main">Skip to report</a>
<main id="main" tabindex="-1">
<h1>Local report</h1>
<p>This page was built from one local JSON file. It does not load a remote file.</p>
<div class="card"><p>Verdict</p><p id="verdict">${esc(verdict)}</p><p>Schema: ${esc(schema)}</p><p>Seal: ${esc(seal)}</p>${recordedRow}</div>
<button type="button" id="theme" aria-pressed="false">Switch theme</button>
<button type="button" id="fields-toggle" aria-expanded="false" aria-controls="fields">Show report fields</button>
<dl id="fields" hidden>${rows.join('')}</dl>
</main>
<script>
(function () {
  var theme = document.getElementById('theme');
  var toggle = document.getElementById('fields-toggle');
  var panel = document.getElementById('fields');
  if (theme) theme.addEventListener('click', function () {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark');
    theme.setAttribute('aria-pressed', dark ? 'false' : 'true');
  });
  if (toggle && panel) toggle.addEventListener('click', function () {
    var open = panel.hasAttribute('hidden');
    if (open) panel.removeAttribute('hidden'); else panel.setAttribute('hidden', '');
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
})();
</script>
</body></html>`;
}

export async function startDashboard({reportFile, token, port = 0, host = LOOPBACK} = {}) {
  assertUiToken(token);
  assert(host === LOOPBACK, 'Refusing non-loopback bind');
  assert(Number.isInteger(port) && port >= 0 && port <= 65535, 'Invalid port');
  const text = await readBounded(reportFile, REPORT_MAX, 'Report must be a bounded regular file');
  let report;
  try { report = parseBounded(text); }
  catch (e) { throw new Error(e.message === 'Input is not valid JSON' ? 'Report is not valid JSON' : e.message); }
  assert(report && typeof report === 'object' && !Array.isArray(report), 'Report must be a JSON object');
  const key = randomBytes(32);
  const expected = mac(key, `Bearer ${token}`);
  const body = renderDashboard(report);
  let failures = 0;
  let lockedUntil = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'none'; font-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    const bound = server.address();
    const allowed = new Set([`${LOOPBACK}:${bound?.port}`, `[::1]:${bound?.port}`]);
    if (!allowed.has(req.headers.host)) { res.writeHead(421, {'content-type': 'text/plain; charset=utf-8'}); res.end('misdirected'); return; }
    if (Date.now() < lockedUntil) { res.writeHead(429, {'content-type': 'text/plain; charset=utf-8', 'retry-after': '30'}); res.end('too many failures'); return; }
    const got = mac(key, req.headers.authorization || '');
    if (!timingSafeEqual(got, expected)) {
      failures += 1;
      if (failures >= 8) lockedUntil = Date.now() + 30000;
      res.writeHead(401, {'content-type': 'text/plain; charset=utf-8'});
      res.end('unauthorized');
      return;
    }
    failures = 0;
    if (req.method !== 'GET') { res.writeHead(405, {allow: 'GET', 'content-type': 'text/plain; charset=utf-8'}); res.end('read only'); return; }
    if (req.url !== '/') { res.writeHead(404, {'content-type': 'text/plain; charset=utf-8'}); res.end('not found'); return; }
    res.writeHead(200, {'content-type': 'text/html; charset=utf-8'});
    res.end(body);
  });
  server.headersTimeout = 5000;
  server.requestTimeout = 5000;
  await new Promise((ok, reject) => {
    const onError = err => reject(err);
    server.once('error', onError);
    server.listen(port, LOOPBACK, () => {
      server.removeListener('error', onError);
      ok();
    });
  });
  return {server, address: server.address()};
}
