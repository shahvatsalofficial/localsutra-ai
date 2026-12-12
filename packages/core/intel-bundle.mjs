// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import {createHash, createPublicKey, randomBytes, timingSafeEqual, verify} from 'node:crypto';
import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {cleanText, hash, parseBounded, readBounded, seal, verifySeal} from './util.mjs';

export const BUNDLE_SCHEMA = 'localsutra.intel-bundle.v1';
export const STATUS_SCHEMA = 'localsutra.intelstatus.v1';
export const VERIFY_SCHEMA = 'localsutra.intelverify.v1';
export const SYNC_SCHEMA = 'localsutra.intelsync.v1';

export const MAX_BUNDLE_BYTES = 52_428_800; // 50 MiB
export const STALE_WARN_DAYS = 7;
export const STALE_REFUSE_DAYS = 30;
export const SIG_FILE = 'bundle.sig';
export const BUNDLE_FILE = 'bundle.json';
export const SUMS_FILE = 'SHA256SUMS.txt';

/** @type {ReadonlySet<string>} */
export const ALLOWED_SYNC_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'codeload.github.com',
  'osv.dev',
  'api.osv.dev',
]);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURE_PUB = path.join(ROOT, 'fixtures', 'intel', 'bundle', 'signing', 'fixture-public.pem');

const HEX64 = /^[0-9a-f]{64}$/;
const BAD_CHARS = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,79}$/;
const VER = /^[0-9]{4}\.[0-9]{1,2}\.[0-9]{1,3}(-[A-Za-z0-9.-]+)?$/;

function fail(msg) { throw new Error(`Intel bundle refused: ${msg}`); }

function text(v, name, max, {optional = false} = {}) {
  if (optional && (v === null || v === undefined)) return null;
  if (typeof v !== 'string' || v.length < 1 || v.length > max) fail(`${name} must be a string of 1..${max} characters`);
  if (BAD_CHARS.test(v)) fail(`${name} contains control or bidirectional characters`);
  return cleanText(v, max);
}

function isoInstant(v, name) {
  const s = text(v, name, 40);
  const t = Date.parse(s);
  if (Number.isNaN(t)) fail(`${name} must be an ISO-8601 instant`);
  return s;
}

function httpsUrl(v, name) {
  const s = text(v, name, 400);
  let u;
  try { u = new URL(s); } catch { fail(`${name} is not a URL`); }
  if (u.protocol !== 'https:' || u.username || u.password) fail(`${name} must be https without credentials`);
  return s;
}

function plain(v, name) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`${name} must be an object`);
  return v;
}

function boundedArray(v, name, maxLen) {
  if (!Array.isArray(v) || v.length > maxLen) fail(`${name} must be an array of at most ${maxLen} items`);
  return v;
}

/** Trusted Ed25519 public keys for bundle identity (not integrity seal). */
export const TRUSTED_INTEL_SIGNING_KEYS = {
  'fixture-ed25519-1': null, // lazy-loaded PEM from fixtures in verify
};

async function loadTrustedPublicKey(keyId, fs = {readFile}) {
  if (keyId !== 'fixture-ed25519-1') return null;
  try {
    return await fs.readFile(FIXTURE_PUB, 'utf8');
  } catch {
    return null;
  }
}

export function defaultIntelDir() {
  const env = process.env.LOCALSUTRA_INTEL_DIR;
  if (env && typeof env === 'string' && env.trim()) return path.resolve(env.trim());
  return path.join(os.homedir(), '.localsutra', 'intel');
}

export function resolveBundlePath(dirOrFile, fsPath = defaultIntelDir()) {
  const base = path.resolve(dirOrFile ?? fsPath);
  return base.endsWith('.json') ? base : path.join(base, BUNDLE_FILE);
}

export function bundleDirFromPath(bundlePath) {
  const p = path.resolve(bundlePath);
  return path.basename(p) === BUNDLE_FILE ? path.dirname(p) : p;
}

