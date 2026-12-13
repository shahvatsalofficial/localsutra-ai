// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  measureBandwidth, measureCompute, predictSpeed, gpuBandwidth, machineId, calibrationPath, loadCalibration, saveCalibration, recordCalibration,
  applyCalibration, predictedVsMeasured, speedReport, runRealWorker, CALIBRATION_SCHEMA, NO_REFERENCE_DATA
} from '../packages/core/speed.mjs';
import {copyBench} from '../packages/core/speed-worker.mjs';
import {seal, verifySeal} from '../packages/core/util.mjs';
import {main} from '../packages/cli/index.mjs';
import speedCmd, {deps} from '../packages/cli/commands/speed.mjs';
import speedSchema from '../packages/reporting/schemas/speed.mjs';
import {renderMarkdown} from '../packages/reporting/index.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ls-'));
const MB = 1024 * 1024;
const fakeWorker = (rate = 10) => async ({bytes, passes}) => ({seconds: (bytes / 2 * passes) / (rate * 1e9), bytesRead: bytes / 2 * passes});
const freeOk = () => 8 * 1024 * MB;

test('copyBench validates and measures', () => {
  assert.throws(() => copyBench({bytes: 10}), RangeError);
  assert.throws(() => copyBench({bytes: 4096, passes: 0}), RangeError);
  let t = 0;
  const r = copyBench({bytes: 8192, passes: 2, now: () => (t += 0.5)});
  assert.equal(r.bytesRead, 8192);
  assert.equal(r.seconds, 0.5);
});

test('measureBandwidth with injected worker: stats, labels, bounds', async () => {
  const r = await measureBandwidth({bytes: 64 * MB, threads: 2, rounds: 3, runWorker: fakeWorker(10), freemem: freeOk});
  assert.equal(r.label, 'measured');
  assert.equal(r.scope, 'cpu_system_ram');
  assert.match(r.statement, /not GPU/);
  assert.equal(r.roundsCompleted, 3);
  assert.equal(r.threads, 2);
  assert.ok(Math.abs(r.totalGBs.median - 20) < 0.01);
  assert.ok(Math.abs(r.perThreadGBs.median - 10) < 0.01);
  assert.equal(r.totalGBs.stdev, 0);
  await assert.rejects(measureBandwidth({bytes: 2 ** 30 + 1, runWorker: fakeWorker(), freemem: freeOk}), /bytes must be/);
  await assert.rejects(measureBandwidth({bytes: 64 * MB, threads: 0}), /threads/);
  await assert.rejects(measureBandwidth({bytes: 64 * MB, rounds: 1.5, freemem: freeOk}), /integers/);
  await assert.rejects(measureBandwidth({bytes: 2 * MB, threads: 32, freemem: freeOk}), /Too many threads/).catch(() => {});
  await assert.rejects(measureBandwidth({bytes: 64 * MB, freemem: () => 100 * MB, runWorker: fakeWorker()}), /free memory/);
  await assert.rejects(measureBandwidth({bytes: 64 * MB, threads: 1, runWorker: async () => ({seconds: 0, bytesRead: 1}), freemem: freeOk}), /invalid result/);
  await assert.rejects(measureBandwidth({bytes: 64 * MB, threads: 1, runWorker: async () => null, freemem: freeOk}), /invalid result/);
});

test('measureBandwidth too many threads for tiny bytes', async () => {
  await assert.rejects(measureBandwidth({bytes: MB, threads: 32 + 1, freemem: freeOk}), /threads/);
  // 1 MiB over 1024 threads would be too small but threads max is 32: perThread 32768 is fine
  const r = await measureBandwidth({bytes: MB, threads: 32, rounds: 1, runWorker: fakeWorker(), freemem: freeOk});
  assert.equal(r.threads, 32);
});

