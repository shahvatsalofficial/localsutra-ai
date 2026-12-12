// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import {assert, seal, verifySeal, cleanText, hash, canonical} from './util.mjs';

export const ADVISORY_BUNDLE_SCHEMA = 'localsutra.intel-advisories.v1';
export const ADVISORIES_REPORT_SCHEMA = 'localsutra.advisories.v1';
export const INVENTORY_SCHEMA = 'localsutra.inventory.v1';

const SEVERITY_RANK = {critical: 4, high: 3, medium: 2, low: 1, unknown: 0};
const MAX_ROWS = 500;
const MAX_VENDOR = 80;
const HEX64 = /^[0-9a-f]{64}$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,120}$/;
const BAD_CHARS = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const CVE_ID = /^CVE-\d{4}-\d{4,}$/;

/** Normalized component ids and aliases for the local-AI app layer. */
export const COMPONENT_ALIASES = Object.freeze({
  ollama: ['ollama'],
  'llama.cpp': ['llama.cpp', 'llama-cpp', 'llamacpp', 'llama cpp'],
  'llama-cpp-python': ['llama-cpp-python', 'llama_cpp_python', 'llamacpppython'],
  'open-webui': ['open-webui', 'open webui', 'openwebui'],
  flowise: ['flowise', 'flowiseai'],
  langflow: ['langflow'],
  comfyui: ['comfyui', 'comfy ui'],
  gradio: ['gradio'],
  mlflow: ['mlflow'],
  jupyter: ['jupyter', 'jupyterlab', 'jupyter notebook'],
  ray: ['ray', 'ray serve']
});

const ALIAS_TO_ID = new Map();
for (const [id, aliases] of Object.entries(COMPONENT_ALIASES)) {
  for (const a of aliases) ALIAS_TO_ID.set(a.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), id);
  ALIAS_TO_ID.set(id.toLowerCase(), id);
}

function fail(message) { throw new Error(`Advisory bundle refused: ${message}`); }

function text(v, name, max, {optional = false} = {}) {
  if (optional && (v === null || v === undefined)) return null;
  if (typeof v !== 'string' || v.length < 1 || v.length > max) fail(`${name} must be a string of 1..${max} characters`);
  if (BAD_CHARS.test(v)) fail(`${name} contains control or bidirectional characters`);
  return cleanText(v, max);
}

function isoDate(v, name) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) fail(`${name} must be a YYYY-MM-DD date`);
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) fail(`${name} is not a real calendar date`);
  return v;
}

function httpsUrl(v, name) {
  const s = text(v, name, 400);
  let u;
  try { u = new URL(s); } catch { fail(`${name} is not a URL`); }
  if (u.protocol !== 'https:' || u.username || u.password) fail(`${name} must be an https URL without credentials`);
  return s;
}

function plain(v, name) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(`${name} must be an object`);
  return v;
}

function validateSources(sources, where) {
  if (!Array.isArray(sources) || sources.length < 1) fail(`${where}.sources must be a non-empty array`);
  const out = [];
  for (let i = 0; i < sources.length; i++) {
    const s = plain(sources[i], `${where}.sources[${i}]`);
    out.push({url: httpsUrl(s.url, `${where}.sources[${i}].url`), retrieved: isoDate(s.retrieved, `${where}.sources[${i}].retrieved`)});
  }
  return out;
}

function validateRange(raw, where) {
  const r = plain(raw, where);
  const kind = text(r.kind, `${where}.kind`, 24);
  if (!['semver', 'pep440', 'llama-build'].includes(kind)) fail(`${where}.kind must be semver, pep440 or llama-build`);
  const events = r.events;
  if (!Array.isArray(events) || events.length < 1) fail(`${where}.events must be a non-empty array`);
  const parsed = [];
  for (let i = 0; i < events.length; i++) {
    const e = plain(events[i], `${where}.events[${i}]`);
    const row = {};
    if (e.introduced !== undefined) row.introduced = text(e.introduced, `${where}.events[${i}].introduced`, 40);
    if (e.fixed !== undefined) row.fixed = text(e.fixed, `${where}.events[${i}].fixed`, 40);
    if (e.last_affected !== undefined) row.last_affected = text(e.last_affected, `${where}.events[${i}].last_affected`, 40);
    if (!row.introduced && !row.fixed && !row.last_affected) fail(`${where}.events[${i}] needs introduced, fixed or last_affected`);
    parsed.push(row);
  }
  return {kind, events: parsed};
}

