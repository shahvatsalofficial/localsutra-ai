// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.supplychain.v1',
  title: 'LocalSutra supply-chain scan',
  blocks(r) {
    const s = r.summary;
    const b = [
      {t: 'verdict', v: s.findings === 0 ? 'NO_PATTERN_MATCHES' : 'PATTERN_MATCHES', note: 'Heuristic pattern scan only. No pattern match is not proof of safety.'},
      {t: 'meta', rows: [
        ['Instruction files scanned (measured)', String(s.instructionFiles ?? 0)],
        ['Total text targets scanned', String(s.filesScanned)],
        ['Findings (measured)', `${s.findings} (${s.bySeverity.error} error, ${s.bySeverity.warning} warning, ${s.bySeverity.note} note)`],
        ['MCP servers listed (structural)', String(s.mcpServers ?? 0)],
        ['Extension inventory items', String(s.inventoryItems ?? 0)],
        ['Canonical skills expected', String(r.skillsIntegrity?.expectedSkillCount ?? 'unknown')]
      ]}
    ];
    if (r.findings?.length) {
      b.push({t: 'h', x: 'Findings'}, {t: 'table', head: ['Severity', 'Rule', 'Label', 'Location', 'Message'], rows: r.findings.map(f => [f.severity, f.ruleId, f.label, `${f.file}:${f.line}`, f.message])});
    }
    if (r.mcpServers?.length) {
      b.push({t: 'h', x: 'MCP servers'}, {t: 'table', head: ['Name', 'Config', 'Command / URL', 'Network scope', 'Env names'], rows: r.mcpServers.map(m => [m.name, m.configFile, m.command || '(stdio)', m.networkScope, (m.envNames ?? []).join(', ') || 'none'])});
    }
    if (r.inventories?.length) {
      b.push({t: 'h', x: 'Inventories'}, {t: 'table', head: ['Kind', 'Name', 'Path'], rows: r.inventories.map(i => [i.kind, i.name, i.path])});
    }
    if (r.skillsIntegrity?.drift?.length) {
      b.push({t: 'h', x: 'Skill checksum drift'}, {t: 'table', head: ['Skill', 'Manifest', 'Expected SHA-256 (prefix)', 'Actual SHA-256 (prefix)'], rows: r.skillsIntegrity.drift.map(d => [d.name, d.manifest, d.expectedSha256.slice(0, 16), d.actualSha256.slice(0, 16)])});
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};