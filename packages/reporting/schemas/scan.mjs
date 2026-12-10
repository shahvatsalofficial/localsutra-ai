// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.scan.v1',
  title: 'LocalSutra repository scan',
  blocks(r) {
    const s = r.summary;
    const b = [
      {t: 'verdict', v: s.findings === 0 ? 'NO_FINDINGS' : 'FINDINGS', note: 'Static, offline pattern scan. No findings is not proof of safety. Secrets are never printed.'},
      {t: 'meta', rows: [['Mode', r.mode], ['Files scanned (measured)', String(s.filesScanned)], ['Findings (measured)', `${s.findings} (${s.bySeverity.error} error, ${s.bySeverity.warning} warning, ${s.bySeverity.note} note)`], ['Suppressed with reason', String(s.suppressed)]]}
    ];
    if (r.findings.length) b.push({t: 'h', x: 'Findings'}, {t: 'table', head: ['Severity', 'Rule', 'Location', 'Message', 'Fingerprint'], rows: r.findings.map(f => [f.severity, f.ruleId, `${f.file}:${f.line}`, f.message, f.fingerprint])});
    if (r.suppressions?.length) b.push({t: 'h', x: 'Suppressions'}, {t: 'table', head: ['Rule', 'Location', 'Reason'], rows: r.suppressions.map(x => [x.ruleId, `${x.file}:${x.line}`, x.reason])});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
