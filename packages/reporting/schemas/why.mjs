// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
export default {
  schema: 'localsutra.why.v1',
  title: 'Where a number comes from',
  blocks(r) {
    const out = [{t: 'meta', rows: [['Report', `${r.report.file} (${r.report.schema ?? 'unknown schema'}, ${r.report.trust})`]]}];
    if (r.mode === 'list') {
      out.push({t: 'verdict', v: r.unlabelledCount ? 'unlabelled numbers found' : 'every number is labelled', note: `${r.unlabelledCount} unlabelled`});
      out.push({t: 'table', head: ['Field', 'Source', 'Method', 'Meaning'], rows: r.table.map(x => [x.field, x.source, x.method ?? '', x.text ?? ''])});
      if (r.unlabelled.length) out.push({t: 'h', x: 'Unlabelled'}, {t: 'list', items: r.unlabelled});
    } else {
      const a = r.answer;
      out.push({t: 'meta', rows: [['Field', a.field], ['Value', String(a.value ?? 'n/a')], ['Source', a.source], ['Method', a.method ?? 'none'], ['Meaning', a.explanation], ['Range', a.range ?? 'not applicable'], ['Inputs', a.inputs.length ? a.inputs.join(', ') : 'none']]});
    }
    out.push({t: 'note', x: 'Labels sit outside the sealed bytes, so they can be corrected without changing a seal. structural means bookkeeping, never a measurement.'});
    return out;
  }
};
