// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readdirSync, readFileSync, realpathSync, statSync} from 'node:fs';

/** Repo root when the caller does not pass one. */
const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;
const MAX_BYTES = 512_000;
const MAX_HITS = 80;

/**
 * `{plain:true}` is how the CLI lead applies NO_COLOR and `--plain`.
 * This module does not read the environment and does not use the network.
 */

function resolveRoot(root) {
  try { return realpathSync(root); }
  catch { return null; }
}

function insideRoot(rootReal, abs) {
  let real;
  try { real = realpathSync(abs); }
  catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    return null;
  }
  const rel = path.relative(rootReal, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return real;
}

function readBounded(real) {
  let st;
  try { st = statSync(real); }
  catch { return null; }
  if (!st.isFile() || st.size > MAX_BYTES) return null;
  try { return readFileSync(real, 'utf8'); }
  catch { return null; }
}

function h1(text) {
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^# ([^#].*)$/.exec(line);
    if (m) return m[1].trim();
  }
  return '';
}

function atxHeadings(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^#{1,6}[ \t]+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push(m[1].trim());
  }
  return out;
}

function mdDir(rootReal) {
  return path.join(rootReal, 'documents', 'md');
}

function chapterFiles(rootReal) {
  const dir = mdDir(rootReal);
  let names;
  try { names = readdirSync(dir); }
  catch { return []; }
  const out = [];
  for (const name of names) {
    if (name !== path.basename(name)) continue;
    if (!name.endsWith('.md')) continue;
    const slug = name.slice(0, -3);
    if (!SLUG.test(slug)) continue;
    const real = insideRoot(rootReal, path.join(dir, name));
    if (!real) continue;
    out.push({slug, real});
  }
  out.sort((a, b) => a.slug.localeCompare(b.slug));
  return out;
}

function topicList(rootReal) {
  const lines = [];
  for (const item of chapterFiles(rootReal)) {
    const text = readBounded(item.real);
    const title = text == null ? item.slug : (h1(text) || item.slug);
    lines.push(`${item.slug} - ${title}`);
    if (lines.length >= MAX_HITS) break;
  }
  return lines.join('\n');
}

function missingTopic(topic, rootReal) {
  const shown = String(topic ?? '').replace(/[\r\n\0]/g, ' ').slice(0, 80);
  const list = topicList(rootReal);
  return `404 No document for "${shown}".\n\n${list}${list ? '\n' : ''}`;
}

/**
 * Strip a small set of Markdown marks. A string with none of those marks
 * is returned unchanged, including its newlines.
 * @param {string} src
 */
export function toPlain(src) {
  if (typeof src !== 'string') return '';
  if (!/[#*_`>\[\]!]/.test(src) && !src.includes('```')) return src;
  const nl = src.includes('\r\n') ? '\r\n' : '\n';
  const ended = src.endsWith('\n');
  const lines = src.split(/\r?\n/);
  if (ended) lines.pop();
  let inFence = false;
  const out = [];
  for (const line of lines) {
    if (/^```/.test(line)) { inFence = !inFence; continue; }
    if (inFence) { out.push(line); continue; }
    let s = line.replace(/^#{1,6}[ \t]+/, '');
    s = s.replace(/^>[ \t]?/, '');
    s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    s = s.replace(/`([^`]+)`/g, '$1');
    s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
    s = s.replace(/__([^_]+)__/g, '$1');
    s = s.replace(/(^|[^\w*])\*(\S(?:[^*\n]*\S)?)\*(?!\*)/g, '$1$2');
    s = s.replace(/(^|[^_\w])_(\S(?:[^_\n]*\S)?)_(?!_)/g, '$1$2');
    out.push(s);
  }
  let text = out.join(nl);
  if (ended) text += nl;
  return text;
}

function optionsFrom(rootOrOptions, options) {
  let root = DEFAULT_ROOT;
  let plain = false;
  const take = (value) => {
    if (typeof value === 'string' && value) root = value;
    else if (value && typeof value === 'object') {
      if (typeof value.root === 'string' && value.root) root = value.root;
      if (value.plain === true) plain = true;
    }
  };
  take(rootOrOptions);
  take(options);
  return {root, plain};
}

/**
 * Markdown for a `documents/md/<slug>.md` chapter.
 * A missing or empty topic returns a short list (missing topics start with `404`).
 * @param {string} topic
 * @param {string|{root?: string, plain?: boolean}} [rootOrOptions]
 * @param {{plain?: boolean, root?: string}} [options]
 * @returns {string}
 */
export function helpTopic(topic, rootOrOptions, options) {
  const {root, plain} = optionsFrom(rootOrOptions, options);
  const rootReal = resolveRoot(root);
  if (!rootReal) return '404 Root not found.\n';
  const slug = typeof topic === 'string' ? topic.trim() : '';
  if (!slug) {
    const list = topicList(rootReal);
    const body = list ? `Topics:\n\n${list}\n` : 'Topics:\n\n(none)\n';
    return plain ? toPlain(body) : body;
  }
  if (!SLUG.test(slug)) return plain ? toPlain(missingTopic(slug, rootReal)) : missingTopic(slug, rootReal);
  const real = insideRoot(rootReal, path.join(mdDir(rootReal), `${slug}.md`));
  if (!real) return plain ? toPlain(missingTopic(slug, rootReal)) : missingTopic(slug, rootReal);
  const text = readBounded(real);
  if (text == null) return plain ? toPlain(missingTopic(slug, rootReal)) : missingTopic(slug, rootReal);
  return plain ? toPlain(text) : text;
}

function corpus(rootReal) {
  const items = [];
  const readmeReal = insideRoot(rootReal, path.join(rootReal, 'README.md'));
  if (readmeReal) {
    const text = readBounded(readmeReal);
    if (text != null) items.push({title: h1(text) || 'README', text});
  }
  for (const item of chapterFiles(rootReal)) {
    const text = readBounded(item.real);
    if (text == null) continue;
    items.push({title: h1(text) || item.slug, text});
  }
  return items;
}

/**
 * Titles and ATX headings whose document text contains `q`.
 * Searches `README.md` and `documents/md/*.md` on disk. No network.
 * @param {string} q
 * @param {string} [root]
 * @returns {string[]}
 */
export function searchDocs(q, root = DEFAULT_ROOT) {
  if (typeof q !== 'string') return [];
  const query = q.trim();
  if (!query || query.length > 200 || /[\0\r\n]/.test(query)) return [];
  const rootReal = resolveRoot(root);
  if (!rootReal) return [];
  const needle = query.toLowerCase();
  const hits = [];
  const seen = new Set();
  const add = (title) => {
    if (!title || seen.has(title) || hits.length >= MAX_HITS) return;
    seen.add(title);
    hits.push(title);
  };
  for (const item of corpus(rootReal)) {
    const lower = item.text.toLowerCase();
    if (lower.includes(needle) || item.title.toLowerCase().includes(needle)) add(item.title);
    for (const heading of atxHeadings(item.text)) {
      if (heading.toLowerCase().includes(needle)) add(heading);
    }
  }
  return hits;
}

export {DEFAULT_ROOT as repoRoot};
