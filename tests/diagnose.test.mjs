// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  diagnose, collectFacts, normaliseFacts, matchErrors, ERROR_CATALOGUE, RULES, MIN_DRIVER, localDriverCompat, compareVersions, kvBytes, parseDurationSeconds,
  parseMeminfoSwap, parseProcSwaps, parseSwapUsage, parsePowercfg, parsePmsetBatt, parseNetstat, parseProcNetTcp, renderDocPage, renderDocIndex, osName
} from '../packages/core/diagnose.mjs';
import {seal, verifySeal} from '../packages/core/util.mjs';
import {profileHost} from '../packages/core/hardware.mjs';
import {main} from '../packages/cli/index.mjs';
import {renderMarkdown, renderHtml} from '../packages/reporting/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'fixtures', 'diagnose');
const DOCS = path.join(ROOT, 'docs', 'diagnose');
const D = {driverCompat: false};
const gpu = (vram, free, extra = {}) => ({status: 'detected', devices: [{name: 'Test GPU', vramBytes: vram, freeVramBytes: free, driver: '551.61', ...extra}], vramBytes: vram, freeVramBytes: free});
const hw = (g, extra = {}) => ({os: 'win32', ramBytes: 32e9, freeRamBytes: 24e9, gpu: g ?? {status: 'unknown'}, ...extra});
const model = (extra = {}) => ({weightBytes: 4.7e9, layers: 32, embeddingLength: 4096, headCount: 32, headCountKv: 8, quantBitsPerWeightEffective: 4.9, ...extra});
const top = async (facts, opts = D) => (await diagnose(facts, opts)).topCause;
const ids = async facts => (await diagnose(facts, D)).causes.map(c => c.id);

