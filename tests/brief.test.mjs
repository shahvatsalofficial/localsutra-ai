// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {seal, verifySeal, loadJSON} from '../packages/core/util.mjs';
import {brief, ask, watchSchedule, BRIEF_SCHEMA, ASK_SCHEMA} from '../packages/core/brief.mjs';
import {respondIntelMcp, serveIntelMcp, handleIntelCall, createIntelMcpContext, TOOLS} from '../packages/mcp/intel-server.mjs';
import briefCmd from '../packages/cli/commands/brief.mjs';
import askCmd from '../packages/cli/commands/ask.mjs';
import watchCmd from '../packages/cli/commands/watch.mjs';
import briefSchema from '../packages/reporting/schemas/brief.mjs';
import askSchema from '../packages/reporting/schemas/ask.mjs';
import {formats} from '../packages/reporting/index.mjs';
import {PassThrough} from 'node:stream';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'fixtures', 'intel', 'brief');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ls-brief-'));

const helpers = {
  UsageError: class UsageError extends Error {},
  UnsafeError: class UnsafeError extends Error {},
  required: (o, k) => o[k],
  loadJSON: p => loadJSON(p),
  root: ROOT
};

async function sealedFixture(name) {
  const raw = JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'));
  return seal(raw);
}

test('brief lists exact new items on changed fixture pair', async () => {
  const previous = await sealedFixture('previous-stack.json');
  const current = await sealedFixture('current-stack.json');
  const r = brief(previous, current);
  assert.equal(r.schema, BRIEF_SCHEMA);
  assert.ok(verifySeal(r));
  assert.deepEqual(r.newAdvisories.map(x => x.id).sort(), ['CVE-2024-KEV-UPGRADE', 'CVE-2025-KEV-NEW', 'CVE-2025-NEW-ADVISORY'].sort());
  assert.deepEqual(r.newlyKev.map(x => x.id).sort(), ['CVE-2024-KEV-UPGRADE', 'CVE-2025-KEV-NEW'].sort());
  assert.equal(r.eolReached.length, 1);
  assert.equal(r.eolReached[0].id, 'legacy-ui');
  assert.equal(r.modelHashChanges.length, 1);
  assert.equal(r.modelHashChanges[0].id, 'models/demo.gguf');
  assert.equal(r.summary.changeCount, 7);
  const blocks = formats(r).md;
  assert.match(blocks, /localsutra\.brief\.v1/);
});

test('ask answers from bundle only with bundle date and unknown version', () => {
  const bundle = JSON.parse(fs.readFileSync(path.join(FIX, 'bundle-sample.json'), 'utf8'));
  const inventory = seal({schema: 'localsutra.inventory.v1', components: [{id: 'llama-cpp-python', name: 'llama-cpp-python', version: '0.2.50', label: 'user-supplied'}]});
  const r = ask('is my llama.cpp build vulnerable?', {bundle, inventory});
  assert.equal(r.schema, ASK_SCHEMA);
  const llamaCpp = r.matches.find(m => m.product === 'llama.cpp');
  assert.ok(llamaCpp);
  assert.match(llamaCpp.answer, /no known issue in bundle dated 2026-12-10/);
  const vague = ask('is anything wrong?', {bundle, inventory});
  assert.ok(vague.unknown.some(u => /infer which product/i.test(u)));
  const py = ask('is llama-cpp-python vulnerable?', {bundle, inventory: {components: []}});
  assert.ok(py.unknown.some(u => /unknown/i.test(u)));
});

test('watchSchedule returns review text and only writes with write flag', async () => {
  const textOnly = await watchSchedule({platform: 'linux', command: 'node packages/cli/index.mjs brief --previous a.json --current b.json', outFile: path.join(tmp(), 'out.json')});
  assert.match(textOnly.unitText, /LocalSutra intel watch/);
  assert.equal(textOnly.writeApplied, false);
  const dir = tmp();
  const outFile = path.join(dir, 'reports', 'intel.json');
  const written = await watchSchedule({platform: 'windows', command: 'localsutra brief', outFile, write: true});
  assert.equal(written.writeApplied, true);
  assert.ok(fs.existsSync(written.scheduleFile));
});