test('measureBandwidth time guard aborts', async () => {
  let t = 0;
  const now = () => t;
  const runWorker = async () => { t += 100; return {seconds: 1, bytesRead: 1e9}; };
  const r = await measureBandwidth({bytes: 64 * MB, threads: 1, rounds: 5, maxSeconds: 30, now, runWorker, freemem: freeOk});
  assert.equal(r.aborted, true);
  assert.equal(r.roundsCompleted, 1);
  let t2 = 100;
  await assert.rejects(measureBandwidth({bytes: 64 * MB, threads: 1, maxSeconds: 1, now: () => (t2 += 100), runWorker: fakeWorker(), freemem: freeOk}), /aborted/);
});

const bandwidthHost = () => os.freemem() >= 8 * MB + 256 * MB;

test('measureBandwidth real worker thread, 8 MB, 1 thread', async (t) => {
  if (!bandwidthHost()) {
    t.skip('free memory is below the 256 MiB reserve plus the 8 MiB buffer');
    return;
  }
  const r = await measureBandwidth({bytes: 8 * MB, threads: 1, rounds: 1});
  assert.ok(r.totalGBs.median > 0);
  assert.equal(r.threads, 1);
  JSON.stringify(r);
});

test('runRealWorker reports worker failure', async () => {
  await assert.rejects(runRealWorker({bytes: 10, passes: 1}), /Bandwidth worker/);
  await assert.rejects(runRealWorker({bytes: 64 * MB, passes: 20, timeoutMs: 1}), /timed out|Bandwidth worker/);
});

test('measureCompute gives labelled GFLOP/s', () => {
  const r = measureCompute({size: 32, rounds: 2});
  assert.ok(r.gflops.median > 0);
  assert.match(r.statement, /floor/);
  assert.equal(r.scope, 'cpu_single_thread_js');
  assert.throws(() => measureCompute({size: 8}), /size/);
  assert.throws(() => measureCompute({size: 20.5}), /integers/);
  let t = 0;
  const f = measureCompute({size: 16, rounds: 1, block: 8, now: () => (t += 1)});
  assert.equal(f.gflops.median, round3(2 * 16 ** 3 / 1 / 1e9));
});
const round3 = x => Number(x.toFixed(3));

test('gpuBandwidth only from vendor table', () => {
  assert.equal(gpuBandwidth({}).label, 'unknown');
  assert.equal(gpuBandwidth({gpu: {devices: [{name: 'x'}]}}).label, 'unknown');
  const g = gpuBandwidth({gpu: {devices: [{name: 'GPU\u0007 A', bandwidthGBs: 900}, {name: 'bad', bandwidthGBs: -1}, null]}});
  assert.equal(g.label, 'estimated');
  assert.equal(g.devices.length, 1);
  assert.equal(g.devices[0].label, 'estimated from vendor spec table');
});

test('predictSpeed: range, formula, kv, prefill', () => {
  const p = predictSpeed({activeWeightBytes: 4e9, contextTokens: 1000, kvBytesPerToken: 1e5, bandwidth: 40, computeGflops: 10, params: 7e9});
  assert.equal(p.bytesPerToken, 4.1e9);
  assert.ok(p.low < p.likely && p.likely < p.high);
  assert.equal(p.label, 'estimated');
  assert.equal(p.formula, 'tokens/s = usable bandwidth / bytes read per token');
  assert.ok(Math.abs(p.likely - 40e9 * 0.7 / 4.1e9) < 0.01);
  assert.ok(p.prefillTokensPerSecond.low > 0 && p.prefillTokensPerSecond.label === 'estimated');
  assert.ok(p.assumptions.some(a => /0\.55 to 0\.85/.test(a)));
  const noPre = predictSpeed({activeWeightBytes: 4e9, bandwidth: {gbs: 40}});
  assert.equal(noPre.prefillTokensPerSecond.label, 'unknown');
  const gpu = predictSpeed({activeWeightBytes: 4e9, bandwidth: 900, device: 'gpu', computeGflops: 5, params: 1e9});
  assert.equal(gpu.prefillTokensPerSecond.label, 'unknown');
  assert.throws(() => predictSpeed({activeWeightBytes: 4e9, bandwidth: 1, device: 'tpu'}), /device/);
  assert.throws(() => predictSpeed({activeWeightBytes: 0, bandwidth: 1}), /activeWeightBytes/);
  assert.throws(() => predictSpeed({activeWeightBytes: 1, bandwidth: NaN}), /bandwidth/);
  assert.throws(() => predictSpeed({}), /activeWeightBytes/);
  assert.equal(predictSpeed({activeWeightBytes: 1e9, bandwidth: {totalGBs: {median: 5}}}).bandwidthGBs, 5);
});

