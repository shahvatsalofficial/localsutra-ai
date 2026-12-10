// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {open} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {assert, seal, verifySeal, canonical, hash, cleanText, loadJSON} from './util.mjs';
import {fitModel} from './hardware.mjs';

// "Signed" in this module means sealed (SHA-256 over the content) plus a detached hash listing.
// It is NOT a cryptographic signature: it detects change, it proves no author.
export const CATALOG_SCHEMA = 'localsutra.intel-models.v1';
export const TASKS = ['chat', 'code', 'rag', 'vision'];
const MODALITIES = ['text', 'code', 'vision'];
const COMMERCIAL = [true, false, 'conditional', 'unknown'];
const MAX_ROWS = 300;
const MAX_RULES = 30;
const HEX64 = /^[0-9a-f]{64}$/;
const BAD_CHARS = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,79}$/;
const DEFAULT_CONTEXT = 4096;

function fail(message) { throw new Error(`Catalog refused: ${message}`); }

function text(v, name, max, {optional = false} = {}) {
  if (optional && (v === null || v === undefined)) return null;
  if (typeof v !== 'string' || v.length < 1 || v.length > max) fail(`${name} must be a string of 1..${max} characters`);
  if (BAD_CHARS.test(v)) fail(`${name} contains control or bidirectional characters`);
  return cleanText(v, max);
}

function num(v, name, min, max, {integer = false} = {}) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) fail(`${name} must be null or a${integer ? 'n integer' : ' number'} in ${min}..${max}`);
  return v;
}

function isoDate(v, name) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) fail(`${name} must be a YYYY-MM-DD date`);
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) fail(`${name} is not a real calendar date`);
  return v;
}

function httpsUrl(v, name) {
  const s = text(v, name, 300);
  let u;
  try { u = new URL(s); } catch { fail(`${name} is not a URL`); }
  if (u.protocol !== 'https:' || u.username || u.password) fail(`${name} must be an https URL without credentials`);
  return s;
}

function stringSet(v, name, allowed) {
  if (!Array.isArray(v) || v.length < 1 || v.length > allowed.length) fail(`${name} must be a non-empty array`);
  const out = [];
  for (const item of v) {
    if (!allowed.includes(item)) fail(`${name} has an unsupported value`);
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

function plain(v, name) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`${name} must be an object`);
  return v;
}

export function validateRow(raw, index = 0) {
  const where = `rows[${index}]`;
  const r = plain(raw, where);
  const id = text(r.id, `${where}.id`, 80);
  if (!ID.test(id)) fail(`${where}.id has unsupported characters`);
  const lic = plain(r.license, `${where}.license`);
  if (!COMMERCIAL.includes(lic.commercialUse)) fail(`${where}.license.commercialUse must be true, false, "conditional" or "unknown"`);
  if (lic.gated !== null && typeof lic.gated !== 'boolean') fail(`${where}.license.gated must be true, false or null`);
  const spdx = text(lic.spdx, `${where}.license.spdx`, 40, {optional: true});
  if (spdx !== null && !/^[A-Za-z0-9.+-]{1,40}$/.test(spdx)) fail(`${where}.license.spdx is not an SPDX-style identifier`);
  const src = plain(r.source, `${where}.source`);
  // A row without a source URL and date is refused, not defaulted.
  const source = {url: httpsUrl(src.url, `${where}.source.url`), retrieved: isoDate(src.retrieved, `${where}.source.retrieved`)};
  const fileSha256 = r.fileSha256 ?? null;
  if (fileSha256 !== null && (typeof fileSha256 !== 'string' || !HEX64.test(fileSha256))) fail(`${where}.fileSha256 must be null or 64 lowercase hex characters`);
  if (r.kvNotApplicable !== undefined && typeof r.kvNotApplicable !== 'boolean') fail(`${where}.kvNotApplicable must be a boolean`);
  return {
    id,
    family: text(r.family, `${where}.family`, 80),
    parametersB: num(r.parametersB, `${where}.parametersB`, 0.001, 2000),
    quantisation: text(r.quantisation, `${where}.quantisation`, 24),
    bitsPerWeightEffective: num(r.bitsPerWeightEffective, `${where}.bitsPerWeightEffective`, 1, 32),
    contextTokens: num(r.contextTokens, `${where}.contextTokens`, 128, 10_000_000, {integer: true}),
    layers: num(r.layers, `${where}.layers`, 1, 400, {integer: true}),
    kvHeads: num(r.kvHeads, `${where}.kvHeads`, 1, 256, {integer: true}),
    headDim: num(r.headDim, `${where}.headDim`, 1, 1024, {integer: true}),
    kvNotApplicable: r.kvNotApplicable === true,
    modality: stringSet(r.modality, `${where}.modality`, MODALITIES),
    tasks: stringSet(r.tasks, `${where}.tasks`, TASKS),
    license: {spdx, name: text(lic.name, `${where}.license.name`, 80), commercialUse: lic.commercialUse, gated: lic.gated},
    source,
    fileSha256,
    notes: text(r.notes ?? 'none', `${where}.notes`, 500)
  };
}

