// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import {createHash, randomBytes} from 'node:crypto';
import os from 'node:os';
import {redact as redactSecrets} from '../core/util.mjs';

export const PRIVACY_LEVELS = Object.freeze(['minimal', 'standard', 'full']);

const MAX_DEPTH = 32;
const MAX_STRING = 200_000;
const MAX_HITS = 500;

const MODEL_EXT = 'gguf|safetensors|ggml|onnx|pt|pth|ckpt|bin';

/**
 * SHA-256 of the decoded salt bytes followed by the UTF-8 prompt. No separator.
 * Salt is hex for at least 16 bytes. An empty salt is refused.
 * @param {string} prompt
 * @param {string} salt
 * @returns {string}
 */
export function saltedPromptHash(prompt, salt) {
  if (salt == null || salt === '') throw new Error('salt is required');
  if (typeof salt !== 'string' || !/^(?:[0-9a-fA-F]{2}){16,}$/.test(salt)) {
    throw new Error('salt must be hex for at least 16 bytes');
  }
  if (typeof prompt !== 'string') throw new Error('prompt must be a string');
  if (prompt.length > MAX_STRING) throw new Error('prompt is too long');
  return createHash('sha256').update(Buffer.from(salt, 'hex')).update(prompt, 'utf8').digest('hex');
}

let reportSalt = null;

/** Salt stays in this process. It is not written into the report and not written to disk. */
export function reportPromptHash(prompt) {
  const fromEnv = process.env.LOCALSUTRA_PROMPT_SALT;
  if (typeof fromEnv === 'string' && /^(?:[0-9a-fA-F]{2}){16,}$/.test(fromEnv)) reportSalt = fromEnv.toLowerCase();
  if (!reportSalt) reportSalt = randomBytes(16).toString('hex');
  return saltedPromptHash(prompt, reportSalt);
}

/**
 * @param {string} text
 * @param {{user?: string, host?: string, home?: string}} [identity]
 * @returns {{kind: 'username'|'hostname'|'home', index: number, length: number}[]}
 */
export function scanForPersonal(text, identity = {}) {
  const s = String(text ?? '');
  const hits = [];
  const push = (kind, needle) => {
    if (hits.length >= MAX_HITS) return;
    if (typeof needle !== 'string' || needle.length === 0) return;
    const lowerNeedle = needle.toLowerCase();
    if (lowerNeedle.length !== needle.length) return;
    const lower = s.toLowerCase();
    if (lower.length !== s.length) return;
    let from = 0;
    while (hits.length < MAX_HITS) {
      const index = lower.indexOf(lowerNeedle, from);
      if (index < 0) break;
      hits.push({kind, index, length: needle.length});
      from = index + needle.length;
    }
  };
  push('username', identity.user ?? '');
  push('hostname', identity.host ?? '');
  for (const home of homeVariants(identity.home ?? '')) push('home', home);
  hits.sort((a, b) => a.index - b.index || a.kind.localeCompare(b.kind));
  return hits;
}

/**
 * True when a path segment is Dropbox, OneDrive, or iCloud, or a `.git` directory
 * is an ancestor segment of the path. Path string only: no disk walk and no network.
 * @param {string} p
 * @returns {boolean}
 */
export function warnSyncedPath(p) {
  if (typeof p !== 'string' || p.length === 0 || p.length > 4096) return false;
  const parts = p.split(/[\\/]+/).filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    if (isCloudSegment(parts[i])) return true;
    if (i < parts.length - 1 && parts[i].toLowerCase() === '.git') return true;
  }
  return false;
}

/**
 * Copy a report and set `privacyLevel`. `minimal` and `standard` redact strings.
 * `full` keeps the values. The input object is not mutated.
 * @param {object} value
 * @param {'minimal'|'standard'|'full'} [level]
 * @param {{user?: string, host?: string, home?: string}} [identity] current machine when omitted
 */
