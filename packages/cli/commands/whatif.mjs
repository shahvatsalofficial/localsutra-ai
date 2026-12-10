// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {parseWhatIf, loadGpuTable, buildWhatIfReport, WhatIfInputError, GPU_TABLE_FILE} from '../../core/whatif.mjs';
import {hash, canonical} from '../../core/util.mjs';

export default {
  name: 'whatif',
  bool: ['trust-unsealed'],
  value: ['catalog', 'profile', 'ram', 'vram', 'quant', 'context', 'gpu', 'gpu-table'],
  help: '  whatif --catalog FILE [--profile FILE] [--trust-unsealed] [--ram +16GB|N] [--vram 24GB] [--quant q4_k_m] [--context 32k] [--gpu ID] [--gpu-table FILE]\n         before/after fit per model with the same memory formulas as fit, plus the cheapest change to reach fits_comfortably (no prices; offline)',
  async run(o, h) {
    const catalog = await h.loadJSON(h.required(o, 'catalog'));
    let change;
    try { change = parseWhatIf({ram: o.ram, vram: o.vram, quant: o.quant, context: o.context, gpu: o.gpu}); }
    catch (e) { if (e instanceof WhatIfInputError) throw new h.UsageError(e.message); throw e; }
    let hardware, meta;
    if (o.profile) {
      let loaded;
      try { loaded = h.acceptHardwareProfile(await h.loadJSON(o.profile), {trustUnsealed: Boolean(o['trust-unsealed']), fileName: path.basename(o.profile)}); }
      catch (e) { throw new h.UnsafeError(e.message); }
      hardware = loaded.report; meta = {profileSource: loaded.profileSource, profileSha256: loaded.profileSha256, trust: loaded.trust};
    } else {
      hardware = h.profileHost();
      const {evidence: _e, ...bare} = hardware;
      meta = {profileSource: 'this host', profileSha256: hash(canonical(bare)), trust: 'sealed'};
    }
    let gpu;
    try { gpu = await loadGpuTable(o['gpu-table'] ?? GPU_TABLE_FILE, {trustUnsealed: Boolean(o['trust-unsealed'])}); }
    catch (e) { throw new h.UnsafeError(e.message); }
    try {
      return buildWhatIfReport({models: catalog.models ?? catalog, hardware, change, gpuTable: gpu.table, meta: {...meta, gpuTableSha256: gpu.sha256, gpuTableTrust: gpu.trust}});
    } catch (e) {
      if (e instanceof WhatIfInputError) throw new h.UsageError(e.message);
      throw e;
    }
  }
};
