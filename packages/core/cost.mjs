// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {assert, number, seal, cleanText, verifySeal, median} from './util.mjs';

// Cost and energy for local inference. Every figure carries a label.
// measured | estimated | user-supplied | unknown. There are NO built-in prices, grid factors or hardware costs.

export const COST_SCHEMA = 'localsutra.cost.v1';
export const LABELS = Object.freeze(['measured', 'estimated', 'user-supplied', 'unknown']);

// ---------- power ----------

const defaultExec = (cmd, args) => execFileSync(cmd, args, {timeout: 4000, encoding: 'utf8', windowsHide: true, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'ignore']});
const defaultRead = file => fs.readFileSync(file, 'utf8').slice(0, 256);
const defaultList = dir => fs.readdirSync(dir);
const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const defaultNow = () => Number(process.hrtime.bigint()) / 1e6;
const MAX_WATTS = 5000;

// Parses `nvidia-smi --query-gpu=power.draw --format=csv,noheader,nounits`. Total, never throws.
// "[N/A]" and every other unexpected line make the whole result unknown, never a guess.
export function parseNvidiaPower(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 4096) return {status: 'unknown', reason: 'nvidia-smi produced no usable output'};
  const lines = text.trim().split(/\r?\n/);
  if (lines.length > 16) return {status: 'unknown', reason: 'nvidia-smi listed more devices than the 16 this tool reads'};
  const draws = [];
  for (const line of lines) {
    const s = line.trim();
    if (!/^\d{1,5}(\.\d{1,3})?$/.test(s)) return {status: 'unknown', reason: 'nvidia-smi power.draw was not a number (for example [N/A])'};
    const w = Number(s);
    if (!(w >= 0 && w <= 2000)) return {status: 'unknown', reason: 'nvidia-smi power.draw was outside 0..2000 W'};
    draws.push(w);
  }
  return {status: 'measured', watts: draws.reduce((a, b) => a + b, 0), devices: draws.length};
}

const NUM_UJ = /^\d{1,20}$/;
const readUj = (readFile, file) => {
  const text = String(readFile(file)).trim();
  if (!NUM_UJ.test(text)) throw Object.assign(new Error('not a counter'), {code: 'EBADCOUNTER'});
  return BigInt(text);
};

// Linux RAPL: two reads of energy_uj one window apart, counter wrap handled with max_energy_range_uj.
export async function readRapl({readFile = defaultRead, listDir = defaultList, sleep = defaultSleep, now = defaultNow, windowMs = 1000, base = '/sys/class/powercap'} = {}) {
  let names;
  try { names = listDir(base); } catch (e) { return {status: 'unknown', reason: `powercap interface not available (${cleanText(e?.code ?? 'error', 20)})`}; }
  const domains = (Array.isArray(names) ? names : []).filter(n => /^intel-rapl:\d{1,3}$/.test(n)).sort().slice(0, 8);
  if (!domains.length) return {status: 'unknown', reason: 'no intel-rapl package domain found'};
  const first = [];
  for (const d of domains) {
    const dir = `${base}/${d}`;
    try {
      const before = readUj(readFile, `${dir}/energy_uj`);
      let max = null;
      try { max = readUj(readFile, `${dir}/max_energy_range_uj`); } catch { max = null; }
      first.push({d, dir, before, max});
    } catch (e) {
      if (e?.code === 'EACCES' || e?.code === 'EPERM') return {status: 'unknown', reason: 'RAPL energy_uj is not readable without elevated rights (EACCES)', code: 'permission_denied'};
      return {status: 'unknown', reason: `RAPL counter ${d} could not be read`};
    }
  }
  const t0 = now();
  await sleep(windowMs);
  let totalUj = 0n;
  for (const x of first) {
    let after;
    try { after = readUj(readFile, `${x.dir}/energy_uj`); }
    catch (e) { return {status: 'unknown', reason: e?.code === 'EACCES' || e?.code === 'EPERM' ? 'RAPL energy_uj is not readable (EACCES)' : `RAPL counter ${x.d} could not be re-read`}; }
    if (after >= x.before) totalUj += after - x.before;
    else if (x.max !== null && x.max >= x.before) totalUj += x.max - x.before + after;
    else return {status: 'unknown', reason: 'RAPL counter wrapped and max_energy_range_uj is unavailable'};
  }
  const elapsedMs = now() - t0;
  if (!(elapsedMs >= 100 && elapsedMs <= 60000)) return {status: 'unknown', reason: 'RAPL sampling window was outside 0.1..60 s'};
  const watts = Number(totalUj) / 1e6 / (elapsedMs / 1000);
  if (!(watts >= 0 && watts <= MAX_WATTS)) return {status: 'unknown', reason: 'RAPL result was outside 0..5000 W'};
  return {status: 'measured', watts, domains: domains.length, windowMs: Math.round(elapsedMs)};
}

