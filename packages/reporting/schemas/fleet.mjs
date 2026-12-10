// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

const gb = v => (Number.isFinite(v) ? (v / 1e9).toFixed(1) : 'unknown');
const dist = o => Object.entries(o ?? {}).map(([k, v]) => [k, String(v)]);
const SHOWN = 200;

export default {
  schema: 'localsutra.fleet.v1',
  title: 'Fleet Summary',
  blocks(r) {
    const i = r.inputs, s = r.summary;
    const b = [{t: 'verdict', v: 'MERGED_FROM_SEALED_REPORTS', note: 'Figures are copied from sealed hardware profiles carried by the user. Nothing was collected over a network.'}];
    b.push({t: 'meta', rows: [['Reports submitted', String(i.submitted)], ['Machines (unique profiles)', String(i.accepted)], ['Refused', String(i.refused)], ['Duplicates', String(i.duplicates)], ['Not read (over cap)', String(i.overCap)], ['Unsealed trusted', String(i.trustUnsealed)]]});
    if (s.ramGB) {
      b.push({t: 'h', x: `RAM (${s.ramGB.label})`}, {t: 'meta', rows: [['Min / median / max', `${s.ramGB.min.toFixed(1)} / ${s.ramGB.median.toFixed(1)} / ${s.ramGB.max.toFixed(1)} GB`]]});
      b.push({t: 'table', head: ['RAM', 'Machines'], rows: dist(s.ramGB.distribution)});
    }
    b.push({t: 'h', x: `GPU memory (${s.vramGB.label})`}, {t: 'table', head: ['VRAM', 'Machines'], rows: dist(s.vramGB.distribution)});
    b.push({t: 'h', x: 'Operating systems'}, {t: 'table', head: ['OS / architecture', 'Machines'], rows: dist(s.osMix)});
    b.push({t: 'h', x: 'GPU vendors'}, {t: 'table', head: ['Vendor', 'Machines'], rows: dist(s.gpuVendors)});
    b.push({t: 'h', x: `Tools present (${s.toolsPresent.label})`}, {t: 'table', head: ['Tool', 'Machines'], rows: [['ollama', String(s.toolsPresent.ollama)], ['llama-server', String(s.toolsPresent.llamaServer)], ['nvidia-smi', String(s.toolsPresent.nvidiaSmi)]]});
    if (r.canRun) {
      const c = r.canRun;
      b.push({t: 'h', x: `Which machines can run ${c.model.id} (${c.label})`});
      b.push({t: 'meta', rows: [['Fits comfortably', String(c.counts.fits_comfortably)], ['Tight', String(c.counts.tight)], ['Does not fit', String(c.counts.does_not_fit)], ['Unknown', String(c.counts.unknown)], ['KV cache supplied', c.kvCacheKnown ? 'yes' : 'no (every machine stays unknown)']]});
      b.push({t: 'table', head: ['Machine', 'Fit category', 'GPU memory', 'Usable RAM (GB)', 'Needed, likely (GB)'], rows: c.results.slice(0, SHOWN).map(x => [x.name, x.category, x.vram, x.usableRamGB === null ? 'unknown' : x.usableRamGB.toFixed(1), x.requiredGB === null ? 'unknown' : x.requiredGB.toFixed(1)])});
    }
    b.push({t: 'h', x: `Machines${r.machines.length > SHOWN ? ` (first ${SHOWN} of ${r.machines.length}; use --csv for all)` : ''}`});
    b.push({t: 'table', head: ['Name', 'OS', 'CPU threads', 'RAM GB', 'Free RAM GB', 'GPU', 'VRAM GB', 'Trust'], rows: r.machines.slice(0, SHOWN).map(m => [m.name, `${m.os}/${m.architecture}`, m.cpuLogical ?? 'unknown', gb(m.ramBytes), gb(m.freeRamBytes), `${m.gpuVendor} ${m.gpuName}`, gb(m.vramBytes), m.trust])});
    if (r.refused.length) b.push({t: 'h', x: 'Refused reports'}, {t: 'table', head: ['Report', 'Reason'], rows: r.refused.map(x => [x.name, x.reason])});
    if (r.duplicates.length) b.push({t: 'h', x: 'Duplicates'}, {t: 'table', head: ['Report', 'Same as'], rows: r.duplicates.map(x => [x.name, x.duplicateOf])});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
