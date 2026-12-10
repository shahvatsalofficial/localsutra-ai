// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
export default {
  schema: 'localsutra.historydiff.v1',
  title: 'LocalSutra report diff',
  blocks(r) {
    const b = [
      {t: 'verdict', v: r.regressions.length ? 'CHANGES TO REVIEW' : 'NO REGRESSION RULE TRIGGERED', note: `${r.changeCount} changed field(s) (count, measured). Thresholds: speed drop over ${r.rules.speedDropPercent}%, free memory drop over ${r.rules.freeMemoryDropPercent}%.`},
      {t: 'meta', rows: [['Schema A', r.schemaA ?? 'unknown'], ['Schema B', r.schemaB ?? 'unknown'], ['Same schema', String(r.sameSchema)], ['Truncated', String(r.truncated)]]}
    ];
    if (r.regressions.length) {
      b.push({t: 'h', x: 'Regressions and notable changes'}, {t: 'table', head: ['Rule', 'Path', 'Old', 'New', 'Change %', 'Label', 'Explanation'], rows: r.regressions.map(x => [x.rule, x.path ?? `${x.count ?? ''} finding(s)`, x.old ?? '', x.new ?? '', x.changePercent ?? '', x.label, x.explanation])});
    }
    b.push({t: 'h', x: 'Changed fields (JSON pointer paths)'});
    b.push(r.changes.length ? {t: 'table', head: ['Path', 'Kind', 'Old', 'New'], rows: r.changes.map(c => [c.path, c.kind, c.old === null ? '' : String(c.old), c.new === null ? '' : String(c.new)])} : {t: 'note', x: 'No fields changed.'});
    b.push({t: 'note', x: r.excluded}, {t: 'note', x: r.arrays}, {t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
