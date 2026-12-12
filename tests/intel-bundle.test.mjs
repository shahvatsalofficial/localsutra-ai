// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mkdtemp, mkdir, readFile, writeFile, rm, copyFile} from 'node:fs/promises';
import os from 'node:os';
import {createPrivateKey, sign} from 'node:crypto';
import {
  ALLOWED_SYNC_HOSTS,
  BUNDLE_FILE,
  SIG_FILE,
  STALE_REFUSE_DAYS,
  STALE_WARN_DAYS,
  assertAllowedSyncUrl,
  bundleStatus,
  canClaimNoKnownIssue,
  importIntelBundle,
  isStale,
  listNetworkCallSites,
  loadBundle,
  parseBundle,
  syncIntelBundle,
  verifyBundle,
} from '../packages/core/intel-bundle.mjs';
import {seal, parseBounded, readBounded} from '../packages/core/util.mjs';
import {buildFixtureBundle, sampleBundleBody} from '../scripts/intel-bundle-build.mjs';
import intelCmd, {deps as intelDeps, FIXTURE_BUNDLE_DIR} from '../packages/cli/commands/intel.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = FIXTURE_BUNDLE_DIR;
const BUNDLE = path.join(FIXTURE, BUNDLE_FILE);

class UsageError extends Error {}
class UnsafeError extends Error {}
const h = {
  UsageError,
  UnsafeError,
  required: (o, k) => { if (!o[k]) throw new UsageError(`missing ${k}`); return o[k]; },
};

test('fixture bundle builds and verifies', async () => {
  await buildFixtureBundle();
  const vr = await verifyBundle(BUNDLE, {dir: FIXTURE});
  assert.equal(vr.schema, 'localsutra.intelverify.v1');
  assert.equal(vr.ok, true);
  assert.equal(vr.sealOk, true);
  assert.equal(vr.identityOk, true);
});

test('verifyBundle rejects hostile JSON keys', () => {
  const raw = '{"__proto__":{"x":1}}';
  assert.throws(() => parseBundle(raw), /JSON key is not allowed/);
});

test('verifyBundle fails on tampered seal', async () => {
  const parsed = parseBounded(await readFile(BUNDLE, 'utf8'));
  parsed.data.osv.records = [];
  const vr = await verifyBundle(JSON.stringify(parsed), {dir: FIXTURE, skipSums: true});
  assert.equal(vr.sealOk, false);
  assert.equal(vr.ok, false);
});

test('bad signature fails identity check', async () => {
  const text = await readFile(BUNDLE, 'utf8');
  const vr = await verifyBundle(text, {dir: FIXTURE, signature: 'AAAA', skipSums: true});
  assert.equal(vr.identityOk, false);
  assert.equal(vr.ok, false);
});

test('isStale thresholds', () => {
  const body = seal(sampleBundleBody('2026-12-01T00:00:00Z'));
  const now = Date.parse('2026-12-05T00:00:00Z');
  assert.equal(isStale(body, now), 'fresh');
  const warnNow = Date.parse('2026-12-01T00:00:00Z') + (STALE_WARN_DAYS + 1) * 86_400_000;
  assert.equal(isStale(body, warnNow), 'warn');
  const refuseNow = Date.parse('2026-12-01T00:00:00Z') + (STALE_REFUSE_DAYS + 1) * 86_400_000;
  assert.equal(isStale(body, refuseNow), 'refuse');
  assert.equal(canClaimNoKnownIssue(body, refuseNow), false);
});

