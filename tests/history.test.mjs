// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {seal, verifySeal} from '../packages/core/util.mjs';
import * as H from '../packages/core/history.mjs';
import {main} from '../packages/cli/index.mjs';
import {formats} from '../packages/reporting/index.mjs';
import {trySymlink} from './helpers.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ls-'));
const clock = (iso) => () => new Date(iso);
const speedReport = (tps, extra = {}) => seal({schema: 'localsutra.measure.v1', at: new Date().toISOString(), phases: {decode: {tokensPerSecond: {median: tps, label: 'runtime-reported'}}}, ...extra});
const hw = (free, driver, extra = {}) => seal({schema: 'localsutra.hardware.v1', recordedAt: 'x', profile: {freeRamBytes: free}, gpu: {devices: [{driver}]}, ...extra});

test('record is refused without a directory, bad seal, forbidden keys, bad schema', async () => {
  const r = speedReport(10);
  await assert.rejects(H.recordReport(null, r), /History is off/);
  const dir = tmp();
  await assert.rejects(H.recordReport(dir, {...r, x: 1}), /seal/);
  await assert.rejects(H.recordReport(dir, seal({schema: 'localsutra.inference.v1', prompt: 'secret text'})), /prompt or output/);
  await assert.rejects(H.recordReport(dir, seal({schema: 'localsutra.inference.v1', nested: [{output: 'x'}]})), /prompt or output/);
  await assert.rejects(H.recordReport(dir, seal({schema: 'not-ours'})), /valid localsutra schema/);
  await assert.rejects(H.recordReport(dir, seal({schema: H.HISTORY_SCHEMA})), /not recorded/);
  await assert.rejects(H.recordReport(dir, r, {privacy: 'bad'}), /privacy/);
  await assert.rejects(H.recordReport(dir, null), /valid localsutra schema/);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('record, list, show round trip keeps the sealed report unchanged; dedupes', async () => {
  const dir = path.join(tmp(), 'h');
  const r = speedReport(50);
  const e = await H.recordReport(dir, r, {now: clock('2026-12-01T10:00:00.123Z')});
  assert.match(e.id, /^localsutra\.measure\.v1\/20261201T100000Z-[0-9a-f]{8}$/);
  assert.equal(e.duplicate, false);
  assert.equal((await H.recordReport(dir, r, {now: clock('2026-12-01T10:00:00.999Z')})).duplicate, true);
  const list = await H.listHistory(dir);
  assert.equal(list.length, 1);
  assert.equal((await H.listHistory(dir, {schema: 'localsutra.fit.v1'})).length, 0);
  await assert.rejects(H.listHistory(dir, {schema: '../x'}), /Invalid schema/);
  const shown = await H.showHistory(dir, e.id);
  assert.deepEqual(shown.report, r);
  assert.ok(verifySeal(shown.report));
  await assert.rejects(H.showHistory(dir, 'localsutra.measure.v1/20261201T100000Z-ffffffff'), /No such/);
  await assert.rejects(H.showHistory(dir, '../etc/passwd'), /Invalid history id|No such/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'index.json')).mode & 0o777, 0o600);
  // tampering after recording is caught
  const f = path.join(dir, e.schema, `${e.id.split('/')[1]}.json`);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('50', '51'));
  await assert.rejects(H.showHistory(dir, e.id), /seal does not verify/);
  fs.rmSync(path.dirname(dir), {recursive: true, force: true});
});

test('minimal privacy stores only numeric fields', async () => {
  const dir = tmp();
  const r = speedReport(42, {note: 'hello text', model: 'llama'});
  const e = await H.recordReport(dir, r, {privacy: 'minimal', now: clock('2026-12-01T10:00:00Z')});
  const {report} = await H.showHistory(dir, e.id);
  assert.equal(report.schema, H.SUMMARY_SCHEMA);
  assert.equal(report.fields['/phases/decode/tokensPerSecond/median'], 42);
  assert.ok(!JSON.stringify(report).includes('hello text'));
  assert.ok(!('/model' in report.fields));
  fs.rmSync(dir, {recursive: true, force: true});
});

