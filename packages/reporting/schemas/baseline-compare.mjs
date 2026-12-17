// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
export default {
  schema: 'localsutra.baseline-compare.v1',
  title: 'Scan baseline compare',
  blocks(r) {
    return [
      {t: 'meta', rows: [['Accepted', String(r.accepted ?? 0)], ['New', String(r.newCount ?? 0)], ['Failing', String(r.failing ?? 0)]]},
      {t: 'note', x: 'Exit status follows new findings only. Fingerprints already in the baseline do not fail the run.'},
      {t: 'h', x: 'New findings'},
      {t: 'table', head: ['Fingerprint', 'Rule', 'Severity', 'File'], rows: (r.newFindings ?? []).slice(0, 50).map(row => [row.fingerprint, row.ruleId, row.severity, row.file])}
    ];
  }
};
