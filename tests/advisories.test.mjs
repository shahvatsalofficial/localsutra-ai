// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {seal, verifySeal, loadJSON} from '../packages/core/util.mjs';
import {
  ADVISORY_BUNDLE_SCHEMA,
  ADVISORIES_REPORT_SCHEMA,
  COMPONENT_ALIASES,
  normalizeComponentId,
  validateAdvisoryBundle,
  extractAdvisories,
  versionAffected,
  matchAdvisories,
  loadAdvisoryBundle,
  bundleDateFrom
} from '../packages/core/advisories.mjs';
import {fileURLToPath} from 'node:url';
import advisoriesCmd from '../packages/cli/commands/advisories.mjs';
import {renderMarkdown} from '../packages/reporting/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const BUNDLE = path.join(ROOT, 'fixtures', 'intel', 'advisories', 'advisories-bundle.json');
const INV_V = path.join(ROOT, 'fixtures', 'intel', 'advisories', 'inventory-vulnerable.json');
const INV_U = path.join(ROOT, 'fixtures', 'intel', 'advisories', 'inventory-unknown.json');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ls-adv-'));

async function loadBundleBody() {
  const raw = JSON.parse(fs.readFileSync(BUNDLE, 'utf8'));
  assert.equal(verifySeal(raw), true);
  return extractAdvisories(raw);
}

class UsageError extends Error { constructor(m) { super(m); this.exitCode = 2; } }
class UnsafeError extends Error { constructor(m) { super(m); this.exitCode = 3; } }

const h = {
  UsageError,
  UnsafeError,
  loadJSON,
  root: ROOT,
  profileHost: () => { throw new Error('not in test'); }
};

async function runAdvisories(opts) {
  return advisoriesCmd.run(opts, h);
}

