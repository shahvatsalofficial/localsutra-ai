// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {verifySeal} from '../packages/core/util.mjs';
import {
  scanModel,
  walkPickleOpcodes,
  checkChatTemplateInjection,
  scanGgufStructural,
  SCANMODEL_SCHEMA,
  Budget,
  DEFAULT_BUDGET_BYTES
} from '../packages/core/scan-model.mjs';
import {renderMarkdown} from '../packages/reporting/index.mjs';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/intel/scan-model');
const hasFixtures = () => fs.existsSync(path.join(FIXTURES, 'clean-minimal.gguf'));

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ls-sm-')); }

test('fixtures present and NOTICE', () => {
  assert.ok(hasFixtures(), 'run node scripts/gen-scan-model-fixtures.mjs once');
  const notice = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'NOTICE.json'), 'utf8'));
  assert.match(notice.notice, /format sample/);
});

test('detects planted bad samples in fixture directory', async t => {
  assert.ok(hasFixtures());
  const report = await scanModel(FIXTURES);
  assert.equal(report.schema, SCANMODEL_SCHEMA);
  assert.ok(verifySeal(report));
  assert.equal(report.verdict, 'findings_present');
  assert.ok(report.summary.findings >= 5);
  const rules = new Set(report.findings.map(f => f.ruleId));
  assert.ok(rules.has('LS-MDL-001'));
  assert.ok(rules.has('LS-MDL-002'));
  assert.ok(rules.has('LS-MDL-003'));
  assert.ok(rules.has('LS-MDL-005'));
  assert.ok(rules.has('LS-MDL-006'));
  assert.ok(report.findings.some(f => /REDUCE/.test(f.message)));
  assert.ok(!report.findings.some(f => /safe/i.test(f.message)));
});

test('clean GGUF alone: no_known_bad_pattern', async () => {
  assert.ok(hasFixtures());
  const report = await scanModel(path.join(FIXTURES, 'clean-minimal.gguf'));
  assert.equal(report.verdict, 'no_known_bad_pattern');
  assert.equal(report.summary.findings, 0);
});

test('hostile truncated GGUF and pickle', async () => {
  assert.ok(hasFixtures());
  const r1 = await scanModel(path.join(FIXTURES, 'gguf-truncated.gguf'));
  assert.ok(r1.findings.some(f => f.ruleId === 'LS-MDL-001'));
  const r2 = await scanModel(path.join(FIXTURES, 'pickle-truncated.pkl'));
  assert.ok(r2.findings.some(f => f.ruleId === 'LS-MDL-003' && /truncated|suspicious/i.test(f.message)));
});

test('memory budget is not exceeded on fixture scan', async () => {
  assert.ok(hasFixtures());
  const report = await scanModel(FIXTURES, {budgetBytes: DEFAULT_BUDGET_BYTES});
  assert.ok(report.memoryBudget.peak <= report.memoryBudget.limit);
  assert.equal(report.memoryBudget.exceeded, false);
});

test('tiny budget stops work without violating peak cap', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  fs.writeFileSync(path.join(dir, 'a.pkl'), Buffer.alloc(2500, 0x2e));
  fs.writeFileSync(path.join(dir, 'b.pkl'), Buffer.alloc(2500, 0x2e));
  const report = await scanModel(dir, {budgetBytes: 4096});
  assert.ok(report.memoryBudget.peak <= 4096);
  assert.equal(report.memoryBudget.exceeded, true);
  assert.ok(report.limitations.some(l => /budget/i.test(l)));
});