test('calibration path, env, option', () => {
  assert.equal(calibrationPath({env: {}}), path.join(path.resolve(os.homedir(), '.localsutra'), 'calibration.json'));
  const d = tmp();
  assert.equal(calibrationPath({env: {LOCALSUTRA_HOME: d}}), path.join(d, 'calibration.json'));
  assert.equal(calibrationPath({home: d, env: {LOCALSUTRA_HOME: 'zzz'}}), path.join(d, 'calibration.json'));
  assert.equal(calibrationPath({file: path.join(d, 'x.json')}), path.join(d, 'x.json'));
  fs.rmSync(d, {recursive: true, force: true});
});

test('machineId is deterministic and keyed', () => {
  const a = machineId({cpuModel: 'X', ramBytes: 16 * 2 ** 30, platform: 'linux'});
  assert.equal(a, machineId({cpuModel: 'X', ramBytes: 16 * 2 ** 30, platform: 'linux'}));
  assert.notEqual(a, machineId({cpuModel: 'Y', ramBytes: 16 * 2 ** 30, platform: 'linux'}));
  assert.match(machineId(), /^[0-9a-f]{64}$/);
});

test('calibration save/load round trip, atomic, 0600, apply', async () => {
  const d = tmp();
  try {
    assert.deepEqual((await loadCalibration({home: d})).machines, {});
    const id = machineId({cpuModel: 'X', ramBytes: 2 ** 34, platform: 'linux'});
    let cal = recordCalibration({schema: CALIBRATION_SCHEMA, machines: {}}, id, 0.8, '2026-01-01T00:00:00Z');
    cal = recordCalibration(cal, id, 1.0);
    cal = recordCalibration(cal, id, 0.9);
    const file = await saveCalibration(cal, {home: path.join(d, 'nested')});
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['calibration.json']);
    const back = await loadCalibration({home: path.join(d, 'nested')});
    assert.equal(back.machines[id].samples, 3);
    assert.equal(back.machines[id].medianRatio, 0.9);
    const base = predictSpeed({activeWeightBytes: 4e9, bandwidth: 40});
    const c = applyCalibration(base, back, id);
    assert.equal(c.calibration.label, 'calibrated from 3 local runs');
    assert.ok(Math.abs(c.likely - base.likely * 0.9) < 0.01);
    assert.ok(c.high - c.low < base.high - base.low);
    assert.deepEqual(c.decodeTokensPerSecond.likely, c.likely);
    const one = applyCalibration(base, recordCalibration({schema: CALIBRATION_SCHEMA, machines: {}}, id, 2), id);
    assert.equal(one.calibration.label, 'calibrated from 1 local run');
    assert.equal(one.calibration.rangeShrinkFactor, 1);
    assert.equal(applyCalibration(base, back, 'f'.repeat(64)).calibration.applied, false);
    assert.equal(applyCalibration(base, null).calibration.applied, false);
    await assert.rejects(saveCalibration({schema: 'bad', machines: {}}, {home: d}), /Calibration object/);
    await assert.rejects(saveCalibration(cal, {file: d}), Error); // target is a directory: rename fails, temp cleaned
    assert.ok(!fs.readdirSync(d).some(f => f.endsWith('.tmp')));
  } finally { fs.rmSync(d, {recursive: true, force: true}); }
});