test('diff lists exactly the changed fields, excludes volatile ones, is deterministic', () => {
  const a = seal({schema: 'localsutra.x.v1', recordedAt: '1', startedAt: 's', keep: 1, same: 'a', arr: [1, 2], gone: true, 'a/b': {'c~d': 1}, e: [], o: {}});
  const b = seal({schema: 'localsutra.x.v1', recordedAt: '2', startedAt: 't', keep: 2, same: 'a', arr: [1, 3, 4], added: 'z', 'a/b': {'c~d': 2}, e: [], o: {}});
  const d = H.diffReports(a, b), d2 = H.diffReports(a, b);
  assert.deepEqual(d, d2);
  assert.deepEqual(d.changes.map(c => [c.path, c.kind]), [['/added', 'added'], ['/arr/1', 'changed'], ['/arr/2', 'added'], ['/a~1b/c~0d', 'changed'], ['/gone', 'removed'], ['/keep', 'changed']]);
  assert.match(d.excluded, /recordedAt/);
  assert.equal(H.diffReports(a, a).changeCount, 0);
  assert.throws(() => H.diffReports(null, b), /Two reports/);
  const deep = (n) => { let x = 1; for (let i = 0; i < n; i++) x = {k: x}; return x; };
  const dd = H.diffReports(deep(30), deep(31));
  assert.equal(dd.truncated, true);
  const big = H.diffReports({l: Array.from({length: 600}, (_, i) => i)}, {l: []});
  assert.equal(big.truncated, true);
});

test('regression rules and wording: speed + driver both present', () => {
  const a = hw(8e9, '551.1'), b = hw(5e9, '560.2');
  const sa = speedReport(100), sb = speedReport(70);
  const d = H.compareReports(sa, sb);
  assert.equal(d.regressions[0].rule, 'speed_drop');
  assert.equal(d.regressions[0].changePercent, -30);
  assert.match(d.regressions[0].explanation, /reports do not say why|do not say why/);
  const mem = H.compareReports(a, b);
  assert.deepEqual(mem.regressions.map(x => x.rule).sort(), ['driver_changed', 'free_memory_drop']);
  // speed and driver in one report pair -> sentence permitted
  const m1 = seal({schema: 'localsutra.measure.v1', tokensPerSecond: 100, gpu: {driver: 'A1'}}), m2 = seal({schema: 'localsutra.measure.v1', tokensPerSecond: 70, gpu: {driver: 'B2'}});
  const r = H.compareReports(m1, m2);
  const sp = r.regressions.find(x => x.rule === 'speed_drop');
  assert.match(sp.explanation, /^tokens\/s fell 30% after your driver changed from A1 to B2/);
  assert.match(sp.explanation, /does not prove/);
  // speed and model hash -> no causation
  const n1 = seal({schema: 'localsutra.measure.v1', tokensPerSecond: 100, modelSha256: 'aa'}), n2 = seal({schema: 'localsutra.measure.v1', tokensPerSecond: 50, modelSha256: 'bb'});
  const rn = H.compareReports(n1, n2);
  assert.ok(rn.regressions.some(x => x.rule === 'model_hash_changed'));
  assert.match(rn.regressions.find(x => x.rule === 'speed_drop').explanation, /do not show which one/);
  // thresholds: 14% speed drop and 19% memory drop are not flagged
  assert.equal(H.compareReports(speedReport(100), speedReport(86)).regressions.length, 0);
  assert.equal(H.compareReports(hw(100, 'x'), hw(81, 'x')).regressions.length, 0);
  const sha = H.compareReports(seal({schema: 'localsutra.model.v1', model: {sha256: 'a'}}), seal({schema: 'localsutra.model.v1', model: {sha256: 'b'}}));
  assert.equal(sha.regressions[0].rule, 'model_hash_changed');
});

test('regression rules: ports, wildcard bind, exposure, scan fingerprints, minimal summaries', () => {
  const a = seal({schema: 'localsutra.scan.v1', listening: [], exposed: false, bind: '127.0.0.1:1', findings: [{fingerprint: 'f1'}, {x: 1}]});
  const b = seal({schema: 'localsutra.scan.v1', listening: [11434], exposed: true, bind: '0.0.0.0:8080', findings: [{fingerprint: 'f1'}, {fingerprint: 'f2'}]});
  const rules = H.compareReports(a, b).regressions.map(x => x.rule);
  for (const r of ['new_listening_port', 'wildcard_bind', 'new_exposure', 'new_scan_findings']) assert.ok(rules.includes(r), r);
  const f = H.compareReports(a, b).regressions;
  for (const x of f) assert.ok(x.explanation.length > 10);
  assert.equal(H.compareReports(a, a).regressions.length, 0);
  const s1 = H.summariseReport(speedReport(100)), s2 = H.summariseReport(speedReport(50));
  assert.equal(H.compareReports(s1, s2).regressions[0].rule, 'speed_drop');
});