test('MCP refuses write and network methods; tools are read-only', () => {
  const ctx = createIntelMcpContext({stack: JSON.parse(fs.readFileSync(path.join(FIX, 'current-stack.json'), 'utf8'))});
  const denied = respondIntelMcp(ctx, {jsonrpc: '2.0', id: 1, method: 'resources/write', params: {}});
  assert.equal(denied.error.code, -32601);
  const net = respondIntelMcp(ctx, {jsonrpc: '2.0', id: 2, method: 'http/fetch', params: {}});
  assert.equal(net.error.code, -32601);
  const listed = respondIntelMcp(ctx, {jsonrpc: '2.0', id: 3, method: 'tools/list'});
  assert.equal(listed.result.tools.length, TOOLS.length);
  const status = JSON.parse(respondIntelMcp(ctx, {jsonrpc: '2.0', id: 4, method: 'tools/call', params: {name: 'stack_status', arguments: {}}}).result.content[0].text);
  assert.equal(status.bundleDate, '2026-12-10');
  assert.ok(status.advisoryFindings >= 1);
  const expo = JSON.parse(respondIntelMcp(ctx, {jsonrpc: '2.0', id: 5, method: 'tools/call', params: {name: 'exposure_report', arguments: {}}}).result.content[0].text);
  assert.equal(expo.listeners.length, 1);
  const noExpo = JSON.parse(respondIntelMcp(createIntelMcpContext({stack: {schema: 'localsutra.intel-stack.v1'}}), {jsonrpc: '2.0', id: 6, method: 'tools/call', params: {name: 'exposure_report'}}).result.content[0].text);
  assert.ok(noExpo.unknown.length);
  assert.throws(() => handleIntelCall(ctx, 'write_file', {}), /Unknown tool/);
});

test('CLI brief and ask load sealed fixtures', async () => {
  const dir = tmp();
  const prev = path.join(dir, 'prev.json');
  const cur = path.join(dir, 'cur.json');
  fs.writeFileSync(prev, JSON.stringify(await sealedFixture('previous-stack.json'), null, 2));
  fs.writeFileSync(cur, JSON.stringify(await sealedFixture('current-stack.json'), null, 2));
  const report = await briefCmd.run({previous: prev, current: cur}, helpers);
  assert.equal(report.newAdvisories.length, 3);
  const bundlePath = path.join(FIX, 'bundle-sample.json');
  const inv = path.join(dir, 'inv.json');
  fs.writeFileSync(inv, JSON.stringify(seal({schema: 'localsutra.inventory.v1', components: [{id: 'llama-cpp-python', name: 'llama-cpp-python', version: '0.2.50'}]}), null, 2));
  const asked = await askCmd.run({question: 'llama-cpp-python advisory', bundle: bundlePath, inventory: inv}, helpers);
  assert.equal(asked.matches[0].product, 'llama-cpp-python');
  fs.rmSync(dir, {recursive: true, force: true});
});

test('brief rejects hostile and unsupported shapes', () => {
  assert.throws(() => brief(null, {schema: 'localsutra.intel-stack.v1'}), /object/);
  assert.throws(() => brief({schema: 'localsutra.fit.v1'}, {schema: 'localsutra.intel-stack.v1'}), /Unsupported/);
});

test('brief reads top-level findings array on stack snapshots', () => {
  const prev = seal({schema: 'localsutra.intel-stack.v1', findings: [{id: 'Z', component: 'z', kev: false}], inventory: {components: [], models: []}});
  const cur = seal({schema: 'localsutra.intel-stack.v1', findings: [{id: 'Z', component: 'z', kev: false}, {id: 'Y', component: 'y', kev: false}], inventory: {components: [], models: []}});
  assert.equal(brief(prev, cur).newAdvisories[0].id, 'Y');
});

test('brief accepts localsutra.advisories.v1 shaped snapshots', () => {
  const prev = seal({schema: 'localsutra.advisories.v1', findings: [{id: 'A', component: 'x', kev: false}]});
  const cur = seal({schema: 'localsutra.advisories.v1', findings: [{id: 'A', component: 'x', kev: true}], bundleDate: '2026-12-11'});
  const r = brief(prev, cur);
  assert.equal(r.newlyKev.length, 1);
  assert.equal(r.newAdvisories.length, 0);
});

test('watchSchedule covers darwin and refuses write without out-file', async () => {
  const darwin = await watchSchedule({platform: 'darwin', command: 'localsutra brief', outFile: '/tmp/x.log'});
  assert.match(darwin.unitText, /<plist/);
  await assert.rejects(watchSchedule({platform: 'linux', command: 'localsutra brief', write: true}), /--out-file/);
  await assert.rejects(watchSchedule({platform: 'zos', command: 'localsutra brief'}), /platform/);
});

