// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fitModel, profileHost} from '../packages/core/hardware.mjs';
import {verifySeal} from '../packages/core/util.mjs';
import * as W from '../packages/core/whatif.mjs';
import * as C from '../packages/core/whatif-calc.mjs';
import {main} from '../packages/cli/index.mjs';
import * as gpuScript from '../scripts/intel-gpu-table.mjs';
import {renderWhatIfPage} from '../documents/site/whatif-page.mjs';
import schemaPlugin from '../packages/reporting/schemas/whatif.mjs';

const TABLE = JSON.parse(fs.readFileSync(W.GPU_TABLE_FILE, 'utf8'));
const sys = (totalGB, freeGB) => ({platform: () => 'linux', arch: () => 'x64', totalmem: () => totalGB * 1e9, freemem: () => freeGB * 1e9, cpus: () => [{model: 'Example CPU'}], release: () => '6.8.0'});
const laptop = () => profileHost({system: sys(16, 6), commands: () => false, disk: () => ({freeBytes: 1e11})});
const gamer = () => profileHost({system: sys(32, 22), commands: n => n === 'nvidia-smi', exec: () => 'NVIDIA GeForce RTX 3060, 12288, 10000, 551.23', disk: () => ({freeBytes: 1e11})});
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ls-'));
const write = (dir, name, obj) => { const f = path.join(dir, name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const CATALOG = [
  {id: 'a-7B-Q8', parametersB: 7, bitsPerWeight: 8.5, contextTokens: 8192, kvBytesPerToken: 131072},
  {id: 'b-3B-Q4', parametersB: 3, bitsPerWeight: 4.85, contextTokens: 4096, kvBytesPerToken: 65536},
  {id: 'c-no-kv', parametersB: 7, bitsPerWeight: 4.85}
];
async function cli(args) {
  const lines = [], orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try { await main(args); } finally { console.log = orig; }
  return lines.join('\n');
}

// ---------- GPU table ----------
test('gpu table is sealed, price-free and bounded', () => {
  assert.equal(TABLE.schema, 'localsutra.intel-gpus.v1');
  assert.ok(verifySeal(TABLE));
  assert.deepEqual(gpuScript.validateTable((({evidence, canonicalVersion, ...b}) => b)(TABLE)), []);
  assert.doesNotMatch(JSON.stringify(TABLE.entries).toLowerCase(), /price|usd|msrp|\$/);
  const get = id => TABLE.entries.find(e => e.id === id);
  assert.deepEqual([get('rtx-3060-12gb').vramGB, get('rtx-3060-12gb').bandwidthGBs], [12, 360]);
  assert.deepEqual([get('rtx-4090-24gb').vramGB, get('rtx-4090-24gb').bandwidthGBs], [24, 1008]);
  assert.equal(get('rx-7900-xtx-24gb').bandwidthGBs, 960);
  assert.deepEqual(get('apple-m4').unifiedMemoryGB, [16, 24, 32]);
  for (const e of TABLE.entries) assert.equal(e.source.retrieved, '2026-12-10');
});

test('gpu table script validates, reseals and refuses bad data', () => {
  const dir = tmp();
  try {
    const f = write(dir, 't.json', TABLE);
    const logs = [];
    assert.equal(gpuScript.main(['--check'], f, m => logs.push(m)), 0);
    const edited = {...TABLE, entries: TABLE.entries.map((e, i) => (i ? e : {...e, bandwidthGBs: 361}))};
    write(dir, 't.json', edited);
    assert.equal(gpuScript.main(['--check'], f, m => logs.push(m)), 1);
    assert.equal(gpuScript.main([], f, m => logs.push(m)), 0);
    assert.equal(gpuScript.main(['--check'], f, m => logs.push(m)), 0);
    const bad = {schema: 'x', entries: [{id: 'Bad Id', name: '', vendor: 'z', class: 'q', bandwidthGBs: -1, source: {url: 'http://a'}, price: 5}, null, {id: 'ok-1', name: 'n', vendor: 'amd', class: 'consumer', vramGB: 8, unifiedMemoryGB: [8], bandwidthGBs: 100, source: {url: 'https://a.example', retrieved: '2026-01-01'}}]};
    assert.ok(gpuScript.validateTable(bad).length >= 8);
    assert.ok(gpuScript.validateTable(null).length);
    assert.ok(gpuScript.validateTable({schema: gpuScript.SCHEMA, notice: 'n', entries: []}).length);
    assert.ok(gpuScript.validateTable({schema: gpuScript.SCHEMA, entries: [{id: 'a-1', name: 'n', vendor: 'amd', class: 'consumer', unifiedMemoryGB: [], bandwidthGBs: 1, source: {url: 'https://a.example', retrieved: '2026-01-01'}}, {id: 'a-1', name: 'n', vendor: 'amd', class: 'consumer', vramGB: 0, bandwidthGBs: 1, source: {url: 'https://a.example', retrieved: '2026-01-01'}}]}).length);
    assert.throws(() => gpuScript.resealTable(bad), /invalid/);
    write(dir, 'u.json', JSON.stringify({...bad}));
    assert.throws(() => gpuScript.main([], path.join(dir, 'u.json'), () => {}), /invalid/);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

// ---------- pure calculator equals fitModel ----------
const allKeys = (o, out = []) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { out.push(k); allKeys(v, out); } return out; };
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }

test('pure computeFit equals fitModel for 50 random inputs', () => {
  const r = rng(20261210);
  for (let i = 0; i < 50; i++) {
    const total = 4 + r() * 252, free = r() * total;
    const hardware = {profile: {os: 'linux', architecture: 'x64', ramBytes: total * 1e9, freeRamBytes: free * 1e9}};
    const mode = Math.floor(r() * 3);
    if (mode === 1) hardware.profile.gpu = {status: 'detected', vramBytes: (4 + r() * 80) * 1e9, freeVramBytes: (2 + r() * 70) * 1e9};
    if (mode === 2) hardware.profile.gpu = {status: 'detected', vramBytes: 8e9};
    const model = {id: `m${i}`, parametersB: 0.1 + r() * 120, bitsPerWeight: 2 + r() * 14, contextTokens: Math.round(128 + r() * 100000), ...(r() > 0.4 ? {kvBytesPerToken: Math.round(r() * 400000)} : {}), ...(r() > 0.5 ? {extraOverheadGB: r() * 4} : {})};
    const headroom = 1 + r() * 1.5;
    const real = fitModel(model, hardware, {headroom});
    const pure = C.computeFit(model, hardware, {headroom});
    assert.deepEqual(pure.estimate, real.estimate);
    assert.deepEqual(pure.hardware, real.hardware);
  }
});

test('computeFit validates like fitModel', () => {
  const hw = {profile: {ramBytes: 16e9, freeRamBytes: 8e9}};
  assert.throws(() => C.computeFit(null, hw), /Model descriptor/);
  assert.throws(() => C.computeFit({parametersB: 0, bitsPerWeight: 4}, hw), /parametersB/);
  assert.throws(() => C.computeFit({parametersB: 1, bitsPerWeight: 4}, {profile: {ramBytes: 1, freeRamBytes: 5}}), /freeRamBytes/);
  assert.throws(() => C.computeFit({parametersB: 1, bitsPerWeight: 4}, hw, {headroom: 9}), /headroom/);
  assert.throws(() => C.computeFit({parametersB: 1, bitsPerWeight: ' '}, hw), /bitsPerWeight/);
});

test('whatIf with no change equals fit exactly (pure and wrapper)', () => {
  const hw = gamer();
  for (const model of CATALOG) {
    const pure = C.whatIf(model, hw, {});
    assert.deepEqual(pure.after.fit, pure.before.fit);
    assert.deepEqual(pure.before.fit.estimate, fitModel(model, hw).estimate);
    assert.equal(pure.delta.fitCategory.changed, false);
    const real = W.whatIfModel(model, hw, {});
    assert.deepEqual(real.after, real.before);
    assert.equal(real.fitSha256.before, real.fitSha256.after);
    assert.equal(real.fitSha256.before, fitModel(model, hw).evidence.sha256);
  }
  assert.equal(C.hasChange({}), false);
  assert.equal(C.hasChange(null), false);
  assert.equal(C.hasChange({quant: 'q4_k_m'}), true);
});

// ---------- applyWhatIf / change validation ----------
test('applyWhatIf adds RAM, sets RAM, sets VRAM and never mutates', () => {
  const hw = laptop();
  const snap = JSON.stringify(hw);
  const add = C.applyWhatIf(hw, {ramAddGB: 16});
  assert.equal(add.profile.ramBytes, hw.profile.ramBytes + 16e9);
  assert.equal(add.profile.freeRamBytes, hw.profile.freeRamBytes + 16e9);
  const set = C.applyWhatIf(hw, {ramTotalGB: 32});
  assert.equal(set.profile.ramBytes, 32e9);
  assert.equal(set.profile.freeRamBytes, hw.profile.freeRamBytes + 16e9);
  const shrink = C.applyWhatIf(hw, {ramTotalGB: 4});
  assert.equal(shrink.profile.freeRamBytes, 0);
  const gpu = C.applyWhatIf(hw, {vramGB: 12, gpuBandwidthGBs: 360});
  assert.deepEqual([gpu.profile.gpu.status, gpu.profile.gpu.vramBytes, gpu.profile.gpu.bandwidthGBs, gpu.profile.gpu.hypothetical], ['detected', 12e9, 360, true]);
  assert.equal(C.applyWhatIf(gamer(), {vramGB: 0}).profile.gpu.status, 'none');
  assert.equal(C.applyWhatIf(gamer(), {gpuBandwidthGBs: 360}).profile.gpu.bandwidthGBs, 360);
  const bare = C.applyWhatIf({profile: {ramBytes: 8e9, freeRamBytes: 4e9}}, {gpuBandwidthGBs: 100});
  assert.equal('gpu' in bare.profile, false);
  assert.equal(JSON.stringify(hw), snap);
  assert.throws(() => C.applyWhatIf({}, {}), /profile/);
});

test('change validation is strict', () => {
  for (const bad of [[], 'x', {nope: 1}, {ramAddGB: -1}, {ramAddGB: 1, ramTotalGB: 8}, {quant: 'q1'}, {quant: '__proto__'}, {gpuId: 'Bad Id'}, {gpuId: 5}, {context: 5}, {vramGB: 5000}, {context: NaN}]) assert.throws(() => C.validateChange(bad), bad === 'x' || Array.isArray(bad) ? /object/ : /./);
  assert.deepEqual(C.validateChange({context: 1000.4, gpuId: 'rtx-3090-24gb', quant: 'f16'}), {context: 1000, gpuId: 'rtx-3090-24gb', quant: 'f16'});
});

test('quantisation change scales activeWeightBytes and keeps KV unknown unknown', () => {
  const m = {parametersB: 8, bitsPerWeight: 8.5, activeWeightBytes: 8.5e9, contextTokens: 4096};
  const n = C.applyModelChange(m, {quant: 'q4_k_m', context: 16384});
  assert.equal(n.bitsPerWeight, 4.85);
  assert.equal(n.contextTokens, 16384);
  assert.ok(Math.abs(n.activeWeightBytes - 8.5e9 * 4.85 / 8.5) < 1);
  assert.equal(m.bitsPerWeight, 8.5);
  const r = C.whatIf(m, laptop(), {quant: 'q4_k_m', ramAddGB: 64});
  assert.equal(r.after.fit.estimate.fitCategory, 'unknown');
});

// ---------- compare, cheapest ----------
test('compareFit shows added RAM and the same formulas', () => {
  const hw = laptop(), model = CATALOG[0];
  const c = C.compareFit(model, hw, C.applyWhatIf(hw, {ramAddGB: 16}));
  assert.ok(c.delta.usableRamGB > 15.99 && c.delta.usableRamGB < 16.01);
  assert.equal(c.delta.likelyRequiredGB, 0);
  assert.notEqual(c.before.fit.estimate.fitCategory, 'unknown');
});

test('cheapestChange orders free changes, then RAM, then GPU; never mentions price', () => {
  const hw = laptop();
  const model = {id: 'x', parametersB: 13, bitsPerWeight: 8.5, contextTokens: 8192, kvBytesPerToken: 400000};
  assert.equal(C.computeFit(model, hw).estimate.fitCategory, 'does_not_fit');
  const r = C.cheapestChange(model, hw, {gpus: W.discreteGpus(TABLE)});
  assert.equal(r.status, 'found');
  const tiers = r.options.map(o => o.tier);
  assert.deepEqual(tiers, [...tiers].sort((a, b) => a - b));
  assert.ok(r.options.some(o => o.kind === 'ram') && r.options.some(o => o.kind === 'gpu'));
  assert.equal(r.cheapest, r.options[0]);
  const ram = r.options.filter(o => o.kind === 'ram').map(o => o.change.ramAddGB);
  assert.deepEqual(ram, [...ram].sort((a, b) => a - b));
  assert.doesNotMatch(JSON.stringify(r).toLowerCase(), /usd|\$|msrp|\bcost/);
  assert.deepEqual(allKeys(r).filter(k => /price|cost|usd/i.test(k)), []);
  assert.match(r.ordering, /no prices/);
  // verify every proposed change really reaches the goal using the authoritative fit
  for (const o of r.options.filter(x => x.reaches === 'fits_comfortably')) {
    const f = fitModel(C.applyModelChange(model, o.change), C.applyWhatIf(hw, o.change));
    assert.equal(f.estimate.fitCategory, 'fits_comfortably');
  }
});

test('cheapestChange: quant first when it is enough, wrapper fit agrees', () => {
  const hw = laptop();
  const model = {id: 'y', parametersB: 3, bitsPerWeight: 16, contextTokens: 4096, kvBytesPerToken: 131072};
  const r = C.cheapestChange(model, hw, {fit: (m, h, o) => { const x = fitModel(m, h, o); return {hardware: x.hardware, estimate: x.estimate}; }, headroom: 1.35});
  assert.equal(r.cheapest.kind, 'quant');
  assert.ok(r.cheapest.bitsPerWeight < 16);
  assert.equal(r.cheapest.change.quant, 'q6_k');
});

test('cheapestChange edge states', () => {
  const hw = gamer();
  assert.equal(C.cheapestChange({parametersB: 1, bitsPerWeight: 4.85, kvBytesPerToken: 1000}, hw).status, 'already_fits');
  const unk = C.cheapestChange({parametersB: 70, bitsPerWeight: 4.85}, laptop());
  assert.equal(unk.status, 'not_evaluated');
  assert.equal(unk.cheapest, null);
  const ind = C.cheapestChange({parametersB: 20, bitsPerWeight: 8.5}, laptop(), {indicative: true, gpus: [{id: 'gg-1', vramGB: 48, bandwidthGBs: 800}, null]});
  assert.equal(ind.label, 'indicative_weights_only');
  assert.equal(ind.status, 'found');
  assert.equal(C.cheapestChange({parametersB: 1, bitsPerWeight: 4.85}, hw, {indicative: true}).status, 'already_fits');
  const none = C.cheapestChange({parametersB: 900, bitsPerWeight: 16, kvBytesPerToken: 1000}, laptop(), {gpus: []});
  assert.equal(none.status, 'none_found');
});

test('indicativeCategory classifies weights-only ranges', () => {
  const e = {rangeGB: {likely: 10, worst: 12}, kvCacheGB: 2};
  assert.equal(C.indicativeCategory(e, 11), 'fits_comfortably');
  assert.equal(C.indicativeCategory(e, 8.5), 'tight');
  assert.equal(C.indicativeCategory(e, 1), 'does_not_fit');
  assert.equal(C.indicativeCategory({rangeGB: {likely: 4, worst: 5}}, 4.5), 'tight');
});

// ---------- speed ----------
test('speed is an estimated range from bandwidth / bytes per token, otherwise unknown', () => {
  const hw = C.applyWhatIf(gamer(), {vramGB: 24, gpuBandwidthGBs: 1008});
  const model = {parametersB: 7, bitsPerWeight: 4.85, contextTokens: 4096, kvBytesPerToken: 131072};
  const fit = C.computeFit(model, hw);
  const s = C.estimateSpeed(model, hw, fit);
  const bytes = 7e9 * 4.85 / 8;
  assert.equal(s.status, 'estimated');
  assert.equal(s.label, 'estimated');
  assert.ok(Math.abs(s.decodeTokensPerSecond.low - 1008e9 * 0.55 / bytes) < 1e-6);
  assert.ok(Math.abs(s.decodeTokensPerSecond.high - 1008e9 * 0.85 / bytes) < 1e-6);
  assert.ok(s.decodeTokensPerSecond.low < s.decodeTokensPerSecond.likely && s.decodeTokensPerSecond.likely < s.decodeTokensPerSecond.high);
  assert.equal(s.bytesPerTokenBasis, 'parameters x bits per weight / 8');
  assert.match(s.formula, /bandwidth x efficiency/);
  const moe = C.estimateSpeed({...model, activeWeightBytes: 2e9}, hw, fit);
  assert.equal(moe.bytesPerToken, 2e9);
  assert.equal(moe.bytesPerTokenBasis, 'activeWeightBytes');
  assert.ok(moe.decodeTokensPerSecond.low > s.decodeTokensPerSecond.low);
  // no bandwidth -> unknown; KV unknown -> unknown; no GPU -> unknown; does not fit VRAM -> unknown
  const noBw = C.applyWhatIf(gamer(), {vramGB: 24});
  assert.match(C.estimateSpeed(model, noBw, C.computeFit(model, noBw)).reason, /bandwidth/);
  const noKv = {parametersB: 7, bitsPerWeight: 4.85};
  assert.equal(C.estimateSpeed(noKv, hw, C.computeFit(noKv, hw)).status, 'unknown');
  assert.equal(C.estimateSpeed(model, laptop(), C.computeFit(model, laptop())).status, 'unknown');
  const big = {parametersB: 70, bitsPerWeight: 8.5, kvBytesPerToken: 100000};
  assert.equal(C.estimateSpeed(big, hw, C.computeFit(big, hw)).status, 'unknown');
});

// ---------- share codec ----------
test('share codec round-trips and rejects everything else', () => {
  const state = {ram: 16, vram: 12, quant: 'q5_k_m', context: 8192, modelParams: 7.5, modelBits: 4.85};
  const enc = C.encodeShare(state);
  assert.match(enc, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(C.decodeShare(enc), state);
  assert.deepEqual(C.decodeShare('#' + enc), state);
  assert.deepEqual(C.decodeShare(C.encodeShare({ram: 8})), {ram: 8});
  assert.ok(enc.length < C.SHARE_MAX_LENGTH);
  for (const bad of [null, [], 'x', {user: 'bob'}, {ram: -1}, {ram: 'a'}, {quant: 'zip'}, {context: 5}, {modelBits: 99}, {__proto__x: 1}, {ram: 1, email: 'a@b.c'}]) assert.throws(() => C.encodeShare(bad));
  const raw = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  for (const bad of [raw({user: 'a'}), raw({ram: 99999}), raw({quant: 5}), raw({quant: 'zip'}), raw([1]), raw(5), raw({ram: '8'}), '', 'a'.repeat(401), '!!!', 'abc$', '@@', Buffer.from('{not json').toString('base64url'), Buffer.from([0xff, 0xfe]).toString('base64url'), undefined, 42, Buffer.from('{"__proto__":{"ram":1}}').toString('base64url'), 'a']) assert.throws(() => C.decodeShare(bad), /invalid/);
  assert.equal(Object.keys(C.decodeShare(enc)).every(k => ['ram', 'vram', 'quant', 'context', 'modelParams', 'modelBits'].includes(k)), true);
});

// ---------- parsing helpers ----------
test('parseSize, parseContext and parseWhatIf', () => {
  assert.deepEqual(W.parseSize('+16GB'), {gb: 16, add: true});
  assert.deepEqual(W.parseSize('16'), {gb: 16, add: false});
  assert.deepEqual(W.parseSize('512 MB'), {gb: 0.512, add: false});
  assert.deepEqual(W.parseSize('1.5tb'), {gb: 1500, add: false});
  for (const bad of ['', 'abc', '-4', '0', '1e3', '+', '99999999', '16 PB', 5, null, 'x'.repeat(40), '99999GB']) assert.throws(() => W.parseSize(bad), W.WhatIfInputError);
  assert.throws(() => W.parseSize('+4', {allowAdd: false}), /leading/);
  assert.equal(W.parseContext('32k'), 32768);
  assert.equal(W.parseContext('32768'), 32768);
  for (const bad of ['', '10', '0k', '999k', 'k', '3.5k', 7]) assert.throws(() => W.parseContext(bad), W.WhatIfInputError);
  assert.deepEqual(W.parseWhatIf({ram: '+16GB', vram: '24GB', quant: 'Q4_K_M', context: '32k', gpu: 'rtx-4090-24gb'}), {ramAddGB: 16, vramGB: 24, quant: 'q4_k_m', context: 32768, gpuId: 'rtx-4090-24gb'});
  assert.deepEqual(W.parseWhatIf({ram: '32GB'}), {ramTotalGB: 32});
  assert.deepEqual(W.parseWhatIf(['ram=+16GB', 'vram=24GB', 'quant=q4_k_m', 'context=32k']), {ramAddGB: 16, vramGB: 24, quant: 'q4_k_m', context: 32768});
  assert.deepEqual(W.parseWhatIf({}), {});
  assert.deepEqual(W.parseWhatIf({ram: true, vram: true, quant: true, context: true, gpu: true}), {});
  for (const bad of [['ram'], ['x=1'], ['ram=1', 'ram=2'], ['=1'], [5], Array(17).fill('ram=1'), null, 'x', {quant: 'q1'}, {gpu: 'Bad Id'}, {vram: '+4GB'}]) assert.throws(() => W.parseWhatIf(bad), W.WhatIfInputError);
});

// ---------- loading, gpu resolution, report ----------
test('loadGpuTable verifies the seal and resolveGpu refuses unified memory', async () => {
  const ok = await W.loadGpuTable();
  assert.equal(ok.trust, 'sealed');
  assert.equal(ok.sha256, TABLE.evidence.sha256);
  const dir = tmp();
  try {
    const edited = write(dir, 'e.json', {...TABLE, entries: TABLE.entries.slice(1)});
    await assert.rejects(W.loadGpuTable(edited), /unsealed/);
    assert.equal((await W.loadGpuTable(edited, {trustUnsealed: true})).trust, 'unverified');
    await assert.rejects(W.loadGpuTable(write(dir, 'w.json', {schema: 'nope', entries: []})), /schema/);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  assert.deepEqual(W.resolveGpu({quant: 'q4_k_m'}, TABLE), {quant: 'q4_k_m'});
  assert.deepEqual(W.resolveGpu({gpuId: 'rtx-3090-24gb'}, TABLE), {gpuId: 'rtx-3090-24gb', vramGB: 24, gpuBandwidthGBs: 936});
  assert.deepEqual(W.resolveGpu({gpuId: 'rtx-3090-24gb', vramGB: 24}, TABLE).vramGB, 24);
  assert.throws(() => W.resolveGpu({gpuId: 'rtx-3090-24gb', vramGB: 12}, TABLE), /conflicts/);
  assert.throws(() => W.resolveGpu({gpuId: 'apple-m4'}, TABLE), /unified memory/);
  assert.throws(() => W.resolveGpu({gpuId: 'nope-1'}, TABLE), /not in the table/);
  assert.ok(W.discreteGpus(TABLE).every(g => g.vramGB && g.bandwidthGBs));
  assert.deepEqual(W.discreteGpus(null), []);
});

test('buildWhatIfReport is sealed, round-trips and matches fit for the matching hardware', () => {
  const hw = laptop();
  const rep = W.buildWhatIfReport({models: CATALOG, hardware: hw, change: {ramAddGB: 16}, gpuTable: TABLE, meta: {gpuTableSha256: 'f'.repeat(64), gpuTableTrust: 'sealed', trust: 'sealed'}});
  assert.equal(rep.schema, 'localsutra.whatif.v1');
  assert.ok(verifySeal(rep));
  assert.deepEqual(JSON.parse(JSON.stringify(rep)), rep);
  assert.equal(rep.inputs.changeApplied, true);
  // acceptance: result == fit given the matching hardware
  const matching = C.applyWhatIf(hw, {ramAddGB: 16});
  for (const r of rep.results) {
    const model = CATALOG.find(m => m.id === r.id);
    assert.equal(r.after.fitCategory, fitModel(model, matching).estimate.fitCategory);
    assert.equal(r.before.fitCategory, fitModel(model, hw).estimate.fitCategory);
  }
  assert.equal(rep.results.find(r => r.id === 'c-no-kv').after.fitCategory, 'unknown');
  assert.deepEqual(allKeys(rep).filter(k => /price|cost|usd|msrp/i.test(k)), []);
  assert.doesNotMatch(JSON.stringify(rep).toLowerCase(), /usd|\$|msrp/);
  const none = W.buildWhatIfReport({models: CATALOG, hardware: hw, change: {}});
  assert.equal(none.inputs.changeApplied, false);
  assert.equal(none.inputs.gpuTable, null);
  assert.equal(none.inputs.profileSource, 'supplied profile');
  assert.deepEqual(none.summary.before, none.summary.after);
  assert.throws(() => W.buildWhatIfReport({models: [], hardware: hw, change: {}}), /Bounded/);
  assert.throws(() => W.buildWhatIfReport({models: [CATALOG[0], CATALOG[0]], hardware: hw, change: {}}), /unique/);
  const withGpu = W.buildWhatIfReport({models: [CATALOG[0]], hardware: hw, change: {gpuId: 'rtx-4090-24gb'}, gpuTable: TABLE});
  assert.equal(withGpu.results[0].after.speed.status === 'estimated' || withGpu.results[0].after.speed.status === 'unknown', true);
});

test('schema plugin renders every block type safely', () => {
  const rep = W.buildWhatIfReport({models: CATALOG, hardware: laptop(), change: {ramAddGB: 8, ramTotalGB: undefined, vramGB: 24, gpuId: 'rtx-3090-24gb', quant: 'q4_k_m', context: 4096}, gpuTable: TABLE});
  const b = schemaPlugin.blocks(rep);
  assert.ok(b.some(x => x.t === 'table') && b.some(x => x.t === 'list'));
  assert.match(JSON.stringify(b), /add 8 GB RAM/);
  const blank = schemaPlugin.blocks(W.buildWhatIfReport({models: CATALOG, hardware: laptop(), change: {ramTotalGB: 32, vramGB: 0}}));
  assert.match(JSON.stringify(blank), /set RAM to 32 GB/);
  assert.match(JSON.stringify(blank), /no GPU/);
  assert.match(JSON.stringify(schemaPlugin.blocks(W.buildWhatIfReport({models: CATALOG, hardware: laptop(), change: {}}))), /no change/);
  assert.equal(schemaPlugin.schema, 'localsutra.whatif.v1');
  // speed row and option text for a GPU that fits
  const fast = W.buildWhatIfReport({models: [{id: 'tiny', parametersB: 1, bitsPerWeight: 4.85, kvBytesPerToken: 1000}], hardware: laptop(), change: {vramGB: 12, gpuBandwidthGBs: 360}});
  assert.match(JSON.stringify(schemaPlugin.blocks(fast)), /tok\/s \(estimated\)/);
  const hard = W.buildWhatIfReport({models: [{id: 'huge', parametersB: 400, bitsPerWeight: 16, kvBytesPerToken: 1000}], hardware: laptop(), change: {}, gpuTable: TABLE});
  assert.match(JSON.stringify(schemaPlugin.blocks(hard)), /none found|no listed change/);
});

// ---------- CLI ----------
test('whatif CLI end to end', async () => {
  const dir = tmp();
  try {
    const profile = write(dir, 'p.json', laptop());
    const cat = write(dir, 'c.json', {models: CATALOG});
    const base = ['whatif', '--catalog', cat, '--profile', profile];
    const json = JSON.parse(await cli([...base, '--ram', '+16GB', '--vram', '24GB', '--quant', 'q4_k_m', '--context', '32k']));
    assert.equal(json.schema, 'localsutra.whatif.v1');
    assert.deepEqual(json.inputs.change, {ramAddGB: 16, vramGB: 24, quant: 'q4_k_m', context: 32768});
    assert.equal(json.inputs.trust, 'sealed');
    const md = await cli([...base, '--gpu', 'rtx-3090-24gb', '--ram', '32GB', '--format', 'md']);
    assert.match(md, /Before and after \(estimated\)/);
    const html = await cli([...base, '--format', 'html']);
    assert.match(html, /what-if/i);
    const noChange = JSON.parse(await cli(base));
    assert.equal(noChange.inputs.changeApplied, false);
    const fit = JSON.parse(await cli(['fit', '--catalog', cat, '--profile', profile]));
    for (const r of fit.results) assert.equal(noChange.results.find(x => x.id === r.model.id).after.fitCategory, r.estimate.fitCategory);
    // this-host profile fallback
    assert.equal(JSON.parse(await cli(['whatif', '--catalog', cat, '--ram', '+8GB'])).inputs.profileSource, 'this host');
    // hostile
    await assert.rejects(main([...base, '--ram', 'lots']), /Invalid size/);
    await assert.rejects(main([...base, '--context', '5']), /context/i);
    await assert.rejects(main([...base, '--gpu', 'apple-m4']), /unified memory/);
    await assert.rejects(main([...base, '--gpu', 'nope-1']), /not in the table/);
    await assert.rejects(main(['whatif', '--catalog', cat, '--profile', write(dir, 'bad.json', {schema: 'x'})]), /schema/);
    await assert.rejects(main([...base, '--gpu-table', write(dir, 'g.json', {...TABLE, entries: TABLE.entries.slice(2)})]), /unsealed/);
    await assert.rejects(main(['whatif']), /Missing --catalog/);
    await assert.rejects(main([...base, '--bogus', '1']), /Unknown option/);
    await assert.rejects(main(['whatif', '--catalog', write(dir, 'dup.json', {models: [CATALOG[0], CATALOG[0]]}), '--profile', profile]), /unique/);
    const helpText = await cli(['help']);
    assert.match(helpText, /whatif/);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

// ---------- Pages page ----------
test('page embeds the unchanged calculator, works offline and escapes data', async () => {
  const html = renderWhatIfPage({gpuTable: TABLE, version: '0.3.0'});
  const calc = fs.readFileSync(new URL('../packages/core/whatif-calc.mjs', import.meta.url), 'utf8');
  assert.ok(html.includes(calc));
  assert.match(html, /<script type="module">/);
  assert.match(html, /prefers-color-scheme:dark/);
  assert.match(html, /name="viewport"/);
  assert.match(html, /<label for="ram">/);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|<link |<img |src="http/);
  assert.doesNotMatch(html.toLowerCase(), /usd|msrp|\$[0-9]/);
  assert.equal((html.match(/<\/script>/g) || []).length, 2);
  const evil = {entries: [{id: 'a-1', name: '</script><script>alert(1)</script>', vramGB: 8, bandwidthGBs: 100}, {id: 'b-1', name: 'skip', unifiedMemoryGB: [8], bandwidthGBs: 100}, null]};
  const h2 = renderWhatIfPage({gpuTable: evil, version: '1.0.0-rc.1'});
  assert.doesNotMatch(h2, /<\/script><script>alert/);
  assert.match(h2, /\\u003c\/script/);
  assert.throws(() => renderWhatIfPage({gpuTable: null, version: '1.0.0'}), /gpuTable/);
  assert.throws(() => renderWhatIfPage({gpuTable: TABLE, version: '<x>'}), /version/);
  assert.throws(() => renderWhatIfPage(), /gpuTable/);
  // the embedded module source parses and behaves identically
  const mod = await import('data:text/javascript;base64,' + Buffer.from(calc).toString('base64'));
  assert.equal(mod.encodeShare({ram: 4}), C.encodeShare({ram: 4}));
});
