// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Re-seals fixtures/intel/gpu-table.json after a hand edit, after validating every entry.
//   node scripts/intel-gpu-table.mjs          re-seal in place
//   node scripts/intel-gpu-table.mjs --check  verify only (exit 1 when invalid or unsealed)
// The table is price-free by design. A validation failure never writes the file.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {seal, verifySeal} from '../packages/core/util.mjs';

export const SCHEMA = 'localsutra.intel-gpus.v1';
const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/intel/gpu-table.json');
const ID = /^[a-z0-9][a-z0-9-]{1,63}$/;

export function validateTable(t) {
  const errors = [];
  if (!t || typeof t !== 'object' || Array.isArray(t)) return ['table must be an object'];
  if (t.schema !== SCHEMA) errors.push(`schema must be ${SCHEMA}`);
  if (typeof t.notice !== 'string' || !t.notice) errors.push('notice is required');
  if (!Array.isArray(t.entries) || t.entries.length < 1 || t.entries.length > 500) return [...errors, 'entries must hold 1..500 items'];
  const seen = new Set();
  for (const [i, e] of t.entries.entries()) {
    const at = `entries[${i}]`;
    if (!e || typeof e !== 'object') { errors.push(`${at} must be an object`); continue; }
    if (JSON.stringify(e).toLowerCase().match(/price|usd|\$|msrp/)) errors.push(`${at} mentions price; the table is price-free`);
    if (!ID.test(e.id ?? '')) errors.push(`${at}.id invalid`); else if (seen.has(e.id)) errors.push(`${at}.id duplicate`); else seen.add(e.id);
    if (typeof e.name !== 'string' || !e.name || e.name.length > 80) errors.push(`${at}.name invalid`);
    if (!['nvidia', 'amd', 'apple'].includes(e.vendor)) errors.push(`${at}.vendor invalid`);
    if (!['consumer', 'datacenter', 'apple-silicon'].includes(e.class)) errors.push(`${at}.class invalid`);
    const bw = e.bandwidthGBs;
    if (!(Number.isFinite(bw) && bw > 0 && bw <= 20000)) errors.push(`${at}.bandwidthGBs invalid`);
    const hasV = e.vramGB !== undefined, hasU = e.unifiedMemoryGB !== undefined;
    if (hasV === hasU) errors.push(`${at} needs exactly one of vramGB or unifiedMemoryGB`);
    if (hasV && !(Number.isFinite(e.vramGB) && e.vramGB >= 1 && e.vramGB <= 1024)) errors.push(`${at}.vramGB invalid`);
    if (hasU && !(Array.isArray(e.unifiedMemoryGB) && e.unifiedMemoryGB.length >= 1 && e.unifiedMemoryGB.every(v => Number.isFinite(v) && v >= 1 && v <= 2048))) errors.push(`${at}.unifiedMemoryGB invalid`);
    let ok = false;
    try { const u = new URL(e.source?.url); ok = u.protocol === 'https:' && !u.username && !u.password && /^\d{4}-\d{2}-\d{2}$/.test(e.source?.retrieved ?? ''); } catch { /* invalid */ }
    if (!ok) errors.push(`${at}.source needs an https url and retrieved YYYY-MM-DD`);
  }
  return errors;
}

export function resealTable(raw) {
  const {evidence: _e, canonicalVersion: _c, ...bare} = raw;
  const errors = validateTable(bare);
  if (errors.length) throw new Error(`gpu table invalid: ${errors.join('; ')}`);
  return seal(bare);
}

export function main(argv = process.argv.slice(2), file = FILE, log = console.log) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (argv.includes('--check')) {
    const errors = validateTable(raw), sealed = verifySeal(raw);
    log(JSON.stringify({file: path.basename(file), valid: errors.length === 0, sealed, errors}));
    return errors.length === 0 && sealed ? 0 : 1;
  }
  const sealed = resealTable(raw);
  fs.writeFileSync(file, JSON.stringify(sealed, null, 1) + '\n');
  log(`sealed ${sealed.entries.length} entries sha256=${sealed.evidence.sha256}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
