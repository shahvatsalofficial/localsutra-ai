// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.secrets.v1',
  title: 'LocalSutra secrets scan',
  blocks(r) {
    const s = r.summary ?? {};
    const b = [
      {t: 'verdict', v: s.findings === 0 ? 'NO_PATTERN_MATCH' : 'FINDINGS', note: 'Offline heuristic scan. No findings is not proof of safety. Secret values are never printed.'},
      {t: 'meta', rows: [['Root', r.root ?? 'unknown'], ['Files scanned (measured)', String(r.scannedFiles ?? 0)], ['Pattern rules (structural)', String(r.patternRules ?? 0)], ['Findings', `${s.findings ?? 0} (${s.bySeverity?.error ?? 0} error, ${s.bySeverity?.warning ?? 0} warning)`]]}
    ];
    if (r.environment?.length) {
      b.push({t: 'h', x: 'Process environment (names only)'}, {t: 'table', head: ['Name', 'Masked value', 'Label'], rows: r.environment.map(e => [e.name, e.masked, e.label])});
    }
    if (r.findings?.length) {
      b.push({t: 'h', x: 'Findings'}, {t: 'table', head: ['Severity', 'Kind', 'Source', 'Location', 'Fingerprint'], rows: r.findings.map(f => [f.severity, f.kind, f.source, `${f.file}:${f.line}`, f.fingerprint])});
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  }
};