// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
export default {
  schema: 'localsutra.history.v1',
  title: 'LocalSutra history',
  blocks(r) {
    const b = [
      {t: 'meta', rows: [['Action', r.action], ['History enabled', String(r.enabled)], ['Folder name', r.location ?? 'none'], ['Entries (count, measured)', r.entryCount]]},
      {t: 'note', x: 'History stays on this machine. It is off unless you pass a directory.'}
    ];
    if (r.recorded) b.push({t: 'meta', rows: [['Recorded', r.recorded.id], ['Duplicate', String(r.recorded.duplicate)], ['Privacy', r.recorded.privacy]]});
    if (r.pruned) b.push({t: 'meta', rows: [['Pruned (count, measured)', r.pruned.removed.length], ['Remaining (count, measured)', r.pruned.remaining]]});
    if (r.deleted) b.push({t: 'meta', rows: [['Deleted (count, measured)', r.deleted.removed.length], ['Skipped (count, measured)', r.deleted.skipped.length]]});
    if (Array.isArray(r.entries) && r.entries.length) {
      b.push({t: 'h', x: 'Entries'}, {t: 'table', head: ['Id', 'Recorded (UTC)', 'Privacy', 'Bytes (measured)'], rows: r.entries.map(e => [e.id, e.recordedAt, e.privacy, e.bytes])});
    }
    if (Array.isArray(r.trends) && r.trends.length) {
      b.push({t: 'h', x: 'Trend'});
      for (const t of r.trends) {
        b.push({t: 'table', head: ['Recorded (UTC)', `${t.metric} (${t.label ?? 'unknown'})`], rows: t.points.map(p => [p.recordedAt, p.value ?? 'unknown'])}, {t: 'code', x: `${t.schema}  ${t.metric}\n[${t.spark}]  oldest -> newest`});
      }
    }
    if (r.shown) b.push({t: 'h', x: 'Stored report'}, {t: 'code', x: JSON.stringify(r.shownReport, null, 2).slice(0, 4000)});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations});
    return b;
  }
};