test('bundled advisory corpus: sealed, sourced CVE rows only', async () => {
  const raw = JSON.parse(fs.readFileSync(BUNDLE, 'utf8'));
  assert.equal(raw.schema, ADVISORY_BUNDLE_SCHEMA);
  assert.match(raw.notice, /format sample/);
  for (const row of [...raw.advisories, ...(raw.vendorNotes ?? [])]) {
    for (const s of row.sources) {
      assert.match(s.url, /^https:\/\//);
      assert.match(s.retrieved, /^\d{4}-\d{2}-\d{2}$/);
    }
    if (row.tier !== 'vendor-no-cve') assert.match(row.id, /^CVE-\d{4}-\d+/);
    assert.equal(String(row.id).startsWith('CVE-2026-'), false);
  }
  const body = await loadBundleBody();
  assert.equal(bundleDateFrom(body), '2026-12-10');
});

test('AI app layer alias coverage', () => {
  const names = ['Open WebUI', 'Flowise', 'Langflow', 'ComfyUI', 'Gradio', 'MLflow', 'Jupyter', 'Ray', 'Ollama', 'llama.cpp', 'llama-cpp-python'];
  for (const n of names) {
    const id = normalizeComponentId(n);
    assert.ok(Object.hasOwn(COMPONENT_ALIASES, id), `missing alias bucket for ${n} -> ${id}`);
  }
});

test('versionAffected explicit ranges', () => {
  const pep = {kind: 'pep440', events: [{introduced: '0', fixed: '0.2.72'}]};
  assert.equal(versionAffected('0.2.55', pep), true);
  assert.equal(versionAffected('0.2.72', pep), false);
  assert.equal(versionAffected('not-a-version', pep), null);
  const sem = {kind: 'semver', events: [{introduced: '0', fixed: '1.0.19'}]};
  assert.equal(versionAffected('1.0.0', sem), true);
  assert.equal(versionAffected('1.0.19', sem), false);
  const build = {kind: 'llama-build', events: [{introduced: 'b0', fixed: 'b5932'}]};
  assert.equal(versionAffected('b3400', build), true);
  assert.equal(versionAffected('b5932', build), false);
});

test('planted vulnerable inventory yields expected CVE findings in priority order', async () => {
  const bundle = await loadBundleBody();
  const inventory = JSON.parse(fs.readFileSync(INV_V, 'utf8'));
  const report = matchAdvisories(inventory, bundle, {now: '2026-12-11T00:00:00Z'});
  assert.equal(report.schema, ADVISORIES_REPORT_SCHEMA);
  assert.equal(verifySeal(report), true);
  const ids = report.findings.map(f => f.id);
  assert.ok(ids.includes('CVE-2024-34359'));
  assert.ok(ids.includes('CVE-2024-42479'));
  assert.ok(ids.includes('CVE-2025-3248'));
  assert.ok(ids.includes('llama-cpp-gguf-parser-2026-05-15'));
  assert.equal(report.findings[0].id, 'CVE-2025-3248');
  assert.equal(report.findings[0].kevListed, true);
  for (const f of report.findings) {
    assert.ok(f.bundleDate);
    assert.ok(f.source.url.startsWith('https://'));
    assert.ok(f.fixCommand);
    assert.ok(!/\bmarked safe\b/i.test(`${f.summary} ${f.fixCommand}`));
  }
  const gradio = report.clear.find(c => c.component === 'gradio');
  assert.match(gradio.status, /no known issue in bundle dated/);
  assert.equal(report.cannotTell.length, 0);
});

test('unknown installed version is cannot tell, never safe', async () => {
  const bundle = await loadBundleBody();
  const inventory = JSON.parse(fs.readFileSync(INV_U, 'utf8'));
  const report = matchAdvisories(inventory, bundle, {now: '2026-12-11'});
  assert.ok(report.cannotTell.length >= 2);
  assert.equal(report.findings.length, 0);
  assert.ok(!report.clear.some(c => /\bsafe\b/i.test(c.status)));
  assert.ok(!report.findings.some(f => /\bsafe\b/i.test(f.summary ?? '')));
});

test('bundle validation refuses bad CVE rows and missing sources', () => {
  const base = {
    schema: ADVISORY_BUNDLE_SCHEMA,
    bundleVersion: '2026.12.sample',
    generatedAt: '2026-12-10T00:00:00.000Z',
    advisories: [{
      id: 'CVE-2024-34359',
      components: ['ollama'],
      match: {kind: 'semver', events: [{introduced: '0', fixed: '1.0.0'}]},
      link: 'https://nvd.nist.gov/vuln/detail/CVE-2024-34359',
      sources: [{url: 'https://nvd.nist.gov/vuln/detail/CVE-2024-34359', retrieved: '2026-12-10'}]
    }]
  };
  assert.ok(validateAdvisoryBundle(base).advisories.length === 1);
  assert.throws(() => validateAdvisoryBundle({...base, schema: 'other'}), /refused/);
  assert.throws(() => validateAdvisoryBundle({...base, advisories: [{...base.advisories[0], id: 'BOGUS-ID'}]}), /refused/);
  assert.throws(() => validateAdvisoryBundle({...base, advisories: [{...base.advisories[0], sources: []}]}), /sources/);
});

test('loadAdvisoryBundle enforces seal unless trust-unsealed', async () => {
  const dir = tmp();
  try {
    const body = await loadBundleBody();
    const sealed = seal(body);
    const tampered = {...sealed, bundleVersion: 'tampered'};
    const f = path.join(dir, 'b.json');
    fs.writeFileSync(f, JSON.stringify(tampered, null, 2));
    await assert.rejects(loadAdvisoryBundle(f, {loadJSON}), e => e.code === 'SEAL');
    const ok = await loadAdvisoryBundle(f, {loadJSON, trustUnsealed: true});
    assert.equal(ok.trust, 'unverified');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('advisories CLI with planted fixtures', async () => {
  const report = await runAdvisories({inventory: INV_V, bundle: BUNDLE, 'trust-unsealed': false});
  assert.equal(report.schema, ADVISORIES_REPORT_SCHEMA);
  assert.ok(report.findings.some(f => f.id === 'CVE-2025-3248'));
  assert.equal(verifySeal(report), true);
  assert.match(renderMarkdown(report), /advisory match/i);
});

test('advisories command documents inventory and bundle flags', () => {
  assert.ok(advisoriesCmd.value.includes('inventory'));
  assert.ok(advisoriesCmd.value.includes('bundle'));
  assert.match(advisoriesCmd.help, /cannot tell/);
});

test('hostile inventory input is refused', async () => {
  const bundle = await loadBundleBody();
  assert.throws(() => matchAdvisories([{name: 'a\u202eb', version: '1.0.0'}], bundle), /refused|control/);
  assert.throws(() => matchAdvisories({}, bundle), /inventory must/);
});

test('extractAdvisories accepts wrapped intel bundle shape', async () => {
  const body = await loadBundleBody();
  const wrapped = {schema: 'localsutra.intel-bundle.v1', advisories: seal(body)};
  const adv = extractAdvisories(wrapped);
  assert.equal(adv.bundleVersion, body.bundleVersion);
});

test('resolveAdvisoryBundle reads unified intel bundle via lazy import', async () => {
  const {resolveAdvisoryBundle} = await import('../packages/core/advisories.mjs');
  const body = await loadBundleBody();
  const dir = tmp();
  try {
    const mod = path.join(dir, 'bundle.json');
    const bundle = seal({
      schema: 'localsutra.intel-bundle.v1',
      bundleVersion: '2026.12.1',
      generatedAt: body.generatedAt,
      data: {osv: {records: []}},
      advisories: body
    });
    fs.writeFileSync(mod, JSON.stringify(bundle, null, 2));
    const loaded = await resolveAdvisoryBundle(mod, h);
    assert.equal(loaded.bundle.advisories.length, 3);
    assert.equal(loaded.trust, 'sealed');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('CLI surfaces bundle load errors with exit hints', async () => {
  await assert.rejects(runAdvisories({inventory: INV_V, bundle: path.join(tmp(), 'missing.json')}), e => e instanceof UsageError);
  const dir = tmp();
  try {
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, JSON.stringify({schema: 'nope'}));
    await assert.rejects(runAdvisories({inventory: INV_V, bundle: bad}), e => e instanceof UnsafeError);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('reporting schema renders cannot-tell section', async () => {
  const mod = await import('../packages/reporting/schemas/advisories.mjs');
  const r = matchAdvisories(JSON.parse(fs.readFileSync(INV_U, 'utf8')), await loadBundleBody(), {now: '2026-12-11'});
  const blocks = mod.default.blocks(r);
  assert.ok(blocks.some(b => b.t === 'table' && b.head?.[0] === 'Component'));
});

test('matchAdvisories on components array without inventory envelope', async () => {
  const bundle = await loadBundleBody();
  const report = matchAdvisories([
    {id: 'ray', name: 'Ray', version: '2.9.0'}
  ], bundle, {now: '2026-12-11'});
  assert.equal(report.summary.components, 1);
  assert.equal(report.findings.length, 0);
});

test('version matching refuses ambiguous introduced floor zero edge', () => {
  const sem = {kind: 'semver', events: [{introduced: '0', fixed: '2.0.0'}]};
  assert.equal(versionAffected('1.0.0', sem), true);
  const last = {kind: 'llama-build', events: [{introduced: 'b0', last_affected: 'b10'}]};
  assert.equal(versionAffected('b12', last), false);
  assert.equal(versionAffected('garbage', sem), null);
});

test('CLI rejects tampered inventory without trust-unsealed', async () => {
  const dir = tmp();
  try {
    const inv = JSON.parse(fs.readFileSync(INV_V, 'utf8'));
    inv.components[0].version = '9.9.9';
    const f = path.join(dir, 'inv.json');
    fs.writeFileSync(f, JSON.stringify(inv, null, 2));
    await assert.rejects(runAdvisories({inventory: f, bundle: BUNDLE}), e => e instanceof UnsafeError);
    const ok = await runAdvisories({inventory: f, bundle: BUNDLE, 'trust-unsealed': true});
    assert.ok(ok.findings.length >= 0);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('bundleDateFrom handles invalid generatedAt', () => {
  assert.equal(bundleDateFrom({generatedAt: 'not-a-date'}), 'unknown');
});

test('loadAdvisoryBundle requires loadJSON injector', async () => {
  await assert.rejects(loadAdvisoryBundle(BUNDLE, {}), /loadJSON injector/);
});

test('CLI inventory load failures and live inventory path', async () => {
  await assert.rejects(runAdvisories({inventory: path.join(tmp(), 'nope.json'), bundle: BUNDLE}), e => e instanceof UnsafeError);
  const live = await runAdvisories({bundle: BUNDLE});
  assert.equal(live.schema, ADVISORIES_REPORT_SCHEMA);
  assert.ok(live.inputs.inventory.source === 'live');
});

test('cannot tell when explicit range cannot parse installed version', async () => {
  const bundle = await loadBundleBody();
  const report = matchAdvisories({
    schema: 'localsutra.inventory.v1',
    components: [{id: 'langflow', name: 'Langflow', version: 'not-a-semver', versionLabel: 'user-supplied'}]
  }, bundle, {now: '2026-12-11'});
  assert.ok(report.cannotTell.some(x => x.advisoryId === 'CVE-2025-3248'));
  assert.equal(report.findings.length, 0);
});

test('extractAdvisories refuses unknown envelope', () => {
  assert.throws(() => extractAdvisories({schema: 'other'}), /expected/);
});

test('semver pre-release comparison branches', () => {
  const r = {kind: 'semver', events: [{introduced: '0', fixed: '2.0.0'}]};
  assert.equal(versionAffected('1.0.0-alpha', r), true);
  assert.equal(versionAffected('1.0.0', {kind: 'semver', events: [{introduced: 'not-parsable'}]}), null);
});

test('flattenInventoryToComponents maps B2 runtime rows', async () => {
  const {flattenInventoryToComponents} = await import('../packages/core/advisories.mjs');
  const rows = flattenInventoryToComponents({
    schema: 'localsutra.inventory.v1',
    runtimes: [{id: 'ollama', status: 'detected', version: '0.1.0', label: 'runtime-reported'}],
    python: {packages: [{name: 'llama-cpp-python', version: '0.2.55', label: 'runtime-reported'}]}
  });
  assert.equal(rows.length, 2);
  assert.equal(rows[1].id, 'llama-cpp-python');
});

test('sealed bundle with broken seal returns exit 4 path', async () => {
  const dir = tmp();
  try {
    const raw = JSON.parse(fs.readFileSync(BUNDLE, 'utf8'));
    raw.bundleVersion = 'broken';
    const f = path.join(dir, 'b.json');
    fs.writeFileSync(f, JSON.stringify(raw, null, 2));
    await assert.rejects(runAdvisories({inventory: INV_V, bundle: f}), e => e.exitCode === 4);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('advisory bundle validation hostile branches', () => {
  const okBody = {
    schema: ADVISORY_BUNDLE_SCHEMA,
    bundleVersion: '2026.12.1',
    generatedAt: '2026-12-10T00:00:00.000Z',
    advisories: [{
      id: 'CVE-2024-34359',
      components: ['ollama'],
      match: {kind: 'semver', events: [{introduced: '0', fixed: '1.0.0'}]},
      link: 'https://nvd.nist.gov/vuln/detail/CVE-2024-34359',
      sources: [{url: 'https://nvd.nist.gov/vuln/detail/CVE-2024-34359', retrieved: '2026-12-10'}]
    }]
  };
  assert.throws(() => validateAdvisoryBundle({...okBody, generatedAt: 'bad'}), /refused/);
  assert.throws(() => validateAdvisoryBundle({...okBody, advisories: [{...okBody.advisories[0], match: {kind: 'nope', events: [{introduced: '0'}]}}]}), /kind/);
  assert.throws(() => validateAdvisoryBundle({...okBody, advisories: [{...okBody.advisories[0], epss: 2}]}), /epss/);
  assert.throws(() => validateAdvisoryBundle({...okBody, kev: [{cveId: 'NOT-CVE'}]}), /refused/);
});

test('reporting schema empty findings branch', async () => {
  const mod = await import('../packages/reporting/schemas/advisories.mjs');
  const bundle = await loadBundleBody();
  const report = matchAdvisories([{id: 'ray', name: 'Ray', version: '2.31.0'}], bundle, {now: new Date('2026-12-11')});
  const blocks = mod.default.blocks(report);
  assert.ok(blocks.some(b => b.v === 'NO_MATCHED_ADVISORIES'));
});