// Best-effort, bounded power measurement. Never runs powermetrics (needs root). Never throws.
export async function measurePower({exec = defaultExec, platform = process.platform, readFile, listDir, sleep, now, windowMs = 1000} = {}) {
  const components = [], attempts = [];
  let needsRoot = false;
  if (platform === 'darwin') {
    needsRoot = true;
    attempts.push({source: 'powermetrics', status: 'needs_root_not_run', reason: 'powermetrics needs root and was not run. Pass --watts N instead.'});
  } else {
    let smi;
    try { smi = parseNvidiaPower(exec('nvidia-smi', ['--query-gpu=power.draw', '--format=csv,noheader,nounits'])); }
    catch { smi = {status: 'unknown', reason: 'nvidia-smi is not available'}; }
    attempts.push({source: 'nvidia-smi power.draw', status: smi.status, reason: smi.reason ?? null});
    if (smi.status === 'measured') components.push({kind: 'gpu-board', watts: smi.watts, source: 'nvidia-smi power.draw', devices: smi.devices, label: 'measured'});
    if (platform === 'linux') {
      const rapl = await readRapl({readFile, listDir, sleep, now, windowMs}).catch(() => ({status: 'unknown', reason: 'RAPL read failed'}));
      attempts.push({source: 'linux RAPL energy_uj', status: rapl.status, reason: rapl.reason ?? null});
      if (rapl.status === 'measured') components.push({kind: 'cpu-package', watts: rapl.watts, source: 'linux RAPL energy_uj', windowMs: rapl.windowMs, label: 'measured'});
    } else attempts.push({source: 'cpu power', status: 'unknown', reason: `No CPU power probe is implemented for ${cleanText(platform, 20)}`});
  }
  const limitations = [
    'Power is read at the moment of the call. Measure while the model is generating, or the figure is idle power.',
    'GPU board power and CPU package power exclude the rest of the system (memory, display, fans, PSU losses). The wall draw is higher.'
  ];
  if (components.length) return {status: 'measured', label: 'measured', watts: components.reduce((a, c) => a + c.watts, 0), components, attempts, limitations};
  return {status: needsRoot ? 'needs_root_not_run' : 'unknown', label: 'unknown', watts: null, components, attempts, limitations};
}

// Generic TDP-class ranges. Not a measurement and not a vendor claim for any named product.
export const POWER_CLASSES = Object.freeze({
  'cpu-laptop': {low: 15, likely: 30, high: 55, description: 'Thin-and-light or mainstream laptop CPU under sustained load'},
  'cpu-desktop': {low: 45, likely: 95, high: 170, description: 'Desktop CPU under sustained load'},
  'apple-silicon': {low: 15, likely: 35, high: 70, description: 'Apple Silicon laptop or mini under sustained load'},
  'gpu-entry': {low: 60, likely: 120, high: 200, description: 'Entry GPU (about 8 GB class) plus host CPU'},
  'gpu-midrange': {low: 150, likely: 250, high: 380, description: 'Mid-range GPU (about 12-16 GB class) plus host CPU'},
  'gpu-highend': {low: 280, likely: 420, high: 650, description: 'High-end GPU (24 GB class or more) plus host CPU'}
});

