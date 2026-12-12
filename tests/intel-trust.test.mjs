// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {
  formatNoKnownIssue,
  assertIntelWording,
  findProhibitedIntelWording,
  assertMaturity
} from '../packages/core/intel-trust.mjs';
import {toVex} from '../packages/core/vex.mjs';
import {
  verifyCveSources,
  findUnsourcedCvesInJson,
  scanTextForBareCves
} from '../scripts/intel-cve-verify.mjs';
import {
  evaluateCorpus,
  referenceMatchAdvisories,
  scoreCase,
  loadCorpusCase
} from '../scripts/intel-corpus-eval.mjs';
import {verifySeal} from '../packages/core/util.mjs';
import vexSchema from '../packages/reporting/schemas/vex.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORPUS = path.join(ROOT, 'fixtures', 'intel', 'corpus');

test('formatNoKnownIssue uses bundle date and rejects prohibited wording', () => {
  const line = formatNoKnownIssue('2026-12-01');
  assert.match(line, /no known issue in bundle dated 2026-12-01/);
  assertIntelWording(line);
  assert.throws(() => assertIntelWording('this stack is safe'), /Prohibited intel wording/);
  assert.throws(() => assertIntelWording('fully secure deployment'), /secure/);
  assert.equal(findProhibitedIntelWording('loopback only').length, 0);
});

test('maturity labels are enforced', () => {
  assertMaturity('experimental');
  assert.throws(() => assertMaturity('production'), /maturity must be/);
});

test('toVex builds a sealed localsutra.vex.v1 document', () => {
  const advisories = {
    schema: 'localsutra.advisories.v1',
    bundleDate: '2026-12-01',
    findings: [{
      id: 'CVE-2024-34359',
      status: 'affected',
      summary: 'chat template injection',
      sources: [{url: 'https://nvd.nist.gov/vuln/detail/CVE-2024-34359'}]
    }]
  };
  const vex = toVex(advisories, {clock: () => new Date('2026-12-02T00:00:00Z')});
  assert.equal(vex.schema, 'localsutra.vex.v1');
  assert.equal(verifySeal(vex), true);
  assert.equal(vex.statements.length, 1);
  const blocks = vexSchema.blocks(vex);
  assert.ok(blocks.some(b => b.t === 'table'));
});

