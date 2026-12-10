// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import os from 'node:os';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {randomBytes} from 'node:crypto';
import {mkdir, open, rename, rm} from 'node:fs/promises';
import {assert, number, seal, summary, median, hash, cleanText, readBounded, parseBounded} from './util.mjs';

export const SPEED_SCHEMA = 'localsutra.speed.v1';
export const CALIBRATION_SCHEMA = 'localsutra.calibration.v1';
export const EFFICIENCY = {low: 0.55, likely: 0.70, high: 0.85};
export const COMPUTE_EFFICIENCY = {low: 0.5, likely: 0.75, high: 1.0};
export const NOT_GPU = 'CPU / system RAM figure. This is not GPU memory bandwidth.';
export const NO_REFERENCE_DATA = 'Published median error on 3 reference machines: not available in this release; no reference machine data was collected.';

const MIB = 1024 * 1024;
const BYTES_CAP = 2 ** 30; // hard cap 1 GiB
const FREE_RESERVE = 256 * MIB; // always leave this much free
const defaultNow = () => performance.now() / 1000;
const round = (x, d = 3) => Number(x.toFixed(d));
const stats = xs => {
  const s = summary(xs);
  return {median: round(s.median), min: round(s.min), max: round(s.max), stdev: round(s.stdev), samples: s.samples};
};

// Real thread. The worker module is a separate file (no eval, no code strings). A timeout terminates it.
export function runRealWorker({bytes, passes = 3, timeoutMs = 30000}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./speed-worker.mjs', import.meta.url), {workerData: {kind: 'localsutra-bandwidth', bytes, passes}, resourceLimits: {maxOldGenerationSizeMb: 64}});
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); worker.terminate().catch(() => {}); fn(v); };
    const timer = setTimeout(() => finish(reject, new Error('Bandwidth worker timed out')), timeoutMs);
    worker.once('message', m => (m && m.ok ? finish(resolve, m.result) : finish(reject, new Error(`Bandwidth worker failed: ${cleanText(m && m.error, 120)}`))));
    worker.once('error', e => finish(reject, new Error(`Bandwidth worker error: ${cleanText(e && e.message, 120)}`)));
    worker.once('exit', code => finish(reject, new Error(`Bandwidth worker exited (${code}) without a result`)));
  });
}

export async function measureBandwidth({bytes = 256 * MIB, threads = Math.min(4, Math.max(1, os.availableParallelism?.() ?? 1)), rounds = 3, maxSeconds = 30, now = defaultNow, runWorker = runRealWorker, freemem = os.freemem} = {}) {
  number(bytes, 'bytes', MIB, BYTES_CAP);
  number(threads, 'threads', 1, 32);
  number(rounds, 'rounds', 1, 9);
  number(maxSeconds, 'maxSeconds', 1, 120);
  assert(Number.isInteger(bytes) && Number.isInteger(threads) && Number.isInteger(rounds), 'bytes, threads and rounds must be integers');
  const perThread = Math.floor(bytes / threads);
  assert(perThread >= 2048, 'Too many threads for this many bytes');
  assert(bytes + FREE_RESERVE <= freemem(), 'Not enough free memory for this bandwidth test. Lower --megabytes.');
  const start = now();
  const totals = [], perThreadRates = [];
  let aborted = false;
  for (let r = 0; r < rounds; r++) {
    const remaining = maxSeconds - (now() - start);
    if (remaining <= 0) { aborted = true; break; }
    const results = await Promise.all(Array.from({length: threads}, () => runWorker({bytes: perThread, passes: 3, timeoutMs: Math.ceil(remaining * 1000)})));
    for (const x of results) assert(x && Number.isFinite(x.seconds) && x.seconds > 0 && Number.isFinite(x.bytesRead) && x.bytesRead > 0, 'Bandwidth worker returned an invalid result');
    for (const x of results) perThreadRates.push(x.bytesRead / x.seconds / 1e9);
    totals.push(results.reduce((s, x) => s + x.bytesRead, 0) / Math.max(...results.map(x => x.seconds)) / 1e9);
  }
  assert(totals.length > 0, 'Bandwidth test aborted before any round finished');
  return {
    label: 'measured', scope: 'cpu_system_ram', statement: NOT_GPU, method: 'typed-array copy (bytes read counted), worker_threads',
    threads, bytes, bytesPerThread: perThread, roundsRequested: rounds, roundsCompleted: totals.length, aborted, maxSeconds,
    totalGBs: stats(totals), perThreadGBs: stats(perThreadRates)
  };
}

