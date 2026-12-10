// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Pure what-if calculator. Plain JavaScript only: no imports, no node: modules, no network, no clock.
// This file is copied unchanged into the GitHub Pages page, so keep it dependency-free and browser-safe.
// The memory formulas below are the SAME as fitModel() in hardware.mjs (a test proves equality).
// Nothing here knows a price. Every figure is an estimate and is labelled so.

export const RESERVE_GB = 0.5;
export const FACTORS = {best: 1.15, worst: 1.5};
export const DEFAULT_HEADROOM = 1.35;
export const QUANT_BITS = {q4_k_m: 4.85, q5_k_m: 5.69, q6_k: 6.56, q8_0: 8.5, f16: 16};
export const EFFICIENCY = {low: 0.55, likely: 0.70, high: 0.85};
export const RAM_STEPS_GB = [8, 16, 32, 64];
export const SPEED_FORMULA = 'decode tokens/s = bandwidth x efficiency (0.55 to 0.85) / bytes read per token';
const RAM_MAX = 16e12;

function num(v, name, min, max) {
  const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v);
  if (!(Number.isFinite(n) && n >= min && n <= max)) throw new Error(`${name} must be ${min}..${max}`);
  return n;
}
const ok = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// ---- the fit model (identical arithmetic to fitModel) ----
export function computeFit(model, hardware, {headroom = DEFAULT_HEADROOM} = {}) {
  if (!model || typeof model !== 'object') throw new Error('Model descriptor required');
  const p = num(model.parametersB, 'parametersB', 0.001, 1000);
  const bits = num(model.bitsPerWeight, 'bitsPerWeight', 1, 32);
  const context = num(model.contextTokens ?? 4096, 'contextTokens', 128, 262144);
  num(headroom, 'headroom', 1, 4);
  const ram = num(hardware?.profile?.ramBytes, 'ramBytes', 1, RAM_MAX);
  const free = num(hardware.profile.freeRamBytes, 'freeRamBytes', 0, ram);
  const weightsGB = p * 1e9 * bits / 8 / 1e9;
  const kvKnown = model.kvBytesPerToken != null;
  const kvGB = kvKnown ? num(model.kvBytesPerToken, 'kvBytesPerToken', 0, 1e9) * context / 1e9 : null;
  const overheadGB = num(model.extraOverheadGB ?? 1.0, 'extraOverheadGB', 0, 1024);
  const bestGB = weightsGB * FACTORS.best + overheadGB + (kvGB ?? 0);
  const likelyGB = weightsGB * headroom + overheadGB + (kvGB ?? 0);
  const worstGB = weightsGB * FACTORS.worst + overheadGB + (kvGB ?? 0);
  const availableGB = free / 1e9;
  const usableGB = Math.max(0, availableGB - RESERVE_GB);
  const fitCategory = !kvKnown ? 'unknown' : usableGB >= worstGB ? 'fits_comfortably' : usableGB >= likelyGB ? 'tight' : 'does_not_fit';
  const gpu = hardware.profile.gpu ?? {status: 'unknown'};
  let vram;
  if (!kvKnown) vram = {status: 'not_evaluated', reason: 'KV cache was not supplied, so VRAM fit stays unknown'};
  else if (gpu.status !== 'detected' || !gpu.freeVramBytes) vram = {status: 'not_evaluated', reason: gpu.status === 'detected' ? 'Free VRAM was not reported' : `GPU status is ${gpu.status ?? 'unknown'}`};
  else {
    const freeGB = gpu.freeVramBytes / 1e9;
    vram = {status: 'evaluated', vramGB: (gpu.vramBytes ?? gpu.freeVramBytes) / 1e9, freeVramGB: freeGB, category: freeGB >= worstGB ? 'fits_vram' : 'exceeds_single_gpu_vram', note: 'Single-GPU, fully offloaded estimate using free VRAM. Partial offload and multi-GPU are not modelled.'};
  }
  return {
    hardware: {os: hardware.profile.os, architecture: hardware.profile.architecture, freeRamGB: availableGB, usableRamGB: usableGB, gpuStatus: gpu.status ?? 'unknown'},
    estimate: {
      weightsGB, kvCacheGB: kvGB, overheadGB, multiplier: headroom, reserveGB: RESERVE_GB,
      rangeGB: {best: bestGB, likely: likelyGB, worst: worstGB}, estimatedRequiredGB: likelyGB,
      fitCategory, kind: 'heuristic_not_measured',
      vram, gpuOffloading: vram.status === 'evaluated' ? 'single_gpu_estimate_only' : 'not_evaluated', speed: 'unknown', modelQuality: 'unknown',
      assumptions: [
        'best = weights x 1.15 + overhead + KV; likely = weights x headroom + overhead + KV; worst = weights x 1.5 + overhead + KV',
        'A missing KV cache is unknown, never a fit',
        '0.5 GB is held back as an OS reserve. Swap is not added',
        'Headroom, reserve and overhead are assumptions, not measurements'
      ]
    }
  };
}