export function applyPrivacyLevel(value, level = 'standard', identity) {
  if (!PRIVACY_LEVELS.includes(level)) throw new Error('privacy level must be minimal, standard, or full');
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('privacy target must be an object');
  const id = resolveIdentity(identity);
  const copy = structuredClone(value);
  if (level === 'full') {
    copy.privacyLevel = 'full';
    return copy;
  }
  const users = extraUsers(copy);
  if (id.user) users.push(id.user);
  const tokens = buildTokens(id, users);
  mutate(copy, level, id, tokens, users, 0);
  copy.privacyLevel = level;
  return copy;
}

function resolveIdentity(identity) {
  const base = identity === undefined ? machineIdentity() : (identity ?? {});
  return {
    user: typeof base.user === 'string' ? base.user : '',
    host: typeof base.host === 'string' ? base.host : '',
    home: typeof base.home === 'string' ? base.home : ''
  };
}

function machineIdentity() {
  let user = '';
  let home = '';
  try {
    const info = os.userInfo();
    user = typeof info.username === 'string' ? info.username : '';
    home = typeof info.homedir === 'string' ? info.homedir : '';
  } catch { /* host has no user entry */ }
  if (!home) {
    try { home = os.homedir(); } catch { home = ''; }
  }
  let host = '';
  try { host = os.hostname() || ''; } catch { host = ''; }
  return {user, host, home};
}

function homeVariants(home) {
  if (typeof home !== 'string' || home.length < 3) return [];
  const trimmed = home.replace(/[\\/]+$/, '');
  if (trimmed.length < 3) return [];
  return [...new Set([trimmed, trimmed.replaceAll('\\', '/'), trimmed.replaceAll('/', '\\')])];
}

function isCloudSegment(seg) {
  const s = seg.toLowerCase();
  if (s === 'dropbox' || s === 'icloud' || s === 'icloud drive') return true;
  return s === 'onedrive' || s.startsWith('onedrive ') || s.startsWith('onedrive-');
}

function containsNeedle(text, needles) {
  const low = text.toLowerCase();
  if (low.length !== text.length) return false;
  return needles.some(n => {
    if (typeof n !== 'string' || n.length === 0) return false;
    const needle = n.toLowerCase();
    return needle.length === n.length && low.includes(needle);
  });
}

function pickToken(label, needles) {
  const candidates = [`[${label}]`, `#${label}#`, `‹${label}›`, `\uE000${label.length}\uE001`];
  for (const token of candidates) {
    if (!containsNeedle(token, needles)) return token;
  }
  return '\uE000\uE000';
}

function extraUsers(value) {
  const found = new Set();
  const patterns = [/[A-Za-z]:\\Users\\([^\\]{3,80})/g, /\/Users\/([^/\s]{3,80})/g, /\/home\/([^/\s]{3,80})/g];
  const harvest = text => {
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      for (const match of text.matchAll(pattern)) found.add(match[1]);
    }
  };
  const visit = (node, depth) => {
    if (depth > MAX_DEPTH) return;
    if (typeof node === 'string') { harvest(node); return; }
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const item of node) visit(item, depth + 1); return; }
    for (const key of Object.keys(node)) {
      harvest(key);
      visit(node[key], depth + 1);
    }
  };
  visit(value, 0);
  return [...found];
}

function buildTokens(id, users) {
  const needles = [id.user, id.host, ...users, ...homeVariants(id.home)];
  return {
    user: pickToken('user', needles),
    host: pickToken('host', needles),
    home: pickToken('home', needles),
    path: pickToken('path', needles),
    address: pickToken('address', needles),
    model: pickToken('model-file', needles)
  };
}

function pairsFor(level, id, tokens, users) {
  const pairs = homeVariants(id.home).map(needle => ({needle, token: tokens.home}));
  for (const user of users) {
    if (user) pairs.push({needle: user, token: tokens.user});
  }
  if (level === 'minimal' && id.host) pairs.push({needle: id.host, token: tokens.host});
  return pairs;
}

