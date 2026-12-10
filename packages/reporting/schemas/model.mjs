// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
const gb = v => (Number.isFinite(v) ? `${(v / 1e9).toFixed(3)} GB` : 'unknown');
const val = v => (v == null ? 'unknown' : Array.isArray(v) ? `per-layer array (${v.length}), max ${Math.max(...v)}` : String(v));

export default {
  schema: 'localsutra.model.v1',
  title: 'Model File Inspection',
  blocks(r) {
    const b = [];
    b.push({t: 'meta', rows: [
      ['Format / architecture [measured-from-file]', `${r.format} / ${r.architecture ?? 'unknown'}`],
      ['Source', r.source ? `${r.source.kind}: ${r.source.ref ?? r.source.fileName}` : 'unknown'],
      ['Quantisation', `${r.quantisation ?? 'unknown'} (${r.quantisationSource})`],
      ['Effective bits per weight [measured-from-file]', Number.isFinite(r.quantBitsPerWeightEffective) ? r.quantBitsPerWeightEffective.toFixed(3) : 'unknown (partial)'],
      ['Layers / embedding', `${val(r.layers)} / ${val(r.embeddingLength)}`],
      ['Heads / KV heads', `${val(r.headCount)} / ${val(r.headCountKv)} (${r.headCountKvSource})`],
      ['Head dimension / context length', `${val(r.headDim)} / ${val(r.contextLength)}`],
      ['Experts (total / used)', r.experts ? `${r.experts} / ${val(r.expertsUsed)}` : 'dense'],
      ['Weight bytes [measured-from-file]', `${gb(r.weightBytes)}${r.weightBytesPartial ? ` (partial: ${r.unknownTensors} unknown tensor types)` : ''}`],
      ['Active weight bytes per token [measured-from-file]', `${gb(r.activeWeightBytes)} (${r.activeWeightNote})`],
      ['Tensors / parameters', `${r.tensorCount} / ${r.parameters}`],
      ['KV model', r.kvModel === 'standard_attention' ? 'standard_attention' : `${r.kvModel}: ${r.kvModelReason}`],
      ['Tokenizer', r.tokenizer ? `${r.tokenizer.model ?? 'unknown'}, ${val(r.tokenizer.tokens)} tokens, bos ${val(r.tokenizer.bos)}, eos ${val(r.tokenizer.eos)}` : 'none'],
      ['Chat template', r.chatTemplate ? `present (${r.chatTemplate.length} chars, sha256 ${String(r.chatTemplateSha256).slice(0, 16)})` : 'none'],
      ['Header SHA-256 (header region only)', r.sha256],
      ['File complete', r.dataRegionComplete ? 'tensor table fits inside the file' : `no: ${r.tensorsOutsideFile} tensor(s) extend past the end of the file`]
    ]});
    const rows = Object.entries(r.tensorTypes ?? {}).sort((a, c) => c[1].bytes - a[1].bytes).map(([k, v]) => [k, v.tensors, gb(v.bytes)]);
    if (rows.length) b.push({t: 'h', x: 'Tensor types'}, {t: 'table', head: ['Type', 'Tensors', 'Bytes [measured-from-file]'], rows});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
