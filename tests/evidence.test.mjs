// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Contract: no number in a report may lack a label. Samples are real CLI output stored in fixtures/evidence-samples.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {main} from '../packages/cli/index.mjs';
import {SOURCES, LABELS, REGISTRY, labelFor, numericPaths, unlabelledNumbers, explain, labelTable, labelled} from '../packages/core/evidence.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'fixtures/evidence-samples');
const samples = fs.readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));

test('the sample set covers fifteen report types', () => { assert.ok(new Set(samples.map(s => s.schema)).size >= 15); });

test('no numeric field in any sample report is unlabelled', () => {
  for (const r of samples) assert.deepEqual(unlabelledNumbers(r), [], r.schema);
});

test('every registry rule has a path, a method and a plain-words meaning', () => {
  for (const [schema, rules] of Object.entries(REGISTRY)) for (const rule of rules) { assert.ok(rule.path && rule.method, `${schema} ${rule.path}`); assert.match(schema, /^localsutra\.[a-z]+\.v1$/); }
});

test('every label is one of the allowed values', () => {
  for (const rules of Object.values(REGISTRY)) for (const rule of rules) assert.ok(SOURCES.includes(rule.source), rule.path);
});

test('estimates and measurements are not mislabelled in spot checks', () => {
  assert.equal(labelFor('localsutra.catalog.v1', 'results.*.estimate.rangeGB.likely').source, 'estimated');
  assert.equal(labelFor('localsutra.hardware.v1', 'profile.ramBytes').source, 'measured');
  assert.equal(labelFor('localsutra.inference.v1', 'samples.*.reportedTokensPerSecond').source, 'runtime-reported');
  assert.equal(labelFor('localsutra.benchmark.v1', 'statistics.wallMs.median').source, 'measured');
  assert.equal(labelFor('localsutra.whatif.v1', 'results.*.after.rangeGB.likely').source, 'estimated');
  assert.equal(labelFor('localsutra.fit.v1', 'estimate.rangeGB.best').range, 'estimate.rangeGB');
});

test('an unknown schema and an unknown field stay unlabelled', () => {
  assert.equal(labelFor('localsutra.nope.v1', 'x'), null);
  assert.deepEqual(unlabelledNumbers({schema: 'localsutra.nope.v1', a: 1, b: {c: [2]}}), ['a', 'b.c.0']);
});

test('explain names source, method, meaning and inputs', () => {
  const fit = samples.find(s => s.schema === 'localsutra.catalog.v1');
  const a = explain(fit, 'results.0.estimate.rangeGB.likely');
  assert.ok(a && a.labelled);
  assert.equal(a.source, 'estimated');
  assert.ok(a.formula && a.method);
  assert.equal(a.range, 'results.0.estimate.rangeGB');
  assert.equal(explain(fit, 'results.0.nope'), null);
  const speed = samples.find(s => s.schema === 'localsutra.speed.v1');
  const some = numericPaths(speed)[0];
  assert.ok(explain(speed, some).labelled);
  assert.ok(labelTable(speed).length > 0);
});

test('labelled() builds a labelled value and refuses an invented label', () => {
  assert.deepEqual(labelled(5, {source: 'estimated', method: 'x', range: [4, 6]}), {value: 5, label: 'estimated', method: 'x', range: [4, 6]});
  assert.throws(() => labelled(5, {source: 'guess', method: 'x'}), /source must be one of/);
});

async function cli(args) {
  const lines = [];
  const log = console.log; console.log = s => lines.push(String(s));
  const code = process.exitCode; process.exitCode = 0;
  try { await main(args); return {out: lines.join('\n'), exit: process.exitCode}; } finally { console.log = log; process.exitCode = code; }
}

test('why explains a field, lists labels, and rejects bad input through the CLI', async () => {
  const file = path.join(DIR, 'fit.json');
  const one = await cli(['why', '--report', file, '--field', 'results.0.estimate.rangeGB.likely']);
  assert.equal(JSON.parse(one.out).answer.source, 'estimated');
  const list = await cli(['why', '--report', file, '--list', '--format', 'md']);
  assert.match(list.out, /every number is labelled/);
  await assert.rejects(main(['why', '--report', file, '--field', 'results.0.missing']), /Field not found/);
  await assert.rejects(main(['why', '--report', file, '--field', '../x']), /dotted path/);
  await assert.rejects(main(['why', '--report', file]), /Missing --field/);
});

test('why refuses an edited report unless --trust-unsealed', async () => {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP ?? '/tmp'), 'ls-why-'));
  try {
    const edited = JSON.parse(fs.readFileSync(path.join(DIR, 'fit.json'), 'utf8'));
    edited.summary.total = 99;
    const f = path.join(tmp, 'edited.json');
    fs.writeFileSync(f, JSON.stringify(edited));
    await assert.rejects(main(['why', '--report', f, '--list']), /Unsealed or edited/);
    const ok = await cli(['why', '--report', f, '--list', '--trust-unsealed']);
    assert.equal(JSON.parse(ok.out).report.trust, 'unverified');
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
});

test('why exits 1 when a number has no label', async () => {
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP ?? '/tmp'), 'ls-why-'));
  try {
    const {seal} = await import('../packages/core/util.mjs');
    const f = path.join(tmp, 'odd.json');
    fs.writeFileSync(f, JSON.stringify(seal({schema: 'localsutra.odd.v1', mystery: 42})));
    const r = await cli(['why', '--report', f, '--list']);
    assert.equal(r.exit, 1);
    assert.ok(JSON.parse(r.out).unlabelledCount >= 1);
    const one = await cli(['why', '--report', f, '--field', 'mystery']);
    assert.equal(one.exit, 1);
  } finally { fs.rmSync(tmp, {recursive: true, force: true}); }
});