// When KV is unknown the fit is `unknown`. This weights-and-overhead-only indication is shown only when the
// caller asks for it (the Pages page) and is always labelled indicative; it is never a fit verdict.
export function indicativeCategory(estimate, usableRamGB) {
  const e = estimate.rangeGB, kv = estimate.kvCacheGB ?? 0;
  const worst = e.worst - kv, likely = e.likely - kv;
  return usableRamGB >= worst ? 'fits_comfortably' : usableRamGB >= likely ? 'tight' : 'does_not_fit';
}

// ---- applying a change ----
const CHANGE_KEYS = ['ramAddGB', 'ramTotalGB', 'vramGB', 'gpuBandwidthGBs', 'gpuId', 'quant', 'context'];
export function validateChange(change) {
  if (change == null) return {};
  if (typeof change !== 'object' || Array.isArray(change)) throw new Error('change must be an object');
  for (const k of Object.keys(change)) if (!CHANGE_KEYS.includes(k)) throw new Error(`Unknown change key: ${k}`);
  const c = {};
  if (change.ramAddGB != null) c.ramAddGB = num(change.ramAddGB, 'ramAddGB', 0, 16384);
  if (change.ramTotalGB != null) c.ramTotalGB = num(change.ramTotalGB, 'ramTotalGB', 1, 16384);
  if (c.ramAddGB != null && c.ramTotalGB != null) throw new Error('Give ramAddGB or ramTotalGB, not both');
  if (change.vramGB != null) c.vramGB = num(change.vramGB, 'vramGB', 0, 2048);
  if (change.gpuBandwidthGBs != null) c.gpuBandwidthGBs = num(change.gpuBandwidthGBs, 'gpuBandwidthGBs', 1, 20000);
  if (change.gpuId != null) {
    if (typeof change.gpuId !== 'string' || !/^[a-z0-9][a-z0-9-]{1,63}$/.test(change.gpuId)) throw new Error('gpuId is invalid');
    c.gpuId = change.gpuId;
  }
  if (change.quant != null) {
    if (typeof change.quant !== 'string' || !own(QUANT_BITS, change.quant)) throw new Error(`quant must be one of ${Object.keys(QUANT_BITS).join(', ')}`);
    c.quant = change.quant;
  }
  if (change.context != null) c.context = Math.round(num(change.context, 'context', 128, 262144));
  return c;
}

export const hasChange = change => Object.keys(validateChange(change)).length > 0;

// Returns a new hardware object; the input is never mutated. Added RAM is assumed fully free.
export function applyWhatIf(hardware, change) {
  const c = validateChange(change);
  const base = hardware?.profile;
  if (!base) throw new Error('hardware.profile required');
  const profile = {...base, gpu: base.gpu ? {...base.gpu} : undefined};
  if (c.ramAddGB != null) {
    profile.ramBytes = base.ramBytes + c.ramAddGB * 1e9;
    profile.freeRamBytes = base.freeRamBytes + c.ramAddGB * 1e9;
  } else if (c.ramTotalGB != null) {
    const delta = c.ramTotalGB * 1e9 - base.ramBytes;
    profile.ramBytes = c.ramTotalGB * 1e9;
    profile.freeRamBytes = Math.min(profile.ramBytes, Math.max(0, base.freeRamBytes + delta));
  }
  if (c.vramGB != null) {
    if (c.vramGB === 0) profile.gpu = {status: 'none', reason: 'what-if: no GPU'};
    else profile.gpu = {status: 'detected', hypothetical: true, vramBytes: c.vramGB * 1e9, freeVramBytes: c.vramGB * 1e9, ...(c.gpuBandwidthGBs ? {bandwidthGBs: c.gpuBandwidthGBs} : {})};
  } else if (c.gpuBandwidthGBs != null && profile.gpu) profile.gpu.bandwidthGBs = c.gpuBandwidthGBs;
  if (profile.gpu === undefined) delete profile.gpu;
  return {...hardware, profile};
}