test('CVE verify refuses advisory JSON without sources', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-cve-'));
  try {
    const intel = path.join(dir, 'fixtures', 'intel');
    await mkdir(intel, {recursive: true});
    await writeFile(path.join(intel, 'bundle-bad.json'), JSON.stringify({
      advisories: [{
        id: 'CVE-2024-99999',
        tier: 'cve',
        components: ['demo'],
        match: {kind: 'semver', events: [{introduced: '0', fixed: '9'}]},
        link: 'https://example.com/cve',
        summary: 'bad'
      }]
    }), 'utf8');
    const r = await verifyCveSources({root: dir});
    assert.equal(r.ok, false);
    assert.ok(r.violations.some(v => v.id === 'CVE-2024-99999'));
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('CVE verify passes corpus bundle slices and catches bare CVE-2026 text', async () => {
  const r = await verifyCveSources({root: ROOT});
  assert.equal(r.ok, true, JSON.stringify(r.violations));
  const bare = scanTextForBareCves('see CVE-2026-99999 in the wild', 'sample.txt');
  assert.ok(bare.length >= 1);
  const sourced = findUnsourcedCvesInJson({
    advisories: [{
      id: 'CVE-2024-34359',
      tier: 'cve',
      components: ['llama-cpp-python'],
      match: {kind: 'pep440', events: [{fixed: '0.2.72'}]},
      link: 'https://nvd.nist.gov/vuln/detail/CVE-2024-34359',
      sources: [{url: 'https://nvd.nist.gov/vuln/detail/CVE-2024-34359'}]
    }]
  });
  assert.equal(sourced.length, 0);
});

test('reference matcher and corpus evaluation reach expected precision on fixtures', async () => {
  const c = await loadCorpusCase(path.join(CORPUS, 'llama-cpp-python-affected'));
  const rep = referenceMatchAdvisories(c.inventory, c.bundleSlice);
  const m = scoreCase(c.expected, rep.findings);
  assert.equal(m.recall, 1);
  assert.equal(m.precision, 1);
  const all = await evaluateCorpus({corpusDir: CORPUS});
  assert.equal(all.matcher, 'reference');
  const {resolveProductionMatcher} = await import('../scripts/intel-corpus-eval.mjs');
  const prod = await evaluateCorpus({corpusDir: CORPUS, match: await resolveProductionMatcher()});
  assert.ok(prod.cases.length >= 4);
  assert.ok(all.perRule.length >= 3);
  for (const row of all.perRule) {
    assert.ok(row.precision === null || row.precision >= 0);
    assert.ok(row.recall === null || row.recall <= 1);
  }
});

test('intel-corpus-eval script entry runs on the repo corpus', async () => {
  const {spawnSync} = await import('node:child_process');
  const script = path.join(ROOT, 'scripts', 'intel-corpus-eval.mjs');
  const r = spawnSync(process.execPath, [script, '--json'], {cwd: ROOT, encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.cases.length, 4);
});

test('intel-cve-verify CLI exits non-zero on violation', async () => {
  const {spawnSync} = await import('node:child_process');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-cve-cli-'));
  try {
    const intel = path.join(dir, 'fixtures', 'intel');
    await mkdir(intel, {recursive: true});
    await writeFile(path.join(intel, 'x-bundle.json'), '{not json', 'utf8');
    const script = path.join(ROOT, 'scripts', 'intel-cve-verify.mjs');
    const r = spawnSync(process.execPath, [script, '--root', dir], {cwd: ROOT, encoding: 'utf8'});
    assert.notEqual(r.status, 0);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('toVex rejects wrong schema and empty advisories', () => {
  assert.throws(() => toVex({schema: 'other'}), /expected schema/);
  const empty = toVex({schema: 'localsutra.advisories.v1', bundleDate: '2026-12-01', findings: []});
  assert.equal(empty.statements.length, 0);
  const vex = toVex({
    schema: 'localsutra.advisories.v1',
    bundleDate: '2026-12-01',
    findings: [{
      id: 'ADV-NO-CVE',
      status: 'not_affected',
      statusNotes: 'fixed upstream',
      sources: ['https://example.com/advisory'],
      matchedAt: '2026-12-01T00:00:00.000Z'
    }]
  }, {clock: () => new Date('2026-12-02T00:00:00Z')});
  assert.equal(vex.statements[0].status, 'not_affected');
  assert.throws(() => toVex({schema: 'localsutra.advisories.v1', findings: [{summary: 'x'}]}), /without id/);
});

test('formatNoKnownIssue and collectCveIds validate inputs', async () => {
  const {collectCveIds} = await import('../packages/core/intel-trust.mjs');
  assert.throws(() => formatNoKnownIssue(''), /bundleDate/);
  assert.deepEqual(collectCveIds('none'), []);
  assert.equal(collectCveIds('CVE-2024-12345 and CVE-2024-12345').length, 1);
});

test('updateCorpusDoc refreshes metrics markers', async () => {
  const {
    evaluateCorpus, updateCorpusDoc, formatMetricsMarkdown, referenceMatchAdvisories, versionInRange, resolveProductionMatcher
  } = await import('../scripts/intel-corpus-eval.mjs');
  const result = await evaluateCorpus({corpusDir: CORPUS});
  const md = formatMetricsMarkdown(result);
  assert.match(md, /Matcher: `reference`/);
  await updateCorpusDoc(result);
  assert.equal(versionInRange('1.0.0', '<2.0.0'), true);
  assert.equal(versionInRange('1.0.0', '>=1.0.0'), true);
  const hybrid = await resolveProductionMatcher();
  const c = await loadCorpusCase(path.join(CORPUS, 'llama-cpp-python-affected'));
  assert.ok(hybrid(c.inventory, c.bundleSlice).findings.length >= 1);
  const custom = await evaluateCorpus({corpusDir: CORPUS, match: referenceMatchAdvisories});
  assert.equal(custom.matcher, 'reference');
});

test('vex schema blocks and helper edge branches', async () => {
  const emptyBlocks = vexSchema.blocks({bundleDate: 'unknown', limitations: [], statements: []});
  const staleVerdict = emptyBlocks.find(b => b.t === 'verdict');
  assert.match(staleVerdict.note, /unknown/);
  assert.ok(emptyBlocks.some(b => b.t === 'p'));
  const fullBlocks = vexSchema.blocks({
    product: 'pkg:test/x',
    bundleDate: '2026-12-01',
    statements: [{vulnerability: {name: 'CVE-2024-1'}, status: 'affected', statusNotes: 'note'}],
    limitations: ['limit']
  });
  assert.ok(fullBlocks.some(b => b.t === 'table'));
  assert.match(fullBlocks.find(b => b.t === 'verdict').note, /no known issue in bundle dated/);
  const sparse = vexSchema.blocks({
    bundleDate: '2026-12-01',
    statements: [{}],
    limitations: null
  });
  const rows = sparse.find(b => b.t === 'table').rows;
  assert.deepEqual(rows[0], ['unknown', 'unknown', '']);
  const {findProhibitedIntelWording} = await import('../packages/core/intel-trust.mjs');
  assert.deepEqual(findProhibitedIntelWording(42), []);
  const inv = await toVex({
    schema: 'localsutra.advisories.v1',
    bundleDate: '2026-12-01',
    findings: [{id: 'CVE-2024-55001', status: 'under_investigation', sources: [{url: 'https://example.com/a'}]}]
  });
  assert.equal(inv.statements[0].status, 'under_investigation');
  assert.throws(() => toVex({schema: 'localsutra.advisories.v1', findings: []}, {clock: () => new Date('invalid')}), /valid Date/);
});

test('corpus matcher range operators and CVE scan branches', async () => {
  const {versionInRange, scoreCase, formatMetricsMarkdown, referenceMatchAdvisories} = await import('../scripts/intel-corpus-eval.mjs');
  assert.equal(versionInRange('2.0.0', '>1.0.0'), true);
  assert.equal(versionInRange('1.0.0', '=1.0.0'), true);
  assert.equal(versionInRange('1.0.0', '2.0.0'), false);
  assert.equal(versionInRange(null, '<2'), false);
  assert.equal(versionInRange('1.5.0', '<=1.5.0'), true);
  assert.equal(versionInRange('3.0.0', '<2.0.0'), false);
  const rep = referenceMatchAdvisories({components: [{name: 'other', version: '1'}]}, {advisories: []});
  assert.equal(rep.findings.length, 0);
  const m = scoreCase([], []);
  assert.equal(m.precision, 1);
  const md = formatMetricsMarkdown({
    evaluatedAt: 'x',
    matcher: 'reference',
    perRule: [{rule: 'r', tp: 0, fp: 0, fn: 0, precision: null, recall: null}],
    cases: [],
    limitations: []
  });
  assert.match(md, /unknown/);
  const {scanTextForBareCves, sourcesOkObject} = await import('../scripts/intel-cve-verify.mjs');
  assert.equal(sourcesOkObject(null), false);
  assert.equal(sourcesOkObject({sources: ['http://example.com/cve']}), true);
  assert.equal(sourcesOkObject({sources: [{url: 'ftp://x'}]}), false);
  assert.equal(scanTextForBareCves('unverified CVE-2026-10001 placeholder', 'doc.md').length, 0);
});

test('intel-corpus-eval CLI reports failure on missing corpus', async () => {
  const {spawnSync} = await import('node:child_process');
  const script = path.join(ROOT, 'scripts', 'intel-corpus-eval.mjs');
  const r = spawnSync(process.execPath, [script, '--corpus', path.join(os.tmpdir(), 'no-such-corpus-dir')], {cwd: ROOT, encoding: 'utf8'});
  assert.notEqual(r.status, 0);
});