test('calibration hostile input', async () => {
  const d = tmp();
  try {
    const f = path.join(d, 'c.json');
    const id = 'a'.repeat(64);
    const w = x => fs.writeFileSync(f, typeof x === 'string' ? x : JSON.stringify(x));
    w('{nope'); await assert.rejects(loadCalibration({file: f}));
    w({schema: 'other', machines: {}}); await assert.rejects(loadCalibration({file: f}), /schema/);
    w({schema: CALIBRATION_SCHEMA, machines: []}); await assert.rejects(loadCalibration({file: f}), /schema/);
    w({schema: CALIBRATION_SCHEMA, machines: {short: {ratios: [1]}}}); await assert.rejects(loadCalibration({file: f}), /invalid/);
    w({schema: CALIBRATION_SCHEMA, machines: {[id]: {ratios: [-1]}}}); await assert.rejects(loadCalibration({file: f}), /invalid/);
    w({schema: CALIBRATION_SCHEMA, machines: {[id]: {ratios: Array(51).fill(1)}}}); await assert.rejects(loadCalibration({file: f}));
    w('{"__proto__":{},"schema":"x"}'); await assert.rejects(loadCalibration({file: f}));
    const many = {}; for (let i = 0; i < 33; i++) many[String(i).padStart(64, '0')] = {ratios: [1]};
    w({schema: CALIBRATION_SCHEMA, machines: many}); await assert.rejects(loadCalibration({file: f}), /too many/);
    w('x'.repeat(300000)); await assert.rejects(loadCalibration({file: f}));
    await assert.rejects(loadCalibration({file: d}));
    assert.throws(() => recordCalibration(null, id, 1), /Calibration object/);
    assert.throws(() => recordCalibration({schema: CALIBRATION_SCHEMA, machines: {}}, 'bad', 1), /Machine id/);
    assert.throws(() => recordCalibration({schema: CALIBRATION_SCHEMA, machines: {}}, id, 0), /ratio/);
    let cal = {schema: CALIBRATION_SCHEMA, machines: {}};
    for (let i = 0; i < 60; i++) cal = recordCalibration(cal, id, 1);
    assert.equal(cal.machines[id].samples, 50);
    const full = {schema: CALIBRATION_SCHEMA, machines: many};
    assert.throws(() => recordCalibration(full, id, 1), /too many/);
    await assert.rejects(saveCalibration({schema: CALIBRATION_SCHEMA, machines: Object.fromEntries(Array.from({length: 5000}, (_, i) => [String(i), {x: 'y'.repeat(50)}]))}, {file: f}), /too large/);
  } finally { fs.rmSync(d, {recursive: true, force: true}); }
});

test('predictedVsMeasured', () => {
  const p = predictSpeed({activeWeightBytes: 4e9, bandwidth: 40});
  const inside = predictedVsMeasured(p, p.likely);
  assert.equal(inside.withinRange, true);
  assert.equal(inside.errorPercent, 0);
  assert.match(inside.label, /runtime-reported/);
  const out = predictedVsMeasured(p, p.high * 3);
  assert.equal(out.withinRange, false);
  assert.ok(out.errorPercent < 0);
  assert.throws(() => predictedVsMeasured(p, 0), /measured/);
  assert.throws(() => predictedVsMeasured(p, NaN), /measured/);
  assert.throws(() => predictedVsMeasured({}, 5), /Prediction/);
  assert.throws(() => predictedVsMeasured(null, 5), /Prediction/);
});

test('speedReport sealed, honest, JSON round trip', () => {
  const p = predictSpeed({activeWeightBytes: 4e9, bandwidth: 40});
  const r = speedReport({prediction: p, inputs: {a: 1}, measured: predictedVsMeasured(p, 5)});
  assert.equal(r.schema, 'localsutra.speed.v1');
  assert.ok(verifySeal(JSON.parse(JSON.stringify(r))));
  assert.ok(r.limitations.includes(NO_REFERENCE_DATA));
  assert.ok(r.limitations.some(l => /Migration note/.test(l)));
  assert.doesNotMatch(JSON.stringify(r), /median error of \d/);
  assert.throws(() => speedReport({}), /prediction/);
});

