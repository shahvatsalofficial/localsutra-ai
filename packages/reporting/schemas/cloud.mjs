// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.cloud.v1',
  title: 'LocalSutra cloud / GPU host',
  blocks(r) {
    const iac = r.iac?.summary ?? {findings: 0, bySeverity: {}};
    const b = [
      {t: 'verdict', v: iac.findings === 0 ? 'NO_IAC_FINDINGS' : 'IAC_FINDINGS', note: 'Offline detection and static IaC patterns. No findings is not proof of safety.'},
      {t: 'meta', rows: [
        ['Metadata probe', r.metadata?.checked ? 'yes' : 'no'],
        ['Providers (structural)', (r.providers ?? []).map(p => p.id).join(', ') || 'none'],
        ['WSL', String(r.environment?.wsl ?? false)],
        ['Container', String(r.environment?.container ?? false)],
        ['Kubernetes', String(r.environment?.kubernetes ?? false)],
        ['Instance type', r.instance?.type ?? 'unknown'],
        ['VRAM estimate', r.instance?.gpu?.vramGB != null ? `${r.instance.gpu.vramGB} GB (${r.instance.gpu.vramLabel})` : 'unknown']
      ]}
    ];
    if (r.metadata?.checked) {
      b.push({t: 'h', x: 'Instance metadata'}, {t: 'list', items: [
        `IMDSv1 exposed: ${r.metadata.imdsv1Exposed}`,
        r.metadata.label ?? '',
        r.metadata.roleHint ? `Role hint: ${r.metadata.roleHint}` : null
      ].filter(Boolean)});
    }
    if (r.iac?.findings?.length) {
      b.push({t: 'h', x: 'IaC findings'}, {t: 'table', head: ['Severity', 'Rule', 'Location', 'Message'], rows: r.iac.findings.map(f => [f.severity, f.ruleId, `${f.file}:${f.line}`, f.message])});
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  }
};