function validateOsvRecord(raw, index) {
  const where = `data.osv.records[${index}]`;
  const r = plain(raw, where);
  const id = text(r.id, `${where}.id`, 120);
  if (!ID.test(id) && !id.startsWith('GHSA-')) fail(`${where}.id format unsupported`);
  isoInstant(r.modified ?? r.published ?? '1970-01-01T00:00:00Z', `${where}.modified`);
  const sources = boundedArray(r.sources ?? [], `${where}.sources`, 20);
  for (let i = 0; i < sources.length; i++) {
    const s = plain(sources[i], `${where}.sources[${i}]`);
    httpsUrl(s.url, `${where}.sources[${i}].url`);
    if (s.retrieved) text(s.retrieved, `${where}.sources[${i}].retrieved`, 10);
  }
  return r;
}

function validateSectionArrays(data) {
  const d = plain(data, 'data');
  const osv = plain(d.osv ?? {records: []}, 'data.osv');
  const records = boundedArray(osv.records ?? [], 'data.osv.records', 50_000);
  records.forEach((row, i) => validateOsvRecord(row, i));
  for (const key of ['kev', 'epss', 'eol', 'rules', 'modelHashes']) {
    const block = d[key];
    if (block === undefined) continue;
    plain(block, `data.${key}`);
  }
  return d;
}

/** Parse and validate bundle JSON (may be sealed). */
export function parseBundle(raw) {
  const x = typeof raw === 'string' ? parseBounded(raw, {maxString: 500_000, maxValues: 100_000}) : raw;
  if (!x || typeof x !== 'object' || Array.isArray(x)) fail('root must be an object');
  if (x.schema !== BUNDLE_SCHEMA) fail(`schema must be ${BUNDLE_SCHEMA}`);
  text(x.bundleVersion, 'bundleVersion', 80);
  if (!VER.test(x.bundleVersion) && !/^\d{4}-\d{2}-\d{2}/.test(x.bundleVersion)) fail('bundleVersion must look like YYYY.M.D or a dated release id');
  isoInstant(x.generatedAt, 'generatedAt');
  text(x.notice, 'notice', 500, {optional: true});
  if (x.signingKeyId !== undefined) text(x.signingKeyId, 'signingKeyId', 80);
  if (x.sources !== undefined) {
    boundedArray(x.sources, 'sources', 50).forEach((s, i) => {
      const o = plain(s, `sources[${i}]`);
      text(o.name, `sources[${i}].name`, 120);
      text(o.licence, `sources[${i}].licence`, 120);
      httpsUrl(o.url, `sources[${i}].url`);
    });
  }
  validateSectionArrays(x.data ?? {});
  return x;
}

export function bundleAgeMs(bundle, now = Date.now()) {
  const t = Date.parse(bundle.generatedAt);
  if (Number.isNaN(t)) return Number.POSITIVE_INFINITY;
  return Math.max(0, now - t);
}

export function bundleAgeDays(bundle, now = Date.now()) {
  return bundleAgeMs(bundle, now) / 86_400_000;
}

export function isStale(bundle, now = Date.now()) {
  const days = bundleAgeDays(bundle, now);
  if (days >= STALE_REFUSE_DAYS) return 'refuse';
  if (days >= STALE_WARN_DAYS) return 'warn';
  return 'fresh';
}

/** After 30 days, callers must not claim "no known issue" from this bundle alone. */
export function canClaimNoKnownIssue(bundle, now = Date.now()) {
  return bundleAgeDays(bundle, now) < STALE_REFUSE_DAYS;
}

function readSigBase64(sigText) {
  const line = String(sigText).trim().split(/\r?\n/).find(l => l && !l.startsWith('#'));
  if (!line) fail('signature file is empty');
  const b64 = line.replace(/\s+/g, '');
  if (b64.length > 200 || !/^[A-Za-z0-9+/=]+$/.test(b64)) fail('signature is not valid base64');
  return b64;
}

export function verifyIdentitySignature(bundle, sigBase64, publicKeyPem) {
  if (!bundle?.evidence?.sha256 || !HEX64.test(bundle.evidence.sha256)) return {ok: false, reason: 'missing_seal_digest'};
  if (!publicKeyPem || typeof publicKeyPem !== 'string') return {ok: false, reason: 'missing_public_key'};
  try {
    const sig = Buffer.from(sigBase64, 'base64');
    if (sig.length > 128) return {ok: false, reason: 'signature_too_long'};
    const key = createPublicKey(publicKeyPem);
    const ok = verify(null, Buffer.from(bundle.evidence.sha256, 'utf8'), key, sig);
    return {ok, reason: ok ? 'ok' : 'signature_mismatch'};
  } catch {
    return {ok: false, reason: 'verify_error'};
  }
}

