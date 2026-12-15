// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadJSON} from '../packages/core/util.mjs';
import {UsageError, UnsafeError, main} from '../packages/cli/index.mjs';
import resultsCommand from '../packages/cli/commands/results.mjs';
import {acceptanceStatus, formatResults, measurementSeal, validateEntry, validatePublished} from '../packages/trust/results-db.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLISHED = path.join(ROOT, 'data', 'results', 'published.json');
const CHAPTER = path.join(ROOT, 'documents', 'md', '25-results.md');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'results', 'synthetic-rejected.json');
const NOTE = 'No community measurement has been accepted. Synthetic fixtures are rejected.';

// In-memory schema fixture. Not a measurement and not written to published.json.
function valid(over = {}) {
  const entry = {
    gpu: 'ExampleCPU',
    model: 'ExampleModel',
    quant: 'Q4_K_M',
    context: 2048,
    tokensPerSec: 0.01,
    shareSafe: true,
    ...over
  };
  if (!Object.hasOwn(over, 'seal')) {
    try { entry.seal = measurementSeal(entry); }
    catch { entry.seal = 'ab'.repeat(32); }
  }
  return entry;
}

async function capture(args) {
  const lines = [];
  const orig = console.log;
  console.log = (...parts) => lines.push(parts.join(' '));
  try { await main(args); }
  finally { console.log = orig; }
  return lines.join('\n');
}

test('synthetic fixture is rejected', () => {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  assert.equal(fixture.synthetic, true);
  const result = validateEntry(fixture);
  assert.equal(result.ok, false);
  for (const code of ['synthetic', 'username', 'home-path', 'ip', 'shareSafe', 'tokensPerSec', 'seal']) {
    assert.ok(result.reasons.includes(code), code);
  }
});

test('reject paths keep a single reason when the rest of the row is sealed', () => {
  assert.deepEqual(validateEntry(valid({synthetic: true})).reasons, ['synthetic']);
  assert.deepEqual(validateEntry(valid({synthetic: false})).reasons, ['schema']);
  assert.deepEqual(validateEntry(valid({username: 'zzzfixture'})).reasons, ['username']);
  assert.deepEqual(validateEntry(valid({email: 'person@example.com'})).reasons, ['personal-field']);
  assert.deepEqual(validateEntry(valid({gpu: 'C:\\Users\\zzzfixture\\box'})).reasons, ['home-path']);
  assert.deepEqual(validateEntry(valid({gpu: '/home/zzzfixture/box'})).reasons, ['home-path']);
  assert.deepEqual(validateEntry(valid({model: '203.0.113.10'})).reasons, ['ip']);
  assert.deepEqual(validateEntry(valid({model: 'fe80::1'})).reasons, ['ip']);
  assert.deepEqual(validateEntry(valid({gpu: 'db.corp.internal'})).reasons, ['personal-field']);
  assert.deepEqual(validateEntry(valid({shareSafe: false})).reasons, ['shareSafe']);
  assert.deepEqual(validateEntry(valid({shareSafe: 'true'})).reasons, ['shareSafe']);
  assert.deepEqual(validateEntry(valid({tokensPerSec: 0})).reasons, ['tokensPerSec']);
  assert.deepEqual(validateEntry(valid({tokensPerSec: 0.009})).reasons, ['tokensPerSec']);
  assert.deepEqual(validateEntry(valid({tokensPerSec: 5000.1})).reasons, ['tokensPerSec']);
  assert.deepEqual(validateEntry(valid({tokensPerSec: Number.NaN})).reasons, ['tokensPerSec']);
  assert.deepEqual(validateEntry(valid({tokensPerSec: Number.POSITIVE_INFINITY})).reasons, ['tokensPerSec']);
  assert.deepEqual(validateEntry(valid({tokensPerSec: '10'})).reasons, ['schema']);
  const tampered = valid();
  tampered.seal = `${'a'.repeat(63)}b`;
  assert.deepEqual(validateEntry(tampered).reasons, ['seal']);
  assert.deepEqual(validateEntry(valid({seal: 'AA'.repeat(32)})).reasons, ['seal']);
  const dropped = valid();
  delete dropped.gpu;
  assert.ok(validateEntry(dropped).reasons.includes('schema'));
  assert.deepEqual(validateEntry(valid({context: 1.5})).reasons, ['schema']);
  assert.deepEqual(validateEntry(valid({context: 0})).reasons, ['schema']);
  assert.deepEqual(validateEntry(valid({label: 'user-submitted'})).reasons, ['schema']);
  assert.deepEqual(validateEntry(null).reasons, ['schema']);
  assert.deepEqual(validateEntry([]).reasons, ['schema']);
  assert.deepEqual(validateEntry('row').reasons, ['schema']);
});

test('boundary rows and a sealed entry pass', () => {
  const low = valid({tokensPerSec: 0.01});
  const high = valid({tokensPerSec: 5000, context: 1});
  const wide = valid({context: 1_048_576, quant: 'fp16', model: 'org/ExampleModel'});
  for (const entry of [low, high, wide]) assert.deepEqual(validateEntry(entry), {ok: true, reasons: []});
  const name = os.userInfo().username;
  if (typeof name === 'string' && name.length >= 3) {
    assert.ok(validateEntry(valid({gpu: `card ${name} unit`})).reasons.includes('username'));
  }
  assert.equal(validatePublished({entries: [low], note: NOTE}).ok, true);
});

test('published file is empty and its entries pass', () => {
  const doc = JSON.parse(fs.readFileSync(PUBLISHED, 'utf8'));
  assert.deepEqual(doc, {entries: [], note: NOTE});
  assert.deepEqual(validatePublished(doc), {ok: true, reasons: []});
  for (const entry of doc.entries) assert.equal(validateEntry(entry).ok, true);
  const status = acceptanceStatus(doc.entries);
  assert.deepEqual(status, {seeds: 0, families: 0, requiredSeeds: 10, requiredFamilies: 3, met: false});
});

