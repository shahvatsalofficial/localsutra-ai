// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
const num = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : 'n/a');
const lab = l => (l && l.label ? l.label : 'unknown');
const ciText = c => {
  if (!c || !c.n) return 'unknown (no samples)';
  const base = `${num(c.mean, 2)} \u00b1 sd ${num(c.stdev, 2)} (n=${c.n}, ${c.label})`;
  return c.interval === 'ci95_t' ? `${base}; 95% CI ${num(c.low, 2)} to ${num(c.high, 2)}` : `${base}; interval_not_reliable`;
};
const cell = l => (l && Number.isFinite(l.value) ? `${num(l.value, 2)} (${l.label})` : 'unknown');

export default {
  schema: 'localsutra.measure.v1',
  title: 'Runtime Measurement',
  blocks(r) {
    const b = [];
    const fb = r.gpuFallback ?? {};
    const verdict = fb.detected === true ? 'fail' : (fb.detected === false ? 'pass' : 'unknown');
    b.push({t: 'verdict', v: verdict, note: `Placement ${r.placement}. Silent CPU fallback: ${fb.detected === null ? 'cannot be judged' : (fb.detected ? 'DETECTED' : 'not detected')}. ${fb.reason ?? ''}`});
    b.push({t: 'meta', rows: [['Runtime', `${r.runtime} ${r.version?.value ?? 'unknown'} (version ${lab(r.version)})`], ['Model', r.model?.name ?? 'unknown'], ['Endpoint', r.endpoint], ['Runs requested', r.runsRequested], ['Cold runs', r.cold ? 'yes (unloaded before each run)' : 'no'], ['Prompt hash (text not stored)', r.promptHash]]});
    b.push({t: 'h', x: 'Phases (mean over successful runs)'});
    const p = r.phases ?? {};
    b.push({t: 'table', head: ['Phase', 'Metric', 'Value'], rows: [
      ['Load', 'ms', ciText(p.load?.ms)], ['Prefill', 'ms', ciText(p.prefill?.ms)], ['Prefill', 'tokens/s', ciText(p.prefill?.tokensPerSecond)],
      ['Decode', 'ms', ciText(p.decode?.ms)], ['Decode', 'tokens/s', ciText(p.decode?.tokensPerSecond)], ['First token', 'ms', ciText(p.firstToken?.ms)]
    ]});
    b.push({t: 'h', x: 'Runs'});
    b.push({t: 'table', head: ['Run', 'Placement', 'First token ms', 'Load ms', 'Prefill tok/s', 'Decode tok/s', 'Error'], rows: (r.runs ?? []).map(x => [x.run, x.placement, cell(x.firstTokenMs), cell(x.loadMs), cell(x.prefillTokensPerSecond), cell(x.decodeTokensPerSecond), x.error ? `${x.error.code}: ${x.error.detail}` : ''])});
    if (r.sweep?.length) {
      b.push({t: 'h', x: 'Context sweep'});
      b.push({t: 'table', head: ['Context', 'Placement', 'First token ms', 'Prefill tok/s', 'Decode tok/s', 'Note'], rows: r.sweep.map(x => [x.numCtx, x.placement ?? 'n/a', cell(x.firstTokenMs), cell(x.prefillTokensPerSecond), cell(x.decodeTokensPerSecond), x.skipped ?? (x.error ? `${x.error.code}: ${x.error.detail}` : '')])});
    }
    if (r.server?.metrics) b.push({t: 'h', x: 'llama.cpp metrics (whitelisted, runtime-reported)'}, {t: 'table', head: ['Metric', 'Value'], rows: Object.entries(r.server.metrics.whitelist).map(([k, v]) => [k, v])});
    if (r.warnings?.length) b.push({t: 'h', x: 'Warnings'}, {t: 'list', items: r.warnings});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  }
};
