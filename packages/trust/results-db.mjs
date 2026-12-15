// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import os from 'node:os';
import {timingSafeEqual} from 'node:crypto';
import {canonical, hash, markdownSafe} from '../core/util.mjs';

export const TPS_MIN = 0.01;
export const TPS_MAX = 5000;
export const REQUIRED_SEEDS = 10;
export const REQUIRED_FAMILIES = 3;
const CONTEXT_MAX = 1_048_576;
const TEXT_MAX = 160;
const QUANT_MAX = 32;
const NOTE_MAX = 500;
const ENTRY_MAX = 1000;

const REASONS = ['schema', 'synthetic', 'personal-field', 'username', 'home-path', 'ip', 'shareSafe', 'tokensPerSec', 'seal'];
const ALLOWED = new Set(['gpu', 'model', 'quant', 'context', 'tokensPerSec', 'seal', 'shareSafe']);
const PERSONAL = {
  username: 'username',
  user: 'username',
  email: 'personal-field',
  mail: 'personal-field',
  home: 'home-path',
  homedir: 'home-path',
  homepath: 'home-path',
  ip: 'ip',
  ipaddress: 'ip',
  hostname: 'personal-field',
  host: 'personal-field',
  path: 'home-path',
  filepath: 'home-path',
  owner: 'personal-field',
  machine: 'personal-field',
  machinename: 'personal-field',
  computer: 'personal-field',
  computername: 'personal-field',
  address: 'personal-field',
  uid: 'personal-field',
  sid: 'personal-field',
  fullname: 'personal-field',
  name: 'personal-field'
};