test('published document shape rejects bad wrappers', () => {
  assert.ok(validatePublished(null).reasons.includes('schema'));
  assert.ok(validatePublished([]).reasons.includes('schema'));
  assert.ok(validatePublished({entries: {}, note: NOTE}).reasons.includes('schema'));
  assert.ok(validatePublished({entries: [], note: ''}).reasons.includes('schema'));
  assert.ok(validatePublished({entries: [], note: 'x'.repeat(501)}).reasons.includes('schema'));
  assert.ok(validatePublished({entries: [], note: NOTE, username: 'zzzfixture'}).reasons.includes('username'));
  assert.ok(validatePublished({entries: [], note: 'see C:\\Users\\zzzfixture\\a'}).reasons.includes('home-path'));
  assert.ok(validatePublished({entries: [], note: 'caller 203.0.113.10'}).reasons.includes('ip'));
  assert.ok(validatePublished({entries: [], note: 'write person@example.com'}).reasons.includes('personal-field'));
  assert.ok(validatePublished({entries: [valid({synthetic: true})], note: NOTE}).reasons.includes('synthetic'));
  assert.ok(validatePublished({entries: [], note: NOTE, extra: 1}).reasons.includes('schema'));
  assert.ok(validatePublished({synthetic: true, entries: [], note: NOTE}).reasons.includes('synthetic'));
  assert.ok(validatePublished({entries: Array.from({length: 1001}, () => valid()), note: NOTE}).reasons.includes('schema'));
});

test('acceptance line needs ten seeds and three gpu families', () => {
  const row = gpu => ({gpu});
  assert.equal(acceptanceStatus([]).met, false);
  assert.equal(acceptanceStatus(Array.from({length: 10}, () => row('family-a'))).met, false);
  assert.equal(acceptanceStatus(Array.from({length: 9}, (_, i) => row(['family-a', 'family-b', 'family-c'][i % 3]))).met, false);
  const ten = acceptanceStatus(Array.from({length: 10}, (_, i) => row(['family-a', 'family-b', 'family-c'][i % 3])));
  assert.equal(ten.met, true);
  assert.equal(ten.seeds, 10);
  assert.equal(ten.families, 3);
  assert.equal(acceptanceStatus(null).met, false);
});

test('formatter prints the table and the user-submitted label', () => {
  const doc = JSON.parse(fs.readFileSync(PUBLISHED, 'utf8'));
  const text = formatResults(doc);
  assert.match(text, /^label: user-submitted/m);
  assert.match(text, /\| label \| gpu \| model \| quant \| context \| tokensPerSec \| seal \|/);
  assert.match(text, /acceptance: "ten seeds from three GPU families" is not met \(0 published entries, 0 GPU families\)/);
  assert.match(text, new RegExp(NOTE.replace(/[.]/g, '\\.')));
  const one = formatResults({entries: [valid()], note: 'temp'});
  assert.match(one, /\| user-submitted \| ExampleCPU \| ExampleModel \| Q4_K_M \| 2048 \| 0\.01 \|/);
  assert.match(one, /is not met \(1 published entry, 1 GPU family\)/);
  const ten = formatResults({
    entries: Array.from({length: 10}, (_, i) => ({gpu: ['family-a', 'family-b', 'family-c'][i % 3]})),
    note: 'temp'
  });
  assert.match(ten, /is met \(10 published entries, 3 GPU families\)/);
});

test('chapter states the acceptance line is not met and quotes the real count', () => {
  const doc = JSON.parse(fs.readFileSync(PUBLISHED, 'utf8'));
  const chapter = fs.readFileSync(CHAPTER, 'utf8');
  const status = acceptanceStatus(doc.entries);
  assert.equal(chapter.startsWith('# Measured results\n'), true);
  assert.ok(chapter.includes(formatResults(doc)));
  assert.match(chapter, /ten seeds from three GPU families/);
  assert.match(chapter, new RegExp(`is not met \\(${status.seeds} published entries, ${status.families} GPU families\\)`));
  assert.equal(/is met \(/.test(chapter), false);
});

test('results command prints the published file', async () => {
  const doc = JSON.parse(fs.readFileSync(PUBLISHED, 'utf8'));
  assert.equal(await capture(['results']), formatResults(doc));
  assert.match(await capture(['help']), /\n {2}results\n/);
});

test('results command rejects a bad database and a missing file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-results-'));
  const helpers = {root: dir, UsageError, UnsafeError, loadJSON};
  try {
    await assert.rejects(() => resultsCommand.run({}, helpers), err => err instanceof UsageError && err.message === 'Could not read data/results/published.json' && !/Users/i.test(err.message));
    const dest = path.join(dir, 'data', 'results');
    fs.mkdirSync(dest, {recursive: true});
    const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
    fs.writeFileSync(path.join(dest, 'published.json'), JSON.stringify({entries: [fixture], note: NOTE}));
    await assert.rejects(() => resultsCommand.run({}, helpers), err => {
      assert.ok(err instanceof UnsafeError);
      assert.match(err.message, /synthetic/);
      assert.equal(err.message.includes('Users'), false);
      assert.equal(err.message.includes('203.0.113'), false);
      return true;
    });
    fs.writeFileSync(path.join(dest, 'published.json'), '{');
    await assert.rejects(() => resultsCommand.run({}, helpers), err => err instanceof UsageError && /JSON/.test(err.message));
    await assert.rejects(() => resultsCommand.run({}, {UsageError, UnsafeError, loadJSON}), err => err instanceof UsageError && /repository root/.test(err.message));
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});