test('bundleStatus reports age and stale level', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-intel-'));
  try {
    await copyFile(BUNDLE, path.join(dir, BUNDLE_FILE));
    await copyFile(path.join(FIXTURE, SIG_FILE), path.join(dir, SIG_FILE));
    await copyFile(path.join(FIXTURE, 'SHA256SUMS.txt'), path.join(dir, 'SHA256SUMS.txt'));
    const old = seal({...sampleBundleBody('2020-01-01T00:00:00Z')});
    await writeFile(path.join(dir, BUNDLE_FILE), JSON.stringify(old, null, 2) + '\n');
    const priv = await readFile(path.join(ROOT, 'tests', 'fixtures', 'intel-signing', 'fixture-private.pem'), 'utf8');
    const sig = sign(null, Buffer.from(old.evidence.sha256, 'utf8'), createPrivateKey(priv)).toString('base64');
    await writeFile(path.join(dir, SIG_FILE), `${sig}\n`);
    const st = await bundleStatus(path.join(dir, BUNDLE_FILE), {
      now: Date.parse('2026-12-12T00:00:00Z'),
    });
    assert.equal(st.schema, 'localsutra.intelstatus.v1');
    assert.equal(st.stale, 'refuse');
    assert.equal(st.canClaimNoKnownIssue, false);
    assert.ok(st.ageDays > STALE_REFUSE_DAYS);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('assertAllowedSyncUrl enforces host allow-list', () => {
  assert.ok(assertAllowedSyncUrl('https://github.com/org/intel/releases/download/v1/bundle.json'));
  assert.throws(() => assertAllowedSyncUrl('https://evil.example/bundle.json'), /allow-listed/);
  assert.throws(() => assertAllowedSyncUrl('http://github.com/x'), /https/);
  assert.throws(() => assertAllowedSyncUrl('https://user:pass@github.com/x'), /credentials/);
});

test('sync returns verify details when seal fails after download', async () => {
  const body = JSON.stringify({
    schema: 'localsutra.intel-bundle.v1',
    bundleVersion: '2026.12.1-fixture',
    generatedAt: '2026-12-01T00:00:00Z',
    data: {osv: {records: []}, kev: {entries: []}, epss: {scores: []}, eol: {products: []}, rules: {packs: []}, modelHashes: {hashes: []}},
  });
  const r = await syncIntelBundle('https://github.com/x', {fetch: async () => new Response(body), write: false});
  assert.equal(r.ok, false);
  assert.equal(r.verify?.sealOk, false);
});

test('intel import surfaces unsafe input', async () => {
  await assert.rejects(() => intelCmd.run({import: path.join(FIXTURE, 'missing.json')}, h), UnsafeError);
});

test('verifyBundle rejects invalid input', async () => {
  await assert.rejects(() => verifyBundle(null), /needs a path/);
});

test('identity verify fails with unknown public key', async () => {
  const text = await readFile(BUNDLE, 'utf8');
  const sig = await readFile(path.join(FIXTURE, SIG_FILE), 'utf8');
  const vr = await verifyBundle(text, {signature: sig, publicKeyPem: 'not a key', skipSums: true});
  assert.equal(vr.identityOk, false);
  assert.equal(vr.identityReason, 'verify_error');
});

test('assertAllowedSyncUrl rejects malformed urls', () => {
  assert.throws(() => assertAllowedSyncUrl('not-a-url'), /invalid/);
});

test('sync maps verify throws to sealed errors', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-sync-throw-'));
  try {
    const r = await syncIntelBundle('https://github.com/x', {
      fetch: async () => new Response('{not json'),
      write: false,
      dir,
    });
    assert.equal(r.ok, false);
    assert.match(r.error, /JSON|refused/i);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('sync requires a fetch implementation', async () => {
  const prev = globalThis.fetch;
  try {
    globalThis.fetch = undefined;
    await assert.rejects(() => syncIntelBundle('https://github.com/x', {}), /not available/);
  } finally {
    globalThis.fetch = prev;
  }
});

test('verify uses missing trusted key as verify failure when signature present', async () => {
  const bundle = parseBounded(await readFile(BUNDLE, 'utf8'));
  bundle.signingKeyId = 'unknown-production-key';
  const sig = await readFile(path.join(FIXTURE, SIG_FILE), 'utf8');
  const vr = await verifyBundle(JSON.stringify(bundle), {signature: sig, skipSums: true});
  assert.equal(vr.identityOk, false);
});

test('missing fixture public key file fails identity check', async () => {
  const text = await readFile(BUNDLE, 'utf8');
  const sig = await readFile(path.join(FIXTURE, SIG_FILE), 'utf8');
  const vr = await verifyBundle(text, {
    signature: sig,
    skipSums: true,
    fs: {
      readFile: async p => { throw new Error('ENOENT'); },
      readBounded: async (f, max) => readBounded(f, max),
    },
  });
  assert.equal(vr.identityOk, false);
});

test('bundleStatus fresh fixture reports ok', async () => {
  const st = await bundleStatus(BUNDLE, {now: Date.parse('2026-12-02T00:00:00Z')});
  assert.equal(st.status, 'ok');
  assert.equal(st.stale, 'fresh');
});

test('loadBundle with identity requirement uses signature on disk', async () => {
  const b = await loadBundle(BUNDLE, {dir: FIXTURE, requireIdentity: true});
  assert.equal(b.bundleVersion, '2026.12.1-fixture');
});

test('sync uses streaming reader when body is a stream', async () => {
  const bytes = await readFile(BUNDLE);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 20));
      controller.enqueue(bytes.subarray(20));
      controller.close();
    },
  });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-stream-'));
  const r = await syncIntelBundle('https://github.com/stream', {
    fetch: async () => new Response(stream),
    write: false,
    dir,
  });
  await rm(dir, {recursive: true, force: true});
  assert.equal(r.ok, true);
});