function maskLiterals(text, pairs) {
  const needles = [];
  for (const pair of pairs) {
    if (typeof pair.needle !== 'string' || pair.needle.length === 0) continue;
    const lower = pair.needle.toLowerCase();
    if (lower.length !== pair.needle.length) continue;
    needles.push({lower, length: pair.needle.length, token: pair.token});
  }
  if (needles.length === 0) return text;
  const lowerText = text.toLowerCase();
  if (lowerText.length !== text.length) return text;
  let out = '';
  for (let i = 0; i < text.length;) {
    let best = null;
    for (const needle of needles) {
      if (lowerText.startsWith(needle.lower, i) && (!best || needle.length > best.length)) best = needle;
    }
    if (best) {
      out += best.token;
      i += best.length;
    } else {
      out += text[i];
      i += 1;
    }
  }
  return out;
}

function isAbsolutePath(s) {
  return /^[A-Za-z]:[\\/]/.test(s) || /^\\\\[^\\]/.test(s) || /^\/(?!\/)/.test(s);
}

function maskIpv6(text, token) {
  const re = /(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){1,5}(?::[0-9a-f]{1,4}){1,2}|(?:[0-9a-f]{1,4}:){1,4}(?::[0-9a-f]{1,4}){1,3}|(?:[0-9a-f]{1,4}:){1,3}(?::[0-9a-f]{1,4}){1,4}|(?:[0-9a-f]{1,4}:){1,2}(?::[0-9a-f]{1,4}){1,5}|[0-9a-f]{1,4}:(?::[0-9a-f]{1,4}){1,6}|(?:[0-9a-f]{1,4}:){1,7}:|:(?::[0-9a-f]{1,4}){1,7}|::/gi;
  return text.replace(re, token);
}

function redactString(text, level, id, tokens, users) {
  if (text.length > MAX_STRING) throw new Error('String is too long to redact');
  let s = redactSecrets(text);
  if (level === 'minimal' && isAbsolutePath(s)) return tokens.path;
  s = maskLiterals(s, pairsFor(level, id, tokens, users));
  const home = tokens.home;
  s = s.replace(/[A-Za-z]:\\Users\\[^\\]+/g, home);
  s = s.replace(/\/Users\/[^/\s]+/g, home);
  s = s.replace(/(^|[\s"'(=])\/home\/[^/\s]+/g, (full, lead) => `${lead}${home}`);
  if (level === 'minimal') {
    s = s.replace(/\\\\(?:[^\\/:*?"<>|\r\n]+\\)+[^\\/:*?"<>|\r\n\s]*/g, tokens.path);
    s = s.replace(/[A-Za-z]:\\(?:[^\\/:*?"<>|\r\n]*\\)*[^\\/:*?"<>|\r\n\s]*/g, tokens.path);
    s = s.replace(/(^|[\s"'(=])\/(?!\/)[^\s"'<>]*/g, (full, lead) => `${lead}${tokens.path}`);
    const model = new RegExp(`(^|[\\\\/\\s"'(=])([\\w.+-]{1,180}\\.(?:${MODEL_EXT}))(?=$|[\\s"'\\\\/)<>,;])`, 'gi');
    s = s.replace(model, (full, lead) => `${lead}${tokens.model}`);
    s = maskIpv6(s, tokens.address);
    s = s.replace(/\b(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\b/g, tokens.address);
  }
  s = maskLiterals(s, pairsFor(level, id, tokens, users).filter(pair => pair.token !== tokens.home));
  return s;
}

function mutate(value, level, id, tokens, users, depth) {
  if (depth > MAX_DEPTH) throw new Error('Report is too deep to redact');
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      if (typeof item === 'string') value[i] = redactString(item, level, id, tokens, users);
      else if (item && typeof item === 'object') mutate(item, level, id, tokens, users, depth + 1);
    }
    return;
  }
  for (const key of Object.keys(value)) {
    const item = value[key];
    let next = item;
    if (typeof item === 'string') next = redactString(item, level, id, tokens, users);
    else if (item && typeof item === 'object') mutate(item, level, id, tokens, users, depth + 1);
    const nextKey = key === 'privacyLevel' ? key : redactString(key, level, id, tokens, users);
    if (nextKey !== key) delete value[key];
    value[nextKey] = next;
  }
}
