// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.advisories.v1',
  title: 'LocalSutra advisory match',
  blocks(r) {
    const s = r.summary;
    const b = [
      {
        t: 'verdict',
        v: s.findings === 0 ? 'NO_MATCHED_ADVISORIES' : 'ADVISORIES',
        note: s.findings === 0
          ? 'No bundle advisories matched known versions. That is not proof of safety.'
          : 'Ordered KEV first, then EPSS, then severity. Unknown version stays cannot tell.'
      },
      {
        t: 'meta',
        rows: [
          ['Bundle version', r.bundleVersion ?? 'unknown'],
          ['Bundle date', r.bundleDate ?? 'unknown'],
          ['Components (measured)', String(s.components)],
          ['Findings (measured)', String(s.findings)],
          ['Cannot tell (unknown)', String(s.cannotTell)],
          ['Clear in bundle (known version)', String(s.clear)]
        ]
      }
    ];
    if (r.findings.length) {
      b.push({t: 'h', x: 'Findings'}, {
        t: 'table',
        head: ['Priority', 'Id', 'Component', 'Version', 'KEV', 'EPSS', 'Severity', 'Fix'],
        rows: r.findings.map(f => [
          String(f.priority),
          f.id,
          f.component,
          f.installedVersion ?? 'unknown',
          f.kevListed ? 'yes' : 'no',
          f.epss === null ? 'unknown' : String(f.epss),
          f.severity,
          f.fixCommand
        ])
      });
    }
    if (r.vendorNotes?.length) {
      b.push({t: 'h', x: 'Vendor notes (no CVE id yet)'}, {
        t: 'list',
        items: r.vendorNotes.map(f => `${f.id} on ${f.component} @ ${f.installedVersion}: ${f.summary}`)
      });
    }
    if (r.cannotTell?.length) {
      b.push({t: 'h', x: 'Cannot tell'}, {
        t: 'table',
        head: ['Component', 'Advisory', 'Reason'],
        rows: r.cannotTell.map(x => [x.component, x.advisoryId ?? '—', x.detail ?? x.reason])
      });
    }
    if (r.clear?.length) {
      b.push({t: 'h', x: 'No known issue in this bundle (known versions)'}, {
        t: 'list',
        items: r.clear.map(x => `${x.component} ${x.installedVersion}: ${x.status}`)
      });
    }
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};