// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {initHistory, recordReport, listHistory, showHistory, compareReports, pruneHistory, deleteHistory, resolveHistoryDir, buildHistoryReport} from '../../core/history.mjs';
import {verifySeal} from '../../core/util.mjs';

const ID = /^localsutra\.[a-z][a-z0-9-]*\.v\d+\/\d{8}T\d{6}Z-[0-9a-f]{8}$/;

export default {
  name: 'history',
  bool: ['yes', 'all'],
  value: ['action', 'history-dir', 'id', 'a', 'b', 'report', 'schema', 'keep', 'max-age-days', 'privacy'],
  help: [
    '  history --action init|list|show|diff|record|prune|delete [--history-dir DIR]',
    '          [--id ID] [--a ID|FILE --b ID|FILE] [--report FILE] [--schema S] [--privacy full|minimal]',
    '          [--keep N] [--max-age-days N] [--all --yes]   optional local history of sealed reports (off unless a directory is given)'
  ].join('\n'),
  async run(o, h) {
    const action = h.required(o, 'action');
    const dir = resolveHistoryDir(o['history-dir']);
    const need = () => { if (!dir) throw new h.UsageError('History is off. Pass --history-dir DIR or set LOCALSUTRA_HISTORY_DIR.'); return dir; };
    const wrap = async fn => { try { return await fn(); } catch (e) { if (e instanceof h.UsageError || e instanceof h.UnsafeError) throw e; throw new h.UsageError(e.message); } };
    const side = async (x, label) => {
      if (typeof x !== 'string') throw new h.UsageError(`--${label} is required`);
      if (ID.test(x)) return (await showHistory(need(), x)).report;
      const r = await h.loadJSON(x);
      if (!verifySeal(r)) throw new h.UnsafeError(`--${label} file does not have a valid evidence seal`);
      return r;
    };
    switch (action) {
      case 'init': {
        const r = await wrap(() => initHistory(need()));
        return wrap(() => buildHistoryReport(r.dir, {action, extra: {note: 'History enabled for this directory.'}}));
      }
      case 'list': return wrap(() => buildHistoryReport(need(), {action}));
      case 'show': {
        const id = h.required(o, 'id');
        const {entry, report} = await wrap(() => showHistory(need(), id));
        return wrap(() => buildHistoryReport(need(), {action, trendSchemas: false, extra: {shown: entry, shownReport: report}}));
      }
      case 'diff': return wrap(async () => compareReports(await side(o.a, 'a'), await side(o.b, 'b')));
      case 'record': {
        const report = await h.loadJSON(h.required(o, 'report'));
        if (!verifySeal(report)) throw new h.UnsafeError('Report does not have a valid evidence seal. Not recorded.');
        const privacy = o.privacy ?? 'full';
        if (!['full', 'minimal'].includes(privacy)) throw new h.UsageError('--privacy must be full or minimal');
        const entry = await wrap(() => recordReport(need(), report, {privacy}));
        return wrap(() => buildHistoryReport(need(), {action, trendSchemas: false, extra: {recorded: entry}}));
      }
      case 'prune': {
        if (o.keep === undefined && o['max-age-days'] === undefined) throw new h.UsageError('prune needs --keep N and/or --max-age-days N');
        const keep = o.keep === undefined ? undefined : h.int(o, 'keep', 0, 500, 0);
        const maxAgeDays = o['max-age-days'] === undefined ? undefined : h.int(o, 'max-age-days', 0, 36500, 0);
        const result = await wrap(() => pruneHistory(need(), {keep, maxAgeDays}));
        return wrap(() => buildHistoryReport(need(), {action, trendSchemas: false, extra: {pruned: result}}));
      }
      case 'delete': {
        if (o.all && !o.yes) throw new h.UsageError('Deleting all history needs --yes');
        if (!o.all && !o.id) throw new h.UsageError('delete needs --id ID or --all --yes');
        const result = await wrap(() => deleteHistory(need(), {id: o.id, all: Boolean(o.all), yes: Boolean(o.yes)}));
        const left = o.all && result.remaining === 0 ? null : need();
        return wrap(() => buildHistoryReport(left, {action, trendSchemas: false, extra: {deleted: result}}));
      }
      default: throw new h.UsageError('--action must be init, list, show, diff, record, prune or delete');
    }
  }
};