function validateRule(raw, index) {
  const where = `licenceWarnings[${index}]`;
  const r = plain(raw, where);
  const when = plain(r.when, `${where}.when`);
  const known = ['gated', 'commercialUse', 'nameContains'];
  for (const key of Object.keys(when)) if (!known.includes(key)) fail(`${where}.when has an unsupported key`);
  const out = {};
  if ('gated' in when) { if (when.gated !== null && typeof when.gated !== 'boolean') fail(`${where}.when.gated is invalid`); out.gated = when.gated; }
  if ('commercialUse' in when) { if (!COMMERCIAL.includes(when.commercialUse)) fail(`${where}.when.commercialUse is invalid`); out.commercialUse = when.commercialUse; }
  if ('nameContains' in when) {
    if (!Array.isArray(when.nameContains) || when.nameContains.length < 1 || when.nameContains.length > 10) fail(`${where}.when.nameContains must be 1..10 strings`);
    out.nameContains = when.nameContains.map((s, i) => text(s, `${where}.when.nameContains[${i}]`, 40));
  }
  if (!Object.keys(out).length) fail(`${where}.when must name at least one condition`);
  return {id: text(r.id, `${where}.id`, 40), when: out, text: text(r.text, `${where}.text`, 400)};
}

// Pure validation of an already parsed catalog. `trust` is 'sealed' or 'unverified'.
export function validateCatalog(raw, {trustUnsealed = false} = {}) {
  const c = plain(raw, 'catalog');
  if (c.schema !== CATALOG_SCHEMA) fail(`schema must be ${CATALOG_SCHEMA}`);
  const sealed = verifySeal(c);
  if (!sealed && !trustUnsealed) {
    const e = new Error('Catalog refused: seal missing or content changed after sealing. Pass --trust-unsealed to continue; the report will say unverified.');
    e.code = 'SEAL';
    throw e;
  }
  if (typeof c.bundleVersion !== 'string' || !/^\d{4}\.\d{1,2}\.\d{1,2}$/.test(c.bundleVersion)) fail('bundleVersion must look like 2026.12.1');
  const generatedAt = text(c.generatedAt, 'generatedAt', 40);
  if (Number.isNaN(Date.parse(generatedAt))) fail('generatedAt is not a date');
  let previousBundle = null;
  if (c.previousBundle !== null && c.previousBundle !== undefined) {
    const p = plain(c.previousBundle, 'previousBundle');
    if (typeof p.sha256 !== 'string' || !HEX64.test(p.sha256)) fail('previousBundle.sha256 must be 64 lowercase hex characters');
    previousBundle = {bundleVersion: text(p.bundleVersion, 'previousBundle.bundleVersion', 20), sha256: p.sha256};
  }
  if (!Array.isArray(c.rows) || c.rows.length < 1 || c.rows.length > MAX_ROWS) fail(`rows must be an array of 1..${MAX_ROWS} entries`);
  const rows = c.rows.map(validateRow);
  if (new Set(rows.map(r => r.id)).size !== rows.length) fail('row ids must be unique');
  const rulesRaw = c.licenceWarnings ?? [];
  if (!Array.isArray(rulesRaw) || rulesRaw.length > MAX_RULES) fail(`licenceWarnings must be an array of at most ${MAX_RULES} rules`);
  return {
    schema: CATALOG_SCHEMA, bundleVersion: c.bundleVersion, generatedAt, previousBundle,
    notice: c.notice === undefined ? '' : text(c.notice, 'notice', 1200),
    licenceWarnings: rulesRaw.map(validateRule), rows,
    trust: sealed ? 'sealed' : 'unverified',
    sha256: sealed ? c.evidence.sha256 : hash(canonical({...c, evidence: undefined}))
  };
}

