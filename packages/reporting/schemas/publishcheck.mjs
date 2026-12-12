// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.publishcheck.v1',
  title: 'LocalSutra publish check',
  blocks(r) {
    const s = r.summary ?? {};
    const b = [
      {t: 'verdict', v: s.findings === 0 ? 'NO_BLOCKERS' : 'REVIEW_BEFORE_PUBLISH', note: 'Filename and pattern heuristics only. Does not run npm publish, docker push, or any network upload.'},
      {t: 'meta', rows: [['Root', r.root ?? 'unknown'], ['Findings', `${s.findings ?? 0} (${s.bySeverity?.error ?? 0} error, ${s.bySeverity?.warning ?? 0} warning)`], ['Targets', (r.publishTargets ?? []).join(', ')]]}
    ];
    if (r.findings?.length) {
      b.push({t: 'h', x: 'Findings'}, {t: 'table', head: ['Severity', 'Kind', 'Location', 'Message', 'Fingerprint'], rows: r.findings.map(f => [f.severity, f.kind, `${f.file}:${f.line}`, f.message, f.fingerprint])});
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  }
};