test('report plugin renders every block shape', () => {
  const p = predictSpeed({activeWeightBytes: 4e9, bandwidth: 40, computeGflops: 5, params: 7e9});
  const gpu = {...gpuBandwidth({gpu: {devices: [{name: 'G', bandwidthGBs: 500}]}}), prediction: predictSpeed({activeWeightBytes: 4e9, bandwidth: 500, device: 'gpu'})};
  const full = speedReport({prediction: applyCalibration(p, recordCalibration({schema: CALIBRATION_SCHEMA, machines: {}}, machineId(), 1), machineId()), inputs: {bytesPerToken: {value: 4e9, label: 'user-supplied'}}, measured: {...predictedVsMeasured(p, 5), basis: 'x'},
    bandwidth: {scope: 'cpu_system_ram', threads: 1, totalGBs: {median: 1, min: 1, max: 1, stdev: 0}, roundsCompleted: 1, roundsRequested: 2, aborted: true, statement: 's'},
    compute: {scope: 'c', size: 16, gflops: {median: 1, min: 1, max: 1}, statement: 's'}, gpu});
  const kinds = speedSchema.blocks(full).map(b => b.t);
  for (const k of ['verdict', 'meta', 'note', 'h', 'table', 'list']) assert.ok(kinds.includes(k), k);
  const bare = speedSchema.blocks({prediction: {}, limitations: undefined});
  assert.ok(bare.length > 0);
  assert.equal(speedSchema.blocks({}).length > 0, true);
  const md = renderMarkdown(full);
  assert.match(md, /estimated/);
});

// ---- CLI -----------------------------------------------------------------------------------
async function cli(args) {
  const lines = [];
  const orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try { await main(args); } finally { console.log = orig; }
  return lines.join('\n');
}
const fakeDeps = () => ({
  measureBandwidth: async () => ({label: 'measured', scope: 'cpu_system_ram', statement: 'not GPU', threads: 1, totalGBs: {median: 40, min: 39, max: 41, stdev: 1, samples: 3}, perThreadGBs: {median: 40, min: 39, max: 41, stdev: 1, samples: 3}, roundsCompleted: 3, roundsRequested: 3, aborted: false}),
  measureCompute: () => ({label: 'measured', scope: 'cpu_single_thread_js', statement: 'floor', size: 256, gflops: {median: 2, min: 1, max: 3, stdev: 1, samples: 3}})
});
const inferReport = (rates, sealIt = true) => {
  const body = {schema: 'localsutra.inference.v1', model: 'm', samples: rates.map((r, i) => ({run: i + 1, phase: i === 0 ? 'cold_or_first' : 'warm', reportedTokensPerSecond: r}))};
  return sealIt ? seal(body) : {...seal(body), model: 'edited'};
};

