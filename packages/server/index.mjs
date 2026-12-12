// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import http from 'node:http';
import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {chmod, writeFile} from 'node:fs/promises';
import {assert, verifySeal, readBounded} from '../core/util.mjs';

const PLACEHOLDER = 'replace-with-your-own-strong-random-24-plus-character-secret';

export function assertServerToken(token) {
  assert(typeof token === 'string' && token.length >= 24 && token.length <= 256, 'A strong 24+ character token required');
  assert(token !== PLACEHOLDER && !/replace-with|changeme|placeholder|example-token/i.test(token), 'Placeholder token refused. Run serve --init-token to create one.');
  assert(new Set(token).size >= 8, 'Token entropy too low');
}

export async function writeTokenFile(file) {
  const token = randomBytes(32).toString('hex');
  await writeFile(file, `${token}\n`, {flag: 'wx', mode: 0o600});
  try { await chmod(file, 0o600); } catch { /* Windows does not honour POSIX modes. The file is still untracked local state. */ }
  return file;
}

function mac(key, value) {
  return createHmac('sha256', key).update(String(value).slice(0, 512)).digest();
}

// Read-only report API. Binds 127.0.0.1 only, requires a bearer token, serves one sealed report.
export async function startServer({reportFile, token, port = 0} = {}) {
  assertServerToken(token);
  assert(Number.isInteger(port) && port >= 0 && port <= 65535, 'Invalid port');
  const text = await readBounded(reportFile, 2_999_999, 'Report must be a bounded regular file');
  let report;
  try { report = JSON.parse(text); } catch { throw new Error('Report is not valid JSON'); }
  assert(typeof report?.schema === 'string' && report.schema.startsWith('localsutra.') && verifySeal(report), 'Not a valid sealed LocalSutra report');
  const key = randomBytes(32);
  const expected = mac(key, `Bearer ${token}`);
  const body = JSON.stringify(report);
  let failures = 0;
  let lockedUntil = 0;
  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    const bound = server.address();
    const allowed = new Set([`127.0.0.1:${bound?.port}`, `[::1]:${bound?.port}`]);
    if (!allowed.has(req.headers.host)) { res.writeHead(421, {'content-type': 'application/json'}); res.end('{"error":"misdirected"}'); return; }
    if (Date.now() < lockedUntil) { res.writeHead(429, {'content-type': 'application/json', 'retry-after': '30'}); res.end('{"error":"too many failures"}'); return; }
    const got = mac(key, req.headers.authorization || '');
    if (!timingSafeEqual(got, expected)) {
      failures += 1;
      if (failures >= 8) lockedUntil = Date.now() + 30000;
      res.writeHead(401, {'content-type': 'application/json'});
      res.end('{"error":"unauthorized"}');
      return;
    }
    failures = 0;
    if (req.method !== 'GET') { res.writeHead(405, {allow: 'GET'}); res.end(); return; }
    if (req.url !== '/report') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'content-type': 'application/json; charset=utf-8'});
    res.end(body);
  });
  server.headersTimeout = 5000; server.requestTimeout = 5000;
  await new Promise((ok, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', ok); });
  return {server, address: server.address()};
}
