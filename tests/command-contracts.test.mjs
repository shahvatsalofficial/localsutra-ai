// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertContractCovers, contractByName, contracts, renderChapter} from '../packages/trust/contracts.mjs';
import {checkTrace, createTrace} from '../packages/trust/trace.mjs';
import {ALLOWED_SYNC_HOSTS} from '../packages/core/intel-bundle.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEEDLES = ['http.request', 'https.request', 'fetch(', 'net.connect'];

function builtinNames() {
  const source = readFileSync(path.join(ROOT, 'packages/cli/index.mjs'), 'utf8');
  const block = source.match(/const SPECS = \{([\s\S]*?)\n\};/);
  assert.ok(block, 'SPECS block');
  const names = [];
  for (const line of block[1].split('\n')) {
    const hit = line.match(/^\s*(?:'([^']+)'|([A-Za-z][A-Za-z0-9-]*))\s*:/);
    if (hit) names.push(hit[1] || hit[2]);
  }
  return names;
}

function pluginNames() {
  const dir = path.join(ROOT, 'packages/cli/commands');
  const names = [];
  for (const file of readdirSync(dir).filter(name => name.endsWith('.mjs')).sort()) {
    const text = readFileSync(path.join(dir, file), 'utf8');
    const hit = text.match(/name:\s*'([^']+)'/);
    assert.ok(hit, `${file} declares a command name`);
    names.push(hit[1]);
  }
  return names;
}

function commandNames() {
  const builtins = builtinNames();
  const plugins = pluginNames().filter(name => !builtins.includes(name));
  return [...builtins, ...plugins];
}

function networkHits() {
  const hits = [];
  for (const folder of ['packages/cli', 'packages/core']) {
    walk(path.join(ROOT, folder), folder, hits);
  }
  return hits.sort();
}

function walk(dir, rel, hits) {
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name);
    const child = `${rel}/${name}`;
    if (statSync(abs).isDirectory()) walk(abs, child, hits);
    else if (name.endsWith('.mjs') && NEEDLES.some(needle => readFileSync(abs, 'utf8').includes(needle))) hits.push(child);
  }
}

test('contracts cover SPECS and command plugins', () => {
  const names = commandNames();
  assert.ok(names.includes('doctor'));
  assert.ok(names.includes('probe'));
  assert.ok(names.includes('infer'));
  assert.ok(names.includes('intel'));
  const doc = assertContractCovers(names);
  assert.equal(doc.commands.length, names.length);
  assert.throws(() => assertContractCovers(['doctor']), /contract coverage: missing/);
});

test('doctor, probe, infer, and intel match the network rules', () => {
  const doctor = contractByName('doctor');
  assert.equal(doctor.network, 'none');
  assert.ok(doctor.programs.includes('nvidia-smi'));
  for (const name of ['probe', 'infer']) {
    const row = contractByName(name);
    assert.equal(row.network, 'loopback');
    assert.ok(row.hosts.includes('127.0.0.1'));
    assert.ok(row.hosts.includes('::1'));
  }
  const intel = contractByName('intel');
  assert.equal(intel.network, 'none');
  const sync = intel.networkWhen.find(clause => clause.when === '--sync');
  assert.equal(sync.network, 'named-hosts');
  assert.deepEqual([...sync.hosts].sort(), [...ALLOWED_SYNC_HOSTS].sort());
});

test('checkTrace rejects an extra socket and an unlisted file read', () => {
  const doctor = contractByName('doctor');
  const extra = createTrace();
  extra.record({kind: 'file', op: 'read', path: doctor.reads[0]});
  extra.record({kind: 'spawn', program: 'nvidia-smi', args: []});
  extra.record({kind: 'socket', host: 'example.com', port: 443});
  assert.throws(() => checkTrace(doctor, extra), /network host not listed: example.com/);

  const unread = createTrace();
  unread.record({kind: 'file', op: 'read', path: 'not-listed.txt'});
  assert.throws(() => checkTrace(doctor, unread), /file read not listed: not-listed.txt/);

  const ok = createTrace();
  ok.record({kind: 'file', op: 'read', path: '/proc/meminfo'});
  ok.record({kind: 'spawn', program: 'nvidia-smi', args: ['-L']});
  assert.deepEqual(checkTrace(doctor, ok), {ok: true, command: 'doctor'});

  const intel = contractByName('intel');
  const closed = createTrace();
  closed.record({kind: 'socket', host: 'github.com', port: 443});
  assert.throws(() => checkTrace(intel, closed), /network host not listed: github.com/);
  const sync = createTrace();
  sync.record({kind: 'flag', flag: '--sync'});
  sync.record({kind: 'socket', host: 'github.com', port: 443});
  assert.equal(checkTrace(intel, sync).ok, true);
  sync.record({kind: 'socket', host: 'example.com', port: 443});
  assert.throws(() => checkTrace(intel, sync), /network host not listed: example.com/);
});

test('codeFiles lists exactly the cli and core files that call the network APIs', () => {
  const doc = contracts();
  assert.deepEqual([...doc.codeFiles].sort(), networkHits());
});

test('chapter rows are generated from the contract JSON', () => {
  const chapter = readFileSync(path.join(ROOT, 'documents/md/27-contracts.md'), 'utf8');
  assert.equal(chapter, renderChapter(contracts()));
  assert.match(chapter, /not a kernel ptrace/);
  assert.match(chapter, /not a syscall sandbox/);
  for (const row of contracts().commands) assert.match(chapter, new RegExp(`\\| ${row.name} \\|`));
});