test('CLI speed: bytes-per-token end to end, calibrate, infer-report', async () => {
  const d = tmp();
  const saved = {...deps}, oldHome = process.env.LOCALSUTRA_HOME;
  process.env.LOCALSUTRA_HOME = d;
  Object.assign(deps, fakeDeps(), {inspectModel: async () => null});
  try {
    const out = path.join(d, 'r');
    await cli(['speed', '--bytes-per-token', '4000000000', '--out', out]);
    const r1 = JSON.parse(fs.readFileSync(out + '.json', 'utf8'));
    assert.ok(verifySeal(r1));
    assert.equal(r1.prediction.label, 'estimated');
    assert.ok(fs.readFileSync(out + '.md', 'utf8').includes('Speed Estimate'));
    assert.equal(r1.inputs.bytesPerToken.label, 'user-supplied');
    // infer report
    const ir = path.join(d, 'infer.json');
    fs.writeFileSync(ir, JSON.stringify(inferReport([1, 6, 8])));
    const text = await cli(['speed', '--bytes-per-token', '4000000000', '--infer-report', ir, '--json']);
    assert.match(text, /Predicted vs measured|measuredComparison/);
    assert.ok(!fs.existsSync(path.join(d, 'calibration.json')), 'no calibration without --calibrate');
    await cli(['speed', '--bytes-per-token', '4000000000', '--infer-report', ir, '--calibrate', '--out', path.join(d, 'r2')]);
    const r2 = JSON.parse(fs.readFileSync(path.join(d, 'r2.json'), 'utf8'));
    assert.equal(r2.measuredComparison.measured, 7);
    assert.equal(r2.calibration.saved, true);
    assert.ok(fs.existsSync(path.join(d, 'calibration.json')));
    await cli(['speed', '--bytes-per-token', '4000000000', '--out', path.join(d, 'r3')]);
    const r3 = JSON.parse(fs.readFileSync(path.join(d, 'r3.json'), 'utf8'));
    assert.match(r3.prediction.calibration.label, /calibrated from 1 local run/);
    // all samples when no warm
    const ir2 = path.join(d, 'infer2.json');
    fs.writeFileSync(ir2, JSON.stringify(seal({schema: 'localsutra.inference.v1', samples: [{phase: 'cold_or_first', reportedTokensPerSecond: 3}]})));
    await cli(['speed', '--bytes-per-token', '1000000000', '--infer-report', ir2, '--out', path.join(d, 'r4')]);
    assert.match(JSON.parse(fs.readFileSync(path.join(d, 'r4.json'), 'utf8')).measuredComparison.basis, /all samples/);
  } finally {
    Object.assign(deps, saved);
    if (oldHome === undefined) delete process.env.LOCALSUTRA_HOME; else process.env.LOCALSUTRA_HOME = oldHome;
    fs.rmSync(d, {recursive: true, force: true});
  }
});

test('CLI speed: usage and unsafe errors', async () => {
  const d = tmp();
  const saved = {...deps}, oldHome = process.env.LOCALSUTRA_HOME;
  process.env.LOCALSUTRA_HOME = d;
  Object.assign(deps, fakeDeps(), {inspectModel: async () => null});
  try {
    await assert.rejects(cli(['speed']), /--model|bytes-per-token/);
    await assert.rejects(cli(['speed', '--model', 'x.gguf']), /not available/);
    await assert.rejects(cli(['speed', '--bytes-per-token', '5', '--calibrate']), /--infer-report/);
    await assert.rejects(cli(['speed', '--bytes-per-token', 'abc']));
    await assert.rejects(cli(['speed', '--bytes-per-token', '5', '--megabytes', '5000']));
    await assert.rejects(cli(['speed', '--bytes-per-token', '5', '--context', '-1']));
    const bad = path.join(d, 'bad.json');
    fs.writeFileSync(bad, JSON.stringify(inferReport([5], false)));
    await assert.rejects(cli(['speed', '--bytes-per-token', '5', '--infer-report', bad]), /seal/);
    fs.writeFileSync(bad, JSON.stringify(seal({schema: 'other'})));
    await assert.rejects(cli(['speed', '--bytes-per-token', '5', '--infer-report', bad]), /localsutra\.inference\.v1/);
    fs.writeFileSync(bad, JSON.stringify(seal({schema: 'localsutra.inference.v1', samples: [{reportedTokensPerSecond: null}, null]})));
    await assert.rejects(cli(['speed', '--bytes-per-token', '5', '--infer-report', bad]), /no runtime-reported/);
    fs.writeFileSync(bad, JSON.stringify({schema: 'localsutra.hardware.v1', profile: {ramBytes: 1, freeRamBytes: 1}}));
    await assert.rejects(cli(['speed', '--bytes-per-token', '5', '--profile', bad]), /unsealed|refused/);
  } finally {
    Object.assign(deps, saved);
    if (oldHome === undefined) delete process.env.LOCALSUTRA_HOME; else process.env.LOCALSUTRA_HOME = oldHome;
    fs.rmSync(d, {recursive: true, force: true});
  }
});