test('prune: keep per schema, max age, total cap; delete one and all', async () => {
  const dir = tmp();
  for (let i = 1; i <= 4; i++) await H.recordReport(dir, speedReport(i * 10), {now: clock(`2026-12-0${i}T10:00:00Z`)});
  await H.recordReport(dir, hw(1e9, 'd'), {now: clock('2026-12-05T10:00:00Z')});
  await assert.rejects(H.pruneHistory(dir, {keep: -1}), /keep/);
  const p = await H.pruneHistory(dir, {keep: 2});
  assert.equal(p.removed.length, 2);
  assert.equal((await H.listHistory(dir, {schema: 'localsutra.measure.v1'})).length, 2);
  const q = await H.pruneHistory(dir, {maxAgeDays: 7, now: clock('2026-12-20T00:00:00Z')});
  assert.equal(q.removed.length, 3);  // 12-03, 12-04, 12-05 older than 7 days
  assert.equal((await H.listHistory(dir)).length, 0);
  await H.recordReport(dir, speedReport(1), {now: clock('2026-12-01T10:00:00Z')});
  await H.recordReport(dir, speedReport(2), {now: clock('2026-12-02T10:00:00Z')});
  await H.recordReport(dir, speedReport(3), {now: clock('2026-12-03T10:00:00Z'), maxEntries: 2});
  assert.equal((await H.listHistory(dir)).length, 2);
  const [first] = await H.listHistory(dir);
  await assert.rejects(H.deleteHistory(dir, {all: true}), /--yes/);
  await assert.rejects(H.deleteHistory(dir, {}), /exactly one/);
  await assert.rejects(H.deleteHistory(dir, {id: 'localsutra.measure.v1/20200101T000000Z-aaaaaaaa'}), /No such/);
  assert.equal((await H.deleteHistory(dir, {id: first.id})).remaining, 1);
  const stray = path.join(dir, 'unrelated.txt');
  fs.writeFileSync(stray, 'mine');
  const del = await H.deleteHistory(dir, {all: true, yes: true});
  assert.equal(del.remaining, 0);
  assert.ok(fs.existsSync(stray), 'files the tool did not create survive');
  assert.ok(!fs.existsSync(path.join(dir, 'index.json')));
  fs.rmSync(dir, {recursive: true, force: true});
});

test('delete --all removes the empty folder it created', async () => {
  const dir = path.join(tmp(), 'h');
  await H.recordReport(dir, speedReport(1), {now: clock('2026-12-01T10:00:00Z')});
  await H.deleteHistory(dir, {all: true, yes: true});
  assert.ok(!fs.existsSync(dir));
  fs.rmSync(path.dirname(dir), {recursive: true, force: true});
});

test('never follows symlinks and never deletes outside the directory', async t => {
  const base = tmp(), dir = path.join(base, 'h'), outside = path.join(base, 'outside');
  fs.mkdirSync(outside);
  const victim = path.join(outside, 'victim.txt');
  fs.writeFileSync(victim, 'keep me');
  const e = await H.recordReport(dir, speedReport(5), {now: clock('2026-12-01T10:00:00Z')});
  const file = path.join(dir, e.schema, `${e.id.split('/')[1]}.json`);
  fs.rmSync(file);
  if (trySymlink(t, victim, file)) {
    const r = await H.deleteHistory(dir, {all: true, yes: true});
    assert.deepEqual(r.skipped, [e.id]);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'keep me');
    await assert.rejects(H.showHistory(dir, e.id), /bounded regular file/);
  }
  const link = path.join(base, 'linkdir');
  if (trySymlink(t, outside, link, 'junction')) {
    await assert.rejects(H.recordReport(link, speedReport(1)), /real directory/);
    await assert.rejects(H.listHistory(link), /real directory/);
  }
  fs.rmSync(base, {recursive: true, force: true});
});

