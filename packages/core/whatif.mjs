// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Node wrapper around the pure calculator in whatif-calc.mjs. Fit numbers come from fitModel itself,
// so "what-if with no change" equals `fit` exactly. Reports are sealed localsutra.whatif.v1.
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fitModel} from './hardware.mjs';
import {assert, seal, verifySeal, loadJSON, cleanText, hash, canonical} from './util.mjs';
import {QUANT_BITS, applyWhatIf, applyModelChange, compareFit, cheapestChange, validateChange, hasChange, RAM_STEPS_GB} from './whatif-calc.mjs';

export * from './whatif-calc.mjs';

export const GPU_TABLE_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../fixtures/intel/gpu-table.json');
export class WhatIfInputError extends Error { constructor(message) { super(message); this.name = 'WhatIfInputError'; } }
const fail = m => { throw new WhatIfInputError(m); };

// Sizes: "16", "16GB", "+16GB" (add), "512MB", "1.5TB". Returns GB and whether it was an addition.
export function parseSize(text, {allowAdd = true} = {}) {
  const m = typeof text === 'string' && text.length <= 24 ? text.trim().match(/^(\+)?(\d{1,6}(?:\.\d{1,3})?)\s*(tb|tib|gb|gib|g|mb|mib)?$/i) : null;
  if (!m) fail(`Invalid size: ${cleanText(text, 24)}. Use 16, 16GB or +16GB`);
  if (m[1] && !allowAdd) fail('A leading + is not allowed here');
  const unit = (m[3] ?? 'gb').toLowerCase();
  const gb = Number(m[2]) * (unit.startsWith('t') ? 1000 : unit.startsWith('m') ? 0.001 : 1);
  if (!(gb > 0 && gb <= 16384)) fail('Size must be above 0 and at most 16384 GB');
  return {gb, add: Boolean(m[1])};
}

// Context: "32k" (x1024), "32768". Bounds follow fitModel (128..262144).
export function parseContext(text) {
  const m = typeof text === 'string' && text.length <= 12 ? text.trim().match(/^(\d{1,7})\s*(k)?$/i) : null;
  if (!m) fail(`Invalid context: ${cleanText(text, 12)}. Use 32k or 32768`);
  const n = Number(m[1]) * (m[2] ? 1024 : 1);
  if (!(n >= 128 && n <= 262144)) fail('Context must be 128..262144 tokens');
  return n;
}

// args: an options object {ram, vram, quant, context, gpu} or an array of "key=value" tokens.
export function parseWhatIf(args) {
  let a = args;
  if (Array.isArray(a)) {
    a = {};
    if (args.length > 16) fail('Too many what-if tokens');
    for (const tok of args) {
      const i = typeof tok === 'string' ? tok.indexOf('=') : -1;
      if (i < 1) fail(`Expected key=value, got: ${cleanText(tok, 40)}`);
      const k = tok.slice(0, i);
      if (!['ram', 'vram', 'quant', 'context', 'gpu'].includes(k)) fail(`Unknown what-if key: ${cleanText(k, 20)}`);
      if (Object.hasOwn(a, k)) fail(`Duplicate what-if key: ${k}`);
      a[k] = tok.slice(i + 1);
    }
  }
  if (!a || typeof a !== 'object') fail('what-if arguments required');
  const c = {};
  if (a.ram != null && a.ram !== true) { const s = parseSize(String(a.ram)); c[s.add ? 'ramAddGB' : 'ramTotalGB'] = s.gb; }
  if (a.vram != null && a.vram !== true) c.vramGB = parseSize(String(a.vram), {allowAdd: false}).gb;
  if (a.quant != null && a.quant !== true) {
    const q = String(a.quant).trim().toLowerCase();
    if (!Object.hasOwn(QUANT_BITS, q)) fail(`quant must be one of ${Object.keys(QUANT_BITS).join(', ')}`);
    c.quant = q;
  }
  if (a.context != null && a.context !== true) c.context = parseContext(String(a.context));
  if (a.gpu != null && a.gpu !== true) {
    const g = String(a.gpu).trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(g)) fail('Invalid GPU id');
    c.gpuId = g;
  }
  return c;
}

export async function loadGpuTable(file = GPU_TABLE_FILE, {trustUnsealed = false} = {}) {
  const t = await loadJSON(file, 500000);
  assert(t?.schema === 'localsutra.intel-gpus.v1' && Array.isArray(t.entries), 'GPU table schema must be localsutra.intel-gpus.v1');
  const sealed = verifySeal(t);
  if (!sealed && !trustUnsealed) throw new Error('Edited or unsealed GPU table refused. Run scripts/intel-gpu-table.mjs or pass --trust-unsealed');
  return {table: t, trust: sealed ? 'sealed' : 'unverified', sha256: t.evidence?.sha256 ?? null};
}