function validateAdvisoryRow(raw, index, {requireCve}) {
  const where = `advisories[${index}]`;
  const r = plain(raw, where);
  const id = text(r.id, `${where}.id`, 120);
  if (requireCve && !CVE_ID.test(id)) fail(`${where}.id must be a CVE id when tier is cve`);
  if (!ID.test(id)) fail(`${where}.id has unsupported characters`);
  const tier = r.tier === 'vendor-no-cve' ? 'vendor-no-cve' : 'cve';
  if (tier === 'cve' && !CVE_ID.test(id)) fail(`${where}.id must be CVE-* for tier cve`);
  const components = r.components;
  if (!Array.isArray(components) || components.length < 1) fail(`${where}.components must be a non-empty array`);
  const compOut = [];
  for (const c of components) compOut.push(normalizeComponentId(c));
  const match = validateRange(r.match, `${where}.match`);
  const severity = text(r.severity ?? 'unknown', `${where}.severity`, 16);
  if (!SEVERITY_RANK.hasOwnProperty(severity)) fail(`${where}.severity must be critical|high|medium|low|unknown`);
  const exploitedInWild = r.exploitedInWild === true;
  const kevListed = r.kevListed === true;
  let epss = r.epss;
  if (epss !== undefined && epss !== null) {
    if (typeof epss !== 'number' || !Number.isFinite(epss) || epss < 0 || epss > 1) fail(`${where}.epss must be null or 0..1`);
  } else epss = null;
  const fixedIn = Array.isArray(r.fixedIn) ? r.fixedIn.map((v, i) => text(v, `${where}.fixedIn[${i}]`, 40)) : [];
  const fixCommand = text(r.fixCommand ?? 'unknown', `${where}.fixCommand`, 300);
  const link = httpsUrl(r.link, `${where}.link`);
  const sources = validateSources(r.sources, where);
  const summary = text(r.summary ?? 'see link', `${where}.summary`, 400);
  return {
    id, tier, components: compOut, match, severity, exploitedInWild, kevListed, epss, fixedIn, fixCommand, link, sources, summary
  };
}

export function normalizeComponentId(name) {
  const raw = String(name ?? '').trim();
  if (!raw) fail('component name is required');
  const key = raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const hit = ALIAS_TO_ID.get(key);
  if (hit) return hit;
  const slug = raw.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9.-]/g, '');
  if (ALIAS_TO_ID.has(slug)) return ALIAS_TO_ID.get(slug);
  return slug.slice(0, 80);
}

export function validateAdvisoryBundle(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('bundle must be an object');
  if (raw.schema !== ADVISORY_BUNDLE_SCHEMA) fail(`schema must be ${ADVISORY_BUNDLE_SCHEMA}`);
  const bundleVersion = text(raw.bundleVersion, 'bundleVersion', 40);
  const generatedAt = typeof raw.generatedAt === 'string' && !Number.isNaN(Date.parse(raw.generatedAt))
    ? new Date(raw.generatedAt).toISOString()
    : fail('generatedAt must be an ISO date-time');
  const notice = text(raw.notice ?? 'format sample / labelled corpus fixture', 'notice', 500);
  const kev = Array.isArray(raw.kev) ? raw.kev : [];
  if (kev.length > MAX_ROWS) fail('kev list is too long');
  const kevIds = new Set();
  for (let i = 0; i < kev.length; i++) {
    const k = plain(kev[i], `kev[${i}]`);
    const cveId = text(k.cveId, `kev[${i}].cveId`, 32);
    if (!CVE_ID.test(cveId)) fail(`kev[${i}].cveId must be CVE-*`);
    kevIds.add(cveId);
  }
  const epssMap = new Map();
  if (raw.epss !== undefined) {
    if (!Array.isArray(raw.epss)) fail('epss must be an array');
    for (let i = 0; i < raw.epss.length; i++) {
      const e = plain(raw.epss[i], `epss[${i}]`);
      const cveId = text(e.cveId, `epss[${i}].cveId`, 32);
      if (!CVE_ID.test(cveId)) fail(`epss[${i}].cveId must be CVE-*`);
      const score = e.score;
      if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) fail(`epss[${i}].score must be 0..1`);
      epssMap.set(cveId, score);
    }
  }
  const advisories = [];
  const vendorNotes = [];
  const rows = raw.advisories;
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_ROWS) fail('advisories must be a non-empty array');
  const seen = new Set();
  for (let i = 0; i < rows.length; i++) {
    const row = validateAdvisoryRow(rows[i], i, {requireCve: true});
    if (seen.has(row.id)) fail(`duplicate advisory id ${row.id}`);
    seen.add(row.id);
    if (kevIds.has(row.id)) row.kevListed = true;
    if (row.epss === null && epssMap.has(row.id)) row.epss = epssMap.get(row.id);
    if (row.tier === 'vendor-no-cve') vendorNotes.push(row);
    else advisories.push(row);
  }
  const vendorRaw = raw.vendorNotes;
  if (vendorRaw !== undefined) {
    if (!Array.isArray(vendorRaw) || vendorRaw.length > MAX_VENDOR) fail('vendorNotes must be an array');
    for (let i = 0; i < vendorRaw.length; i++) {
      const row = validateAdvisoryRow(vendorRaw[i], i, {requireCve: false});
      row.tier = 'vendor-no-cve';
      if (seen.has(row.id)) fail(`duplicate advisory id ${row.id}`);
      seen.add(row.id);
      vendorNotes.push(row);
    }
  }
  const body = {
    schema: ADVISORY_BUNDLE_SCHEMA,
    bundleVersion,
    generatedAt,
    notice,
    kev: kev.map(k => ({cveId: text(k.cveId, 'kev.cveId', 32)})),
    epss: [...epssMap.entries()].map(([cveId, score]) => ({cveId, score})),
    advisories,
    vendorNotes
  };
  return body;
}