export function estimatePower({deviceClass} = {}) {
  const row = typeof deviceClass === 'string' && Object.hasOwn(POWER_CLASSES, deviceClass) ? POWER_CLASSES[deviceClass] : null;
  if (!row) return {status: 'unknown', label: 'unknown', watts: null, reason: 'Device class is not in the TDP-class table. Pass --watts.', classes: Object.keys(POWER_CLASSES)};
  return {
    status: 'estimated', label: 'estimated', deviceClass, watts: row.likely, range: {low: row.low, high: row.high},
    source: 'generic TDP-class table in core/cost.mjs', description: row.description,
    note: 'Wide range on purpose. A TDP class is a ceiling-style figure for the whole class, not this machine. Measure it or pass --watts.'
  };
}

// Picks a table class from a hardware profile. Unknown stays unknown (no guess from the CPU name).
export function deviceClassFromProfile(report) {
  const p = report?.profile;
  if (!p || typeof p !== 'object') return null;
  const gpu = p.gpu;
  const devices = Array.isArray(gpu?.devices) ? gpu.devices : [];
  const vram = Math.max(0, Number(gpu?.vramBytes) || 0, ...devices.map(d => Number(d?.vramBytes) || 0));
  if (gpu?.status === 'detected' && vram > 0) return vram >= 20e9 ? 'gpu-highend' : vram >= 11e9 ? 'gpu-midrange' : 'gpu-entry';
  if (p.os === 'darwin' && p.architecture === 'arm64') return 'apple-silicon';
  return null;
}

// ---------- cost report ----------

const unknown = reason => ({value: 'unknown', label: 'unknown', reason});

// A numeric input is either a bare number (user-supplied) or {value, label, source?, range?:{low, high}}.
function field(raw, name, min, max, defaultLabel = 'user-supplied') {
  if (raw === undefined || raw === null) return null;
  const obj = typeof raw === 'object' && !Array.isArray(raw) ? raw : {value: raw};
  const value = number(obj.value, name, min, max);
  const label = obj.label ?? defaultLabel;
  assert(['measured', 'estimated', 'user-supplied'].includes(label), `${name} label must be measured, estimated or user-supplied`);
  const out = {value, label};
  if (obj.source !== undefined) out.source = cleanText(obj.source, 160);
  if (obj.range && typeof obj.range === 'object') {
    const low = number(obj.range.low, `${name}.range.low`, min, max), high = number(obj.range.high, `${name}.range.high`, min, max);
    assert(low <= value && value <= high, `${name} range must contain the value`);
    out.range = {low, high};
  }
  return out;
}

const weakest = labels => (labels.includes('estimated') ? 'estimated' : labels.includes('user-supplied') ? 'user-supplied' : 'measured');
const finite = x => Number.isFinite(x);
function out(value, labels, unit, extra = {}) {
  if (!finite(value)) return unknown('not computable');
  return {value, label: weakest(labels), unit, ...extra};
}
function checkCurrency(c) {
  if (c === undefined || c === null) return 'unspecified';
  const s = String(c).trim();
  assert(/^([A-Za-z]{3}|[$€£¥₹])$/.test(s), 'currency must be a 3-letter code or one symbol');
  return s.toUpperCase();
}