export async function readSha256Sums(dir, fs = {readFile}) {
  const text = await fs.readFile(path.join(dir, SUMS_FILE), 'utf8');
  const lines = text.trim().split(/\r?\n/).filter(l => l && !l.startsWith('#'));
  const map = new Map();
  for (const line of lines) {
    const m = /^([0-9a-f]{64})\s{2}(.+)$/.exec(line);
    if (!m) fail('SHA256SUMS line malformed');
    map.set(m[2], m[1]);
  }
  return map;
}

export async function verifySha256Sums(dir, fs = {readFile}) {
  let sums;
  try { sums = await readSha256Sums(dir, fs); }
  catch { return {ok: false, reason: 'sums_missing'}; }
  for (const [name, expected] of sums) {
    const file = path.join(dir, name);
    let bytes;
    try { bytes = await fs.readFile(file); }
    catch { return {ok: false, reason: `missing_file:${name}`}; }
    const actual = createHash('sha256').update(bytes).digest('hex');
    const left = Buffer.from(actual);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !timingSafeEqual(left, right)) return {ok: false, reason: `hash_mismatch:${name}`};
  }
  return {ok: true, reason: 'ok'};
}

/**
 * @param {string|Buffer|{bundle: object, dir?: string}} input
 */
export async function verifyBundle(input, opts = {}) {
  const fs = opts.fs ?? {readFile, readBounded};
  const limitations = [
    'Integrity seal detects change; Ed25519 checks publisher identity only for keys you trust.',
    'A verified bundle is not proof that every CVE in the wild is listed.',
  ];
  let bundle;
  let dir;
  let sigText;
  if (typeof input === 'string' && !input.includes('\n') && input.length < 4096 && !input.trimStart().startsWith('{')) {
    dir = opts.dir ? path.resolve(opts.dir) : bundleDirFromPath(input);
    const text = await fs.readBounded(input, MAX_BUNDLE_BYTES, 'Intel bundle is not a bounded regular file');
    bundle = parseBundle(text);
    try { sigText = await fs.readFile(path.join(dir, SIG_FILE), 'utf8'); }
    catch { sigText = null; }
  } else if (Buffer.isBuffer(input) || (typeof input === 'string' && input.trimStart().startsWith('{'))) {
    const text = Buffer.isBuffer(input) ? input.toString('utf8') : input;
    if (text.length > MAX_BUNDLE_BYTES) fail('bundle exceeds size cap');
    bundle = parseBundle(text);
    dir = opts.dir ? path.resolve(opts.dir) : undefined;
    sigText = opts.signature ?? null;
  } else if (input && typeof input === 'object' && input.bundle) {
    bundle = parseBundle(input.bundle);
    dir = input.dir ? path.resolve(input.dir) : undefined;
    sigText = opts.signature ?? null;
  } else {
    fail('verifyBundle needs a path, bytes or {bundle}');
  }

  const sealOk = verifySeal(bundle);
  const keyId = bundle.signingKeyId ?? 'fixture-ed25519-1';
  const pub = opts.publicKeyPem ?? await loadTrustedPublicKey(keyId, fs);
  let identity = {ok: false, reason: 'no_signature_file'};
  if (sigText) {
    identity = verifyIdentitySignature(bundle, readSigBase64(sigText), pub);
  } else if (opts.requireIdentity) {
    identity = {ok: false, reason: 'no_signature_file'};
  }

  let sums = {ok: false, reason: 'not_checked'};
  if (dir) sums = await verifySha256Sums(dir, fs);

  const requireIdentity = Boolean(sigText) || opts.requireIdentity;
  const ok = sealOk && (!requireIdentity || identity.ok) && (sums.ok || opts.skipSums);
  return seal({
    schema: VERIFY_SCHEMA,
    ok,
    sealOk,
    identityOk: identity.ok,
    sumsOk: sums.ok,
    identityReason: identity.reason,
    sumsReason: sums.reason,
    signingKeyId: keyId,
    bundleVersion: bundle.bundleVersion,
    generatedAt: bundle.generatedAt,
    bundlePath: typeof input === 'string' ? path.resolve(input) : null,
    limitations,
  });
}

