// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.scanmodel.v1',
  title: 'Model-file safety scan',
  blocks(r) {
    const s = r.summary;
    const b = [
      {
        t: 'verdict',
        v: r.verdict === 'no_known_bad_pattern' ? 'NO_KNOWN_BAD_PATTERN' : 'FINDINGS',
        note: 'Heuristic offline scan. no known bad pattern is not proof of safety.'
      },
      {
        t: 'meta',
        rows: [
          ['Target', r.target ?? 'unknown'],
          ['Mode', r.mode],
          ['Findings (measured)', `${s.findings} (${s.bySeverity.error} error, ${s.bySeverity.warning} warning, ${s.bySeverity.note} note)`],
          ['Memory budget peak (measured)', `${r.memoryBudget?.peak ?? 0} / ${r.memoryBudget?.limit ?? 0} B`]
        ]
      }
    ];
    if (r.findings?.length) {
      b.push({t: 'h', x: 'Findings'}, {
        t: 'table',
        head: ['Severity', 'Rule', 'File', 'Message', 'Label'],
        rows: r.findings.map(f => [f.severity, f.ruleId, f.file, f.message, f.label])
      });
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};