test('MCP handler covers initialize, ping, advisories_for, and malformed JSON', async () => {
  const ctx = createIntelMcpContext();
  const init = respondIntelMcp(ctx, {jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion: '2024-11-05'}});
  assert.equal(init.result.protocolVersion, '2024-11-05');
  const ping = respondIntelMcp(ctx, {jsonrpc: '2.0', id: 2, method: 'ping'});
  assert.deepEqual(ping.result, {});
  assert.equal(respondIntelMcp(ctx, {jsonrpc: '2.0', method: 'notifications/initialized'}), null);
  const missing = respondIntelMcp(ctx, {jsonrpc: '2.0', id: 9, method: 'nope'});
  assert.equal(missing.error.code, -32601);
  const emptyStack = JSON.parse(respondIntelMcp(ctx, {jsonrpc: '2.0', id: 3, method: 'tools/call', params: {name: 'stack_status'}}).result.content[0].text);
  assert.deepEqual(emptyStack.unknown, ['stack snapshot not configured']);
  const stack = JSON.parse(fs.readFileSync(path.join(FIX, 'current-stack.json'), 'utf8'));
  const ctx2 = createIntelMcpContext({stack});
  const adv = JSON.parse(respondIntelMcp(ctx2, {jsonrpc: '2.0', id: 4, method: 'tools/call', params: {name: 'advisories_for', arguments: {component: 'langflow'}}}).result.content[0].text);
  assert.equal(adv.findings.length, 1);
  const bundle = JSON.parse(fs.readFileSync(path.join(FIX, 'bundle-sample.json'), 'utf8'));
  const askPayload = handleIntelCall(createIntelMcpContext({bundle, inventory: {components: []}}), 'ask', {question: 'langflow kev'});
  assert.ok(askPayload.bundleDate);
  const badTool = respondIntelMcp(ctx2, {jsonrpc: '2.0', id: 5, method: 'tools/call', params: {name: 'not_real'}});
  assert.equal(badTool.error.code, -32602);
  const input = new PassThrough();
  const output = new PassThrough();
  let out = '';
  output.on('data', c => { out += c; });
  const rl = serveIntelMcp(ctx, {input, output});
  input.write('{not json}\n');
  await new Promise(r => setTimeout(r, 20));
  assert.match(out, /Parse error/);
  rl.close();
});

test('reporting schema blocks render brief and ask reports', () => {
  const b = brief(seal({schema: 'localsutra.intel-stack.v1', recordedAt: '2026-12-01T00:00:00Z', advisories: {findings: []}, inventory: {components: [], models: []}}),
    seal({schema: 'localsutra.intel-stack.v1', recordedAt: '2026-12-02T00:00:00Z', advisories: {findings: [{id: 'N', component: 'c', kev: false}]}, inventory: {components: [], models: []}}));
  assert.ok(briefSchema.blocks(b).length > 2);
  const a = ask('langflow', {bundle: JSON.parse(fs.readFileSync(path.join(FIX, 'bundle-sample.json'), 'utf8')), inventory: {components: [{id: 'langflow', name: 'langflow', version: '1.0'}]}});
  assert.ok(askSchema.blocks(a).length > 2);
});

test('watch CLI returns schedule text', async () => {
  const r = await watchCmd.run({'install-schedule': true, command: 'localsutra brief', platform: 'linux', 'out-file': path.join(tmp(), 'r.json')}, helpers);
  assert.match(r.unitText, /systemctl|OnCalendar|15 3 \* \* 0/);
  await assert.rejects(watchCmd.run({}, helpers), /install-schedule/);
  await assert.rejects(watchCmd.run({'install-schedule': true, command: 'localsutra brief', platform: 'zos'}, helpers), /platform/);
});

