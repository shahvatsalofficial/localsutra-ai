// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.policycheck.v1',
  title: 'Policy Check',
  blocks(r) {
    const b = [{t: 'verdict', v: r.verdict, note: r.verdict === 'FAIL' ? `${r.violations.length} violation(s). The command exits with code 1.` : r.verdict === 'PASS_WITH_GAPS' ? 'No violation, but some rules could not be evaluated for lack of facts. See "Not evaluated".' : 'Every rule was evaluated and none is violated.'}];
    b.push({t: 'meta', rows: [['Policy', `${r.policy.name} (sha256 ${r.policy.sha256.slice(0, 16)}…)`], ['Rules evaluated', String(r.evaluated.length)], ['Rules not evaluated', String(r.notEvaluated.length)], ...Object.entries(r.inputs ?? {}).map(([k, v]) => [`Input ${k}`, Object.entries(v).map(([a, c]) => `${a}=${c}`).join(' ')])]});
    if (r.violations.length) b.push({t: 'h', x: 'Violations'}, {t: 'table', head: ['Rule', 'Evidence', 'How to fix'], rows: r.violations.map(v => [v.rule, v.evidence, v.fix])});
    if (r.notEvaluated.length) b.push({t: 'h', x: 'Not evaluated'}, {t: 'table', head: ['Rule', 'Reason'], rows: r.notEvaluated.map(n => [n.rule, n.reason])});
    if (r.evaluated.length) b.push({t: 'h', x: 'Evaluated rules'}, {t: 'list', items: r.evaluated});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