export function applyModelChange(model, change) {
  const c = validateChange(change);
  const next = {...model};
  if (c.quant) {
    const bits = QUANT_BITS[c.quant];
    if (next.activeWeightBytes != null && model.bitsPerWeight > 0) next.activeWeightBytes = next.activeWeightBytes * bits / model.bitsPerWeight;
    next.bitsPerWeight = bits;
    next.quantisation = c.quant;
  }
  if (c.context) next.contextTokens = c.context;
  return next;
}

// ---- speed: only with a table/profile bandwidth. Same formula as the SPEED agent ----
export function bytesPerToken(model) {
  if (ok(model.activeWeightBytes, 1, 1e15)) return {value: model.activeWeightBytes, basis: 'activeWeightBytes'};
  return {value: model.parametersB * 1e9 * model.bitsPerWeight / 8, basis: 'parameters x bits per weight / 8'};
}

export function estimateSpeed(model, hardware, fit) {
  const gpu = hardware?.profile?.gpu;
  const bw = gpu?.bandwidthGBs;
  const unknown = reason => ({status: 'unknown', label: 'unknown', reason});
  if (fit.estimate.vram.status !== 'evaluated' || fit.estimate.vram.category !== 'fits_vram') return unknown('Speed is shown only when the model fits fully in GPU memory; partial offload and CPU speed are not modelled here');
  if (!ok(bw, 1, 20000)) return unknown('No memory bandwidth is known for this GPU (not in the table and not supplied)');
  const b = bytesPerToken(model);
  const rate = e => bw * 1e9 * e / b.value;
  return {
    status: 'estimated', label: 'estimated', basis: 'gpu memory bandwidth (vendor peak)',
    decodeTokensPerSecond: {low: rate(EFFICIENCY.low), likely: rate(EFFICIENCY.likely), high: rate(EFFICIENCY.high), label: 'estimated'},
    bandwidthGBs: bw, bytesPerToken: b.value, bytesPerTokenBasis: b.basis, efficiency: {...EFFICIENCY}, formula: SPEED_FORMULA,
    note: 'Usable bandwidth is an assumed 0.55 to 0.85 of the vendor peak. Context length, runtime and offload split change real speed.'
  };
}

const snapshot = (model, hardware, opts) => {
  const fit = (opts.fit ?? computeFit)(model, hardware, opts);
  return {model: {...model}, fit, speed: estimateSpeed(model, hardware, fit)};
};

// Same model formulas, two hardware states. `modelAfter` defaults to the same model.
export function compareFit(model, hwBefore, hwAfter, modelAfter = model, opts = {}) {
  const before = snapshot(model, hwBefore, opts), after = snapshot(modelAfter, hwAfter, opts);
  const be = before.fit.estimate, ae = after.fit.estimate;
  return {
    before, after,
    delta: {
      fitCategory: {before: be.fitCategory, after: ae.fitCategory, changed: be.fitCategory !== ae.fitCategory},
      usableRamGB: after.fit.hardware.usableRamGB - before.fit.hardware.usableRamGB,
      likelyRequiredGB: ae.rangeGB.likely - be.rangeGB.likely,
      vramCategory: {before: be.vram.category ?? be.vram.status, after: ae.vram.category ?? ae.vram.status}
    }
  };
}

// whatIf with no change returns after === before (same numbers, same category).
export function whatIf(model, hardware, change, opts = {}) {
  const c = validateChange(change);
  return {change: c, ...compareFit(model, hardware, applyWhatIf(hardware, c), applyModelChange(model, c), opts)};
}

