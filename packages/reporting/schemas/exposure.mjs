// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

const list = a => (a && a.length ? a : []);

export default {
  schema: 'localsutra.exposure.v1',
  title: 'Exposure: who can reach your local AI services?',
  blocks(r) {
    const b = [];
    b.push({t: 'verdict', v: r.verdict, note: r.notice});
    const s = r.summary ?? {};
    b.push({t: 'meta', rows: [
      ['Listeners (measured)', String(s.listeners ?? 0)],
      ['AI-related ports (structural)', String(s.aiListeners ?? 0)],
      ['Exposed listeners (heuristic)', String(s.exposedListeners ?? 0)],
      ['Config findings (structural)', String(s.configFindings ?? 0)],
      ['WSL2 hint', r.runtime?.wsl2 ? 'yes' : 'no'],
      ['Docker Desktop hint', r.runtime?.dockerDesktop ? 'yes' : 'no']
    ]});
    if (list(r.listeners).length) {
      b.push({t: 'h', x: 'Listening sockets (runtime-reported)'});
      b.push({t: 'table', head: ['Address', 'Port', 'Scope', 'Service', 'AI port'], rows: r.listeners.map(l => [
        l.address ?? 'unknown', String(l.port), l.scope, l.service, l.aiPort ? 'yes' : 'no'
      ])});
    }
    if (list(r.configFindings).length) {
      b.push({t: 'h', x: 'Configuration indicators'});
      b.push({t: 'table', head: ['Severity', 'Location', 'Message', 'Fix'], rows: r.configFindings.map(f => [
        f.severity, `${f.file}:${f.line}`, f.message, f.fix ?? ''
      ])});
    }
    if (list(r.probes).length) {
      b.push({t: 'h', x: 'Local probe (measured)'});
      b.push({t: 'table', head: ['Address', 'Port', 'Status', 'Reachable'], rows: r.probes.map(p => [
        p.address, String(p.port), p.status, p.reachable ? 'yes' : 'no'
      ])});
    }
    if (r.probeError) b.push({t: 'note', x: `Probe refused: ${r.probeError}`});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: list(r.limitations)});
    return b;
  }
};