test('corrupt index and missing directory are refused', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'index.json'), '{"schema":"x"}');
  await assert.rejects(H.listHistory(dir), /corrupt/);
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({schema: 'localsutra.historyindex.v1', entries: [{id: '../../x'}]}));
  await assert.rejects(H.listHistory(dir), /corrupt/);
  await assert.rejects(H.listHistory(path.join(dir, 'nope')), /does not exist/);
  fs.writeFileSync(path.join(dir, 'afile'), 'x');
  await assert.rejects(H.listHistory(path.join(dir, 'afile')), /real directory/);
  assert.equal(H.resolveHistoryDir(undefined, {}), null);
  assert.equal(H.resolveHistoryDir(undefined, {LOCALSUTRA_HISTORY_DIR: dir}), path.resolve(dir));
  assert.equal(H.resolveHistoryDir(true, {}), null);
  assert.throws(() => H.resolveHistoryDir('a\0b'), /short path/);
  await assert.rejects(H.initHistory(''), /required/);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('trend table and spark', async () => {
  const dir = tmp();
  assert.equal(H.spark([]), '');
  assert.equal(H.spark([5, 5]).length, 2);
  assert.equal(H.spark([1, 8, NaN]).length, 2);
  await assert.rejects(H.trend(path.join(dir, 'missing')), /does not exist/);
  await H.initHistory(dir);
  assert.equal((await H.trend(dir)).metric, null);
  for (const [i, v] of [10, 20, 5].entries()) await H.recordReport(dir, speedReport(v), {now: clock(`2026-12-0${i + 1}T10:00:00Z`)});
  const t = await H.trend(dir, {schema: 'localsutra.measure.v1'});
  assert.equal(t.points.length, 3);
  assert.equal(t.spark.length, 3);
  assert.match(t.metric, /tokensPerSecond/);
  assert.equal((await H.trend(dir, {schema: 'localsutra.measure.v1', metric: '/nope'})).points[0].value, null);
  await H.recordReport(dir, hw(1e9, 'd'), {now: clock('2026-12-06T10:00:00Z')});
  await H.recordReport(dir, hw(2e9, 'd'), {now: clock('2026-12-07T10:00:00Z')});
  assert.match((await H.trend(dir, {schema: 'localsutra.hardware.v1'})).metric, /freeRamBytes/);
  await H.recordReport(dir, seal({schema: 'localsutra.fit.v1', a: 'x'}), {now: clock('2026-12-08T10:00:00Z')});
  await H.recordReport(dir, seal({schema: 'localsutra.fit.v1', a: 'y'}), {now: clock('2026-12-09T10:00:00Z')});
  assert.equal((await H.trend(dir, {schema: 'localsutra.fit.v1'})).note, 'No speed or memory field found');
  const rep = await H.buildHistoryReport(dir, {action: 'list'});
  assert.equal(rep.trends.length, 2);
  const out = formats(rep);
  assert.match(out.html, /Trend/);
  assert.match(out.md, /tokensPerSecond/);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('module source has no network access code', () => {
  const src = fs.readFileSync(new URL('../packages/core/history.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bfetch\b/);
  assert.doesNotMatch(src, /from\s+['"](node:)?(http|https|http2|net|tls|dns|dgram|child_process|worker_threads)['"]/);
  assert.doesNotMatch(src, /import\(\s*['"](node:)?(http|https|net|tls|dns|dgram)/);
  assert.doesNotMatch(src, /\bhttps?:\/\//);
});

test('CLI: init, record, list, show, diff, prune, delete end to end', async () => {
  const dir = path.join(tmp(), 'h'), work = tmp();
  const f1 = path.join(work, 'a.json'), f2 = path.join(work, 'b.json');
  fs.writeFileSync(f1, JSON.stringify(speedReport(100)));
  fs.writeFileSync(f2, JSON.stringify(speedReport(60)));
  const run = async (...args) => {
    const lines = [];
    const orig = console.log;
    console.log = (...x) => lines.push(x.join(' '));
    try { await main(['history', '--json', ...args]); } finally { console.log = orig; }
    return lines.length ? JSON.parse(lines.join('\n')) : null;
  };
  const init = await run('--action', 'init', '--history-dir', dir);
  assert.equal(init.schema, 'localsutra.history.v1');
  assert.ok(verifySeal(init));
  const rec = await run('--action', 'record', '--history-dir', dir, '--report', f1);
  assert.equal(rec.recorded.duplicate, false);
  const rec2 = await run('--action', 'record', '--history-dir', dir, '--report', f2, '--privacy', 'minimal');
  const list = await run('--action', 'list', '--history-dir', dir);
  assert.equal(list.entryCount, 2);
  const shown = await run('--action', 'show', '--history-dir', dir, '--id', rec.recorded.id);
  assert.equal(shown.shownReport.schema, 'localsutra.measure.v1');
  const diff = await run('--action', 'diff', '--history-dir', dir, '--a', rec.recorded.id, '--b', rec2.recorded.id);
  assert.equal(diff.schema, 'localsutra.historydiff.v1');
  const fileDiff = await run('--action', 'diff', '--a', f1, '--b', f2);
  assert.equal(fileDiff.regressions[0].rule, 'speed_drop');
  assert.match(formats(fileDiff).html, /speed_drop/);
  const pr = await run('--action', 'prune', '--history-dir', dir, '--keep', '1');
  assert.equal(pr.pruned.removed.length, 1);
  await assert.rejects(run('--action', 'prune', '--history-dir', dir), /--keep/);
  await assert.rejects(run('--action', 'delete', '--history-dir', dir, '--all'), /--yes/);
  await assert.rejects(run('--action', 'delete', '--history-dir', dir), /--id/);
  await assert.rejects(run('--action', 'list'), /History is off/);
  await assert.rejects(run('--action', 'bogus', '--history-dir', dir), /--action must be/);
  await assert.rejects(run('--action', 'record', '--history-dir', dir, '--report', f1, '--privacy', 'x'), /full or minimal/);
  await assert.rejects(run('--action', 'diff', '--a', f1), /--b is required/);
  await assert.rejects(run('--action', 'show', '--history-dir', dir, '--id', 'localsutra.measure.v1/20200101T000000Z-aaaaaaaa'), /No such/);
  const bad = path.join(work, 'bad.json');
  fs.writeFileSync(bad, JSON.stringify({schema: 'localsutra.measure.v1', evidence: {algorithm: 'sha256', sha256: 'a'.repeat(64)}}));
  await assert.rejects(run('--action', 'record', '--history-dir', dir, '--report', bad), /seal/);
  await assert.rejects(run('--action', 'diff', '--a', bad, '--b', f1), /seal/);
  const one = await run('--action', 'delete', '--history-dir', dir, '--id', (await H.listHistory(dir))[0].id);
  assert.equal(one.deleted.removed.length, 1);
  await run('--action', 'record', '--history-dir', dir, '--report', f1);
  const del = await run('--action', 'delete', '--history-dir', dir, '--all', '--yes');
  assert.equal(del.enabled, false);
  assert.ok(formats(rec).html.includes('Recorded'));
  assert.ok(formats(del).md.includes('Deleted'));
  assert.ok(formats(pr).md.includes('Pruned'));
  fs.rmSync(path.dirname(dir), {recursive: true, force: true});
  fs.rmSync(work, {recursive: true, force: true});
});

test('report plugins render empty and populated shapes', () => {
  const same = H.compareReports(speedReport(1), speedReport(1));
  assert.match(formats(same).md, /No fields changed/);
  assert.match(formats(same).md, /NO REGRESSION RULE TRIGGERED/);
  const fp = H.compareReports(seal({schema: 'localsutra.scan.v1', findings: []}), seal({schema: 'localsutra.scan.v1', findings: [{fingerprint: 'q'}]}));
  assert.match(formats(fp).md, /new_scan_findings/);
  const off = seal({schema: 'localsutra.history.v1', action: 'list', enabled: false, location: null, entryCount: 0, entries: [], trends: [], limitations: ['x']});
  assert.match(formats(off).md, /none/);
  const odd = seal({schema: 'localsutra.history.v1', action: 'list', enabled: true, location: 'h', entryCount: 0, trends: [{schema: 's', metric: 'm', spark: '.', points: [{recordedAt: 't', value: null}]}], limitations: []});
  assert.match(formats(odd).md, /unknown/);
});