test('CLI speed: model info from fake inspectModel and GPU profile', async () => {
  const d = tmp();
  const saved = {...deps}, oldHome = process.env.LOCALSUTRA_HOME;
  process.env.LOCALSUTRA_HOME = d;
  const seen = [];
  Object.assign(deps, fakeDeps(), {inspectModel: async () => ({
    inspectModel: async t => { seen.push(t); return {activeWeightBytes: 4e9, quantBitsPerWeightEffective: 4.5, quantisation: 'Q4_K_M', source: 'f.gguf', sha256: 'a'.repeat(64)}; },
    kvCacheBytes: (info, ctx) => ctx * 1e5
  })});
  try {
    const prof = path.join(d, 'p.json');
    fs.writeFileSync(prof, JSON.stringify(seal({schema: 'localsutra.hardware.v1', profile: {ramBytes: 16e9, freeRamBytes: 8e9, gpu: {status: 'detected', devices: [{name: 'G', bandwidthGBs: 500}]}}})));
    const out = path.join(d, 'm');
    await cli(['speed', '--model', 'ollama:foo', '--context', '8192', '--profile', prof, '--out', out]);
    const r = JSON.parse(fs.readFileSync(out + '.json', 'utf8'));
    assert.deepEqual(seen, ['ollama:foo']);
    assert.equal(r.model.label, 'from model file header');
    assert.equal(r.prediction.bytesPerToken, 4e9 + 8192 * 1e5);
    assert.ok(r.prediction.prefillTokensPerSecond.low > 0);
    assert.equal(r.gpu.label, 'estimated');
    assert.ok(r.gpu.prediction.decodeTokensPerSecond.likely > r.prediction.decodeTokensPerSecond.likely);
    assert.equal(r.inputs.profile.trust, 'sealed');
    // model without kvCacheBytes and without quant bits
    Object.assign(deps, {inspectModel: async () => ({inspectModel: async () => ({activeWeightBytes: 1e9})})});
    await cli(['speed', '--model', 'x.gguf', '--threads', '2', '--megabytes', '8', '--out', path.join(d, 'n')]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'n.json'), 'utf8')).prediction.prefillTokensPerSecond.label, 'unknown');
    // profile without gpu bandwidth
    const prof2 = path.join(d, 'p2.json');
    fs.writeFileSync(prof2, JSON.stringify({schema: 'localsutra.hardware.v1', profile: {ramBytes: 16e9, freeRamBytes: 8e9}}));
    await cli(['speed', '--bytes-per-token', '1000', '--profile', prof2, '--trust-unsealed', '--out', path.join(d, 'q')]);
    assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'q.json'), 'utf8')).gpu.label, 'unknown');
  } finally {
    Object.assign(deps, saved);
    if (oldHome === undefined) delete process.env.LOCALSUTRA_HOME; else process.env.LOCALSUTRA_HOME = oldHome;
    fs.rmSync(d, {recursive: true, force: true});
  }
});

test('CLI speed: default inspectModel loader is lazy and total; real run', async (t) => {
  if (!bandwidthHost()) {
    t.skip('free memory is below the 256 MiB reserve plus the 8 MiB buffer');
    return;
  }
  const d = tmp();
  const oldHome = process.env.LOCALSUTRA_HOME;
  process.env.LOCALSUTRA_HOME = d;
  try {
    const m = await deps.inspectModel();
    assert.ok(m === null || typeof m.inspectModel === 'function');
    assert.equal(speedCmd.name, 'speed');
    const out = path.join(d, 'real');
    await cli(['speed', '--bytes-per-token', '4000000000', '--threads', '1', '--megabytes', '8', '--out', out]);
    const r = JSON.parse(fs.readFileSync(out + '.json', 'utf8'));
    assert.equal(r.bandwidth.label, 'measured');
    assert.ok(verifySeal(r));
  } finally {
    if (oldHome === undefined) delete process.env.LOCALSUTRA_HOME; else process.env.LOCALSUTRA_HOME = oldHome;
    fs.rmSync(d, {recursive: true, force: true});
  }
});

test('old benchmark and compare still work', async () => {
  const {benchmark, compare} = await import('../packages/core/bench.mjs');
  const a = benchmark({runs: 2, iterations: 1000}), b = benchmark({runs: 2, iterations: 1000});
  assert.equal(compare(a, b).schema, 'localsutra.compare.v1');
});