export function costReport(args = {}) {
  assert(args && typeof args === 'object', 'costReport needs an options object');
  const tps = field(args.tokensPerSecond, 'tokensPerSecond', 1e-6, 1e7);
  const watts = field(args.watts, 'watts', 0.1, MAX_WATTS, 'user-supplied');
  assert(tps, 'tokensPerSecond is required (from an infer or speed report, or --tps)');
  const price = field(args.electricityPerKWh, 'electricityPerKWh', 0, 1e6);
  const apiIn = field(args.apiPricePerMTokIn, 'apiPricePerMTokIn', 0, 1e9);
  const apiOut = field(args.apiPricePerMTokOut, 'apiPricePerMTokOut', 0, 1e9);
  const grid = field(args.gridGCO2PerKWh, 'gridGCO2PerKWh', 0, 5000);
  const hours = field(args.hoursPerDay, 'hoursPerDay', 0.01, 24);
  const hardware = field(args.hardwareCost, 'hardwareCost', 0, 1e9);
  const currency = checkCurrency(args.currency);

  const inputs = {tokensPerSecond: {...tps, unit: 'tokens/s'}};
  inputs.watts = watts ? {...watts, unit: 'W'} : unknown('No power figure. Use --watts, --measure-power or a device class.');
  inputs.electricityPerKWh = price ? {...price, unit: `${currency}/kWh`} : unknown('Not supplied. No built-in prices.');
  inputs.apiPricePerMTokIn = apiIn ? {...apiIn, unit: `${currency}/1M tokens`} : unknown('Not supplied. No built-in prices.');
  inputs.apiPricePerMTokOut = apiOut ? {...apiOut, unit: `${currency}/1M tokens`} : unknown('Not supplied. No built-in prices.');
  inputs.gridGCO2PerKWh = grid ? {...grid, unit: 'g CO2e/kWh'} : unknown('Not supplied. No built-in grid factors.');
  inputs.hoursPerDay = hours ? {...hours, unit: 'h/day'} : unknown('Not supplied.');
  inputs.hardwareCost = hardware ? {...hardware, unit: currency} : unknown('Not supplied.');
  inputs.currency = {value: currency, label: currency === 'unspecified' ? 'unknown' : 'user-supplied'};

  const r = {};
  // kWh per million tokens = W * (1e6 / tps) s / 3.6e6 = W / (3.6 * tps)
  const energy = watts ? watts.value / (3.6 * tps.value) : NaN;
  const eLabels = watts ? [watts.label, tps.label] : [];
  let energyRange;
  if (watts && (watts.range || tps.range)) {
    const wl = watts.range?.low ?? watts.value, wh = watts.range?.high ?? watts.value;
    const tl = tps.range?.low ?? tps.value, th = tps.range?.high ?? tps.value;
    energyRange = {low: wl / (3.6 * th), high: wh / (3.6 * tl)};
  }
  r.energyPerMTokKWh = watts ? out(energy, eLabels, 'kWh per 1M tokens', energyRange ? {range: energyRange} : {}) : unknown('needs watts');
  if (r.energyPerMTokKWh.value !== 'unknown' && price) {
    const lc = energy * price.value;
    r.localCostPerMTok = out(lc, [...eLabels, price.label], `${currency} per 1M tokens (electricity only)`, energyRange ? {range: {low: energyRange.low * price.value, high: energyRange.high * price.value}} : {});
  } else r.localCostPerMTok = unknown('needs watts and electricityPerKWh');
  r.cloudCostPerMTokOut = apiOut ? out(apiOut.value, [apiOut.label], `${currency} per 1M generated tokens`) : unknown('needs apiPricePerMTokOut');
  r.cloudCostPerMTokIn = apiIn ? out(apiIn.value, [apiIn.label], `${currency} per 1M prompt tokens (shown, not used in the comparison)`) : unknown('needs apiPricePerMTokIn');
  if (r.localCostPerMTok.value !== 'unknown' && apiOut) {
    r.savingsPerMTok = out(apiOut.value - r.localCostPerMTok.value, [r.localCostPerMTok.label, apiOut.label], `${currency} per 1M generated tokens (cloud minus local electricity)`);
  } else r.savingsPerMTok = unknown('needs local cost and apiPricePerMTokOut');
  if (hardware && r.savingsPerMTok.value !== 'unknown') {
    const s = r.savingsPerMTok.value;
    if (s > 0) {
      const tokens = hardware.value / (s / 1e6);
      const hoursTotal = tokens / (tps.value * 3600);
      const labels = [r.savingsPerMTok.label, hardware.label, tps.label];
      r.breakEvenTokens = out(tokens, labels, 'generated tokens');
      r.breakEvenHours = out(hoursTotal, labels, 'hours of continuous generation');
      r.breakEvenDays = hours ? out(hoursTotal / hours.value, [...labels, hours.label], 'days at the stated hours per day') : unknown('needs hoursPerDay');
    } else {
      const never = {value: 'never_at_these_prices', label: weakest([r.savingsPerMTok.label, hardware.label]), reason: 'Local electricity cost is not below the cloud price'};
      r.breakEvenTokens = r.breakEvenHours = r.breakEvenDays = never;
    }
  } else {
    const why = unknown(hardware ? 'needs a savings figure' : 'needs hardwareCost');
    r.breakEvenTokens = r.breakEvenHours = r.breakEvenDays = why;
  }
  r.carbonGPerMTok = watts && grid ? out(energy * grid.value, [...eLabels, grid.label], 'g CO2e per 1M tokens', energyRange ? {range: {low: energyRange.low * grid.value, high: energyRange.high * grid.value}} : {}) : unknown('needs watts and gridGCO2PerKWh');
  if (hours) {
    const tokensPerDay = tps.value * 3600 * hours.value;
    r.tokensPerDay = out(tokensPerDay, [tps.label, hours.label], 'tokens per day');
    r.localCostPerDay = r.localCostPerMTok.value !== 'unknown' ? out(r.localCostPerMTok.value * tokensPerDay / 1e6, [r.localCostPerMTok.label, hours.label], `${currency} per day`) : unknown('needs local cost');
    r.cloudCostPerDay = apiOut ? out(apiOut.value * tokensPerDay / 1e6, [apiOut.label, tps.label, hours.label], `${currency} per day`) : unknown('needs apiPricePerMTokOut');
  } else r.tokensPerDay = r.localCostPerDay = r.cloudCostPerDay = unknown('needs hoursPerDay');
  const limitations = [
    'No prices, grid factors or hardware costs are built in. Every money and carbon figure uses what the user supplied, in one currency.',
    'Local cost is electricity only. Hardware appears only in the break-even figure, and only when supplied.',
    'The comparison uses generated (output) tokens against the cloud output price. Prompt processing is not part of the local figure.',
    'Energy per token assumes the power figure applies for the whole generation at the stated speed. Real draw varies with load, context length and thermal state.',
    'A derived figure takes the weakest label of its inputs: estimated, then user-supplied, then measured.',
    'Cloud models and local models differ in quality. Cost per token says nothing about whether the outputs are equivalent.'
  ];
  if (args.notes && Array.isArray(args.notes)) limitations.push(...args.notes.slice(0, 10).map(n => cleanText(n, 240)));
  return seal({schema: COST_SCHEMA, inputs, results: r, power: args.power ?? null, sources: args.sources ?? null, limitations});
}