export async function loadCatalog(file, {trustUnsealed = false, load = loadJSON} = {}) {
  assert(typeof file === 'string' && file.length > 0 && file.length < 1024, 'Catalog path required');
  return validateCatalog(await load(file, 2_000_000), {trustUnsealed});
}

// f16 K and V for every layer. Sliding-window, MLA or quantised KV caches are NOT modelled.
export function kvBytesPerToken(row) {
  if (row.kvNotApplicable) return 0;
  if (row.layers == null || row.kvHeads == null || row.headDim == null) return null;
  return 2 * row.layers * row.kvHeads * row.headDim * 2;
}

export function parseBudget(v) {
  if (v === undefined || v === null) return null;
  const m = typeof v === 'number' ? [null, String(v)] : /^\s*(\d{1,5}(?:\.\d{1,3})?)\s*(?:gb|gib|g)?\s*$/i.exec(String(v));
  const n = m ? Number(m[1]) : NaN;
  assert(Number.isFinite(n) && n >= 0.1 && n <= 4096, 'budget must look like 12GB (0.1..4096)');
  return n;
}

export function warningsFor(row, rules) {
  const name = row.license.name.toLowerCase();
  return rules.filter(rule => {
    const w = rule.when;
    if ('gated' in w && row.license.gated !== w.gated) return false;
    if ('commercialUse' in w && row.license.commercialUse !== w.commercialUse) return false;
    if (w.nameContains && !w.nameContains.some(s => name.includes(s.toLowerCase()))) return false;
    return true;
  }).map(rule => ({id: rule.id, text: rule.text}));
}

const round = (n, d = 2) => (n == null ? null : Number(n.toFixed(d)));
const order = (a, b) => b.parametersB - a.parametersB || b.bitsPerWeightEffective - a.bitsPerWeightEffective || (a.id < b.id ? -1 : 1);

function explain(row, fit, requested, usable) {
  const e = fit.estimate;
  const lic = row.license;
  const licText = lic.commercialUse === true ? 'commercial use is allowed' : lic.commercialUse === false ? 'commercial use is NOT allowed' : lic.commercialUse === 'conditional' ? 'commercial use has conditions' : 'commercial use is unknown';
  return `${row.parametersB}B parameters at ${row.quantisation} (about ${row.bitsPerWeightEffective} bits per weight) need roughly ${e.rangeGB.likely.toFixed(1)} GB (estimated; worst case ${e.rangeGB.worst.toFixed(1)} GB) at ${requested} tokens of context, against ${usable.toFixed(1)} GB usable memory. A higher-precision quantisation of this model would use more memory for a small quality gain; a larger model or longer context would use more memory still. Licence ${lic.name}: ${licText}; check the original licence. Size ranks first here as a rough proxy for capability, which is not a benchmark and not a promise of answer quality.`;
}

