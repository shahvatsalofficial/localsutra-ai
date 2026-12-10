// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
const gb = v => (v == null ? 'unknown' : `${Number(v).toFixed(1)} GB`);
const range = r => `${gb(r.best)} to ${gb(r.worst)} (likely ${gb(r.likely)})`;
const speed = s => (s?.status === 'estimated' ? `${s.decodeTokensPerSecond.low.toFixed(0)} to ${s.decodeTokensPerSecond.high.toFixed(0)} tok/s (estimated)` : 'unknown');
const changeText = c => {
  const parts = [];
  if (c.ramAddGB != null) parts.push(`add ${c.ramAddGB} GB RAM`);
  if (c.ramTotalGB != null) parts.push(`set RAM to ${c.ramTotalGB} GB`);
  if (c.vramGB != null) parts.push(c.vramGB === 0 ? 'no GPU' : `GPU with ${c.vramGB} GB VRAM${c.gpuId ? ` (${c.gpuId})` : ''}`);
  if (c.quant) parts.push(`quantisation ${c.quant}`);
  if (c.context) parts.push(`context ${c.context} tokens`);
  return parts.length ? parts.join(', ') : 'no change';
};
const option = o => {
  if (!o) return 'none found';
  const c = o.change;
  return `${changeText(c)} (reaches ${o.reaches}, estimated)`;
};

export default {
  schema: 'localsutra.whatif.v1',
  title: 'LocalSutra what-if report',
  blocks(r) {
    const b = [];
    b.push({t: 'meta', rows: [['Change tested', changeText(r.inputs.change)], ['Profile', `${r.inputs.profileSource} (${r.inputs.trust})`], ['Models', String(r.summary.total)], ['Before: comfortable / tight / not fit / unknown', `${r.summary.before.fitsComfortably} / ${r.summary.before.tight} / ${r.summary.before.doesNotFit} / ${r.summary.before.unknown}`], ['After: comfortable / tight / not fit / unknown', `${r.summary.after.fitsComfortably} / ${r.summary.after.tight} / ${r.summary.after.doesNotFit} / ${r.summary.after.unknown}`]]});
    b.push({t: 'note', x: 'All figures are estimated with the same formulas as fit. Unknown stays unknown. No prices are used.'});
    b.push({t: 'h', x: 'Before and after (estimated)'});
    b.push({t: 'table', head: ['Model', 'Before', 'After', 'Memory need after (best to worst)', 'Speed after'], rows: r.results.map(x => [x.id, x.before.fitCategory, x.after.fitCategory, range(x.after.rangeGB), speed(x.after.speed)])});
    b.push({t: 'h', x: 'Cheapest change to reach fits comfortably (estimated)'});
    b.push({t: 'table', head: ['Model', 'Status', 'Smallest change'], rows: r.results.map(x => [x.id, x.cheapest.status, x.cheapest.status === 'found' ? option(x.cheapest.option) : (x.cheapest.reason ?? (x.cheapest.status === 'already_fits' ? 'already fits comfortably' : 'no listed change reaches it'))])});
    b.push({t: 'note', x: 'Order is unit-free: quantisation and context first (free, quality may change), then RAM steps, then a GPU.'});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