// Turns --gpu ID into vram and bandwidth. Unified-memory chips are refused: they replace the whole machine.
export function resolveGpu(change, table) {
  const c = {...change};
  if (!c.gpuId) return c;
  const g = table?.entries?.find(e => e.id === c.gpuId);
  if (!g) fail(`GPU id not in the table: ${cleanText(c.gpuId, 64)}`);
  if (g.unifiedMemoryGB) fail(`${g.name} uses unified memory (${g.unifiedMemoryGB.join('/')} GB options). It is the whole machine, not an add-in GPU: use --ram to set total memory instead`);
  if (c.vramGB != null && c.vramGB !== g.vramGB) fail(`--vram ${c.vramGB} GB conflicts with ${g.name} (${g.vramGB} GB)`);
  c.vramGB = g.vramGB;
  c.gpuBandwidthGBs = g.bandwidthGBs;
  return c;
}

export const discreteGpus = table => (table?.entries ?? []).filter(e => e.vramGB != null).map(e => ({id: e.id, name: e.name, vramGB: e.vramGB, bandwidthGBs: e.bandwidthGBs}));

const authoritativeFit = (model, hardware, opts = {}) => {
  const r = fitModel(model, hardware, {headroom: opts.headroom ?? 1.35});
  return {hardware: r.hardware, estimate: r.estimate, report: r};
};

const view = s => ({
  fitCategory: s.fit.estimate.fitCategory, usableRamGB: s.fit.hardware.usableRamGB, rangeGB: s.fit.estimate.rangeGB,
  weightsGB: s.fit.estimate.weightsGB, kvCacheGB: s.fit.estimate.kvCacheGB, vram: s.fit.estimate.vram,
  bitsPerWeight: s.model.bitsPerWeight, contextTokens: s.model.contextTokens ?? 4096, speed: s.speed, label: 'estimated'
});

export function whatIfModel(model, hardware, change, {gpus = [], headroom} = {}) {
  const c = validateChange(change);
  const opts = {fit: authoritativeFit, ...(headroom === undefined ? {} : {headroom})};
  const cmp = compareFit(model, hardware, applyWhatIf(hardware, c), applyModelChange(model, c), opts);
  const cheapest = cheapestChange(model, hardware, {gpus, fit: authoritativeFit, headroom});
  return {
    id: cleanText(model.id || 'unspecified'),
    before: view(cmp.before), after: view(cmp.after), delta: cmp.delta,
    fitSha256: {before: cmp.before.fit.report.evidence.sha256, after: cmp.after.fit.report.evidence.sha256},
    cheapest: {status: cheapest.status, reason: cheapest.reason, baseline: cheapest.baseline, option: cheapest.cheapest, alternatives: cheapest.options.slice(0, 6), ordering: cheapest.ordering}
  };
}

export function buildWhatIfReport({models, hardware, change, gpuTable = null, meta = {}}) {
  assert(Array.isArray(models) && models.length >= 1 && models.length <= 200, 'Bounded model catalog (1..200 entries) required');
  const ids = models.map(m => m?.id).filter(Boolean);
  assert(new Set(ids).size === ids.length, 'Model ids in a catalog must be unique');
  const c = resolveGpu(validateChange(change), gpuTable);
  const gpus = discreteGpus(gpuTable);
  const results = models.map(m => JSON.parse(JSON.stringify(whatIfModel(m, hardware, c, {gpus}))));
  const count = (side, name) => results.filter(r => r[side].fitCategory === name).length;
  const {evidence: _e, ...bare} = hardware;
  return seal({
    schema: 'localsutra.whatif.v1',
    inputs: {
      profileSource: meta.profileSource ?? 'supplied profile', profileSha256: meta.profileSha256 ?? hash(canonical(bare)), trust: meta.trust ?? 'unspecified',
      change: c, changeApplied: hasChange(c), gpuTable: gpuTable ? {sha256: meta.gpuTableSha256 ?? null, trust: meta.gpuTableTrust ?? 'unspecified', entries: gpuTable.entries.length} : null,
      catalog: {models: models.length}
    },
    summary: {
      total: results.length,
      before: {fitsComfortably: count('before', 'fits_comfortably'), tight: count('before', 'tight'), doesNotFit: count('before', 'does_not_fit'), unknown: count('before', 'unknown')},
      after: {fitsComfortably: count('after', 'fits_comfortably'), tight: count('after', 'tight'), doesNotFit: count('after', 'does_not_fit'), unknown: count('after', 'unknown')}
    },
    results,
    limitations: [
      'Every figure is a heuristic estimate computed with the same formulas as fit; none is measured',
      'A model with no KV cache size stays unknown before and after; what-if never turns unknown into a fit',
      'Added RAM and a hypothetical GPU are assumed fully free and usable. Real systems reserve more',
      'Speed is shown only when the model fits fully in GPU memory and a vendor-table bandwidth is known; it is a range from usable bandwidth / bytes per token, not a measurement',
      'Smaller quantisation and shorter context change output quality and capability by an unknown amount',
      'Single GPU, full offload only. Partial offload, multi-GPU and unified memory behaviour are not modelled',
      'The GPU table holds memory size and peak bandwidth only. It contains no prices and nothing was looked up online',
      `RAM steps tried: ${RAM_STEPS_GB.join(', ')} GB`
    ]
  });
}
