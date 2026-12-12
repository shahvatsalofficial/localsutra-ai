// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
export default {
  schema: 'localsutra.brief.v1',
  title: 'Intel brief: what changed since last run',
  blocks(r) {
    const b = [
      {t: 'verdict', v: r.summary.changeCount ? 'CHANGES FOUND' : 'NO CHANGES', note: r.notice},
      {t: 'meta', rows: [['Bundle date', r.inputs?.bundleDate ?? 'unknown'], ['Bundle source', r.inputs?.bundleSource ?? 'unknown'], ['Previous snapshot', r.inputs?.previousRecordedAt ?? 'unknown'], ['Current snapshot', r.inputs?.currentRecordedAt ?? 'unknown']]}
    ];
    const table = (title, rows, head) => {
      if (!rows.length) b.push({t: 'note', x: `${title}: none.`});
      else b.push({t: 'h', x: title}, {t: 'table', head, rows});
    };
    table('New advisories', r.newAdvisories.map(x => [x.id, x.component, String(x.kev), x.source, x.bundleDate, x.label]), ['Id', 'Component', 'KEV', 'Source', 'Bundle date', 'Label']);
    table('Newly KEV-listed', r.newlyKev.map(x => [x.id, x.component, x.source, x.bundleDate, x.label]), ['Id', 'Component', 'Source', 'Bundle date', 'Label']);
    table('End of life reached', r.eolReached.map(x => [x.id, x.name, x.version, x.eolDate, x.bundleDate, x.label]), ['Id', 'Name', 'Version', 'EOL date', 'Bundle date', 'Label']);
    table('Model hash changes', r.modelHashChanges.map(x => [x.id, x.path, x.oldSha256, x.newSha256, x.bundleDate, x.label]), ['Id', 'Path', 'Old SHA-256', 'New SHA-256', 'Bundle date', 'Label']);
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};