test('ollama digest mismatch', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const hex = 'a'.repeat(64);
  const blobDir = path.join(dir, 'blobs');
  fs.mkdirSync(blobDir, {recursive: true});
  fs.writeFileSync(path.join(blobDir, `sha256-${hex}`), Buffer.from('not-the-manifest-bytes'));
  const manifestFile = path.join(dir, 'manifests', 'registry.ollama.ai', 'library', 'demo', 'latest');
  fs.mkdirSync(path.dirname(manifestFile), {recursive: true});
  fs.writeFileSync(manifestFile, JSON.stringify({
    layers: [{mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${hex}`, size: 10}]
  }));
  const report = await scanModel(dir, {ollamaDir: dir, budgetBytes: 2_000_000});
  assert.ok(report.findings.some(f => f.ruleId === 'LS-MDL-004' && /mismatch/i.test(f.message)));
});

test('HF config bad JSON and safe template version branch', async () => {
  const {scanHfConfigText, scanModelfileText} = await import('../packages/core/scan-model.mjs');
  assert.ok(scanHfConfigText('{not json', 'c.json').some(f => f.severity === 'note'));
  assert.ok(scanModelfileText('FROM ./local.gguf\n', 'M').length === 0);
  assert.ok(scanHfConfigText(JSON.stringify({auto_map: {AutoModel: 'modeling.Custom'}}), 'c.json').some(f => f.severity === 'warning'));
  const safe = checkChatTemplateInjection('{{ messages }}', {llamaCppPythonVersion: '0.2.80'});
  assert.ok(!safe.some(h => h.code === 'vulnerable_runtime'));
  assert.ok(scanGgufStructural({ok: true, outOfBounds: 2, tensorCount: 1, tensors: [], kv: new Map(), arrays: new Map()}, 't.gguf').length >= 1);
});

test('checkChatTemplateInjection and walkPickleOpcodes unit', () => {
  const hits = checkChatTemplateInjection('{{ m.__class__.__mro__ }}', {llamaCppPythonVersion: '0.2.50'});
  assert.ok(hits.some(h => h.code === 'template_construct'));
  assert.ok(hits.some(h => h.code === 'vulnerable_runtime'));
  const pkl = Buffer.from("cposix\nsystem\n(S'x'\ntR.", 'latin1');
  const budget = new Budget(10_000);
  const w = walkPickleOpcodes(pkl, {budget});
  assert.ok(w.findings.some(f => f.code === 'reduce'));
  const parsed = {ok: false, error: {code: 'truncated', message: 'File ends inside the header'}};
  assert.equal(scanGgufStructural(parsed, 'x.gguf').length, 1);
});

test('CLI scan-model command', async () => {
  assert.ok(hasFixtures());
  const {default: scanModelCmd} = await import('../packages/cli/commands/scan-model.mjs');
  const h = {
    int: (o, k, min, max, d) => (o[k] == null ? d : Number(o[k])),
    UsageError: class extends Error {}
  };
  const report = await scanModelCmd.run({path: path.join(FIXTURES, 'clean-minimal.gguf')}, h);
  assert.equal(report.schema, SCANMODEL_SCHEMA);
  await assert.rejects(() => scanModelCmd.run({path: path.join(FIXTURES, 'missing.gguf')}, h), h.UsageError);
  await assert.rejects(
    () => scanModelCmd.run({path: FIXTURES, 'budget-bytes': '0'}, h),
    /budgetBytes/
  );
});

test('reporting schema renders', async () => {
  const report = await scanModel(FIXTURES);
  const md = renderMarkdown(report);
  assert.match(md, /NO_KNOWN_BAD_PATTERN|FINDINGS/);
  assert.match(md, /Heuristic/);
});

test('pickle opcode coverage: INST BUILD STACK_GLOBAL NEWOBJ proto', () => {
  const b = new Budget(50_000);
  const inst = Buffer.from('ios\nsystem\n0\n.', 'latin1');
  assert.ok(walkPickleOpcodes(inst, {budget: b}).findings.some(f => f.code === 'inst'));
  assert.ok(walkPickleOpcodes(Buffer.from('hR.', 'latin1'), {budget: b}).findings.some(f => f.code === 'stack_global'));
  assert.ok(walkPickleOpcodes(Buffer.from('b.', 'latin1'), {budget: b}).findings.some(f => f.code === 'build'));
  assert.ok(walkPickleOpcodes(Buffer.from('o.', 'latin1'), {budget: b}).findings.some(f => f.code === 'newobj'));
  assert.ok(walkPickleOpcodes(Buffer.from('\x80\xff.', 'latin1'), {budget: b}).findings.some(f => f.code === 'bad_proto'));
  assert.ok(walkPickleOpcodes(Buffer.from('cposix\nsystem\n.', 'latin1'), {budget: b}).findings.some(f => f.code === 'global_risky'));
  const tiny = new Budget(4096);
  tiny.charge(4096);
  const skipped = walkPickleOpcodes(Buffer.alloc(8, 0x2e), {budget: tiny});
  assert.ok(skipped.findings.some(f => f.code === 'budget'));
});

test('ollama missing blob and modelfile absolute FROM', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const hex = 'b'.repeat(64);
  const manifestFile = path.join(dir, 'manifests', 'registry.ollama.ai', 'library', 'x', 'latest');
  fs.mkdirSync(path.dirname(manifestFile), {recursive: true});
  fs.writeFileSync(manifestFile, JSON.stringify({layers: [{digest: `sha256:${hex}`}]}));
  const report = await scanModel(dir, {ollamaDir: dir});
  assert.ok(report.findings.some(f => f.ruleId === 'LS-MDL-004' && f.kind === 'ollama_digest'));
  const {scanModelfileText} = await import('../packages/core/scan-model.mjs');
  assert.ok(scanModelfileText('FROM C:\\outside\\m.gguf\n', 'M').some(f => f.ruleId === 'LS-MDL-005'));
});

test('ollama hash skipped when budget exhausted mid-verify', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const hex = 'c'.repeat(64);
  const blob = path.join(dir, 'blobs', `sha256-${hex}`);
  fs.mkdirSync(path.dirname(blob), {recursive: true});
  fs.writeFileSync(blob, Buffer.alloc(6000, 1));
  const manifestFile = path.join(dir, 'manifests', 'registry.ollama.ai', 'library', 'm', 'latest');
  fs.mkdirSync(path.dirname(manifestFile), {recursive: true});
  fs.writeFileSync(manifestFile, JSON.stringify({layers: [{digest: `sha256:${hex}`, size: 6000}]}));
  const report = await scanModel(dir, {ollamaDir: dir, budgetBytes: 4096});
  assert.ok(report.findings.some(f => f.message.includes('hash not computed') || f.message.includes('mismatch')));
});

test('scanModel invalid path type and unreadable file counter', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  await assert.rejects(() => scanModel(dir, {
    stat: async () => ({isFile: () => false, isDirectory: () => false, isSymbolicLink: () => false})
  }), /file or directory/);
  fs.writeFileSync(path.join(dir, 'broken.gguf'), Buffer.from('GGUF'));
  const broken = path.join(dir, 'broken.gguf');
  const report = await scanModel(dir, {
    readFile: async () => { throw new Error('denied'); },
    stat: async p => {
      const st = fs.statSync(p);
      return {isFile: () => st.isFile(), isDirectory: () => st.isDirectory(), size: st.size, isSymbolicLink: () => false};
    }
  });
  assert.ok(report.summary.skipped.unreadable >= 1);
});

test('scanModel ENOENT and CLI quiet branch', async () => {
  await assert.rejects(() => scanModel(path.join(FIXTURES, 'nope-dir')), {code: 'ENOENT'});
  const {default: scanModelCmd} = await import('../packages/cli/commands/scan-model.mjs');
  const h = {int: (o, k, min, max, d) => Number(o[k] ?? d), UsageError: class extends Error {}};
  const q = await scanModelCmd.run({path: path.join(FIXTURES, 'clean-minimal.gguf'), quiet: true}, h);
  assert.equal(q, undefined);
});

test('reporting schema clean verdict branch', async () => {
  const clean = await scanModel(path.join(FIXTURES, 'clean-minimal.gguf'));
  const mdClean = renderMarkdown(clean);
  assert.match(mdClean, /NO_KNOWN_BAD_PATTERN/);
});

test('injected readFile stays within budget', async t => {
  const dir = tmp();
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const evil = Buffer.from("cposix\nsystem\n(S'1'\ntR.", 'latin1');
  const rel = 'evil.pkl';
  fs.writeFileSync(path.join(dir, rel), evil);
  let charged = 0;
  const report = await scanModel(dir, {
    budgetBytes: 4096,
    readFile: async (p, max) => {
      const buf = fs.readFileSync(p);
      const slice = buf.subarray(0, Math.min(buf.length, max));
      charged += slice.length;
      return slice;
    },
    stat: async p => {
      const st = fs.statSync(p);
      return {isFile: () => st.isFile(), isDirectory: () => st.isDirectory(), size: st.size, isSymbolicLink: () => st.isSymbolicLink()};
    }
  });
  assert.ok(report.memoryBudget.peak <= 4096);
  assert.ok(report.findings.some(f => f.ruleId === 'LS-MDL-003'));
  assert.ok(charged <= 4096);
});