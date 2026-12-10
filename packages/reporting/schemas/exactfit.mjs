// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
const gb = v => (Number.isFinite(v) ? `${v.toFixed(2)} GB` : 'unknown');
const tok = v => (Number.isFinite(v) ? String(v) : 'unknown');

export default {
  schema: 'localsutra.exactfit.v1',
  title: 'Exact Fit From Model File',
  blocks(r) {
    const m = r.memory, f = r.fit, hw = r.hardware;
    const b = [];
    b.push({t: 'verdict', v: f.fitCategory, note: 'Weights are read from the file header. KV cache and compute buffer are formula estimates. Not compared to llama.cpp output in this release.'});
    b.push({t: 'meta', rows: [
      ['Model', `${r.model.format} / ${r.model.architecture ?? 'unknown'} / ${r.model.quantisation ?? 'unknown'} (layers ${tok(r.model.layers)}, trained context ${tok(r.model.contextLength)})`],
      ['Experts (total / used)', r.model.experts ? `${r.model.experts} / ${tok(r.model.expertsUsed)}` : 'dense'],
      ['Context / KV type / flash attention', `${r.inputs.contextTokens} / ${r.inputs.kvQuant} / ${r.inputs.flashAttention ? 'on' : 'off'}`],
      ['Weights [measured-from-file]', `${gb(m.weights.gb)}${m.weights.partial ? ' (partial: unknown tensor types)' : ''}`],
      ['Active weights per token [measured-from-file]', gb(m.activeWeights.gb)],
      ['KV cache [estimated]', gb(m.kvCache.gb)],
      ['Compute buffer [estimated]', m.computeBuffer.rangeGB ? `${gb(m.computeBuffer.likelyGB)} (range ${gb(m.computeBuffer.rangeGB.low)} to ${gb(m.computeBuffer.rangeGB.high)})` : 'unknown'],
      ['Embedding + output tensors [measured-from-file]', `${gb(m.embeddingOutputOverhead.gb)} (already inside weights)`],
      ['Total low / likely / high [estimated]', `${gb(m.totalGB.low)} / ${gb(m.totalGB.likely)} / ${gb(m.totalGB.high)}`],
      ['Free RAM / usable after reserve [measured by profile]', `${gb(hw.freeRamGB)} / ${gb(hw.usableRamGB)} (reserve ${hw.reserveGB} GB)`],
      ['Free VRAM [runtime-reported]', hw.freeVramGB == null ? 'unknown' : gb(hw.freeVramGB)],
      ['VRAM check', f.vram.status === 'evaluated' ? f.vram.category : `not evaluated: ${f.vram.reason}`],
      ['Largest context that fits RAM [estimated]', `${tok(f.maxContextThatFits.tokens)} tokens (limit: ${f.maxContextThatFits.limit}${f.maxContextThatFits.cappedAtLimit ? ', reached' : ''})`],
      ['Largest context that fits VRAM [estimated]', tok(f.maxContextThatFits.vramTokens)],
      ['Hardware source', r.inputs.profileSource],
      ['Tolerance claim', r.tolerance]
    ]});
    b.push({t: 'h', x: 'Context table (likely requirement, estimated)'});
    b.push({t: 'table', head: ['Context', 'Status', 'KV GB [estimated]', 'Compute GB [estimated]', 'Likely GB', 'Fit (RAM)', 'VRAM'], rows: f.table.map(x => [x.contextTokens, x.status, gb(x.kvCacheGB), gb(x.computeBufferGB), gb(x.requiredGB.likely), x.fitCategory, x.vram.status === 'evaluated' ? x.vram.category : 'not_evaluated'])});
    b.push({t: 'h', x: 'Assumptions'}, {t: 'list', items: r.assumptions}, {t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
