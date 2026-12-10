// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
//
// Optional local history of sealed reports. OFF by default: it is enabled only by an explicit directory
// (--history-dir, LOCALSUTRA_HISTORY_DIR, or `history --action init`). This module has no remote-access code at all
// and only uses the file system. Prompts and model output are never stored (they are not in reports; reports that carry such keys are refused).
import {lstat, mkdir, rename, unlink, rmdir, writeFile, readdir} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import path from 'node:path';
import {assert, seal, verifySeal, canonical, readBounded, parseBounded, cleanText, number} from './util.mjs';

export const HISTORY_SCHEMA = 'localsutra.history.v1';
export const DIFF_SCHEMA = 'localsutra.historydiff.v1';
export const SUMMARY_SCHEMA = 'localsutra.historysummary.v1';
const INDEX_SCHEMA = 'localsutra.historyindex.v1';

const SCHEMA_RE = /^localsutra\.[a-z][a-z0-9-]{0,39}\.v\d{1,3}$/;
const FILE_RE = /^\d{8}T\d{6}Z-[0-9a-f]{8}\.json$/;
const ID_RE = /^(localsutra\.[a-z][a-z0-9-]{0,39}\.v\d{1,3})\/(\d{8}T\d{6}Z-[0-9a-f]{8})$/;
const HEX64 = /^[0-9a-f]{64}$/;
const NOT_STORED_SCHEMAS = new Set([HISTORY_SCHEMA, DIFF_SCHEMA, SUMMARY_SCHEMA, INDEX_SCHEMA]);
const FORBIDDEN_KEYS = new Set(['prompt', 'output', 'response', 'completion', 'messages', 'generatedtext', 'outputtext']);
export const MAX_ENTRIES = 500;
const MAX_REPORT_BYTES = 5_000_000;
const MAX_INDEX_BYTES = 1_000_000;
const MAX_DEPTH = 12;
const MAX_ARRAY = 500;
const MAX_LEAVES = 5000;

// Fields that change on every run and are therefore never reported as a difference.
export const VOLATILE_KEYS = ['evidence', 'recordedAt', 'generatedAt', 'createdAt', 'updatedAt', 'capturedAt', 'startedAt', 'finishedAt', 'timestamp', 'at'];
export const VOLATILE_NOTE = `Excluded from every diff because they change on each run: keys named ${VOLATILE_KEYS.join(', ')} and any key ending in "At" or "Timestamp" (for example recordedAt).`;
const isVolatile = k => VOLATILE_KEYS.includes(k) || /[a-z](At|Timestamp)$/.test(k);

// ---------------------------------------------------------------- directory handling

export function resolveHistoryDir(option, env = process.env) {
  const raw = option ?? env?.LOCALSUTRA_HISTORY_DIR;
  if (raw === undefined || raw === null || raw === '' || raw === true) return null;
  assert(typeof raw === 'string' && raw.length <= 1000 && !raw.includes('\0'), 'History directory must be a short path');
  return path.resolve(raw);
}