export async function loadBundle(bundlePath, opts = {}) {
  const fs = opts.fs ?? {readFile, readBounded};
  const file = resolveBundlePath(bundlePath, opts.dir);
  const text = await fs.readBounded(file, MAX_BUNDLE_BYTES, 'Intel bundle is not a bounded regular file');
  const bundle = parseBundle(text);
  if (!verifySeal(bundle) && !opts.trustUnsealed) fail('Bundle seal does not match (tampered or unsealed)');
  if (opts.verifyIdentity !== false) {
    const dir = bundleDirFromPath(file);
    const vr = await verifyBundle(file, {...opts, fs, requireIdentity: Boolean(opts.requireIdentity)});
    if (!vr.ok && !opts.trustUnsealed) fail(`Bundle identity or integrity check failed: ${vr.identityReason ?? vr.sumsReason}`);
  }
  return bundle;
}

export async function bundleStatus(bundlePath, opts = {}) {
  const now = opts.now ?? Date.now();
  const file = resolveBundlePath(bundlePath, opts.dir);
  const dir = bundleDirFromPath(file);
  let bundle;
  let verify = null;
  try {
    bundle = await loadBundle(file, {...opts, verifyIdentity: false});
    verify = await verifyBundle(file, {...opts, dir});
  } catch (e) {
    return seal({
      schema: STATUS_SCHEMA,
      status: 'missing_or_invalid',
      bundlePath: file,
      error: cleanText(e.message, 200),
      ageDays: null,
      stale: 'unknown',
      canClaimNoKnownIssue: false,
      verify: null,
      sources: [],
      limitations: [
        'No valid local intel bundle. Run intel sync or intel import before advisory matching.',
        'Without a bundle, LocalSutra cannot state "no known issue" for CVE data.',
      ],
    });
  }
  const stale = isStale(bundle, now);
  return seal({
    schema: STATUS_SCHEMA,
    status: stale === 'fresh' ? 'ok' : stale === 'warn' ? 'stale_warn' : 'stale_refuse',
    bundlePath: file,
    bundleDir: dir,
    bundleVersion: bundle.bundleVersion,
    generatedAt: bundle.generatedAt,
    ageDays: Math.round(bundleAgeDays(bundle, now) * 100) / 100,
    stale,
    canClaimNoKnownIssue: canClaimNoKnownIssue(bundle, now),
    verify,
    sources: bundle.sources ?? [],
    notice: bundle.notice ?? null,
    limitations: [
      stale === 'warn' ? `Bundle is older than ${STALE_WARN_DAYS} days; refresh soon.` : null,
      stale === 'refuse' ? `Bundle is older than ${STALE_REFUSE_DAYS} days; refuse "no known issue" claims until refreshed.` : null,
      'Freshness is measured from bundle generatedAt, not from your last sync clock.',
    ].filter(Boolean),
  });
}

export function assertAllowedSyncUrl(urlString) {
  let u;
  try { u = new URL(urlString); } catch { fail('sync URL is invalid'); }
  if (u.protocol !== 'https:') fail('sync URL must be https');
  if (u.username || u.password) fail('sync URL must not embed credentials');
  const host = u.hostname.toLowerCase();
  if (!ALLOWED_SYNC_HOSTS.has(host)) fail(`sync host ${host} is not allow-listed`);
  return u;
}