const HOME = /(?:[A-Za-z]:[\\/]Users[\\/][^\\"'\s]+|\/Users\/[^/"'\s]+|\/home\/[^/"'\s]+|\/root\/[^/"'\s]+|~[\\/])/;
const IPV4 = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const HOST = /\b(?:[a-z0-9-]+\.)+(?:local|lan|internal|corp|home)\b/i;
const CONTROLS = /[\u0000-\u001f\u007f]/;
const QUANT = /^[A-Za-z0-9._+-]{1,32}$/;
const HEX64 = /^[0-9a-f]{64}$/;

let cachedUser;
function localUser() {
  if (cachedUser !== undefined) return cachedUser;
  try {
    const name = os.userInfo().username;
    cachedUser = typeof name === 'string' ? name : '';
  } catch {
    cachedUser = '';
  }
  return cachedUser;
}

function escapeRe(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsUser(text, user) {
  if (!user || user.length < 3) return false;
  return new RegExp(`(?:^|[^A-Za-z0-9._-])${escapeRe(user)}(?:$|[^A-Za-z0-9._-])`, 'i').test(text);
}

function scanText(set, value) {
  if (typeof value !== 'string') return;
  if (CONTROLS.test(value)) set.add('schema');
  if (HOME.test(value) || /(?:^|[\\/])\.\.(?:[\\/]|$)|[A-Za-z]:[\\/]/.test(value)) set.add('home-path');
  if (IPV4.test(value) || value.includes('::')) set.add('ip');
  if (EMAIL.test(value) || HOST.test(value)) set.add('personal-field');
  if (containsUser(value, localUser())) set.add('username');
}

function reasonsFrom(set) {
  return REASONS.filter(code => set.has(code));
}

function checkString(set, value, max, pattern) {
  if (typeof value !== 'string' || value.length < 1 || value.length > max || value !== value.trim()) set.add('schema');
  else if (pattern && !pattern.test(value)) set.add('schema');
  if (typeof value === 'string') scanText(set, value);
}

export function measurementSeal(entry) {
  return hash(canonical({
    context: entry.context,
    gpu: entry.gpu,
    model: entry.model,
    quant: entry.quant,
    shareSafe: entry.shareSafe,
    tokensPerSec: entry.tokensPerSec
  }));
}

function sealable(entry) {
  return typeof entry.gpu === 'string'
    && typeof entry.model === 'string'
    && typeof entry.quant === 'string'
    && typeof entry.context === 'number' && Number.isFinite(entry.context)
    && typeof entry.tokensPerSec === 'number' && Number.isFinite(entry.tokensPerSec)
    && typeof entry.shareSafe === 'boolean';
}

function sealMatches(entry) {
  if (typeof entry.seal !== 'string' || !HEX64.test(entry.seal)) return false;
  let expected;
  try { expected = measurementSeal(entry); } catch { return false; }
  if (expected.length !== entry.seal.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(entry.seal));
}

export function validateEntry(entry) {
  const set = new Set();
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    set.add('schema');
    return {ok: false, reasons: reasonsFrom(set)};
  }
  if (Object.hasOwn(entry, 'synthetic')) set.add(entry.synthetic === true ? 'synthetic' : 'schema');
  for (const key of Object.keys(entry)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') { set.add('schema'); continue; }
    const personal = PERSONAL[key.toLowerCase()];
    if (personal) { set.add(personal); continue; }
    if (key === 'synthetic') continue;
    if (!ALLOWED.has(key)) set.add('schema');
  }
  checkString(set, entry.gpu, TEXT_MAX);
  checkString(set, entry.model, TEXT_MAX);
  checkString(set, entry.quant, QUANT_MAX, QUANT);
  if (typeof entry.context !== 'number' || !Number.isInteger(entry.context) || entry.context < 1 || entry.context > CONTEXT_MAX) set.add('schema');
  if (typeof entry.tokensPerSec !== 'number') set.add('schema');
  else if (!Number.isFinite(entry.tokensPerSec) || entry.tokensPerSec < TPS_MIN || entry.tokensPerSec > TPS_MAX) set.add('tokensPerSec');
  if (entry.shareSafe !== true) set.add('shareSafe');
  if (sealable(entry)) { if (!sealMatches(entry)) set.add('seal'); }
  else if (typeof entry.seal !== 'string' || !HEX64.test(entry.seal)) set.add('seal');
  for (const value of Object.values(entry)) if (typeof value === 'string') scanText(set, value);
  return {ok: set.size === 0, reasons: reasonsFrom(set)};
}

export function validatePublished(doc) {
  const set = new Set();
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    set.add('schema');
    return {ok: false, reasons: reasonsFrom(set)};
  }
  if (doc.synthetic === true) set.add('synthetic');
  else if (Object.hasOwn(doc, 'synthetic')) set.add('schema');
  for (const key of Object.keys(doc)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') { set.add('schema'); continue; }
    const personal = PERSONAL[key.toLowerCase()];
    if (personal) { set.add(personal); continue; }
    if (key === 'synthetic') continue;
    if (key !== 'entries' && key !== 'note') set.add('schema');
    if (typeof doc[key] === 'string') scanText(set, doc[key]);
  }
  if (typeof doc.note !== 'string' || doc.note.length < 1 || doc.note.length > NOTE_MAX) set.add('schema');
  if (!Array.isArray(doc.entries)) set.add('schema');
  else if (doc.entries.length > ENTRY_MAX) set.add('schema');
  else for (const entry of doc.entries) for (const code of validateEntry(entry).reasons) set.add(code);
  return {ok: set.size === 0, reasons: reasonsFrom(set)};
}

export function acceptanceStatus(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const families = new Set(list.map(entry => (entry && typeof entry.gpu === 'string' ? entry.gpu : ''))).size;
  const seeds = list.length;
  return {
    seeds,
    families,
    requiredSeeds: REQUIRED_SEEDS,
    requiredFamilies: REQUIRED_FAMILIES,
    met: seeds >= REQUIRED_SEEDS && families >= REQUIRED_FAMILIES
  };
}

function cell(value) {
  if (value === undefined || value === null) return '';
  return markdownSafe(value);
}

export function formatResults(doc) {
  const entries = Array.isArray(doc?.entries) ? doc.entries : [];
  const status = acceptanceStatus(entries);
  const seedWord = status.seeds === 1 ? 'published entry' : 'published entries';
  const familyWord = status.families === 1 ? 'GPU family' : 'GPU families';
  const verdict = status.met ? 'met' : 'not met';
  const rows = entries.map(entry => {
    const rate = typeof entry.tokensPerSec === 'number' && Number.isFinite(entry.tokensPerSec) ? String(entry.tokensPerSec) : '';
    return `| user-submitted | ${cell(entry.gpu)} | ${cell(entry.model)} | ${cell(entry.quant)} | ${cell(entry.context)} | ${rate} | ${cell(entry.seal)} |`;
  });
  return [
    'label: user-submitted',
    '',
    '| label | gpu | model | quant | context | tokensPerSec | seal |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    `published entries: ${status.seeds}`,
    `gpu families: ${status.families}`,
    `acceptance: "ten seeds from three GPU families" is ${verdict} (${status.seeds} ${seedWord}, ${status.families} ${familyWord})`,
    `note: ${typeof doc?.note === 'string' ? doc.note : ''}`
  ].join('\n');
}