test('sync refuses non-allow-listed host before fetch', async () => {
  let called = false;
  const r = await syncIntelBundle('https://example.com/bundle.json', {
    fetch: async () => { called = true; return new Response('{}'); },
    write: false,
  });
  assert.equal(called, false);
  assert.equal(r.ok, false);
  assert.match(r.error, /allow-listed/);
});

test('sync gated fetch only runs on allow-listed URL', async () => {
  let called = false;
  const bytes = await readFile(BUNDLE);
  const r = await syncIntelBundle('https://release-assets.githubusercontent.com/fake/bundle.json', {
    fetch: async () => { called = true; return new Response(bytes); },
    write: false,
    dir: await mkdtemp(path.join(os.tmpdir(), 'ls-sync-')),
  });
  assert.equal(called, true);
  assert.equal(r.ok, true);
  assert.equal(r.schema, 'localsutra.intelsync.v1');
  await rm(r.dir, {recursive: true, force: true});
});

test('intel CLI status and verify do not call fetch', async () => {
  intelDeps.fetch = async () => { throw new Error('fetch must not run'); };
  intelDeps.intelDir = FIXTURE;
  const st = await intelCmd.run({status: true, bundle: BUNDLE}, h);
  assert.equal(st.schema, 'localsutra.intelstatus.v1');
  const vr = await intelCmd.run({verify: true, bundle: BUNDLE}, h);
  assert.equal(vr.schema, 'localsutra.intelverify.v1');
  intelDeps.fetch = null;
  intelDeps.intelDir = null;
});

test('listNetworkCallSites documents gated sync fetch', () => {
  const sites = listNetworkCallSites();
  assert.ok(sites.some(s => s.fn === 'syncIntelBundle' && s.external));
  for (const host of ['github.com', 'osv.dev']) assert.ok(ALLOWED_SYNC_HOSTS.has(host));
});

test('intel CLI rejects multiple actions', async () => {
  await assert.rejects(() => intelCmd.run({status: true, verify: true}, h), UsageError);
});