// ---- cheapest change ----
// Ordering is unit-free: tier 0 (quant, context: free to try, quality may change), tier 1 (RAM steps),
// tier 2 (a GPU from the table). Inside a tier the smallest step wins. No prices exist in this module.
export function cheapestChange(model, hardware, {gpus = [], ramSteps = RAM_STEPS_GB, indicative = false, fit = computeFit, headroom} = {}) {
  const run = (m, h) => fit(m, h, headroom === undefined ? {} : {headroom});
  const baseFit = run(model, hardware);
  const goalOf = f => {
    const e = f.estimate;
    if (e.fitCategory !== 'unknown') return e.fitCategory;
    return indicative ? indicativeCategory(e, f.hardware.usableRamGB) : 'unknown';
  };
  const base = goalOf(baseFit);
  const label = baseFit.estimate.fitCategory === 'unknown' && indicative ? 'indicative_weights_only' : 'estimated';
  if (base === 'unknown') return {status: 'not_evaluated', reason: 'KV cache size is unknown, so no fit can be claimed and no change is recommended', options: [], cheapest: null};
  if (base === 'fits_comfortably') return {status: 'already_fits', label, baseline: base, options: [], cheapest: null};
  const options = [];
  const test = (tier, order, change, extra = {}) => {
    const c = validateChange(change);
    const f = run(applyModelChange(model, c), applyWhatIf(hardware, c));
    const cat = goalOf(f);
    const gpuFits = f.estimate.vram.category === 'fits_vram';
    const reaches = cat === 'fits_comfortably' ? 'fits_comfortably' : (c.vramGB && gpuFits ? 'fits_vram' : null);
    if (reaches) options.push({tier, order, change: c, reaches, afterCategory: cat, ...extra});
  };
  const bits = model.bitsPerWeight;
  Object.entries(QUANT_BITS).filter(([, b]) => b < bits).sort((a, b) => b[1] - a[1]).forEach(([q, b], i) => test(0, i, {quant: q}, {kind: 'quant', bitsPerWeight: b, note: 'Smaller quantisation changes output quality by an unknown amount'}));
  const kvKnown = model.kvBytesPerToken != null, ctx = model.contextTokens ?? 4096;
  if (kvKnown) for (let c = Math.floor(ctx / 2), i = 0; c >= 2048; c = Math.floor(c / 2), i++) test(0, 100 + i, {context: c}, {kind: 'context', note: 'A shorter context holds less of a conversation'});
  ramSteps.filter(s => ok(s, 1, 4096)).sort((a, b) => a - b).forEach((s, i) => test(1, i, {ramAddGB: s}, {kind: 'ram', note: 'Assumes the added RAM is free and usable'}));
  [...gpus].filter(g => g && ok(g.vramGB, 1, 1024) && ok(g.bandwidthGBs, 1, 20000)).sort((a, b) => a.vramGB - b.vramGB || a.bandwidthGBs - b.bandwidthGBs || String(a.id).localeCompare(String(b.id)))
    .forEach((g, i) => test(2, i, {vramGB: g.vramGB, gpuBandwidthGBs: g.bandwidthGBs, gpuId: g.id}, {kind: 'gpu', gpu: g.name ?? g.id, note: 'Single GPU, model fully offloaded, assumes all VRAM is free'}));
  options.sort((a, b) => a.tier - b.tier || a.order - b.order);
  return {status: options.length ? 'found' : 'none_found', label, baseline: base, options, cheapest: options[0] ?? null, ordering: 'tier 0: quantisation and context (free); tier 1: RAM steps; tier 2: a GPU. Smallest step first. Unit-free; no prices are used.'};
}

// ---- shareable link codec: URL hash fragment, base64url JSON of a strict whitelist ----
const SHARE_KEYS = {ram: [0, 16384], vram: [0, 2048], context: [128, 262144], modelParams: [0.001, 1000], modelBits: [1, 32]};
export const SHARE_MAX_LENGTH = 400;

export function encodeShare(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('state must be an object');
  const out = {};
  for (const k of Object.keys(state)) {
    if (k === 'quant') { if (typeof state.quant !== 'string' || !own(QUANT_BITS, state.quant)) throw new Error('quant is invalid'); out.quant = state.quant; }
    else if (own(SHARE_KEYS, k)) { const [a, b] = SHARE_KEYS[k]; out[k] = num(state[k], k, a, b); }
    else throw new Error(`Unknown share field: ${k}`);
  }
  const json = JSON.stringify(out);
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decodeShare(str) {
  let s = typeof str === 'string' ? str.replace(/^#/, '') : '';
  if (!s || s.length > SHARE_MAX_LENGTH || !/^[A-Za-z0-9_-]+$/.test(s)) throw new Error('Share string is invalid');
  let parsed;
  try {
    const bin = atob(s.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - s.length % 4) % 4));
    parsed = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
  } catch { throw new Error('Share string is invalid'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Share string is invalid');
  const clean = {};
  for (const k of Object.keys(parsed)) {
    if (k === 'quant') { if (typeof parsed.quant !== 'string' || !own(QUANT_BITS, parsed.quant)) throw new Error('Share string is invalid'); clean.quant = parsed.quant; }
    else if (own(SHARE_KEYS, k)) { const [a, b] = SHARE_KEYS[k]; if (!ok(parsed[k], a, b)) throw new Error('Share string is invalid'); clean[k] = parsed[k]; }
    else throw new Error('Share string is invalid');
  }
  return clean;
}