async function statNoFollow(p) {
  try { return await lstat(p); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

async function ensureDir(p, create) {
  const st = await statNoFollow(p);
  if (st) {
    assert(!st.isSymbolicLink() && st.isDirectory(), 'History path must be a real directory, not a link or file');
    return;
  }
  assert(create, 'History directory does not exist. Run "history --action init" first.');
  await mkdir(p, {recursive: true, mode: 0o700});
}

async function writeAtomic(file, text) {
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, text, {flag: 'wx', mode: 0o600});
    await rename(tmp, file);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

function checkEntry(e) {
  const ok = e && typeof e === 'object' && typeof e.id === 'string' && ID_RE.test(e.id) && typeof e.schema === 'string' && SCHEMA_RE.test(e.schema) && e.id.startsWith(`${e.schema}/`) &&
    typeof e.recordedAt === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(e.recordedAt) && typeof e.sha256 === 'string' && HEX64.test(e.sha256) &&
    ['full', 'minimal'].includes(e.privacy) && Number.isSafeInteger(e.bytes) && e.bytes >= 0;
  assert(ok, 'History index is corrupt');
  return {id: e.id, schema: e.schema, recordedAt: e.recordedAt, sha256: e.sha256, privacy: e.privacy, bytes: e.bytes};
}

async function loadIndex(dir) {
  let text;
  try { text = await readBounded(path.join(dir, 'index.json'), MAX_INDEX_BYTES, 'History index is not a bounded regular file'); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const x = parseBounded(text);
  assert(x && x.schema === INDEX_SCHEMA && Array.isArray(x.entries) && x.entries.length <= MAX_ENTRIES * 2, 'History index is corrupt');
  return x.entries.map(checkEntry);
}

async function saveIndex(dir, entries) {
  const sorted = [...entries].sort(byTime);
  await writeAtomic(path.join(dir, 'index.json'), JSON.stringify({schema: INDEX_SCHEMA, entries: sorted}, null, 2) + '\n');
}

const byTime = (a, b) => (a.recordedAt < b.recordedAt ? -1 : a.recordedAt > b.recordedAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function entryFile(dir, id) {
  const m = ID_RE.exec(id);
  assert(m, 'Invalid history id');
  return path.join(dir, m[1], `${m[2]}.json`);
}

// Removes one file this tool created. Never follows links; never leaves the history directory.
async function removeEntryFile(dir, id) {
  const file = entryFile(dir, id);
  assert(FILE_RE.test(path.basename(file)) && path.dirname(path.dirname(file)) === dir, 'Refusing to delete outside the history directory');
  const st = await statNoFollow(file);
  if (!st) return 'missing';
  if (st.isSymbolicLink() || !st.isFile()) return 'skipped_not_regular_file';
  await unlink(file);
  return 'deleted';
}

// ---------------------------------------------------------------- flattening and summaries

function flatten(value, {numericOnly = false} = {}) {
  const out = new Map();
  let truncated = false;
  const esc = s => s.replaceAll('~', '~0').replaceAll('/', '~1');
  const walk = (v, p, depth) => {
    if (out.size >= MAX_LEAVES) { truncated = true; return; }
    if (v === null || typeof v !== 'object') {
      if (numericOnly && !(typeof v === 'number' && Number.isFinite(v))) return;
      out.set(p || '/', typeof v === 'string' ? cleanText(v, 200) : v);
      return;
    }
    if (depth >= MAX_DEPTH) { if (!numericOnly) out.set(p || '/', '[depth limit]'); truncated = true; return; }
    if (Array.isArray(v)) {
      if (v.length === 0 && !numericOnly) out.set(p || '/', '[]');
      if (v.length > MAX_ARRAY) truncated = true;
      v.slice(0, MAX_ARRAY).forEach((item, i) => walk(item, `${p}/${i}`, depth + 1));
      return;
    }
    const keys = Object.keys(v).filter(k => !isVolatile(k)).sort();
    if (keys.length === 0 && !numericOnly) out.set(p || '/', '{}');
    for (const k of keys) walk(v[k], `${p}/${esc(k)}`, depth + 1);
  };
  walk(value, '', 0);
  return {leaves: out, truncated};
}

function leavesOf(report) {
  if (report?.schema === SUMMARY_SCHEMA && report.fields && typeof report.fields === 'object') {
    return {leaves: new Map(Object.entries(report.fields)), truncated: false, schema: report.sourceSchema};
  }
  const f = flatten(report);
  return {...f, schema: report?.schema};
}

function hasForbiddenKey(v, depth = 0) {
  if (!v || typeof v !== 'object' || depth > MAX_DEPTH) return false;
  if (Array.isArray(v)) return v.slice(0, MAX_ARRAY).some(x => hasForbiddenKey(x, depth + 1));
  return Object.keys(v).some(k => (FORBIDDEN_KEYS.has(k.toLowerCase()) && typeof v[k] !== 'undefined' && v[k] !== null && v[k] !== '') || hasForbiddenKey(v[k], depth + 1));
}

export function summariseReport(report) {
  const {leaves} = flatten(report, {numericOnly: true});
  const fields = {};
  let n = 0;
  for (const [k, v] of leaves) { if (n++ >= 200) break; fields[k] = v; }
  return seal({
    schema: SUMMARY_SCHEMA, sourceSchema: report.schema, sourceSha256: report.evidence.sha256, privacy: 'minimal', fields,
    note: 'Numeric fields only, copied from the sealed source report. Text fields were dropped.'
  });
}

// ---------------------------------------------------------------- record / list / show

const stamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

export async function initHistory(dir) {
  assert(typeof dir === 'string' && dir, 'History directory required');
  const root = path.resolve(dir);
  await ensureDir(root, true);
  if (!(await statNoFollow(path.join(root, 'index.json')))) await saveIndex(root, []);
  return {dir: root, entries: (await loadIndex(root)).length};
}

export async function recordReport(dir, report, {privacy = 'full', now = () => new Date(), maxEntries = MAX_ENTRIES} = {}) {
  assert(dir, 'History is off. Pass --history-dir DIR, set LOCALSUTRA_HISTORY_DIR, or run "history --action init".');
  assert(['full', 'minimal'].includes(privacy), 'privacy must be full or minimal');
  number(maxEntries, 'maxEntries', 1, MAX_ENTRIES);
  assert(report && typeof report === 'object' && !Array.isArray(report) && typeof report.schema === 'string' && SCHEMA_RE.test(report.schema), 'Report has no valid localsutra schema');
  assert(!NOT_STORED_SCHEMAS.has(report.schema), 'History reports are not recorded into history');
  assert(verifySeal(report), 'Refusing to record a report whose evidence seal does not verify');
  assert(!hasForbiddenKey(report), 'Refusing to record a report that carries prompt or output text');
  const root = path.resolve(dir);
  await ensureDir(root, true);
  const stored = privacy === 'minimal' ? summariseReport(report) : report;
  const text = JSON.stringify(stored, null, 2) + '\n';
  assert(Buffer.byteLength(text) <= MAX_REPORT_BYTES, 'Report is too large for history');
  const at = now();
  const sha = report.evidence.sha256;
  const file = `${stamp(at)}-${sha.slice(0, 8)}`;
  const id = `${report.schema}/${file}`;
  const entries = await loadIndex(root);
  const existing = entries.find(e => e.id === id);
  if (existing) return {...existing, duplicate: true};
  await ensureDir(path.join(root, report.schema), true);
  await writeAtomic(path.join(root, report.schema, `${file}.json`), text);
  const entry = {id, schema: report.schema, recordedAt: at.toISOString(), sha256: sha, privacy, bytes: Buffer.byteLength(text)};
  entries.push(entry);
  await saveIndex(root, entries);
  // Bound the index: drop the oldest entries beyond the cap, files included.
  const over = entries.length - maxEntries;
  if (over > 0) await pruneHistory(root, {keepTotal: maxEntries});
  return {...entry, duplicate: false};
}

export async function listHistory(dir, {schema} = {}) {
  assert(dir, 'History is off');
  if (schema !== undefined) assert(typeof schema === 'string' && SCHEMA_RE.test(schema), 'Invalid schema filter');
  const root = path.resolve(dir);
  await ensureDir(root, false);
  return (await loadIndex(root)).filter(e => !schema || e.schema === schema).sort(byTime);
}

export async function showHistory(dir, id) {
  assert(dir, 'History is off');
  const root = path.resolve(dir);
  await ensureDir(root, false);
  const entry = (await loadIndex(root)).find(e => e.id === id);
  assert(entry, 'No such history entry');
  const file = entryFile(root, id);
  const report = parseBounded(await readBounded(file, MAX_REPORT_BYTES, 'History file is not a bounded regular file'));
  assert(verifySeal(report), 'History file seal does not verify. The file was changed after recording.');
  if (entry.privacy === 'full') assert(report.evidence.sha256 === entry.sha256, 'History file does not match its index entry');
  else assert(report.sourceSha256 === entry.sha256, 'History file does not match its index entry');
  return {entry, report};
}

// ---------------------------------------------------------------- diff

export function diffReports(a, b) {
  assert(a && b && typeof a === 'object' && typeof b === 'object', 'Two reports required');
  const A = leavesOf(a), B = leavesOf(b);
  const paths = [...new Set([...A.leaves.keys(), ...B.leaves.keys()])].sort();
  const changes = [];
  for (const p of paths) {
    const inA = A.leaves.has(p), inB = B.leaves.has(p);
    const oldV = inA ? A.leaves.get(p) : null, newV = inB ? B.leaves.get(p) : null;
    if (inA && inB) {
      if (canonical(oldV) !== canonical(newV)) changes.push({path: p, kind: 'changed', old: oldV, new: newV});
    } else if (inB) changes.push({path: p, kind: 'added', old: null, new: newV});
    else changes.push({path: p, kind: 'removed', old: oldV, new: null});
  }
  const capped = changes.length > 1000;
  return {
    sameSchema: A.schema === B.schema, schemaA: A.schema ?? null, schemaB: B.schema ?? null,
    changeCount: changes.length, changes: changes.slice(0, 1000), truncated: capped || A.truncated || B.truncated,
    comparedPaths: paths.length, excluded: VOLATILE_NOTE, arrays: `Arrays are compared by index, first ${MAX_ARRAY} items, depth ${MAX_DEPTH}.`
  };
}

const LABEL_BY_SCHEMA = {measure: 'measured', benchmark: 'measured', hardware: 'measured', inference: 'runtime-reported', speed: 'estimated'};
const labelFor = schema => LABEL_BY_SCHEMA[/^localsutra\.([a-z0-9-]+)\./.exec(schema ?? '')?.[1]] ?? 'unknown';
const pct = (a, b) => Math.round(((b - a) / a) * 1000) / 10;
const fmt = v => (typeof v === 'number' ? String(Math.round(v * 100) / 100) : cleanText(v, 80));

function fingerprints(report) {
  if (!report || !Array.isArray(report.findings)) return null;
  return new Set(report.findings.slice(0, 2000).map(f => (typeof f?.fingerprint === 'string' ? cleanText(f.fingerprint, 80) : null)).filter(Boolean));
}

// Rules. Each finding states what changed. Causation is never asserted unless both facts are present and then only as "after".
export function detectRegressions(a, b, diff = diffReports(a, b)) {
  const label = labelFor(b?.schema ?? b?.sourceSchema);
  const findings = [];
  const changes = diff.changes;
  const changed = changes.filter(c => c.kind === 'changed');
  const num = c => typeof c.old === 'number' && typeof c.new === 'number' && c.old > 0;
  const speed = changed.filter(c => num(c) && /tokens?persec/i.test(c.path) && pct(c.old, c.new) < -15).slice(0, 20);
  for (const c of speed) findings.push({rule: 'speed_drop', severity: 'warn', path: c.path, old: c.old, new: c.new, changePercent: pct(c.old, c.new), label});
  const mem = changed.filter(c => num(c) && /free(ram|vram|mem)/i.test(c.path) && pct(c.old, c.new) < -20).slice(0, 20);
  for (const c of mem) findings.push({rule: 'free_memory_drop', severity: 'warn', path: c.path, old: c.old, new: c.new, changePercent: pct(c.old, c.new), label: 'measured'});
  for (const c of changes) {
    if (c.kind === 'removed') continue;
    if (typeof c.new === 'string' && c.new.includes('0.0.0.0') && !(typeof c.old === 'string' && c.old.includes('0.0.0.0'))) {
      findings.push({rule: 'wildcard_bind', severity: 'warn', path: c.path, old: c.old, new: c.new, label: 'measured'});
    } else if (c.kind === 'added' && /(^|\/)(listening|exposed|open)?_?ports?(\/|$)|listen|expos/i.test(c.path)) {
      findings.push({rule: 'new_listening_port', severity: 'warn', path: c.path, old: null, new: c.new, label: 'measured'});
    } else if (c.kind === 'changed' && c.old === false && c.new === true && /listen|expos/i.test(c.path)) {
      findings.push({rule: 'new_exposure', severity: 'warn', path: c.path, old: c.old, new: c.new, label: 'measured'});
    }
  }
  const fa = fingerprints(a), fb = fingerprints(b);
  if (fa && fb) {
    const added = [...fb].filter(f => !fa.has(f)).sort();
    if (added.length) findings.push({rule: 'new_scan_findings', severity: 'warn', count: added.length, fingerprints: added.slice(0, 10), label: 'measured'});
  }
  const modelChange = changed.find(c => typeof c.old === 'string' && typeof c.new === 'string' && (/(^|\/)(modelsha256|modelhash|modeldigest)$/i.test(c.path) || (/model/i.test(c.path) && /\/(sha256|digest)$/i.test(c.path))));
  if (modelChange) findings.push({rule: 'model_hash_changed', severity: 'warn', path: modelChange.path, old: modelChange.old, new: modelChange.new, label: 'measured'});
  const driverChange = changed.find(c => typeof c.old === 'string' && typeof c.new === 'string' && /\/driver(version)?$/i.test(c.path));
  if (driverChange) findings.push({rule: 'driver_changed', severity: 'info', path: driverChange.path, old: driverChange.old, new: driverChange.new, label: 'measured'});
  for (const f of findings) f.explanation = explain(f, {speed: speed[0], driver: driverChange, model: modelChange});
  return findings;
}

function explain(f, ctx) {
  const dp = n => Math.abs(n);
  switch (f.rule) {
    case 'speed_drop': {
      const base = `Tokens per second fell ${dp(f.changePercent)}% (${fmt(f.old)} to ${fmt(f.new)}, ${f.label}).`;
      if (ctx.driver) return `tokens/s fell ${dp(f.changePercent)}% after your driver changed from ${fmt(ctx.driver.old)} to ${fmt(ctx.driver.new)}. Both changes are in the two reports; that does not prove the driver caused it.`;
      if (ctx.model) return `${base} Separately, the model hash changed. Two things changed; the reports do not show which one caused the drop.`;
      return `${base} The reports do not say why.`;
    }
    case 'free_memory_drop': return `Free memory fell ${dp(f.changePercent)}% (${fmt(f.old)} to ${fmt(f.new)}). Other programs may be using it; the reports do not say which.`;
    case 'wildcard_bind': return `A value now contains 0.0.0.0, which means a service listens on every network interface (${fmt(f.new)}).`;
    case 'new_listening_port': return `A new listening or exposed port entry appeared (${fmt(f.new)}). It was not in the older report.`;
    case 'new_exposure': return 'A field that marks something as listening or exposed changed from false to true.';
    case 'new_scan_findings': return `${f.count} scan finding(s) appeared that the older report did not have.`;
    case 'model_hash_changed': return 'The model hash changed, so this is a different model file than before.';
    default: return `The driver version changed from ${fmt(f.old)} to ${fmt(f.new)}. This is informational. It is reported because drivers affect speed.`;
  }
}

export function compareReports(a, b) {
  const diff = diffReports(a, b);
  const regressions = detectRegressions(a, b, diff);
  return seal({
    schema: DIFF_SCHEMA, schemaA: diff.schemaA, schemaB: diff.schemaB, sameSchema: diff.sameSchema,
    sealA: a?.evidence?.sha256 ?? null, sealB: b?.evidence?.sha256 ?? null,
    changeCount: diff.changeCount, changes: diff.changes, truncated: diff.truncated, regressions, excluded: diff.excluded, arrays: diff.arrays,
    rules: {speedDropPercent: 15, freeMemoryDropPercent: 20},
    limitations: [
      'A diff lists what changed between two sealed reports. It does not say why.',
      'Regression rules are simple thresholds. A finding is a warning to look, not proof of a fault.',
      'Volatile timestamp-like fields are excluded.'
    ]
  });
}

// ---------------------------------------------------------------- retention

export async function pruneHistory(dir, {keep, maxAgeDays, keepTotal, now = () => new Date()} = {}) {
  assert(dir, 'History is off');
  if (keep !== undefined) number(keep, 'keep', 0, MAX_ENTRIES);
  if (maxAgeDays !== undefined) number(maxAgeDays, 'max-age-days', 0, 36500);
  const root = path.resolve(dir);
  await ensureDir(root, false);
  const entries = await loadIndex(root);
  const drop = new Set();
  const cutoff = maxAgeDays === undefined ? null : now().getTime() - Number(maxAgeDays) * 86400000;
  const schemas = [...new Set(entries.map(e => e.schema))];
  for (const s of schemas) {
    const mine = entries.filter(e => e.schema === s).sort(byTime);
    if (keep !== undefined) mine.slice(0, Math.max(0, mine.length - Number(keep))).forEach(e => drop.add(e.id));
  }
  if (cutoff !== null) for (const e of entries) if (Date.parse(e.recordedAt) < cutoff) drop.add(e.id);
  if (keepTotal !== undefined) [...entries].sort(byTime).slice(0, Math.max(0, entries.length - keepTotal)).forEach(e => drop.add(e.id));
  const removed = [], skipped = [];
  for (const id of drop) {
    const r = await removeEntryFile(root, id);
    (r === 'skipped_not_regular_file' ? skipped : removed).push(id);
  }
  await saveIndex(root, entries.filter(e => !drop.has(e.id) || skipped.includes(e.id)));
  return {removed: removed.sort(), skipped: skipped.sort(), remaining: entries.length - removed.length};
}

export async function deleteHistory(dir, {id, all = false, yes = false} = {}) {
  assert(dir, 'History is off');
  assert(Boolean(id) !== Boolean(all), 'Give exactly one of --id or --all');
  if (all) assert(yes === true, 'Deleting all history needs --yes');
  const root = path.resolve(dir);
  await ensureDir(root, false);
  const entries = await loadIndex(root);
  const targets = all ? entries : entries.filter(e => e.id === id);
  assert(all || targets.length === 1, 'No such history entry');
  const removed = [], skipped = [];
  for (const e of targets) {
    const r = await removeEntryFile(root, e.id);
    (r === 'skipped_not_regular_file' ? skipped : removed).push(e.id);
  }
  const rest = entries.filter(e => !targets.includes(e) || skipped.includes(e.id));
  if (all && rest.length === 0) {
    // Only things this tool created: the index and now-empty schema directories.
    await unlink(path.join(root, 'index.json')).catch(() => {});
    for (const s of new Set(entries.map(e => e.schema))) await rmdir(path.join(root, s)).catch(() => {});
    const left = await readdir(root).catch(() => ['?']);
    if (left.length === 0) await rmdir(root).catch(() => {});
  } else await saveIndex(root, rest);
  return {removed: removed.sort(), skipped: skipped.sort(), remaining: rest.length};
}

// ---------------------------------------------------------------- trend

const SPARK = ' .:-=+*#';
export function spark(values) {
  const v = values.filter(x => Number.isFinite(x));
  if (!v.length) return '';
  const lo = Math.min(...v), hi = Math.max(...v);
  return v.map(x => (hi === lo ? SPARK[4] : SPARK[Math.round(((x - lo) / (hi - lo)) * (SPARK.length - 1))])).join('');
}

export async function trend(dir, {schema, metric, limit = 30} = {}) {
  number(limit, 'limit', 2, 200);
  const entries = (await listHistory(dir, {schema})).slice(-limit);
  const series = [];
  for (const e of entries) {
    try {
      const {report} = await showHistory(dir, e.id);
      series.push({id: e.id, recordedAt: e.recordedAt, leaves: leavesOf(report).leaves});
    } catch { /* an unreadable or changed file is skipped, never trusted */ }
  }
  if (series.length < 2) return {schema: schema ?? null, metric: null, points: [], spark: '', note: 'Fewer than two readable entries'};
  let chosen = metric;
  if (!chosen) {
    const last = series.at(-1).leaves;
    chosen = [...last.keys()].find(k => typeof last.get(k) === 'number' && /tokens?persec/i.test(k)) ??
      [...last.keys()].find(k => typeof last.get(k) === 'number' && /free(ram|vram|mem)/i.test(k)) ?? null;
  }
  if (!chosen) return {schema: schema ?? null, metric: null, points: [], spark: '', note: 'No speed or memory field found'};
  const points = series.map(s => ({id: s.id, recordedAt: s.recordedAt, value: typeof s.leaves.get(chosen) === 'number' ? s.leaves.get(chosen) : null}));
  return {schema: schema ?? null, metric: chosen, points, spark: spark(points.map(p => p.value)), label: labelFor(schema)};
}

export async function buildHistoryReport(dir, {action, extra = {}, trendSchemas = true} = {}) {
  const entries = dir ? await listHistory(dir) : [];
  const trends = [];
  if (dir && trendSchemas) {
    for (const s of [...new Set(entries.map(e => e.schema))].slice(0, 5)) {
      const t = await trend(dir, {schema: s});
      if (t.metric) trends.push(t);
    }
  }
  return seal({
    schema: HISTORY_SCHEMA, action, enabled: Boolean(dir), location: dir ? cleanText(path.basename(dir), 80) : null,
    entryCount: entries.length, entries: entries.slice(-100), trends, ...extra,
    limitations: [
      'History is off unless you pass a directory. It never leaves this machine: this tool has no code that sends it anywhere.',
      'Only sealed reports are stored, unchanged (or numeric fields only with privacy minimal). Prompts and outputs are never stored.',
      'Files are written with owner-only permissions where the operating system supports it.',
      'A seal detects change. It does not prove who made the report.'
    ]
  });
}