test('intel import copies fixture bundle into temp dir', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-intel-import-'));
  try {
    const vr = await intelCmd.run({import: BUNDLE, dir}, h);
    assert.equal(vr.ok, true);
    const st = await intelCmd.run({status: true, dir}, h);
    assert.ok(['stale_warn', 'stale_refuse'].includes(st.status));
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('bundleStatus missing bundle is reported honestly', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-intel-miss-'));
  try {
    const st = await bundleStatus(path.join(dir, BUNDLE_FILE));
    assert.equal(st.status, 'missing_or_invalid');
    assert.equal(st.canClaimNoKnownIssue, false);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('sync surfaces HTTP failures without throwing', async () => {
  const r = await syncIntelBundle('https://github.com/x', {
    fetch: async () => new Response('nope', {status: 500}),
    write: false,
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /HTTP 500/);
});

test('sync rejects bundles that fail seal', async () => {
  const bad = JSON.stringify({schema: 'localsutra.intel-bundle.v1', bundleVersion: '2026.12.1', generatedAt: '2026-12-01T00:00:00Z', data: {}});
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-sync-bad-'));
  try {
    const r = await syncIntelBundle('https://github.com/x/y', {
      fetch: async () => new Response(bad),
      write: false,
      dir,
    });
    assert.equal(r.ok, false);
    assert.match(r.error, /seal|refused|verify/i);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('loadBundle reads sealed fixture', async () => {
  const b = await loadBundle(BUNDLE);
  assert.equal(b.schema, 'localsutra.intel-bundle.v1');
});

test('verifyBundle accepts in-memory bundle object', async () => {
  const text = await readFile(BUNDLE, 'utf8');
  const bundle = parseBounded(text);
  const sig = await readFile(path.join(FIXTURE, SIG_FILE), 'utf8');
  const vr = await verifyBundle({bundle, dir: FIXTURE}, {signature: sig});
  assert.equal(vr.ok, true);
});

test('importIntelBundle refuses tampered seal', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-imp-bad-'));
  const bad = path.join(dir, 'bad.json');
  const parsed = parseBounded(await readFile(BUNDLE, 'utf8'));
  parsed.data.osv.records = [];
  await writeFile(bad, JSON.stringify(parsed, null, 2));
  await assert.rejects(() => importIntelBundle(bad, {dir: path.join(dir, 'out')}), /seal/);
  await rm(dir, {recursive: true, force: true});
});

test('intel sync CLI requires url', async () => {
  await assert.rejects(() => intelCmd.run({sync: true}, h), UsageError);
});

test('parseBundle refuses wrong schema', () => {
  assert.throws(() => parseBundle(JSON.stringify({schema: 'x', bundleVersion: '2026.12.1', generatedAt: '2026-12-01T00:00:00Z', data: {osv: {records: []}}})), /schema/);
});

test('canClaimNoKnownIssue true for fresh fixture', async () => {
  const b = await loadBundle(BUNDLE, {verifyIdentity: false});
  assert.equal(canClaimNoKnownIssue(b, Date.parse('2026-12-02T00:00:00Z')), true);
});

test('sync writes verified bundle when write is enabled', async () => {
  const bytes = await readFile(BUNDLE);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-sync-write-'));
  try {
    const r = await syncIntelBundle('https://github.com/org/bundle.json', {fetch: async () => new Response(bytes), dir, write: true});
    assert.equal(r.ok, true);
    const b = await loadBundle(path.join(dir, BUNDLE_FILE), {dir, verifyIdentity: false});
    assert.equal(b.bundleVersion, '2026.12.1-fixture');
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('intel sync CLI returns sealed sync report', async () => {
  const bytes = await readFile(BUNDLE);
  intelDeps.fetch = async () => new Response(bytes);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-cli-sync-'));
  try {
    const r = await intelCmd.run({sync: true, url: 'https://github.com/org/bundle.json', dir}, h);
    assert.equal(r.schema, 'localsutra.intelsync.v1');
    assert.equal(r.ok, true);
  } finally {
    intelDeps.fetch = null;
    await rm(dir, {recursive: true, force: true});
  }
});

test('verifyBundle with requireIdentity and no sig fails', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-nosig-'));
  try {
    await copyFile(BUNDLE, path.join(dir, BUNDLE_FILE));
    const vr = await verifyBundle(path.join(dir, BUNDLE_FILE), {dir, requireIdentity: true, skipSums: true});
    assert.equal(vr.ok, false);
    assert.equal(vr.identityReason, 'no_signature_file');
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('sync fetch errors return sealed failure', async () => {
  const r = await syncIntelBundle('https://github.com/x', {
    fetch: async () => { throw new Error('network down'); },
    write: false,
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /network down/);
});

test('sync rejects oversize content-length', async () => {
  const r = await syncIntelBundle('https://github.com/x', {
    fetch: async () => new Response('x', {headers: {'content-length': String(60_000_000)}}),
    write: false,
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /exceeds cap/);
});

test('sync reads arrayBuffer bodies when stream reader is absent', async () => {
  const bytes = await readFile(BUNDLE);
  const r = await syncIntelBundle('https://github.com/x', {
    fetch: async () => ({
      ok: true,
      headers: {get: () => String(bytes.length)},
      body: null,
      arrayBuffer: async () => bytes,
    }),
    write: false,
    dir: await mkdtemp(path.join(os.tmpdir(), 'ls-ab-')),
  });
  await rm(r.dir, {recursive: true, force: true});
  assert.equal(r.ok, true);
});

test('sync rejects oversize arrayBuffer payloads', async () => {
  const r = await syncIntelBundle('https://github.com/x', {
    fetch: async () => ({
      ok: true,
      headers: {get: () => null},
      body: null,
      arrayBuffer: async () => Buffer.alloc(60_000_000),
    }),
    write: false,
  });
  assert.equal(r.ok, false);
  assert.match(r.error, /exceeds size cap/);
});

test('reporting schemas render blocks', async () => {
  const [st, vr, sy] = await Promise.all([
    import('../packages/reporting/schemas/intelstatus.mjs'),
    import('../packages/reporting/schemas/intelverify.mjs'),
    import('../packages/reporting/schemas/intelsync.mjs'),
  ]);
  const status = await intelCmd.run({status: true, bundle: BUNDLE}, h);
  assert.ok(st.default.blocks(status).length > 2);
  const verify = await intelCmd.run({verify: true, bundle: BUNDLE}, h);
  assert.ok(vr.default.blocks(verify).length > 2);
  const syncDir = await mkdtemp(path.join(os.tmpdir(), 'ls-schema-sync-'));
  const sync = await syncIntelBundle('https://github.com/fake', {
    fetch: async () => new Response(await readFile(BUNDLE)),
    write: false,
    dir: syncDir,
  });
  await rm(syncDir, {recursive: true, force: true});
  assert.ok(sy.default.blocks(sync).length > 2);
  assert.ok(st.default.blocks({status: 'missing_or_invalid', error: 'missing', limitations: ['a']}).length > 1);
  assert.ok(vr.default.blocks({ok: false, limitations: [], identityReason: 'bad', sumsReason: 'bad'}).length > 1);
  assert.ok(sy.default.blocks({ok: false, error: 'fail', limitations: []}).length > 1);
});

test('intel CLI sync without fetch is a usage error', async () => {
  const prev = globalThis.fetch;
  try {
    globalThis.fetch = undefined;
    intelDeps.fetch = null;
    await assert.rejects(() => intelCmd.run({sync: true, url: 'https://github.com/x'}, h), UsageError);
  } finally {
    globalThis.fetch = prev;
    intelDeps.fetch = null;
  }
});