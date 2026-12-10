// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
const rng = (r, unit) => (r && Number.isFinite(r.likely) ? `${r.low} to ${r.high} ${unit} (likely ${r.likely}) [${r.label}]` : 'unknown');
const s = v => String(v ?? 'unknown');

export default {
  schema: 'localsutra.speed.v1',
  title: 'Speed Estimate (predicted range, not a measurement)',
  blocks(r) {
    const b = [];
    const p = r.prediction ?? {};
    b.push({t: 'verdict', v: 'ESTIMATED', note: 'Every speed below is a range with the label shown. Nothing here is a benchmark of your model.'});
    b.push({t: 'meta', rows: [
      ['Decode tokens/s', rng(p.decodeTokensPerSecond, 'tok/s')],
      ['Prefill tokens/s', rng(p.prefillTokensPerSecond, 'tok/s')],
      ['Formula', s(p.formula)],
      ['Bytes read per token', `${s(p.bytesPerToken)} [${s(r.inputs?.bytesPerToken?.label ?? 'estimated')}]`],
      ['Bandwidth used', `${s(p.bandwidthGBs)} GB/s [${p.device === 'gpu' ? 'estimated from vendor spec table' : 'measured, CPU / system RAM'}]`]
    ]});
    if (r.calibration?.applied) b.push({t: 'note', x: `${r.calibration.label}: median measured/predicted ratio ${r.calibration.medianRatio}.`});
    if (r.measuredComparison) {
      const m = r.measuredComparison;
      b.push({t: 'h', x: 'Predicted vs measured'}, {t: 'table', head: ['Predicted low', 'Predicted likely', 'Predicted high', 'Measured (runtime-reported)', 'Error', 'Within range'], rows: [[m.predictedLow, m.predictedLikely, m.predictedHigh, m.measured, `${m.errorPercent}%`, m.withinRange ? 'yes' : 'no']]}, {t: 'note', x: `${s(m.label)}. Basis: ${s(m.basis)}.`});
    }
    if (r.bandwidth) {
      const w = r.bandwidth;
      b.push({t: 'h', x: 'Bandwidth test (measured)'}, {t: 'table', head: ['Scope', 'Threads', 'Median GB/s', 'Min', 'Max', 'Stdev', 'Rounds'], rows: [[s(w.scope), w.threads, w.totalGBs.median, w.totalGBs.min, w.totalGBs.max, w.totalGBs.stdev, `${w.roundsCompleted}/${w.roundsRequested}${w.aborted ? ' (aborted by time limit)' : ''}`]]}, {t: 'note', x: s(w.statement)});
    }
    if (r.compute) b.push({t: 'h', x: 'Compute test (measured)'}, {t: 'table', head: ['Scope', 'Size', 'Median GFLOP/s', 'Min', 'Max'], rows: [[s(r.compute.scope), r.compute.size, r.compute.gflops.median, r.compute.gflops.min, r.compute.gflops.max]]}, {t: 'note', x: s(r.compute.statement)});
    if (r.gpu) {
      b.push({t: 'h', x: 'GPU bandwidth (never measured here)'}, {t: 'note', x: s(r.gpu.note)});
      if (r.gpu.devices?.length) b.push({t: 'table', head: ['Device', 'GB/s', 'Label'], rows: r.gpu.devices.map(d => [d.name, d.bandwidthGBs, d.label])});
      if (r.gpu.prediction) b.push({t: 'note', x: `GPU decode: ${rng(r.gpu.prediction.decodeTokensPerSecond, 'tok/s')}`});
    }
    b.push({t: 'h', x: 'Assumptions'}, {t: 'list', items: p.assumptions ?? []});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  }
};