test('CLI brief and ask surface seal and read errors', async () => {
  const dir = tmp();
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, JSON.stringify(seal({schema: 'localsutra.intel-stack.v1', advisories: {findings: []}, inventory: {components: [], models: []}})).slice(0, -2));
  await assert.rejects(briefCmd.run({previous: bad, current: bad}, helpers), /--previous/);
  await assert.rejects(askCmd.run({question: 'x'}, helpers), /--bundle/);
  const invBad = path.join(dir, 'inv.json');
  const tampered = seal({schema: 'localsutra.inventory.v1', components: []});
  tampered.evidence.sha256 = 'f'.repeat(64);
  fs.writeFileSync(invBad, JSON.stringify(tampered));
  await assert.rejects(askCmd.run({question: 'ollama', bundle: path.join(FIX, 'bundle-sample.json'), inventory: invBad}, helpers), /Inventory seal invalid/);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('MCP branches: invalid request, empty advisories, broken stack tool errors', () => {
  const ctx = createIntelMcpContext({stack: {schema: 'localsutra.intel-stack.v1'}});
  const invalid = respondIntelMcp(ctx, {jsonrpc: '1.0', id: 1, method: 'ping'});
  assert.equal(invalid.error.code, -32600);
  const noDate = JSON.parse(respondIntelMcp(createIntelMcpContext({stack: {schema: 'localsutra.intel-stack.v1', advisories: {findings: []}, inventory: {components: [], models: []}}}), {jsonrpc: '2.0', id: 2, method: 'tools/call', params: {name: 'stack_status'}}).result.content[0].text);
  assert.ok(noDate.unknown.includes('bundle freshness date unknown in snapshot'));
  const none = JSON.parse(respondIntelMcp(createIntelMcpContext({stack: JSON.parse(fs.readFileSync(path.join(FIX, 'current-stack.json'), 'utf8'))}), {jsonrpc: '2.0', id: 3, method: 'tools/call', params: {name: 'advisories_for', arguments: {component: 'does-not-exist'}}}).result.content[0].text);
  assert.ok(none.unknown.length);
  const broken = respondIntelMcp(createIntelMcpContext({stack: {schema: 'localsutra.fit.v1'}}), {jsonrpc: '2.0', id: 4, method: 'tools/call', params: {name: 'stack_status'}});
  assert.equal(broken.result.isError, true);
  const initDefault = respondIntelMcp(ctx, {jsonrpc: '2.0', id: 5, method: 'initialize', params: {protocolVersion: '2099-01-01'}});
  assert.equal(initDefault.result.protocolVersion, '2025-06-18');
});

test('brief inventory-only snapshots and invalid recordedAt are refused', () => {
  const a = 'a'.repeat(64);
  const b = 'b'.repeat(64);
  const prev = seal({schema: 'localsutra.inventory.v1', recordedAt: '2026-12-01T00:00:00Z', components: [], models: [{id: 'm', path: 'm', sha256: a, label: 'measured'}]});
  const cur = seal({schema: 'localsutra.inventory.v1', recordedAt: '2026-12-10T00:00:00Z', components: [], models: [{id: 'm', path: 'm', sha256: b, label: 'measured'}]});
  assert.equal(brief(prev, cur).modelHashChanges.length, 1);
  assert.throws(() => brief(
    seal({schema: 'localsutra.intel-stack.v1', recordedAt: 'not-a-date', advisories: {findings: []}, inventory: {components: [], models: []}}),
    seal({schema: 'localsutra.intel-stack.v1', recordedAt: '2026-12-01T00:00:00Z', advisories: {findings: []}, inventory: {components: [], models: []}})
  ), /date/);
  const empty = brief(
    seal({schema: 'localsutra.intel-stack.v1', recordedAt: '2026-12-01T00:00:00Z', inventory: {components: [], models: []}}),
    seal({schema: 'localsutra.intel-stack.v1', recordedAt: '2026-12-02T00:00:00Z', inventory: {components: [], models: []}})
  );
  assert.equal(empty.summary.changeCount, 0);
});

test('CLI trust-unsealed bypasses seal checks', async () => {
  const dir = tmp();
  const tampered = seal({schema: 'localsutra.intel-stack.v1', recordedAt: '2026-12-01T00:00:00Z', advisories: {findings: []}, inventory: {components: [], models: []}});
  tampered.evidence.sha256 = 'c'.repeat(64);
  const p = path.join(dir, 'p.json');
  const c = path.join(dir, 'c.json');
  fs.writeFileSync(p, JSON.stringify(tampered));
  fs.writeFileSync(c, JSON.stringify(tampered));
  await briefCmd.run({previous: p, current: c, 'trust-unsealed': true}, helpers);
  await askCmd.run({question: 'llama-cpp-python', bundle: path.join(FIX, 'bundle-sample.json'), inventory: p, 'trust-unsealed': true}, helpers);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('ask handles KEV-listed bundle matches and empty schema branches', () => {
  const bundle = JSON.parse(fs.readFileSync(path.join(FIX, 'bundle-sample.json'), 'utf8'));
  const kev = ask('langflow status', {bundle, inventory: {components: [{id: 'langflow', name: 'langflow', version: '1.2'}]}});
  assert.equal(kev.matches[0].kevListed, true);
  const py = ask('llama-cpp-python patch', {bundle, inventory: {components: [{id: 'llama-cpp-python', name: 'llama-cpp-python', version: '0.2.50'}]}});
  assert.ok(py.matches[0].matchedAdvisories >= 1);
  assert.equal(py.matches[0].kevListed, false);
  const emptyAsk = askSchema.blocks({schema: ASK_SCHEMA, question: 'x', bundleDate: 'd', bundleSource: 's', matches: [], unknown: ['u'], limitations: ['l']});
  assert.ok(emptyAsk.some(b => b.t === 'note'));
  const filledAsk = askSchema.blocks({schema: ASK_SCHEMA, question: 'q', bundleDate: 'd', bundleSource: 's', matches: [{product: 'p', installedVersion: '1', answer: 'a', matchedAdvisories: 2, kevListed: true, bundleDate: 'd'}], unknown: [], limitations: ['l']});
  assert.ok(filledAsk.some(b => b.t === 'table'));
  const emptyBrief = briefSchema.blocks({schema: BRIEF_SCHEMA, notice: 'n', summary: {changeCount: 0}, newAdvisories: [], newlyKev: [], eolReached: [], modelHashChanges: [], inputs: {}, limitations: ['l']});
  assert.ok(emptyBrief.some(b => b.x === 'New advisories: none.'));
});