test('every recorded broken setup yields the expected top cause (>= 10)', async () => {
  const files = fs.readdirSync(FIX).filter(f => f.endsWith('.json'));
  assert.ok(files.length >= 12, `need >= 12 fixtures, have ${files.length}`);
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8'));
    assert.match(j.notice, /Not captured from a real machine/);
    assert.ok(RULES.some(r => r.id === j.expectedTopCause), `${f}: unknown cause`);
    const r = await diagnose(j.facts, D);
    assert.equal(r.topCause, j.expectedTopCause, f);
    assert.equal(r.causes[0].rank, 1);
    assert.ok(r.causes[0].evidence.length >= 1, f);
  }
  const tops = new Set(files.map(f => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8')).expectedTopCause));
  assert.ok(tops.size >= 12, 'fixtures cover at least 12 distinct causes');
});

test('report is sealed, JSON round-trips, deterministic and says it never changes the system', async () => {
  const facts = {os: 'linux', hardware: {profile: hw(gpu(12e9, 2e9))}, loadedModels: []};
  const a = await diagnose(facts, D), b = await diagnose(facts, D);
  assert.deepEqual(a, b);
  assert.equal(a.schema, 'localsutra.diagnose.v1');
  assert.ok(verifySeal(a));
  assert.ok(verifySeal(JSON.parse(JSON.stringify(a))));
  assert.equal(a.systemChanges, 'none');
  assert.match(a.notice, /never runs the commands/);
  assert.ok(a.limitations.length >= 4);
  assert.equal(a.causes[0].fix.os, 'linux');
  assert.match(a.causes[0].fix.notice, /never runs/);
});

test('the diagnose module never executes anything while diagnosing', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'packages/core/diagnose.mjs'), 'utf8');
  // exec is only reachable through collectFacts' injectable reader and a fixed-argv default
  assert.equal((src.match(/execFileSync\(/g) ?? []).length, 1);
  assert.doesNotMatch(src, /\beval\(|new Function|shell:\s*true|child_process'\)\.exec\b/);
});

test('ranking: confidence first, then severity, then id', async () => {
  const facts = {os: 'windows', hardware: {profile: hw(gpu(12e9, 2e9, {throttleReasons: ['sw_thermal_slowdown', 'sw_power_cap']}))}, loadedModels: [], system: {onBattery: true}};
  const r = await diagnose(facts, D);
  const conf = r.causes.map(c => c.confidence);
  assert.deepEqual([...conf].sort((x, y) => y - x), conf);
  assert.equal(r.causes.map(c => c.rank).join(), r.causes.map((_, i) => i + 1).join());
  const sev = {critical: 3, high: 2, medium: 1, low: 0};
  for (let i = 1; i < r.causes.length; i++) if (r.causes[i - 1].confidence === r.causes[i].confidence) assert.ok(sev[r.causes[i - 1].severity] >= sev[r.causes[i].severity]);
});

test('no facts -> no cause found, with unknown facts listed', async () => {
  const r = await diagnose({}, D);
  assert.equal(r.verdict, 'no_cause_found');
  assert.equal(r.topCause, null);
  assert.ok(r.unknownFacts.includes('hardware profile'));
  assert.equal(r.notMatched.length, RULES.length);
});

test('hostile or malformed facts are refused or ignored, never thrown out of rules', async () => {
  await assert.rejects(diagnose(null), /JSON object/);
  await assert.rejects(diagnose([1]), /JSON object/);
  await assert.rejects(diagnose({junk: 'x'.repeat(2_100_000)}), /too large/);
  const r = await diagnose({os: 5, hardware: 'x', model: [], runtime: 'x', env: {OLLAMA_NUM_PARALLEL: {}, OLLAMA_KEEP_ALIVE: 3}, system: {swapUsedBytes: 'a', onBattery: 'yes', throttleReasons: [1, null]}, errors: [1, {}, 'ok'], listeningPorts: 'x', placement: {kind: 'weird'}, loadedModels: 'x', gpuProcesses: [null, 3], settings: {contextTokens: -4, kvQuant: 'q99'}, runtimeBuild: 4, inference: {samples: [null, 'x']}}, D);
  assert.equal(r.verdict, 'no_cause_found');
  const n = normaliseFacts({env: {OLLAMA_HOST: '127.0.0.1:1\u0007\u202e'}, __proto__: {x: 1}});
  assert.ok(!/[\u0007\u202e]/.test(n.env.OLLAMA_HOST));
  const e = await diagnose({errors: ['\u0000CUDA out of memory\u202e'.repeat(3)]}, D);
  assert.ok(!/[\u0000\u202e]/.test(JSON.stringify(e.errorMatches)));
});

test('a throwing rule is contained and counted', async () => {
  const rule = RULES.find(r => r.id === 'swap-in-use');
  const original = rule.test;
  Object.defineProperty(rule, 'test', {value() { throw new Error('boom'); }, configurable: true, writable: true});
  try {
    const r = await diagnose({}, D);
    assert.equal(r.ruleErrors, 1);
  } finally { Object.defineProperty(rule, 'test', {value: original, configurable: true, writable: true}); }
});

test('rules: spill, swap, throttle, power, battery', async () => {
  assert.equal(await top({hardware: {profile: hw(gpu(12e9, 11e9))}, placement: {kind: 'cpu_only'}}), 'model-spilled-to-cpu');
  assert.deepEqual(await ids({hardware: {profile: hw(gpu(12e9, 11e9))}, placement: {kind: 'full_gpu'}}), []);
  assert.deepEqual(await ids({hardware: {profile: hw(null)}, placement: {kind: 'cpu_only'}}), []);
  const cpuBuild = await diagnose({hardware: {profile: hw(gpu(12e9, 11e9))}, placement: {kind: 'cpu_only'}, runtimeBuild: {backend: 'cpu', name: 'llama.cpp'}}, D);
  assert.equal(cpuBuild.topCause, 'wrong-runtime-build');
  assert.equal(await top({system: {swapUsedBytes: 300e6, swapTotalBytes: 2e9}}), 'swap-in-use');
  assert.deepEqual(await ids({system: {swapUsedBytes: 1e6}}), []);
  assert.equal(await top({hardware: {profile: hw(gpu(8e9, 7e9), {gpu: undefined})}, system: {throttleReasons: ['hw_thermal_slowdown']}}), 'thermal-throttling');
  assert.equal(await top({system: {throttleReasons: ['hw_slowdown']}}), 'thermal-throttling');
  assert.equal(await top({system: {throttleReasons: ['hw_power_brake_slowdown']}}), 'power-throttling');
  assert.deepEqual(await ids({system: {throttleReasons: ['gpu_idle']}}), []);
  const both = await diagnose({system: {onBattery: true, powerPlan: 'Battery saver'}}, D);
  assert.equal(both.causes[0].confidence, 0.85);
  assert.equal(await top({system: {powerPlan: 'Power saver'}}), 'battery-or-power-saver');
  assert.deepEqual(await ids({system: {onBattery: false, powerPlan: 'Balanced'}}), []);
});

test('rules: vram taken', async () => {
  const base = hw(gpu(12e9, 2e9));
  assert.equal(await top({hardware: {profile: base}}), 'vram-taken-by-other-apps');
  assert.equal((await diagnose({hardware: {profile: base}}, D)).causes[0].confidence, 0.55);
  assert.deepEqual(await ids({hardware: {profile: base}, placement: {kind: 'partial'}}), ['model-spilled-to-cpu']);
  assert.deepEqual(await ids({hardware: {profile: base}, loadedModels: ['m']}), []);
  assert.deepEqual(await ids({hardware: {profile: hw(gpu(12e9, 11e9))}, loadedModels: []}), []);
  assert.deepEqual(await ids({hardware: {profile: hw(gpu(0, 0))}}), []);
});

test('rules: context too large (exactfit, kv maths, trained context)', async () => {
  const g = {profile: hw(gpu(8e9, 8e9))};
  assert.equal(await top({hardware: g, exactfit: {contextTokens: 65536, maxContextThatFits: 16384}}), 'context-too-large');
  const kvCase = await diagnose({hardware: g, model: model({headDim: 128}), settings: {contextTokens: 65536}}, D);
  assert.equal(kvCase.topCause, 'context-too-large');
  assert.deepEqual(await ids({hardware: g, model: model({headDim: 128}), settings: {contextTokens: 2048}}), []);
  assert.equal(await top({hardware: g, model: model({headDim: 128, contextLength: 4096}), settings: {contextTokens: 8192}}), 'context-too-large');
  assert.equal(await ids({hardware: g, model: model({layers: undefined}), settings: {contextTokens: 8192}}).then(x => x.includes('context-too-large')), false);
  assert.deepEqual(await ids({hardware: g}), []);
  assert.ok(kvBytes(model(), 1000, 'q8_0') < kvBytes(model(), 1000, 'f16'));
  assert.equal(kvBytes(null, 1), null);
  assert.equal(kvBytes({layers: 1, headCountKv: 1}, 1), null);
});

test('rules: quantisation', async () => {
  const f16 = model({quantisation: 'F16', quantBitsPerWeightEffective: 16, weightBytes: 13.5e9});
  assert.equal(await top({hardware: {profile: hw(gpu(8e9, 7.6e9))}, model: f16}), 'oversized-quantisation');
  const withSpill = await diagnose({hardware: {profile: hw(gpu(8e9, 7.6e9))}, model: f16, placement: {kind: 'partial'}}, D);
  assert.equal(withSpill.causes.find(c => c.id === 'oversized-quantisation').confidence, 0.85);
  assert.deepEqual(await ids({hardware: {profile: hw(gpu(24e9, 24e9))}, model: f16}), []);
  assert.deepEqual(await ids({hardware: {profile: hw(gpu(8e9, 7.6e9))}, model: model()}), []);
  assert.ok(!(await ids({hardware: {profile: hw(gpu(3e9, 3e9), {freeRamBytes: 3e9})}, model: f16})).includes('oversized-quantisation'));
});

test('rules: driver mismatch uses the injected driverCompat, then falls back to the local table', async () => {
  const facts = {os: 'linux', hardware: {profile: hw(gpu(8e9, 8e9, {driver: '470.57.02'}))}, runtimeBuild: {backend: 'cuda', cudaVersion: '12.4'}};
  assert.equal(await top(facts), 'driver-mismatch');
  assert.equal(await top({...facts, hardware: {profile: hw(gpu(8e9, 8e9, {driver: '555.42'}))}}), null);
  const fake = (driver, cuda) => ({ok: false, minDriver: '999.1'});
  const viaFn = await diagnose({...facts, hardware: {profile: hw(gpu(8e9, 8e9, {driver: '555.42'}))}}, {driverCompat: fake});
  assert.equal(viaFn.topCause, 'driver-mismatch');
  assert.match(viaFn.causes[0].evidence[0].text, /999\.1/);
  const okFn = await diagnose(facts, {driverCompat: () => ({compatible: true})});
  assert.equal(okFn.topCause, null);
  const badFn = await diagnose(facts, {driverCompat: () => { throw new Error('x'); }});
  assert.equal(badFn.topCause, 'driver-mismatch');
  const oddFn = await diagnose(facts, {driverCompat: () => 'weird'});
  assert.equal(oddFn.topCause, 'driver-mismatch');
  assert.equal(await top({...facts, runtimeBuild: {backend: 'cuda', cudaVersion: '9.0'}}), null);
  assert.equal(await top({...facts, os: 'macos'}), null);
  assert.equal(await top({...facts, hardware: {profile: hw(gpu(8e9, 8e9, {driver: 'abc'}))}}), null);
  assert.deepEqual(localDriverCompat('600', '13.0', 'windows'), {known: true, ok: true, minDriver: '580.65', source: 'local table'});
  assert.equal(localDriverCompat('1', '8', 'linux').known, false);
  assert.ok(MIN_DRIVER[12].linux);
  assert.equal(compareVersions('525.60.13', '525.60'), 1);
  assert.equal(compareVersions('1.0', '1'), 0);
  assert.equal(compareVersions('1.2', '1.10'), -1);
  assert.equal(compareVersions('a', 'b'), 0);
});

test('rules: runtime build', async () => {
  const withGpu = {hardware: {profile: hw(gpu(8e9, 8e9))}, runtimeBuild: {backend: 'cpu'}};
  assert.equal(await top(withGpu), 'wrong-runtime-build');
  assert.deepEqual(await ids({hardware: {profile: hw(null)}, runtimeBuild: {backend: 'cpu'}}), []);
  assert.equal(await top({os: 'darwin', hardware: {profile: hw(null, {os: 'darwin'})}, runtimeBuild: {backend: 'cpu'}}), 'wrong-runtime-build');
  assert.deepEqual(await ids({...withGpu, runtimeBuild: {backend: 'cuda'}}), []);
});

test('rules: Ollama settings', async () => {
  assert.equal(await top({env: {OLLAMA_NUM_PARALLEL: '4'}}), 'ollama-num-parallel');
  assert.equal((await diagnose({env: {OLLAMA_NUM_PARALLEL: '4'}}, D)).causes[0].confidence, 0.4);
  assert.equal((await diagnose({env: {OLLAMA_NUM_PARALLEL: '4'}, placement: {kind: 'partial'}}, D)).causes.find(c => c.id === 'ollama-num-parallel').confidence, 0.6);
  assert.deepEqual(await ids({env: {OLLAMA_NUM_PARALLEL: '1'}}), []);
  assert.deepEqual(await ids({env: {OLLAMA_NUM_PARALLEL: 'x'}}), []);
  assert.equal(await top({env: {OLLAMA_MAX_LOADED_MODELS: '3'}}), 'ollama-max-loaded-models');
  const two = await diagnose({env: {OLLAMA_MAX_LOADED_MODELS: '3'}, loadedModels: ['a', 'b'], placement: {kind: 'partial'}}, D);
  assert.equal(two.causes.find(c => c.id === 'ollama-max-loaded-models').confidence, 0.8);
  assert.deepEqual(await ids({env: {OLLAMA_MAX_LOADED_MODELS: '1'}}), []);
  const samples = [{phase: 'cold_or_first', wallMs: 9000}, {phase: 'warm', wallMs: 1000}];
  assert.equal(await top({env: {OLLAMA_KEEP_ALIVE: '0'}, inference: {samples}}), 'ollama-keep-alive');
  assert.deepEqual(await ids({env: {OLLAMA_KEEP_ALIVE: '30m'}, inference: {samples}}), []);
  assert.deepEqual(await ids({env: {OLLAMA_KEEP_ALIVE: '-1'}, inference: {samples}}), []);
  assert.deepEqual(await ids({env: {OLLAMA_KEEP_ALIVE: 'soon'}, inference: {samples}}), []);
  assert.deepEqual(await ids({env: {OLLAMA_KEEP_ALIVE: '5s'}}), []);
  assert.deepEqual(await ids({env: {OLLAMA_KEEP_ALIVE: '5s'}, inference: {samples: [{phase: 'cold_or_first', wallMs: 1100}, {phase: 'warm', wallMs: 1000}]}}), []);
  assert.equal(parseDurationSeconds('500ms'), 0.5);
  assert.equal(parseDurationSeconds('2h'), 7200);
  assert.equal(parseDurationSeconds('inf'), Infinity);
  assert.equal(parseDurationSeconds(5), null);
  const big = {hardware: {profile: hw(gpu(10e9, 10e9))}, model: model({headDim: 128}), settings: {contextTokens: 32768}};
  assert.equal(await top({...big, env: {OLLAMA_FLASH_ATTENTION: '0'}}), 'flash-attention-off');
  assert.equal(await top(big), 'flash-attention-off');
  assert.ok(!(await ids({...big, env: {OLLAMA_FLASH_ATTENTION: '1'}})).includes('flash-attention-off'));
  assert.ok(!(await ids({...big, settings: {contextTokens: 4096}})).includes('flash-attention-off'));
  assert.ok((await ids({hardware: {profile: hw(gpu(10e9, 10e9))}, exactfit: {contextTokens: 16384}, placement: {kind: 'partial'}})).includes('flash-attention-off'));
});

test('rules: port conflicts stay within reported facts', async () => {
  const rt = (failureCode, extra = {}) => ({runtime: {runtime: 'ollama', status: 'unavailable', failureCode, endpoint: 'http://127.0.0.1:11434/api/tags', ...extra}});
  assert.equal(await top({...rt('invalid_payload'), listeningPorts: [{port: 11434, address: '127.0.0.1', process: 'other'}]}), 'port-conflict');
  const refusedOther = await diagnose({...rt('unreachable'), listeningPorts: [{port: 11434, address: '10.0.0.5'}]}, D);
  assert.equal(refusedOther.causes[0].confidence, 0.7);
  const refusedLoop = await diagnose({...rt('unreachable'), listeningPorts: [{port: 11434, address: '127.0.0.1'}]}, D);
  assert.equal(refusedLoop.causes[0].confidence, 0.6);
  assert.deepEqual(await ids({...rt('unreachable'), listeningPorts: [{port: 11434, address: '127.0.0.1', process: 'ollama.exe'}]}), []);
  const nothing = await diagnose({...rt('unreachable'), listeningPorts: []}, D);
  assert.equal(nothing.causes[0].confidence, 0.5);
  assert.match(nothing.causes[0].evidence.at(-1).text, /Nothing is listening/);
  const unknownPorts = await diagnose(rt('unreachable'), D);
  assert.equal(unknownPorts.causes[0].confidence, 0.35);
  assert.ok(unknownPorts.unknownFacts.includes('listening ports'));
  assert.deepEqual(await ids(rt('timeout')), []);
  assert.deepEqual(await ids({runtime: {runtime: 'ollama', status: 'responding', failureCode: null, endpoint: 'http://127.0.0.1:11434/api/tags'}}), []);
  assert.equal(await top({runtime: {runtime: 'llama', status: 'unavailable', failureCode: 'unreachable'}, listeningPorts: []}), 'port-conflict');
});

test('rules: model will not load', async () => {
  assert.equal(await top({exactfit: {category: 'does_not_fit'}}), 'model-will-not-load');
  assert.equal(await top({exactfit: {fit: {category: 'does_not_fit'}}}), 'model-will-not-load');
  const sum = await diagnose({hardware: {profile: hw(gpu(8e9, 8e9), {freeRamBytes: 10e9})}, model: model({weightBytes: 30e9, quantBitsPerWeightEffective: 4.8})}, D);
  assert.equal(sum.topCause, 'model-will-not-load');
  assert.equal(sum.causes[0].confidence, 0.8);
  assert.deepEqual(await ids({exactfit: {category: 'fits_comfortably'}}), []);
});

test('error catalogue maps runtime messages to cause ids with docs', async () => {
  const samples = {
    'CUDA out of memory': 'vram-taken-by-other-apps', 'cudaMalloc failed': 'vram-taken-by-other-apps', 'model requires more system memory': 'model-will-not-load',
    'address already in use': 'port-conflict', 'llama runner process has terminated': 'model-will-not-load', 'no CUDA-capable device': 'driver-mismatch'
  };
  for (const [text, cause] of Object.entries(samples)) {
    const hits = matchErrors([`error: ${text} (details)`]);
    assert.ok(hits.length >= 1, text);
    assert.equal(hits[0].causes[0], cause, text);
  }
  for (const e of ERROR_CATALOGUE) {
    assert.ok(e.re.test(e.example), e.code);
    for (const c of e.causes) assert.ok(RULES.some(r => r.id === c), `${e.code} -> ${c}`);
  }
  assert.deepEqual(matchErrors(['all fine', 5, '']), []);
  assert.deepEqual(matchErrors('x'), []);
  const r = await diagnose({errors: ['CUDA out of memory']}, D);
  assert.equal(r.topCause, 'vram-taken-by-other-apps');
  assert.ok(r.causes.length >= 3);
  assert.equal(r.errorMatches[0].code, 'cuda-oom');
  assert.equal(r.causes[0].docs, 'docs/diagnose/vram-taken-by-other-apps.md');
});

test('fix commands are strings, per OS, and the user OS is chosen', async () => {
  for (const rule of RULES) {
    for (const k of ['windows', 'linux', 'macos']) {
      assert.ok(Array.isArray(rule.fix[k]) && rule.fix[k].length >= 1, `${rule.id} ${k}`);
      assert.ok(rule.fix[k].every(c => typeof c === 'string' && c.length < 300));
    }
    assert.ok(rule.expect && rule.cause && rule.means && rule.confirm.length);
  }
  for (const [osKey, want] of [['windows', 'setx'], ['linux', 'systemctl'], ['macos', 'launchctl']]) {
    const r = await diagnose({os: osKey, env: {OLLAMA_NUM_PARALLEL: '4'}}, D);
    assert.ok(r.causes[0].fix.commands.join('\n').includes(want), osKey);
    assert.deepEqual(r.causes[0].fix.otherSystems.length, 2);
  }
  const unknownOs = await diagnose({env: {OLLAMA_NUM_PARALLEL: '4'}}, D);
  assert.equal(unknownOs.causes[0].fix.os, 'unknown');
  assert.equal(osName('Windows'), 'windows');
  assert.equal(osName('darwin'), 'macos');
  assert.equal(osName('plan9'), 'unknown');
});

test('docs: every rule has a page, pages match the rules, and every link resolves', () => {
  const files = fs.readdirSync(DOCS).filter(f => f.endsWith('.md')).sort();
  assert.deepEqual(files, ['README.md', ...RULES.map(r => `${r.id}.md`)].sort());
  const index = fs.readFileSync(path.join(DOCS, 'README.md'), 'utf8');
  assert.equal(index, renderDocIndex());
  for (const rule of RULES) {
    const page = fs.readFileSync(path.join(DOCS, `${rule.id}.md`), 'utf8');
    assert.equal(page, renderDocPage(rule), `${rule.id} page is out of date: regenerate it from the rules`);
    for (const h of ['## What it means', '## How to confirm', '### Windows (PowerShell)', '### Linux', '### macOS', '## What result to expect']) assert.ok(page.includes(h), `${rule.id}: ${h}`);
    assert.ok(index.includes(`(${rule.id}.md)`), `${rule.id} not in index`);
  }
  for (const f of files) {
    const text = fs.readFileSync(path.join(DOCS, f), 'utf8').replace(/```[\s\S]*?```/g, '');
    for (const [, link] of text.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(link)) continue;
      const target = path.resolve(DOCS, link.split('#')[0]);
      assert.ok(fs.existsSync(target), `${f}: broken link ${link}`);
    }
  }
});

