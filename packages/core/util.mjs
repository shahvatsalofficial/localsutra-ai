// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {createHash, timingSafeEqual} from 'node:crypto';
import {open, lstat, mkdir, writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {redact as redactSecrets} from './secrets.mjs';

export function assert(ok, msg) { if (!ok) throw new Error(msg); }

export function number(v, name, min, max) {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  assert(Number.isFinite(n) && n >= min && n <= max, `${name} must be ${min}..${max}`);
  return n;
}

export const hash = v => createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex');
export const sha256 = hash;

const HEX64 = /^[0-9a-f]{64}$/;

// Stable serialisation: sorted keys, `undefined` members dropped so a JSON round-trip never changes the seal.
// NaN, Infinity, BigInt and functions are refused. JSON.stringify would turn NaN into null and collide two reports.
export function canonical(x) {
  if (x === null) return 'null';
  const kind = typeof x;
  if (kind === 'number') {
    if (!Number.isFinite(x)) throw new Error('Non-finite number cannot be sealed');
    return JSON.stringify(x);
  }
  if (kind === 'string' || kind === 'boolean') return JSON.stringify(x);
  if (kind === 'bigint') throw new Error('BigInt cannot be sealed');
  if (kind === 'function' || kind === 'symbol' || kind === 'undefined') throw new Error('Value cannot be sealed');
  if (Array.isArray(x)) return `[${x.map(v => (v === undefined ? 'null' : canonical(v))).join(',')}]`;
  if (kind === 'object') {
    return `{${Object.keys(x).filter(k => x[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(x[k])}`).join(',')}}`;
  }
  throw new Error('Value cannot be sealed');
}

// A seal is integrity (detects change), not identity (it proves no signer).
export function seal(payload) {
  const body = {...payload, canonicalVersion: 1};
  return {...body, evidence: {algorithm: 'sha256', canonicalVersion: 1, sha256: hash(canonical(body))}};
}

export function verifySeal(x) {
  try {
    if (!x || typeof x !== 'object' || Array.isArray(x) || !x.evidence || typeof x.evidence !== 'object') return false;
    if (x.evidence.canonicalVersion !== undefined && x.evidence.canonicalVersion !== 1) return false;
    const expected = x.evidence.sha256;
    if (typeof expected !== 'string' || !HEX64.test(expected)) return false;
    const {evidence: _evidence, ...bare} = x;
    const digest = hash(canonical(bare));
    const left = Buffer.from(digest);
    const right = Buffer.from(expected);
    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
  } catch {
    return false;
  }
}

// Opens first, then checks and reads through that one handle, so the file cannot be swapped between check and use.
export async function readBounded(file, max, message = 'Input must be a bounded regular file') {
  // O_NOFOLLOW refuses a link and O_NONBLOCK stops a pipe from hanging the open. Both are absent on Windows.
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let handle;
  try { handle = await open(file, flags); } catch (e) { if (e.code === 'ENOENT') throw e; throw new Error(message); }
  try {
    const opened = await handle.stat({bigint: true}), named = await lstat(file, {bigint: true});
    assert(opened.isFile() && !named.isSymbolicLink() && opened.ino === named.ino && opened.dev === named.dev && opened.size <= BigInt(max), message);
    // Read one byte past the limit so a file that grows after the size check is still refused.
    const buffer = Buffer.alloc(Number(opened.size) + 1);
    let length = 0;
    while (length < buffer.length) {
      const {bytesRead} = await handle.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    assert(length <= Number(opened.size), message);
    return buffer.toString('utf8', 0, length);
  } finally { await handle.close(); }
}

const JSON_LIMITS = {maxDepth: 32, maxArray: 10000, maxString: 200000, maxValues: 20000};

export function parseBounded(text, limits = {}) {
  const maxDepth = limits.maxDepth ?? JSON_LIMITS.maxDepth;
  const maxArray = limits.maxArray ?? JSON_LIMITS.maxArray;
  const maxString = limits.maxString ?? JSON_LIMITS.maxString;
  const maxValues = limits.maxValues ?? JSON_LIMITS.maxValues;
  let parsed;
  try { parsed = JSON.parse(text); }
  catch (e) {
    if (typeof e?.message === 'string' && e.message.startsWith('JSON ')) throw e;
    throw new Error('Input is not valid JSON');
  }
  let count = 0;
  const walk = (value, depth) => {
    if (depth > maxDepth) throw new Error('JSON nesting is too deep');
    if (value === null || typeof value !== 'object') {
      if (typeof value === 'string' && value.length > maxString) throw new Error('JSON string is too long');
      return;
    }
    if (Array.isArray(value)) {
      if (value.length > maxArray) throw new Error('JSON array is too long');
      for (const item of value) {
        count += 1;
        if (count > maxValues) throw new Error('JSON has too many values');
        walk(item, depth + 1);
      }
      return;
    }
    for (const key of Object.keys(value)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') throw new Error('JSON key is not allowed');
      count += 1;
      if (count > maxValues) throw new Error('JSON has too many values');
      walk(value[key], depth + 1);
    }
  };
  walk(parsed, 1);
  return parsed;
}

export async function loadJSON(file, max = 1000000) {
  const cap = Math.min(max, 5_000_000);
  const text = await readBounded(file, cap);
  return parseBounded(text);
}

export async function saveJSON(file, x) {
  const dest = resolve(file);
  await mkdir(dirname(dest), {recursive: true});
  await writeFile(dest, JSON.stringify(x, null, 2) + '\n', {flag: 'wx'});
  return dest;
}

// Known local-runtime ports. Anything else needs an explicit allow.
export const ALLOWED_PORTS = new Set(['11434', '8080', '1234', '8000', '5000', '7860', '8188']);

// Endpoint policy: http, concrete loopback IP only, no credentials, path, query or fragment.
export function safeUrl(endpoint, {allowPort = false} = {}) {
  let u;
  try { u = new URL(endpoint); } catch { throw new Error('Invalid runtime endpoint URL'); }
  assert(u.protocol === 'http:', 'Only http loopback is allowed');
  assert(['127.0.0.1', '[::1]'].includes(u.hostname), 'Non-loopback runtime endpoint blocked');
  assert(!u.username && !u.password && !u.search && !u.hash && u.pathname === '/', 'Runtime endpoint must be a bare loopback origin without credentials/path/query');
  const port = u.port || '80';
  assert(allowPort || ALLOWED_PORTS.has(port), `Port ${port} is not in the runtime allow-list. Pass --allow-port to use it.`);
  u.privilegedPort = Number(port) < 1024;
  return u;
}

export function redact(text) { return redactSecrets(text); }

export const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
// C0 controls and bidirectional-override characters are removed from text that reaches reports.
const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/g;
// Markdown table/inline safety: neutralise pipes, newlines, HTML and control characters.
export const markdownSafe = v => redact(String(v ?? '')).replace(CONTROLS, '').replace(/\r?\n/g, ' ').replaceAll('|', '\\|').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const cleanText = (v, max = 120) => redact(String(v ?? '')).replace(CONTROLS, ' ').replace(/[\r\n\t]/g, ' ').trim().slice(0, max);

export const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
export function median(xs) { const a = [...xs].sort((x, y) => x - y), m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
export function summary(xs) {
  assert(Array.isArray(xs) && xs.length > 0, 'At least one sample required');
  const a = [...xs].sort((x, y) => x - y), m = mean(xs);
  const stdev = xs.length > 1 ? Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - 1)) : 0;
  return {samples: a.length, mean: m, median: median(xs), p95: a[Math.ceil(0.95 * a.length) - 1], min: a[0], max: a.at(-1), stdev};
}