async function readResponseBounded(res, maxBytes) {
  if (!res.ok) fail(`sync HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > maxBytes) fail('sync response content-length exceeds cap');
  const reader = res.body?.getReader?.();
  if (!reader) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) fail('sync response exceeds size cap');
    return buf;
  }
  const chunks = [];
  let total = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) fail('sync response exceeds size cap');
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function syncIntelBundle(url, opts = {}) {
  const fetchFn = opts.fetch ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') fail('fetch is not available');
  let u;
  try { u = assertAllowedSyncUrl(url); }
  catch (e) {
    return seal({
      schema: SYNC_SCHEMA,
      ok: false,
      url: String(url).slice(0, 400),
      host: null,
      dir: path.resolve(opts.dir ?? defaultIntelDir()),
      error: cleanText(e.message, 160),
      limitations: ['Sync never calls fetch when the URL fails host policy.'],
    });
  }
  const dir = path.resolve(opts.dir ?? defaultIntelDir());
  const limitations = [
    'Sync transfers bytes only from allow-listed hosts; it does not execute bundle content.',
    'After sync, verify identity before trusting advisory answers.',
  ];
  const controller = opts.signal;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  let res;
  try {
    res = await fetchFn(u.href, {redirect: 'error', signal: controller ?? AbortSignal.timeout(timeoutMs)});
  } catch (e) {
    return seal({
      schema: SYNC_SCHEMA,
      ok: false,
      url: u.href,
      host: u.hostname,
      dir,
      error: cleanText(e.message, 160),
      limitations,
    });
  }
  let bytes;
  try { bytes = await readResponseBounded(res, opts.maxBytes ?? MAX_BUNDLE_BYTES); }
  catch (e) {
    return seal({
      schema: SYNC_SCHEMA,
      ok: false,
      url: u.href,
      host: u.hostname,
      dir,
      error: cleanText(e.message, 160),
      limitations,
    });
  }

  const tmpBundle = path.join(dir, `${BUNDLE_FILE}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  const fs = opts.fs ?? {mkdir, writeFile, readFile, readBounded, copyFile};
  await fs.mkdir(dir, {recursive: true});
  await fs.writeFile(tmpBundle, bytes, {flag: 'wx'});

  let verify;
  try {
    verify = await verifyBundle(tmpBundle, {...opts, dir, skipSums: true});
  } catch (e) {
    await fs.writeFile?.(tmpBundle, '').catch(() => {});
    return seal({
      schema: SYNC_SCHEMA,
      ok: false,
      url: u.href,
      host: u.hostname,
      dir,
      error: cleanText(e.message, 160),
      limitations,
    });
  }
  if (!verify.sealOk) {
    return seal({
      schema: SYNC_SCHEMA,
      ok: false,
      url: u.href,
      host: u.hostname,
      dir,
      verify,
      error: 'downloaded bundle failed seal check',
      limitations,
    });
  }

  const finalBundle = path.join(dir, BUNDLE_FILE);
  if (opts.write !== false) {
    await fs.copyFile(tmpBundle, finalBundle);
  }
  return seal({
    schema: SYNC_SCHEMA,
    ok: true,
    url: u.href,
    host: u.hostname,
    dir,
    bytes: bytes.length,
    bundleVersion: verify.bundleVersion,
    generatedAt: verify.generatedAt,
    verify,
    limitations,
  });
}

export async function importIntelBundle(sourceFile, opts = {}) {
  const fs = opts.fs ?? {mkdir, copyFile, readBounded, readFile};
  const src = path.resolve(sourceFile);
  const text = await fs.readBounded(src, MAX_BUNDLE_BYTES, 'Import file is not a bounded regular file');
  const bundle = parseBundle(text);
  if (!verifySeal(bundle) && !opts.trustUnsealed) fail('Import refused: seal does not match');
  const dir = path.resolve(opts.dir ?? defaultIntelDir());
  await fs.mkdir(dir, {recursive: true});
  const dest = path.join(dir, BUNDLE_FILE);
  await fs.copyFile(src, dest);
  const sigSrc = path.join(path.dirname(src), SIG_FILE);
  try {
    await fs.copyFile(sigSrc, path.join(dir, SIG_FILE));
  } catch { /* optional detached sig */ }
  const sumsSrc = path.join(path.dirname(src), SUMS_FILE);
  try {
    await fs.copyFile(sumsSrc, path.join(dir, SUMS_FILE));
  } catch { /* optional */ }
  const verify = await verifyBundle(dest, {...opts, dir, fs});
  return {dir, bundle, verify};
}

/** Audit: external network entry points for intel (only sync uses these). */
export function listNetworkCallSites() {
  return [
    {
      id: 'intel-bundle.syncIntelBundle.fetch',
      module: 'packages/core/intel-bundle.mjs',
      fn: 'syncIntelBundle',
      external: true,
      gatedBy: 'localsutra intel --sync (CLI)',
      allowedHosts: [...ALLOWED_SYNC_HOSTS],
    },
  ];
}