test('parsers are total and exact', () => {
  assert.deepEqual(parseMeminfoSwap('SwapTotal:       2048 kB\nSwapFree:        1024 kB\n'), {swapTotalBytes: 2097152, swapUsedBytes: 1048576});
  assert.equal(parseMeminfoSwap('nope'), null);
  assert.equal(parseMeminfoSwap(5), null);
  assert.equal(parseMeminfoSwap('SwapTotal: 1 kB\nSwapFree: 9 kB\n'), null);
  assert.deepEqual(parseProcSwaps('Filename Type Size Used Priority\n/swapfile file 1000 250 -2\n'), {swapTotalBytes: 1024000, swapUsedBytes: 256000});
  assert.deepEqual(parseProcSwaps('Filename Type Size Used Priority\n'), {swapTotalBytes: 0, swapUsedBytes: 0});
  assert.equal(parseProcSwaps('h\nbad line\n'), null);
  assert.equal(parseProcSwaps(null), null);
  assert.deepEqual(parseSwapUsage('vm.swapusage: total = 2048.00M  used = 1024.50M  free = 1023.50M  (encrypted)'), {swapTotalBytes: 2147483648, swapUsedBytes: 1074266112});
  assert.equal(parseSwapUsage('x'), null);
  assert.equal(parseSwapUsage(1), null);
  assert.equal(parsePowercfg('Power Scheme GUID: 381b4222-f694-41f0-9685-ff5bb260df2e  (Balanced)'), 'Balanced');
  assert.equal(parsePowercfg('garbage'), null);
  assert.equal(parsePowercfg(null), null);
  assert.deepEqual(parsePmsetBatt("Now drawing from 'Battery Power'\n"), {onBattery: true});
  assert.deepEqual(parsePmsetBatt("Now drawing from 'AC Power'\n"), {onBattery: false});
  assert.equal(parsePmsetBatt('x'), null);
  assert.equal(parsePmsetBatt(3), null);
  const win = '  TCP    127.0.0.1:11434        0.0.0.0:0              LISTENING       4321\n  TCP    [::]:8080   [::]:0   LISTENING   9\n  TCP    10.0.0.2:5000   1.2.3.4:80  ESTABLISHED  1\n';
  assert.deepEqual(parseNetstat(win, 'windows'), [{port: 11434, address: '127.0.0.1'}, {port: 8080, address: '::'}]);
  const mac = 'tcp4       0      0  127.0.0.1.11434        *.*                    LISTEN\ntcp4 0 0 *.8080 *.* LISTEN\ntcp4 0 0 1.2.3.4.80 5.6.7.8.9 ESTABLISHED\n';
  assert.deepEqual(parseNetstat(mac, 'macos'), [{port: 11434, address: '127.0.0.1'}, {port: 8080, address: '0.0.0.0'}]);
  assert.equal(parseNetstat(null, 'windows'), null);
  const tcp = '  sl  local_address rem_address   st\n   0: 0100007F:2CAA 00000000:0000 0A 00000000:00000000\n   1: 0A00A8C0:1F90 00000000:0000 0A x\n   2: 0100007F:2CAA 0100007F:9999 01 x\n   3: ZZ:2CAA a 0A x\n   4: 00000000:1F90 00000000:0000 0A x\n';
  assert.deepEqual(parseProcNetTcp(tcp), [{port: 11434, address: '127.0.0.1'}, {port: 8080, address: 'other'}, {port: 8080, address: '0.0.0.0'}]);
  const tcp6 = 'h\n 0: 00000000000000000000000001000000:2CAA 0 0A x\n 1: 00000000000000000000000000000000:1F90 0 0A x\n 2: 20010DB8000000000000000000000001:1F90 0 0A x\n';
  assert.deepEqual(parseProcNetTcp(tcp6, true).map(p => p.address), ['::1', '::', 'other']);
  assert.equal(parseProcNetTcp(1), null);
});