// Blocked Float32 matrix multiply. Single thread JS, so the result is a floor, not the hardware peak.
export function measureCompute({size = 256, rounds = 3, now = defaultNow, block = 32} = {}) {
  number(size, 'size', 16, 1024);
  number(rounds, 'rounds', 1, 9);
  assert(Number.isInteger(size) && Number.isInteger(rounds), 'size and rounds must be integers');
  const n = size, a = new Float32Array(n * n), b = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) { a[i] = ((i * 7) % 13) / 13; b[i] = ((i * 5) % 11) / 11; }
  const multiply = () => {
    const c = new Float32Array(n * n);
    for (let ii = 0; ii < n; ii += block) for (let kk = 0; kk < n; kk += block) for (let jj = 0; jj < n; jj += block) {
      const iMax = Math.min(ii + block, n), kMax = Math.min(kk + block, n), jMax = Math.min(jj + block, n);
      for (let i = ii; i < iMax; i++) for (let k = kk; k < kMax; k++) {
        const aik = a[i * n + k];
        for (let j = jj; j < jMax; j++) c[i * n + j] += aik * b[k * n + j];
      }
    }
    return c;
  };
  multiply(); // warm-up, discarded
  const rates = [];
  let checksum = 0;
  for (let r = 0; r < rounds; r++) {
    const t0 = now();
    const c = multiply();
    const seconds = Math.max(now() - t0, 1e-9);
    checksum = c[0] + c[n * n - 1];
    rates.push(2 * n ** 3 / seconds / 1e9);
  }
  return {label: 'measured', scope: 'cpu_single_thread_js', statement: 'CPU single-thread JavaScript figure. A floor, not hardware peak. Not GPU.', size, rounds, gflops: stats(rates), checksum: round(checksum, 3)};
}

// GPU bandwidth is never measured here. It is only quoted when the profile carries a vendor-table value.
export function gpuBandwidth(profile) {
  const devices = profile?.gpu?.devices ?? profile?.profile?.gpu?.devices;
  if (!Array.isArray(devices)) return {label: 'unknown', devices: [], note: 'No GPU device list in the profile. Bandwidth is not measured here.'};
  const out = devices.filter(d => d && Number.isFinite(d.bandwidthGBs) && d.bandwidthGBs > 0 && d.bandwidthGBs < 1e5)
    .map(d => ({name: cleanText(d.name, 80), bandwidthGBs: d.bandwidthGBs, label: 'estimated from vendor spec table'}));
  return out.length ? {label: 'estimated', devices: out, note: 'Quoted from the vendor spec table, never measured by this tool.'} : {label: 'unknown', devices: [], note: 'No device in the profile carries a vendor-table bandwidth. Bandwidth is not measured here.'};
}

function bwNumber(bandwidth) {
  const v = typeof bandwidth === 'number' ? bandwidth : bandwidth?.gbs ?? bandwidth?.totalGBs?.median;
  return number(v, 'bandwidth', 0.01, 1e5);
}
const rangeOf = (value, eff) => ({low: round(value * eff.low, 2), likely: round(value * eff.likely, 2), high: round(value * eff.high, 2)});