function fitRow(row, hardware, requested, source) {
  const kv = kvBytesPerToken(row);
  if (row.parametersB == null || row.bitsPerWeightEffective == null || row.contextTokens == null) {
    return {fit: null, reason: 'Parameter count, quantisation bits or context length is unknown in the catalog, so no fit can be computed'};
  }
  const model = {id: row.id, parametersB: row.parametersB, bitsPerWeight: row.bitsPerWeightEffective, contextTokens: requested, license: row.license.name, source: row.source.url};
  if (kv != null) model.kvBytesPerToken = kv;
  try { return {fit: fitModel(model, hardware, source), kv}; }
  catch (e) { return {fit: null, reason: `Fit could not be computed: ${cleanText(e.message, 120)}`}; }
}

export function recommend({catalog, hardware, task, budgetGB, contextTokens, limit, hardwareMeta = {}, fileCheck = null} = {}) {
  assert(catalog && Array.isArray(catalog.rows) && catalog.schema === CATALOG_SCHEMA, 'A validated catalog (from loadCatalog) is required');
  assert(TASKS.includes(task), `task must be one of ${TASKS.join(', ')}`);
  const budget = parseBudget(budgetGB);
  const ctx = contextTokens === undefined ? DEFAULT_CONTEXT : contextTokens;
  assert(Number.isInteger(ctx) && ctx >= 128 && ctx <= 262144, 'contextTokens must be an integer 128..262144');
  const max = limit === undefined ? 5 : limit;
  assert(Number.isInteger(max) && max >= 1 && max <= 50, 'limit must be an integer 1..50');
  assert(hardware && hardware.profile, 'A hardware profile is required');
  const source = {profileSource: hardwareMeta.profileSource ?? 'supplied profile', profileSha256: hardwareMeta.profileSha256 ?? null};
  const candidates = catalog.rows.filter(r => r.tasks.includes(task));
  const comfortable = [], tight = [], notEvaluated = [], excluded = [];
  const counts = {catalogRows: catalog.rows.length, taskMatches: candidates.length, comfortable: 0, tight: 0, doesNotFit: 0, unknown: 0, overBudget: 0, contextTooLarge: 0};
  for (const row of candidates) {
    if (row.contextTokens != null && ctx > row.contextTokens) {
      counts.contextTooLarge += 1;
      excluded.push({id: row.id, reason: `Requested context ${ctx} exceeds the ${row.contextTokens} tokens stated for this model`});
      continue;
    }
    const {fit, reason} = fitRow(row, hardware, ctx, source);
    if (!fit) { counts.unknown += 1; notEvaluated.push({id: row.id, reason, fitCategory: 'unknown', source: row.source}); continue; }
    const cat = fit.estimate.fitCategory;
    if (cat === 'unknown') {
      counts.unknown += 1;
      notEvaluated.push({id: row.id, reason: 'KV cache geometry (layers, KV heads, head dimension) is not confirmed in the catalog, so the fit stays unknown and the row cannot be recommended', fitCategory: 'unknown', source: row.source});
      continue;
    }
    if (cat === 'does_not_fit') { counts.doesNotFit += 1; excluded.push({id: row.id, reason: `Estimated ${fit.estimate.rangeGB.likely.toFixed(1)} GB (likely) exceeds usable memory ${fit.hardware.usableRamGB.toFixed(1)} GB`}); continue; }
    if (budget != null && fit.estimate.rangeGB.likely > budget) { counts.overBudget += 1; excluded.push({id: row.id, reason: `Estimated ${fit.estimate.rangeGB.likely.toFixed(1)} GB (likely) is above the ${budget} GB budget`}); continue; }
    (cat === 'fits_comfortably' ? comfortable : tight).push({row, fit});
    counts[cat === 'fits_comfortably' ? 'comfortable' : 'tight'] += 1;
  }
  const shape = ({row, fit}, rank) => {
    const e = fit.estimate;
    return {
      rank, id: row.id, family: row.family, parametersB: row.parametersB, quantisation: row.quantisation, bitsPerWeightEffective: row.bitsPerWeightEffective,
      contextTokensRequested: ctx, contextTokensModel: row.contextTokens, license: row.license, warnings: warningsFor(row, catalog.licenceWarnings), source: row.source, fileSha256: row.fileSha256,
      fit: {category: e.fitCategory, label: 'estimated', weightsGB: round(e.weightsGB), kvCacheGB: round(e.kvCacheGB), bestGB: round(e.rangeGB.best), likelyGB: round(e.rangeGB.likely), worstGB: round(e.rangeGB.worst), usableRamGB: round(fit.hardware.usableRamGB), vram: e.vram.status === 'evaluated' ? e.vram.category : 'not_evaluated', fitSha256: fit.evidence.sha256},
      why: explain(row, fit, ctx, fit.hardware.usableRamGB)
    };
  };
  comfortable.sort((a, b) => order(a.row, b.row)); tight.sort((a, b) => order(a.row, b.row));
  const recommendations = comfortable.slice(0, max).map((x, i) => shape(x, i + 1));
  const tightList = tight.slice(0, max).map((x, i) => shape(x, i + 1));
  const first = recommendations[0];
  const tradeoff = first
    ? `Top pick ${first.id} uses about ${first.fit.likelyGB} GB (estimated). Smaller models leave memory for longer context; the same model at a higher-precision quantisation would use more memory. ${tightList.length ? `${tightList.length} larger option(s) are listed as tight: they may load but leave little headroom.` : 'No larger option is listed as tight.'}`
    : 'No row fits comfortably for this task, memory and context. Nothing is recommended. Lower the context, raise the budget, or see the tight and not-evaluated lists.';
  const limitations = [
    'Sealed here means a SHA-256 seal over the catalog plus a detached SHA256SUMS.txt listing. It is NOT a cryptographic signature: it detects change and proves no author',
    'The catalog is a dated snapshot written from vendor model cards by the maintainer. Rows are not a live vendor feed and may be out of date',
    'Every fit is a heuristic memory estimate (labelled estimated), not a measurement and not a load or speed guarantee',
    'There are no benchmark or quality scores. Ranking uses parameter count, then bits per weight, as a rough proxy for capability. It does not measure answer quality for your task',
    'KV cache assumes f16 K and V for every layer. Rows with sliding-window or latent attention, or without confirmed geometry, are not evaluated',
    'Licence flags summarise the model card and are not legal advice. Check the original licence before use',
    'No model file is downloaded. The file hash is checked only when --verify-file is given, against the SHA-256 you supply',
    ...(hardwareMeta.trust === 'unverified' ? ['The hardware profile was unsealed or edited and is marked unverified'] : [])
  ];
  return seal({
    schema: 'localsutra.recommend.v1',
    inputs: {task, budgetGB: budget == null ? null : {value: budget, label: 'user-supplied'}, contextTokens: {value: ctx, label: ctx === DEFAULT_CONTEXT && contextTokens === undefined ? 'default' : 'user-supplied'}, limit: max, ...source, hardwareTrust: hardwareMeta.trust ?? 'unspecified', catalog: {bundleVersion: catalog.bundleVersion, generatedAt: catalog.generatedAt, sha256: catalog.sha256, trust: catalog.trust}},
    counts, recommendations, tight: tightList, notEvaluated: notEvaluated.slice(0, 100), excluded: excluded.slice(0, 100), tradeoff,
    licenceNote: 'Licence and gated flags come from the catalog. Check the original licence.',
    ...(fileCheck ? {fileCheck} : {}),
    limitations
  });
}