function fakeSystem(platform) { return {platform: () => platform}; }

test('collectFacts: Linux with injected readers', () => {
  const files = {
    '/proc/meminfo': 'SwapTotal: 4096 kB\nSwapFree: 1024 kB\n',
    '/sys/class/power_supply/BAT0/type': 'Battery\n', '/sys/class/power_supply/BAT0/status': 'Discharging\n',
    '/sys/class/power_supply/AC/type': 'Mains\n', '/sys/class/power_supply/AC/online': '0\n',
    '/proc/net/tcp': '  sl local_address rem_address st\n 0: 0100007F:2CAA 00000000:0000 0A x\n 1: 0100007F:0050 00000000:0000 0A x\n',
    '/proc/net/tcp6': 'h\n'
  };
  const f = collectFacts({
    exec: () => { throw new Error('must not exec on linux'); }, system: fakeSystem('linux'), env: {OLLAMA_NUM_PARALLEL: '4', OLLAMA_HOST: '127.0.0.1:11435', SECRET: 'x', OLLAMA_KEEP_ALIVE: 5},
    readFile: p => { if (p in files) return files[p]; throw new Error('ENOENT'); }, listDir: () => ['BAT0', 'AC', '../evil', 'x'.repeat(40)]
  });
  assert.equal(f.os, 'linux');
  assert.equal(f.collected, 'live');
  assert.deepEqual(f.env, {OLLAMA_NUM_PARALLEL: '4', OLLAMA_HOST: '127.0.0.1:11435'});
  assert.equal(f.system.swapUsedBytes, 3072 * 1024);
  assert.equal(f.system.onBattery, true);
  assert.deepEqual(f.listeningPorts, [{port: 11434, address: '127.0.0.1'}]);
  const nothing = collectFacts({exec: () => { throw new Error('x'); }, system: fakeSystem('linux'), env: {}, readFile: () => { throw new Error('x'); }, listDir: () => { throw new Error('x'); }});
  assert.equal(nothing.system.swapUsedBytes, null);
  assert.equal(nothing.system.onBattery, null);
  assert.equal(nothing.listeningPorts, null);
  const swapsOnly = collectFacts({system: fakeSystem('linux'), env: {}, readFile: p => { if (p === '/proc/swaps') return 'Filename Type Size Used Priority\n/s file 100 50 -2\n'; throw new Error('x'); }, listDir: () => ['AC']});
  assert.equal(swapsOnly.system.swapUsedBytes, 51200);
  const acOnly = collectFacts({system: fakeSystem('linux'), env: {}, readFile: p => (p.endsWith('/type') ? 'Mains' : p.endsWith('/online') ? '1' : (() => { throw new Error('x'); })()), listDir: () => ['AC']});
  assert.equal(acOnly.system.onBattery, false);
  const full = collectFacts({system: fakeSystem('linux'), env: {}, readFile: p => (p.endsWith('/type') ? (p.includes('BAT') ? 'Battery' : 'Mains') : p.endsWith('/status') ? 'Full' : '0'), listDir: () => ['BAT1', 'AC']});
  assert.equal(full.system.onBattery, false);
});