// Extracts tokens/s from a sealed infer or speed report. Refuses anything else.
export function tokensPerSecondFromReport(report) {
  assert(report && typeof report === 'object', 'Report must be an object');
  assert(verifySeal(report), 'The report seal does not match. Refusing to use it.');
  if (report.schema === 'localsutra.inference.v1' && Array.isArray(report.samples)) {
    const rate = s => (s && Number.isFinite(s.reportedTokensPerSecond) && s.reportedTokensPerSecond > 0 ? s.reportedTokensPerSecond : null);
    const warm = report.samples.filter(s => s?.phase === 'warm').map(rate).filter(v => v !== null);
    const all = report.samples.map(rate).filter(v => v !== null);
    const use = warm.length ? warm : all;
    assert(use.length, 'The inference report has no runtime-reported tokens per second');
    return {value: median(use), label: 'measured', source: `infer report, ${warm.length ? 'median of warm samples' : 'median of all samples'} (${use.length}), counters reported by the local runtime`};
  }
  if (report.schema === 'localsutra.speed.v1') {
    const m = report.measuredComparison?.measured;
    if (Number.isFinite(m) && m > 0) return {value: m, label: 'measured', source: 'speed report, runtime-reported tokens per second from an infer run'};
    const d = report.prediction?.decodeTokensPerSecond;
    if (d && Number.isFinite(d.likely) && d.likely > 0 && Number.isFinite(d.low) && Number.isFinite(d.high) && d.low <= d.likely && d.likely <= d.high) {
      return {value: d.likely, label: 'estimated', range: {low: d.low, high: d.high}, source: 'speed report, predicted decode speed (estimated, not measured)'};
    }
    throw new Error('The speed report has neither a measured nor a usable predicted decode speed');
  }
  throw new Error('Report must be localsutra.inference.v1 or localsutra.speed.v1');
}
