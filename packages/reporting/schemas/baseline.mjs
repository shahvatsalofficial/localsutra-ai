// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
export default {
  schema: 'localsutra.baseline.v1',
  title: 'Scan baseline',
  blocks(r) {
    return [
      {t: 'meta', rows: [['Fingerprints', String(r.fingerprints?.length ?? 0)]]},
      {t: 'note', x: 'These fingerprints are accepted. A later compare fails only when a new fingerprint appears.'},
      {t: 'h', x: 'Accepted fingerprints'},
      {t: 'table', head: ['Fingerprint', 'Rule', 'Severity', 'File'], rows: (r.fingerprints ?? []).slice(0, 50).map(row => [row.fingerprint, row.ruleId, row.severity, row.file])}
    ];
  }
};