export function extractAdvisories(bundle) {
  if (!bundle || typeof bundle !== 'object') fail('bundle must be an object');
  if (bundle.schema === ADVISORY_BUNDLE_SCHEMA) return validateAdvisoryBundle(bundle);
  if (bundle.advisories && bundle.advisories.schema === ADVISORY_BUNDLE_SCHEMA) return validateAdvisoryBundle(bundle.advisories);
  fail(`expected ${ADVISORY_BUNDLE_SCHEMA} in bundle or bundle.advisories`);
}

export function bundleDateFrom(bundle) {
  const d = bundle.generatedAt ? new Date(bundle.generatedAt) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : 'unknown';
}

function parseSemver(v) {
  const s = String(v).trim().replace(/^v/i, '');
  const core = s.split('+')[0];
  const [release, prerelease] = core.split('-');
  const nums = release.split('.');
  if (nums.length < 1 || nums.length > 3 || nums.some(n => n === '' || !/^\d+$/.test(n))) return null;
  const major = Number(nums[0]);
  const minor = Number(nums[1] ?? 0);
  const patch = Number(nums[2] ?? 0);
  if (![major, minor, patch].every(Number.isFinite)) return null;
  return {major, minor, patch, prerelease: prerelease ?? null};
}

function cmpSemver(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.prerelease === b.prerelease) return 0;
  if (a.prerelease === null) return 1;
  if (b.prerelease === null) return -1;
  return a.prerelease < b.prerelease ? -1 : a.prerelease > b.prerelease ? 1 : 0;
}

function parsePep440(v) {
  const s = String(v).trim();
  const m = s.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:([abc])(\d+))?/i);
  if (!m) return null;
  return {
    parts: [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)],
    pre: m[4] ? `${m[4].toLowerCase()}${m[5] ?? 0}` : null
  };
}

function cmpPep440(a, b) {
  for (let i = 0; i < 3; i++) {
    const d = (a.parts[i] ?? 0) - (b.parts[i] ?? 0);
    if (d) return d;
  }
  if (a.pre === b.pre) return 0;
  if (a.pre === null) return 1;
  if (b.pre === null) return -1;
  return a.pre < b.pre ? -1 : 1;
}

function parseLlamaBuild(v) {
  const s = String(v).trim();
  let m = s.match(/\bb(\d{1,7})\b/i);
  if (m) return +m[1];
  m = s.match(/build[:\s-]*(\d{1,7})/i);
  if (m) return +m[1];
  const tail = s.match(/(\d{3,7})$/);
  if (tail) return +tail[1];
  return null;
}

function compareVersion(parsed, kind, other, otherKind) {
  if (parsed === null || parsed === undefined || other === null || other === undefined) return null;
  if (kind !== otherKind) return null;
  if (kind === 'semver') return cmpSemver(parsed, other);
  if (kind === 'pep440') return cmpPep440(parsed, other);
  if (kind === 'llama-build') return parsed - other;
  return null;
}

function parseVersion(raw, kind) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || s.toLowerCase() === 'unknown') return null;
  if (kind === 'semver') return parseSemver(s);
  if (kind === 'pep440') return parsePep440(s);
  if (kind === 'llama-build') return parseLlamaBuild(s);
  return null;
}

