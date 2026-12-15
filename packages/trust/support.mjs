// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Local support notes. This module does not open a socket, a browser, or a child process.

import os from 'node:os';
import path from 'node:path';
import {assertSafeZipName} from './zip-store.mjs';

const GITHUB_NEW = 'https://github.com/shahvatsalofficial/localsutra-ai/issues/new';
const FIELD_ORDER = ['private-key', 'aws-access-key', 'secret-key', 'github-pat', 'hex-private-key', 'ipv6', 'ipv4', 'home-path', 'hostname', 'username'];
const BUILTIN = {2: 'usage', 3: 'unsafe', 4: 'seal'};

export function hostIdentity() {
  let username = '';
  try { username = os.userInfo().username || ''; } catch { username = ''; }
  return {username, hostname: os.hostname() || '', homedir: os.homedir() || ''};
}

export function docAnchor(heading) {
  return String(heading ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function normalizeErrorCode(code) {
  const s = String(code ?? '').trim().slice(0, 80);
  const match = s.match(/^(?:exit[- ]?)?(\d{1,3})$/i);
  return match ? String(Number(match[1])) : s;
}

function push(removed, field, count) {
  if (count > 0) removed.push({field, count});
}

export function sortRemoved(removed) {
  return [...removed].sort((a, b) => FIELD_ORDER.indexOf(a.field) - FIELD_ORDER.indexOf(b.field));
}

function absorb(target, items) {
  for (const item of items) {
    const hit = target.find(row => row.field === item.field);
    if (hit) hit.count += item.count;
    else target.push({field: item.field, count: item.count});
  }
}

function countLiteral(text, needle) {
  if (!needle || needle.length < 2) return 0;
  const lower = text.toLowerCase();
  const want = needle.toLowerCase();
  let n = 0;
  let at = 0;
  while ((at = lower.indexOf(want, at)) !== -1) { n += 1; at += want.length; }
  return n;
}

function replaceLiteral(text, needle, replacement) {
  if (!needle || needle.length < 2) return text;
  const lower = text.toLowerCase();
  const want = needle.toLowerCase();
  let out = '';
  let i = 0;
  let at = lower.indexOf(want);
  while (at !== -1) {
    out += text.slice(i, at) + replacement;
    i = at + needle.length;
    at = lower.indexOf(want, i);
  }
  return out + text.slice(i);
}

function applyRegex(text, re, field, removed) {
  re.lastIndex = 0;
  const matches = text.match(re);
  re.lastIndex = 0;
  const count = matches ? matches.length : 0;
  if (count) text = text.replace(re, `[REDACTED:${field}]`);
  push(removed, field, count);
  return text;
}

function isIpv6(token) {
  if ((token.match(/:/g) || []).length < 2) return false;
  if (!/^[0-9a-fA-F:]+$/.test(token)) return false;
  if (token.includes('::')) return true;
  const parts = token.split(':');
  if (parts.some(part => part === '' || !/^[0-9a-fA-F]{1,4}$/.test(part))) return false;
  if (parts.length === 8) return true;
  return parts.some(part => /[a-fA-F]/.test(part));
}

function maskIpv6(text, removed) {
  const re = /(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}/g;
  let count = 0;
  const next = text.replace(re, token => {
    if (!isIpv6(token)) return token;
    count += 1;
    return '[REDACTED:ipv6]';
  });
  push(removed, 'ipv6', count);
  return next;
}

function homeNeedles(homedir) {
  const clean = String(homedir ?? '').replace(/[\\/]+$/, '');
  if (clean.length < 3) return [];
  const win = clean.replaceAll('/', '\\');
  const posix = clean.replaceAll('\\', '/');
  const doubled = win.replaceAll('\\', '\\\\');
  return [...new Set([clean, win, posix, doubled])].sort((a, b) => b.length - a.length);
}

export function redactSupportText(input, identity = {}) {
  let text = String(input ?? '').slice(0, 16000);
  const removed = [];
  text = applyRegex(text, /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, 'private-key', removed);
  text = applyRegex(text, /\bAKIA[0-9A-Z]{16}\b/g, 'aws-access-key', removed);
  text = applyRegex(text, /\bsk-[A-Za-z0-9_-]{8,}/g, 'secret-key', removed);
  text = applyRegex(text, /\bgithub_pat_[A-Za-z0-9_]{10,}/g, 'github-pat', removed);
  text = applyRegex(text, /(?<![0-9a-fA-F])(?:0x)?[0-9a-fA-F]{64}(?![0-9a-fA-F])/g, 'hex-private-key', removed);
  text = maskIpv6(text, removed);
  text = applyRegex(text, /(?<!\d)(?:(?:25[0-5]|2[0-4]\d|[01]?\d\d?)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d\d?)(?!\d)/g, 'ipv4', removed);

  const username = String(identity.username ?? '');
  const hostname = String(identity.hostname ?? '');
  const userCount = username.length >= 2 ? countLiteral(text, username) : 0;
  const hostCount = hostname.length >= 2 ? countLiteral(text, hostname) : 0;
  if (hostCount) {
    text = replaceLiteral(text, hostname, '[REDACTED:hostname]');
    push(removed, 'hostname', hostCount);
  }
  if (userCount) {
    text = replaceLiteral(text, username, '[REDACTED:username]');
    push(removed, 'username', userCount);
  }

  let homeCount = 0;
  for (const needle of homeNeedles(identity.homedir)) {
    const n = countLiteral(text, needle);
    if (!n) continue;
    homeCount += n;
    text = replaceLiteral(text, needle, '[REDACTED:home]');
  }
  text = applyRegex(text, /[A-Za-z]:\\+Users\\+[^\s\\/]+/gi, 'home-path', removed);
  text = applyRegex(text, /\/(?:Users|home)\/[^\s/]+/g, 'home-path', removed);
  if (homeCount) push(removed, 'home-path', homeCount);
  return {text, removed: sortRemoved(mergeHome(removed))};
}

function mergeHome(removed) {
  const home = removed.filter(row => row.field === 'home-path');
  if (home.length < 2) return removed;
  const count = home.reduce((sum, row) => sum + row.count, 0);
  return [...removed.filter(row => row.field !== 'home-path'), {field: 'home-path', count}];
}

function splitRow(line) {
  if (!line.startsWith('|')) return null;
  return line.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim().replace(/^`+|`+$/g, ''));
}

export function mapErrorCodes(docText) {
  const map = new Map();
  if (!docText) return map;
  let anchor = null;
  for (const line of String(docText).split(/\n/)) {
    const heading = line.match(/^#{1,4} (.+)/);
    if (heading) { anchor = docAnchor(heading[1]); continue; }
    const cells = splitRow(line.trim());
    if (!cells || !anchor) continue;
    const key = cells[0];
    if (!key || key === 'Exit' || key === 'Code' || /^:?-+:?$/.test(key)) continue;
    const plain = (cells[1] || '').replace(/\s+/g, ' ').slice(0, 180);
    map.set(key, {anchor, plain});
  }
  return map;
}

export function describeErrorCode(code, docText) {
  const key = normalizeErrorCode(code);
  const fromDoc = mapErrorCodes(docText).get(key);
  if (fromDoc) {
    return {code: key, anchor: fromDoc.anchor, label: BUILTIN[key] || fromDoc.plain || null, source: 'doc'};
  }
  if (Object.hasOwn(BUILTIN, key)) return {code: key, anchor: null, label: BUILTIN[key], source: 'builtin'};
  return {code: key, anchor: null, label: null, source: 'none'};
}

function cell(value) {
  const shown = String(value ?? '').replace(/[\r\n|]/g, ' ').trim();
  return shown || '(not given)';
}

function fence(text) {
  const body = text.length ? text : '(none)';
  const mark = body.includes('```') ? '~~~~' : '```';
  return `${mark}text\n${body}\n${mark}`;
}

export function buildIssueMarkdown({version, platform, node, command = '', code = '', error = '', identity = {}, docText = null}) {
  const removed = [];
  const commandRed = redactSupportText(command, identity);
  const codeRed = redactSupportText(code, identity);
  const errorRed = redactSupportText(error, identity);
  absorb(removed, commandRed.removed);
  absorb(removed, codeRed.removed);
  absorb(removed, errorRed.removed);
  const described = describeErrorCode(codeRed.text, docText);
  const lines = [
    '# LocalSutra support note',
    '',
    'This note was built on this machine. LocalSutra did not open a browser, send a request, or upload this text.',
    '',
    '| Field | Value |',
    '|---|---|',
    `| Version | ${cell(version)} |`,
    `| Platform | ${cell(platform)} |`,
    `| Node | ${cell(node)} |`,
    `| Command | ${cell(commandRed.text)} |`,
    `| Error code | ${cell(codeRed.text)} |`,
    ''
  ];
  if (described.label) lines.push(`Meaning: ${described.label}`, '');
  if (described.anchor) lines.push(`Doc: documents/md/18-error-codes.md#${described.anchor}`, '');
  lines.push('## Detail', '', fence(errorRed.text), '');
  return {markdown: lines.join('\n'), removed: sortRemoved(removed), described};
}

function titlePiece(value, identity) {
  const cleaned = redactSupportText(value, identity).text.replace(/[^A-Za-z0-9_-]/g, '');
  return cleaned.slice(0, 40);
}

export function githubIssueUrl({command = '', code = '', identity = {}} = {}) {
  const bits = [titlePiece(command, identity), titlePiece(code, identity)].filter(Boolean);
  const title = (bits.length ? `LocalSutra ${bits.join(' ')}` : 'LocalSutra support').slice(0, 72);
  return `${GITHUB_NEW}?title=${encodeURIComponent(title)}`;
}

export const GITHUB_ISSUE_PASTE = 'Paste the note above into the issue body yourself. LocalSutra does not send it.';

export function assertSafeOutPath(filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0 || filePath.length > 240) throw new Error('Output path refused');
  if (filePath.includes('\0')) throw new Error('Output path refused');
  if (filePath.split(/[/\\]/).some(part => part === '..')) throw new Error('Path traversal refused');
}

export function assertSafeInclude(filePath, cwd) {
  assertSafeOutPath(filePath);
  const root = path.resolve(cwd || '.');
  const abs = path.resolve(root, filePath);
  const rel = path.relative(root, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Path traversal refused');
  return abs;
}

export function buildSupportBundle(opts) {
  const built = buildIssueMarkdown(opts);
  const removed = [...built.removed];
  const extras = [];
  for (const file of opts.files ?? []) {
    if (!file || file.name === 'issue.md' || file.name === 'manifest.json') throw new Error('Zip entry name refused');
    assertSafeZipName(file.name);
    const red = redactSupportText(file.text ?? '', opts.identity);
    absorb(removed, red.removed);
    const body = red.text.endsWith('\n') ? red.text : `${red.text}\n`;
    extras.push({name: file.name, data: body});
  }
  const names = ['issue.md', ...extras.map(file => file.name), 'manifest.json'];
  const manifest = {files: names, removed: sortRemoved(removed)};
  const entries = [
    {name: 'issue.md', data: built.markdown.endsWith('\n') ? built.markdown : `${built.markdown}\n`},
    ...extras,
    {name: 'manifest.json', data: `${JSON.stringify(manifest, null, 2)}\n`}
  ];
  return {entries, manifest, markdown: built.markdown};
}