test('collectFacts: Windows and macOS use fixed argv through the injected exec', () => {
  const calls = [];
  const win = collectFacts({
    system: fakeSystem('win32'), env: {}, exec: (file, args) => {
      calls.push([file, ...args]);
      if (file === 'powercfg') return 'Power Scheme GUID: a1841308-3541-4fab-bc81-f71556f20b4a  (Power saver)';
      return '  TCP    0.0.0.0:11434   0.0.0.0:0   LISTENING   4\n  TCP    0.0.0.0:3389   0.0.0.0:0   LISTENING   5\n';
    }
  });
  assert.deepEqual(calls, [['powercfg', '/getactivescheme'], ['netstat', '-ano', '-p', 'TCP']]);
  assert.equal(win.system.powerPlan, 'Power saver');
  assert.deepEqual(win.listeningPorts, [{port: 11434, address: '0.0.0.0'}]);
  const mcalls = [];
  const mac = collectFacts({
    system: fakeSystem('darwin'), env: {}, exec: (file, args) => {
      mcalls.push([file, ...args]);
      if (file === 'sysctl') return 'vm.swapusage: total = 1024.00M  used = 512.00M  free = 512.00M  (encrypted)';
      if (file === 'pmset') return "Now drawing from 'Battery Power'";
      return 'tcp4 0 0 127.0.0.1.8080 *.* LISTEN\n';
    }
  });
  assert.deepEqual(mcalls, [['sysctl', 'vm.swapusage'], ['pmset', '-g', 'batt'], ['netstat', '-an', '-p', 'tcp']]);
  assert.equal(mac.system.swapUsedBytes, 536870912);
  assert.equal(mac.system.onBattery, true);
  const failing = collectFacts({system: fakeSystem('win32'), env: {}, exec: () => { throw new Error('x'); }});
  assert.equal(failing.system.powerPlan, null);
  assert.equal(failing.listeningPorts, null);
  assert.equal(collectFacts({system: {platform: () => { throw new Error('x'); }}, env: null}).os, 'unknown');
});