/** @returns {true|false|null} null = cannot tell */
export function versionAffected(version, range) {
  const kind = range.kind;
  const v = parseVersion(version, kind);
  if (v === null) return null;
  let affected = false;
  for (const e of range.events) {
    if (e.introduced !== undefined) {
      const p = parseVersion(e.introduced, kind);
      if (p === null) return null;
      const c = compareVersion(v, kind, p, kind);
      if (c === null) return null;
      affected = c >= 0;
    }
    if (e.fixed !== undefined) {
      if (!affected) continue;
      const p = parseVersion(e.fixed, kind);
      if (p === null) return null;
      const c = compareVersion(v, kind, p, kind);
      if (c === null) return null;
      if (c >= 0) affected = false;
    }
    if (e.last_affected !== undefined) {
      if (!affected) continue;
      const p = parseVersion(e.last_affected, kind);
      if (p === null) return null;
      const c = compareVersion(v, kind, p, kind);
      if (c === null) return null;
      if (c > 0) affected = false;
    }
  }
  return affected;
}

export function flattenInventoryToComponents(inventory) {
  const out = [];
  const add = (id, name, version, versionLabel) => {
    if (!id) return;
    out.push({
      id: normalizeComponentId(id),
      name: cleanText(name ?? id, 80),
      version: version ?? null,
      versionLabel: versionLabel ?? (version ? 'measured' : 'unknown')
    });
  };
  for (const r of inventory.runtimes ?? []) {
    if (r?.status === 'detected' || r?.version) add(r.id ?? r.name, r.id ?? r.name, r.version ?? null, r.label);
  }
  for (const p of inventory.python?.packages ?? []) add(p.name, p.name, p.version, p.label ?? 'runtime-reported');
  for (const p of inventory.node?.packages ?? []) add(p.name, p.name, p.version, p.label ?? 'structural');
  return out;
}

export function normalizeInventoryInput(inventoryOrComponents) {
  if (Array.isArray(inventoryOrComponents)) {
    return inventoryOrComponents.map((c, i) => normalizeComponent(c, i));
  }
  if (inventoryOrComponents && typeof inventoryOrComponents === 'object') {
    if (inventoryOrComponents.schema === INVENTORY_SCHEMA) {
      if (Array.isArray(inventoryOrComponents.components)) {
        return inventoryOrComponents.components.map((c, i) => normalizeComponent(c, i));
      }
      return flattenInventoryToComponents(inventoryOrComponents);
    }
    if (Array.isArray(inventoryOrComponents.components)) {
      return inventoryOrComponents.components.map((c, i) => normalizeComponent(c, i));
    }
  }
  fail('inventory must be localsutra.inventory.v1 or a components array');
}

function normalizeComponent(raw, index) {
  const c = plain(raw, `components[${index}]`);
  const id = normalizeComponentId(c.id ?? c.name ?? c.package ?? `component-${index}`);
  const version = c.version === undefined || c.version === null ? null : String(c.version);
  const versionLabel = c.versionLabel ?? (version ? 'measured' : 'unknown');
  return {id, name: text(c.name ?? id, `components[${index}].name`, 80), version, versionLabel};
}

function affectedRangeText(range) {
  const bits = [];
  for (const e of range.events) {
    if (e.introduced !== undefined) bits.push(`from ${e.introduced}`);
    if (e.fixed !== undefined) bits.push(`fixed in ${e.fixed}`);
    if (e.last_affected !== undefined) bits.push(`last affected ${e.last_affected}`);
  }
  return bits.join('; ') || 'explicit range in bundle';
}

function priorityScore(row) {
  const kev = row.kevListed ? 1_000_000 : 0;
  const epss = typeof row.epss === 'number' ? row.epss * 10_000 : 0;
  const sev = (SEVERITY_RANK[row.severity] ?? 0) * 100;
  return kev + epss + sev;
}

function findingFrom(row, component, bundleDate) {
  return {
    id: row.id,
    tier: row.tier,
    component: component.id,
    componentName: component.name,
    installedVersion: component.version,
    versionLabel: component.versionLabel,
    affectedRange: affectedRangeText(row.match),
    fixedIn: row.fixedIn.length ? row.fixedIn : row.match.events.filter(e => e.fixed).map(e => e.fixed),
    exploitedInWild: row.exploitedInWild,
    kevListed: row.kevListed,
    epss: row.epss,
    severity: row.severity,
    fixCommand: row.fixCommand,
    link: row.link,
    bundleDate,
    source: row.sources[0],
    sources: row.sources,
    summary: row.summary,
    priority: priorityScore(row)
  };
}