const CHANGE_FIELDS = ['family', 'parametersB', 'quantisation', 'bitsPerWeightEffective', 'contextTokens', 'layers', 'kvHeads', 'headDim', 'kvNotApplicable', 'modality', 'tasks', 'license', 'source', 'fileSha256', 'notes'];

export function whatsNew(catalogNew, catalogOld) {
  assert(catalogNew?.rows && catalogOld?.rows, 'Two validated catalogs are required');
  const before = new Map(catalogOld.rows.map(r => [r.id, r]));
  const after = new Map(catalogNew.rows.map(r => [r.id, r]));
  const added = [...after.values()].filter(r => !before.has(r.id)).map(r => ({id: r.id, family: r.family, parametersB: r.parametersB, quantisation: r.quantisation, source: r.source})).sort((a, b) => (a.id < b.id ? -1 : 1));
  const removed = [...before.values()].filter(r => !after.has(r.id)).map(r => ({id: r.id, family: r.family})).sort((a, b) => (a.id < b.id ? -1 : 1));
  const changed = [];
  for (const [id, row] of after) {
    const old = before.get(id);
    if (!old) continue;
    const fields = CHANGE_FIELDS.filter(f => canonical(old[f] ?? null) !== canonical(row[f] ?? null));
    if (fields.length) changed.push({id, fields, from: Object.fromEntries(fields.map(f => [f, old[f] ?? null])), to: Object.fromEntries(fields.map(f => [f, row[f] ?? null]))});
  }
  changed.sort((a, b) => (a.id < b.id ? -1 : 1));
  return seal({
    schema: 'localsutra.whatsnew.v1',
    inputs: {
      newBundle: {bundleVersion: catalogNew.bundleVersion, generatedAt: catalogNew.generatedAt, sha256: catalogNew.sha256, trust: catalogNew.trust},
      oldBundle: {bundleVersion: catalogOld.bundleVersion, generatedAt: catalogOld.generatedAt, sha256: catalogOld.sha256, trust: catalogOld.trust}
    },
    summary: {added: added.length, removed: removed.length, changed: changed.length},
    added, removed, changed,
    limitations: [
      'Compares catalog rows by id only. A renamed model appears as one removal and one addition',
      'Row changes reflect the maintainer updating a dated snapshot, not a vendor announcement',
      'Sealed means SHA-256 sealed, not cryptographically signed'
    ]
  });
}

