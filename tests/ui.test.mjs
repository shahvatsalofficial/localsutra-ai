// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {startDashboard, renderDashboard} from '../packages/ui/dashboard.mjs';
import ui from '../packages/cli/commands/ui.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = 'localsutra-ui-test-token-24';
const require = createRequire(import.meta.url);

class UsageError extends Error { constructor(message) { super(message); this.exitCode = 2; } }
class UnsafeError extends Error { constructor(message) { super(message); this.exitCode = 3; } }
const helpers = {
  UsageError,
  UnsafeError,
  required(o, k) { if (!o[k]) throw new UsageError(`Missing --${k}`); return o[k]; },
  int(o, k, min, max, dflt) {
    if (o[k] === undefined) return dflt;
    const n = Number(o[k]);
    if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`${k} must be ${min}..${max}`);
    return n;
  }
};

function writeReport(dir, report) {
  const file = path.join(dir, 'report.json');
  fs.writeFileSync(file, JSON.stringify(report));
  return file;
}

function request(port, {method = 'GET', token, path: urlPath = '/', body} = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: urlPath,
      method,
      headers: token ? {authorization: `Bearer ${token}`} : {}
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function closeServer(server) {
  server.closeAllConnections?.();
  await new Promise((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
}

test('missing token refuses to start and does not bind', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-ui-'));
  const reportFile = writeReport(dir, {schema: 'localsutra.audit.v1', verdict: 'REVIEW_REQUIRED'});
  await assert.rejects(() => startDashboard({reportFile, token: undefined, port: 0}), /24\+ character token/);
  await assert.rejects(() => startDashboard({reportFile, token: 'short-token', port: 0}), /24\+ character token/);
  const prev = process.env.LOCALSUTRA_SERVER_TOKEN;
  delete process.env.LOCALSUTRA_SERVER_TOKEN;
  try {
    await assert.rejects(() => ui.run({report: reportFile}, helpers), UnsafeError);
  } finally {
    if (prev === undefined) delete process.env.LOCALSUTRA_SERVER_TOKEN;
    else process.env.LOCALSUTRA_SERVER_TOKEN = prev;
  }
});

test('non-loopback bind is refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-ui-'));
  const reportFile = writeReport(dir, {verdict: 'REVIEW_REQUIRED'});
  await assert.rejects(() => startDashboard({reportFile, token: TOKEN, host: '0.0.0.0', port: 0}), /non-loopback/);
});

test('serves one read-only HTML page on 127.0.0.1 then closes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-ui-'));
  const report = {schema: 'localsutra.audit.v1', verdict: 'REVIEW_REQUIRED', recordedAt: '2026-12-15T00:00:00.000Z', note: 'local only'};
  const reportFile = writeReport(dir, report);
  const before = fs.readFileSync(reportFile);
  const started = await startDashboard({reportFile, token: TOKEN, port: 0});
  try {
    assert.equal(started.address.address, '127.0.0.1');
    const page = await request(started.address.port, {token: TOKEN});
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /text\/html/);
    assert.match(page.body, /href="#main"/);
    assert.match(page.body, /<button type="button"/);
    assert.match(page.body, /:focus-visible/);
    assert.match(page.body, /REVIEW_REQUIRED/);
    assert.equal(page.body.includes(TOKEN), false);
    assert.doesNotMatch(page.body, /<link\b|@font-face|fonts\.google|cdn\.|url\(|<img\b|<form\b|src="https?:/i);
    const denied = await request(started.address.port);
    assert.equal(denied.status, 401);
    const posted = await request(started.address.port, {method: 'POST', token: TOKEN, body: '{"write":true}'});
    assert.equal(posted.status, 405);
    assert.equal(posted.headers.allow, 'GET');
    assert.deepEqual(fs.readFileSync(reportFile), before);
  } finally {
    await closeServer(started.server);
  }
});

test('report text is escaped and the page has no external resource URL', () => {
  const html = renderDashboard({verdict: '<script src="https://cdn.example/x.js"></script>', schema: 'localsutra.audit.v1'});
  assert.match(html, /&lt;script/);
  assert.equal(html.includes('<script src='), false);
  assert.match(html, /Skip to report/);
});

test('vscode extension contributes a view and reads a local verdict', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'editors/vscode/package.json'), 'utf8'));
  assert.equal(pkg.main, './extension.js');
  assert.ok(pkg.contributes.views.explorer.some(view => view.id === 'localsutra.report'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  const src = fs.readFileSync(path.join(ROOT, 'editors/vscode/extension.js'), 'utf8');
  assert.match(src, /SPDX-License-Identifier: Apache-2.0/);
  assert.match(src, /localsutra\.reportPath/);
  assert.doesNotMatch(src, /require\(['"]https?['"]\)|require\(['"]net['"]\)|\bfetch\s*\(|XMLHttpRequest|WebSocket|openExternal/);
  const ext = require(path.join(ROOT, 'editors/vscode/extension.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-ui-vs-'));
  const file = writeReport(dir, {verdict: 'REVIEW_REQUIRED'});
  assert.equal(ext.verdictFromFile(file), 'REVIEW_REQUIRED');
  assert.equal(ext.verdictFromFile(''), 'Set localsutra.reportPath to a local report JSON file');
  const chapter = fs.readFileSync(path.join(ROOT, 'documents/md/23-ui.md'), 'utf8');
  assert.match(chapter, /^# Local read-only UI/);
  assert.match(chapter, /127\.0\.0\.1/);
  assert.match(chapter, /:focus-visible/);
  assert.equal(/screen reader/i.test(chapter), false);
  assert.equal(ui.name, 'ui');
  assert.ok(ui.value.includes('report'));
});