export function matchAdvisories(inventoryOrComponents, bundleInput, opts = {}) {
  const now = opts.now instanceof Date ? opts.now : opts.now ? new Date(opts.now) : new Date();
  assert(!Number.isNaN(now.getTime()), 'opts.now must be a valid date');
  const bundle = extractAdvisories(bundleInput);
  const components = normalizeInventoryInput(inventoryOrComponents);
  const bundleDate = bundleDateFrom(bundle);
  const limitations = [
    'Offline match against the signed local advisory bundle only; no live CVE lookup.',
    'Version match applies only where the bundle lists an explicit range; unknown installed version is cannot tell, never safe.',
    'Findings are labelled from bundle sources; stale bundles can miss newer advisories.'
  ];
  if (bundle.notice) limitations.push(bundle.notice);

  const findings = [];
  const cannotTell = [];
  const clear = [];

  const allRules = [...bundle.advisories, ...bundle.vendorNotes];

  for (const comp of components) {
    const versionKnown = comp.version !== null && String(comp.version).trim() !== '' && String(comp.version).toLowerCase() !== 'unknown';
    let matched = false;
  if (!versionKnown) {
      cannotTell.push({component: comp.id, componentName: comp.name, reason: 'cannot tell', detail: 'installed version unknown'});
      continue;
    }
    for (const row of allRules) {
      if (!row.components.includes(comp.id)) continue;
      const hit = versionAffected(comp.version, row.match);
      if (hit === null) {
        cannotTell.push({component: comp.id, componentName: comp.name, advisoryId: row.id, reason: 'cannot tell', detail: 'version not comparable to explicit bundle range'});
        continue;
      }
      if (hit === true) {
        matched = true;
        findings.push(findingFrom(row, comp, bundleDate));
      }
    }
    if (!matched) {
      clear.push({
        component: comp.id,
        componentName: comp.name,
        installedVersion: comp.version,
        status: `no known issue in bundle dated ${bundleDate}`
      });
    }
  }

  findings.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));

  const vendorTier = findings.filter(f => f.tier === 'vendor-no-cve');
  const cveTier = findings.filter(f => f.tier !== 'vendor-no-cve');

  return seal({
    schema: ADVISORIES_REPORT_SCHEMA,
    generatedAt: now.toISOString(),
    bundleVersion: bundle.bundleVersion,
    bundleDate,
    summary: {
      components: components.length,
      findings: findings.length,
      cveFindings: cveTier.length,
      vendorNotes: vendorTier.length,
      cannotTell: cannotTell.length,
      clear: clear.length
    },
    findings,
    vendorNotes: vendorTier,
    cannotTell,
    clear,
    limitations
  });
}

export async function loadAdvisoryBundle(path, {trustUnsealed = false, loadJSON} = {}) {
  assert(typeof loadJSON === 'function', 'loadJSON injector is required');
  const parsed = await loadJSON(path);
  const sealed = verifySeal(parsed);
  if (!sealed && !trustUnsealed) {
    const err = new Error('Advisory bundle seal missing or content changed');
    err.code = 'SEAL';
    throw err;
  }
  const body = extractAdvisories(parsed);
  return {
    bundle: body,
    trust: sealed ? 'sealed' : 'unverified',
    sha256: sealed ? parsed.evidence.sha256 : hash(canonical(parsed)),
    notice: sealed ? 'Sealed bundle (integrity check).' : 'Unsealed bundle accepted only with --trust-unsealed.'
  };
}

/** Lazy path used by CLI: standalone advisory JSON or unified intel bundle (B1). */
export async function resolveAdvisoryBundle(path, helpers, {trustUnsealed = false} = {}) {
  const peek = await helpers.loadJSON(path);
  if (peek?.schema === ADVISORY_BUNDLE_SCHEMA) {
    return loadAdvisoryBundle(path, {trustUnsealed, loadJSON: helpers.loadJSON});
  }
  try {
    const mod = await import('./intel-bundle.mjs');
    if (typeof mod.loadBundle === 'function') {
      const loaded = await mod.loadBundle(path, {trustUnsealed, verifyIdentity: false});
      const adv = extractAdvisories(loaded);
      const sealed = verifySeal(loaded);
      return {
        bundle: adv,
        trust: sealed ? 'sealed' : 'unverified',
        sha256: sealed ? loaded.evidence.sha256 : hash(canonical(loaded)),
        notice: null
      };
    }
  } catch (e) {
    if (e?.code === 'ERR_MODULE_NOT_FOUND') return loadAdvisoryBundle(path, {trustUnsealed, loadJSON: helpers.loadJSON});
    throw e;
  }
  return loadAdvisoryBundle(path, {trustUnsealed, loadJSON: helpers.loadJSON});
}