test('collectFacts defaults run on this host without throwing and without executing fixes', async () => {
  const f = collectFacts();
  assert.ok(['windows', 'linux', 'macos', 'unknown'].includes(f.os));
  const r = await diagnose({...f, hardware: profileHost()}, D);
  assert.ok(verifySeal(r));
});

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'ls-')); }
async function cli(args) {
  const lines = [], orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  const code = process.exitCode;
  try { await main(args); } finally { console.log = orig; }
  process.exitCode = code;
  return lines.join('\n');
}

test('CLI: sealed inputs verified, unsealed refused unless trusted, facts file, live mode', async () => {
  const dir = tmp();
  try {
    const profile = path.join(dir, 'profile.json');
    const hardware = seal({schema: 'localsutra.hardware.v1', source: 't', profile: {os: 'win32', architecture: 'x64', wsl: false, ramBytes: 32e9, freeRamBytes: 24e9, gpu: gpu(12e9, 2e9), tools: {}}, limitations: []});
    fs.writeFileSync(profile, JSON.stringify(hardware));
    const out = JSON.parse(await cli(['diagnose', '--profile', profile]));
    assert.equal(out.schema, 'localsutra.diagnose.v1');
    assert.equal(out.inputs.hardware.trust, 'sealed');
    assert.equal(out.topCause, 'vram-taken-by-other-apps');

    const edited = path.join(dir, 'edited.json');
    fs.writeFileSync(edited, JSON.stringify({...hardware, profile: {...hardware.profile, ramBytes: 64e9}}));
    await assert.rejects(cli(['diagnose', '--profile', edited]), /unsealed|Edited/);
    const trusted = JSON.parse(await cli(['diagnose', '--profile', edited, '--trust-unsealed']));
    assert.equal(trusted.inputs.hardware.trust, 'unverified');

    const runtime = seal({schema: 'localsutra.runtime.v1', runtime: 'ollama', endpoint: 'http://127.0.0.1:11434/api/tags', status: 'unavailable', failureCode: 'invalid_payload', models: []});
    const runtimeFile = path.join(dir, 'runtime.json');
    fs.writeFileSync(runtimeFile, JSON.stringify(runtime));
    const facts = path.join(dir, 'facts.json');
    fs.writeFileSync(facts, JSON.stringify({listeningPorts: [{port: 11434, address: '127.0.0.1', process: 'x'}], os: 'linux'}));
    const r = JSON.parse(await cli(['diagnose', '--runtime', runtimeFile, '--facts', facts, '--error', 'address already in use']));
    assert.equal(r.topCause, 'port-conflict');
    assert.equal(r.inputs.runtime.trust, 'sealed');
    assert.equal(r.inputs.facts.trust, 'user-supplied');
    assert.equal(r.os, 'linux');

    const unsealedRuntime = path.join(dir, 'ur.json');
    fs.writeFileSync(unsealedRuntime, JSON.stringify({...runtime, status: 'responding'}));
    await assert.rejects(cli(['diagnose', '--runtime', unsealedRuntime]), /refused/);
    const ok = JSON.parse(await cli(['diagnose', '--runtime', unsealedRuntime, '--trust-unsealed']));
    assert.equal(ok.inputs.runtime.trust, 'unverified');

    const wrong = path.join(dir, 'wrong.json');
    fs.writeFileSync(wrong, JSON.stringify(seal({schema: 'localsutra.fit.v1'})));
    await assert.rejects(cli(['diagnose', '--model', wrong]), /localsutra\.model\.v1/);
    const arrFile = path.join(dir, 'arr.json');
    fs.writeFileSync(arrFile, '[1]');
    await assert.rejects(cli(['diagnose', '--facts', arrFile]), /JSON object/);
    await assert.rejects(cli(['diagnose', '--facts', path.join(dir, 'missing.json')]));
    fs.writeFileSync(path.join(dir, 'bad.json'), '{"a":');
    await assert.rejects(cli(['diagnose', '--facts', path.join(dir, 'bad.json')]));

    const modelFile = path.join(dir, 'model.json'), inferFile = path.join(dir, 'infer.json'), exactFile = path.join(dir, 'exact.json'), measureFile = path.join(dir, 'measure.json');
    fs.writeFileSync(modelFile, JSON.stringify(seal({schema: 'localsutra.model.v1', ...model({quantisation: 'Q4_K_M'})})));
    fs.writeFileSync(inferFile, JSON.stringify(seal({schema: 'localsutra.inference.v1', samples: []})));
    fs.writeFileSync(exactFile, JSON.stringify(seal({schema: 'localsutra.exactfit.v1', category: 'does_not_fit'})));
    fs.writeFileSync(measureFile, JSON.stringify(seal({schema: 'localsutra.measure.v1'})));
    const all = JSON.parse(await cli(['diagnose', '--model', modelFile, '--infer', inferFile, '--exactfit', exactFile, '--measure', measureFile]));
    assert.equal(all.topCause, 'model-will-not-load');
    assert.equal(all.inputs.model.trust, 'sealed');

    const live = JSON.parse(await cli(['diagnose']));
    assert.equal(live.inputs.environment.source, 'this host');
    assert.equal(live.inputs.hardware.source, 'this host');
    const liveMore = JSON.parse(await cli(['diagnose', '--live', '--facts', facts]));
    assert.equal(liveMore.inputs.environment.trust, 'measured');
    const md = await cli(['diagnose', '--runtime', runtimeFile, '--facts', facts, '--format', 'md']);
    assert.match(md, /Ranked causes/);
    assert.match(md, /Printed only/);
    const html = await cli(['diagnose', '--runtime', runtimeFile, '--facts', facts, '--format', 'html']);
    assert.match(html, /<table>/);
    const outFile = path.join(dir, 'out');
    assert.match(await cli(['diagnose', '--facts', facts, '--out', outFile]), /Report:/);
    assert.ok(fs.existsSync(`${outFile}.json`));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('report plugin renders cause and no-cause reports', async () => {
  const none = renderMarkdown(await diagnose({}, D));
  assert.match(none, /No rule matched/);
  const some = await diagnose({errors: ['CUDA out of memory'], os: 'linux'}, D);
  const md = renderMarkdown(some), html = renderHtml(some);
  assert.match(md, /\[runtime-reported\]/);
  assert.match(md, /Error messages recognised/);
  assert.match(html, /Diagnose: why is my local AI slow or failing/);
  assert.match(md, /System changes made:\*\* none/);
});