export function predictSpeed({activeWeightBytes, contextTokens = 0, kvBytesPerToken = 0, bandwidth, computeGflops, params, device = 'cpu'} = {}) {
  assert(device === 'cpu' || device === 'gpu', "device must be 'cpu' or 'gpu'");
  number(activeWeightBytes, 'activeWeightBytes', 1, 1e15);
  number(contextTokens, 'contextTokens', 0, 4e6);
  number(kvBytesPerToken, 'kvBytesPerToken', 0, 1e9);
  const gbs = bwNumber(bandwidth);
  const bytesPerToken = activeWeightBytes + kvBytesPerToken * contextTokens;
  const rate = gbs * 1e9 / bytesPerToken;
  const decode = {...rangeOf(rate, EFFICIENCY), label: 'estimated'};
  const assumptions = [
    `Usable bandwidth is ${EFFICIENCY.low} to ${EFFICIENCY.high} of the ${device === 'gpu' ? 'vendor-table' : 'measured'} figure (${EFFICIENCY.likely} for the likely value). This is an assumption, not a measurement.`,
    'Decode reads all active weights and the KV cache once per generated token.',
    'No batching, speculative decoding, or compute limit on decode.',
    `Bandwidth is a ${device === 'gpu' ? 'GPU vendor-spec' : 'CPU / system-RAM'} figure.`
  ];
  let prefill = {low: null, likely: null, high: null, label: 'unknown'};
  if (computeGflops !== undefined && computeGflops !== null && params !== undefined && params !== null && device === 'cpu') {
    number(computeGflops, 'computeGflops', 0.001, 1e7);
    number(params, 'params', 1, 1e13);
    const tps = computeGflops * 1e9 / (2 * params);
    prefill = {...rangeOf(tps, COMPUTE_EFFICIENCY), label: 'estimated'};
    assumptions.push(`Prefill: tokens/s = achievable GFLOP/s / (2 * params) with achievable = ${COMPUTE_EFFICIENCY.low} to ${COMPUTE_EFFICIENCY.high} of the measured single-thread JS GFLOP/s. That figure is a floor; real runtimes with SIMD and threads are usually faster.`);
  } else assumptions.push(device === 'gpu' ? 'Prefill is unknown on GPU: compute is not measured here.' : 'Prefill is unknown: compute GFLOP/s and params were not both supplied.');
  return {
    low: decode.low, likely: decode.likely, high: decode.high, label: 'estimated',
    formula: 'tokens/s = usable bandwidth / bytes read per token', assumptions,
    bytesPerToken, bandwidthGBs: gbs, device, decodeTokensPerSecond: decode, prefillTokensPerSecond: prefill,
    prefillFormula: 'prefill tokens/s = achievable GFLOP/s / (2 * params)'
  };
}

// ---- calibration -------------------------------------------------------------------------------
const CAL_MAX_BYTES = 200000, CAL_MAX_MACHINES = 32, CAL_MAX_RATIOS = 50;

export function machineId({cpuModel, ramBytes, platform} = {}) {
  const cpus = os.cpus?.() ?? [];
  const model = cpuModel ?? cpus[0]?.model ?? 'unknown';
  const ram = ramBytes ?? os.totalmem();
  return hash(`${cleanText(model, 120)}|${Math.round(ram / 2 ** 30)}GiB|${platform ?? process.platform}`);
}

export function calibrationPath({home, file, env = process.env} = {}) {
  if (file) return path.resolve(file);
  const dir = home ?? (env.LOCALSUTRA_HOME ? env.LOCALSUTRA_HOME : path.join(os.homedir(), '.localsutra'));
  return path.join(path.resolve(dir), 'calibration.json');
}

const emptyCalibration = () => ({schema: CALIBRATION_SCHEMA, machines: {}});

export async function loadCalibration(opts = {}) {
  let text;
  try { text = await readBounded(calibrationPath(opts), CAL_MAX_BYTES, 'Calibration file is not a bounded regular file'); }
  catch (e) { if (e.code === 'ENOENT') return emptyCalibration(); throw e; }
  const x = parseBounded(text, {maxArray: CAL_MAX_RATIOS + 1, maxValues: 5000});
  assert(x && x.schema === CALIBRATION_SCHEMA && x.machines && typeof x.machines === 'object' && !Array.isArray(x.machines), 'Calibration file schema must be localsutra.calibration.v1');
  const ids = Object.keys(x.machines);
  assert(ids.length <= CAL_MAX_MACHINES, 'Calibration file lists too many machines');
  for (const id of ids) {
    const m = x.machines[id];
    assert(/^[0-9a-f]{64}$/.test(id) && m && Array.isArray(m.ratios) && m.ratios.length <= CAL_MAX_RATIOS && m.ratios.every(r => Number.isFinite(r) && r > 0 && r < 1000), 'Calibration entry is invalid');
  }
  return x;
}

export function recordCalibration(cal, id, ratio, at = null) {
  assert(cal && cal.schema === CALIBRATION_SCHEMA, 'Calibration object required');
  assert(/^[0-9a-f]{64}$/.test(id), 'Machine id must be a sha256 hex string');
  number(ratio, 'ratio', 1e-6, 1000);
  const prev = cal.machines[id]?.ratios ?? [];
  const ratios = [...prev, ratio].slice(-CAL_MAX_RATIOS).map(r => round(r, 6));
  const machines = {...cal.machines, [id]: {ratios, medianRatio: round(median(ratios), 6), samples: ratios.length, updatedAt: at, label: 'measured/predicted ratio, runtime-reported measured value'}};
  assert(Object.keys(machines).length <= CAL_MAX_MACHINES, 'Calibration file would list too many machines');
  return {schema: CALIBRATION_SCHEMA, machines};
}

