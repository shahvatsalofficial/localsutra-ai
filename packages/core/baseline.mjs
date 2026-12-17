// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

const FP = /^[a-f0-9]{12}$/;
const SEVERITY = {error: 0, warning: 1, note: 2};

export function createBaseline(report) {
  if (!report || !Array.isArray(report.findings)) throw new TypeError('scan report required');
  const fingerprints = report.findings.map(finding => {
    const fingerprint = String(finding?.fingerprint ?? '');
    if (!FP.test(fingerprint)) throw new TypeError('finding fingerprint must be 12 hex characters');
    return {fingerprint, ruleId: finding.ruleId, severity: finding.severity, file: finding.file};
  }).sort((a, b) => a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0);
  return {schema: 'localsutra.baseline.v1', fingerprints};
}

export function compareBaseline(report, baseline, {failOn = 'error'} = {}) {
  if (!report || !Array.isArray(report.findings)) throw new TypeError('scan report required');
  if (baseline?.schema !== 'localsutra.baseline.v1' || !Array.isArray(baseline.fingerprints)) throw new TypeError('baseline file is not localsutra.baseline.v1');
  if (!['error', 'warning', 'none'].includes(failOn)) throw new TypeError('failOn must be error, warning, or none');
  const known = new Set(baseline.fingerprints.map(row => row.fingerprint));
  const floor = failOn === 'none' ? -1 : failOn === 'warning' ? 1 : 0;
  const fresh = report.findings.filter(finding => !known.has(finding.fingerprint));
  const failing = fresh.filter(finding => (SEVERITY[finding.severity] ?? 2) <= floor);
  return {
    schema: 'localsutra.baseline-compare.v1',
    accepted: report.findings.length - fresh.length,
    newCount: fresh.length,
    failing: failing.length,
    newFindings: fresh,
    exitNonZero: failing.length > 0
  };
}