// Streams the file through a bounded chunk loop. Never reads a whole model into memory.
export async function verifyModelFile(file, expectedSha256, {chunkBytes = 1 << 20, maxBytes = 2 ** 40, opener = open} = {}) {
  assert(typeof expectedSha256 === 'string' && HEX64.test(expectedSha256.toLowerCase()), 'Expected SHA-256 must be 64 hex characters');
  assert(typeof file === 'string' && file.length > 0 && file.length < 4096, 'Model file path required');
  assert(Number.isInteger(chunkBytes) && chunkBytes >= 4096 && chunkBytes <= 1 << 26, 'chunkBytes out of range');
  const handle = await opener(file, 'r');
  try {
    const st = await handle.stat();
    assert(st.isFile(), 'Model path must be a regular file');
    assert(st.size <= maxBytes, 'Model file is larger than the allowed maximum');
    const h = createHash('sha256');
    const buf = Buffer.alloc(chunkBytes);
    let total = 0;
    const maxLoops = Math.ceil(st.size / chunkBytes) + 2;
    for (let i = 0; i < maxLoops; i++) {
      const {bytesRead} = await handle.read(buf, 0, chunkBytes, null);
      if (!bytesRead) break;
      total += bytesRead;
      assert(total <= maxBytes, 'Model file grew past the allowed maximum while reading');
      h.update(buf.subarray(0, bytesRead));
    }
    const sha256 = h.digest('hex');
    return {sha256, expectedSha256: expectedSha256.toLowerCase(), matches: sha256 === expectedSha256.toLowerCase(), bytes: total, label: 'measured'};
  } finally { await handle.close(); }
}