// Atomic: write a private temp file in the same directory, then rename over the target.
export async function saveCalibration(cal, opts = {}) {
  assert(cal && cal.schema === CALIBRATION_SCHEMA && cal.machines && typeof cal.machines === 'object', 'Calibration object required');
  const body = JSON.stringify(cal, null, 2) + '\n';
  assert(Buffer.byteLength(body) <= CAL_MAX_BYTES, 'Calibration file would be too large');
  const dest = calibrationPath(opts), dir = path.dirname(dest);
  await mkdir(dir, {recursive: true, mode: 0o700});
  const tmp = path.join(dir, `.calibration-${randomBytes(6).toString('hex')}.tmp`);
  let handle;
  try {
    handle = await open(tmp, 'wx', 0o600);
    await handle.writeFile(body);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(tmp, dest);
  } catch (e) {
    if (handle) await handle.close().catch(() => {});
    await rm(tmp, {force: true});
    throw e;
  }
  return dest;
}

export function applyCalibration(prediction, calibration, id = machineId()) {
  const entry = calibration?.machines?.[id];
  if (!entry || !(entry.samples > 0)) return {...prediction, calibration: {applied: false, note: 'No local calibration for this machine'}};
  const ratio = entry.medianRatio, n = entry.samples;
  const shrink = n >= 2 ? Math.max(0.4, 1 / Math.sqrt(n)) : 1;
  const likely = prediction.likely * ratio;
  const narrow = edge => likely + (edge * ratio - likely) * shrink;
  const out = {low: round(narrow(prediction.low), 2), likely: round(likely, 2), high: round(narrow(prediction.high), 2)};
  const label = `calibrated from ${n} local run${n === 1 ? '' : 's'}`;
  return {
    ...prediction, ...out, label: 'estimated',
    decodeTokensPerSecond: {...out, label: 'estimated'},
    calibration: {applied: true, label, medianRatio: ratio, samples: n, rangeShrinkFactor: round(shrink, 3), note: 'Range is shifted by the median measured/predicted ratio and narrowed as samples grow. Not a guarantee.'}
  };
}

export function predictedVsMeasured(prediction, measuredTokensPerSecond) {
  number(measuredTokensPerSecond, 'measuredTokensPerSecond', 1e-6, 1e7);
  const range = prediction?.decodeTokensPerSecond ?? prediction;
  assert(range && Number.isFinite(range.likely) && Number.isFinite(range.low) && Number.isFinite(range.high), 'Prediction with low, likely and high required');
  return {
    predictedLikely: range.likely, predictedLow: range.low, predictedHigh: range.high, measured: measuredTokensPerSecond,
    errorPercent: round((range.likely - measuredTokensPerSecond) / measuredTokensPerSecond * 100, 1),
    withinRange: measuredTokensPerSecond >= range.low && measuredTokensPerSecond <= range.high,
    label: 'predicted (estimated) vs measured (runtime-reported by the local runtime, not by this tool)'
  };
}

export function speedReport({prediction, inputs = {}, measured = null, calibration = null, bandwidth = null, compute = null, gpu = null, model = null} = {}) {
  assert(prediction && prediction.formula, 'prediction required');
  return seal({
    schema: SPEED_SCHEMA, prediction, inputs, model, bandwidth, compute, gpu, measuredComparison: measured, calibration,
    formulas: [prediction.formula, prediction.prefillFormula ?? 'prefill tokens/s = achievable GFLOP/s / (2 * params)'],
    limitations: [
      NO_REFERENCE_DATA,
      'Every figure is a range, never a point value. Efficiency factors are assumptions.',
      'The bandwidth figure is CPU / system RAM from a JavaScript copy test; it is not GPU bandwidth. GPU values come only from the vendor spec table when the profile has them.',
      'Compute is single-thread JavaScript: a floor, not hardware peak. Prefill estimates are therefore conservative for optimised runtimes.',
      'Measured tokens/s comes from the runtime report of an `infer` run (runtime-reported), not from this tool.',
      'Migration note: the old `benchmark` and `compare` commands still work unchanged. `benchmark` is a synthetic integer loop and not AI; use `speed` for a bandwidth and compute based estimate.'
    ]
  });
}
