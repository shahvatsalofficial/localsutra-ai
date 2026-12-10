// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {profileHost} from '../packages/core/hardware.mjs';
import {fleetMerge, whichCanRun, fleetToCsv, fleetToJson, csvCell, machineFromProfile, MAX_REPORTS} from '../packages/core/fleet.mjs';
import {validatePolicy, evaluatePolicy, evaluatePolicyDetailed, compareVersions, parseVersion, globMatch, normalizeListeners, policyCheckReport} from '../packages/core/policy.mjs';
import {seal, verifySeal} from '../packages/core/util.mjs';
import {main} from '../packages/cli/index.mjs';
import {deps as checkDeps} from '../packages/cli/commands/check.mjs';
import {trySymlink} from './helpers.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-fleet-'));
test.after(() => fs.rmSync(tmp, {recursive: true, force: true}));

const sys = (ram, free, cpu, platform = 'linux', arch = 'x64') => ({platform: () => platform, arch: () => arch, totalmem: () => ram, freemem: () => free, cpus: () => [{model: cpu}, {}], release: () => '6.0'});
const disk = () => ({freeBytes: 100e9});
function profile(i, {ram = 16e9, free = 8e9, gpu = null, tools = [], platform, arch, cpu} = {}) {
  return profileHost({
    system: sys(ram, free, cpu ?? `CPU ${i}`, platform, arch),
    commands: n => tools.includes(n) || (gpu !== null && n === 'nvidia-smi'),
    exec: () => `${gpu?.name ?? 'RTX Test'}, ${gpu?.mb ?? 8192}, ${gpu?.freeMb ?? 7000}, 551.23\n`,
    disk
  });
}
async function cli(args) {
  const lines = [], orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try { await main(args); } finally { console.log = orig; }
  return lines.join('\n');
}
const write = (name, x) => { const f = path.join(tmp, name); fs.writeFileSync(f, typeof x === 'string' ? x : JSON.stringify(x)); return f; };
const edited = r => { const c = structuredClone(r); c.profile.ramBytes += 1e9; return c; };

test('fleetMerge: accepts sealed, refuses unsealed, dedupes, summarises', () => {
  const a = profile(1, {ram: 8e9, free: 4e9, tools: ['ollama']});
  const b = profile(2, {ram: 32e9, free: 20e9, gpu: {name: 'GeForce RTX 4090', mb: 24576, freeMb: 20000}, tools: ['ollama', 'llama-server']});
  const c = profile(3, {ram: 64e9, free: 40e9, platform: 'darwin', arch: 'arm64'});
  const bad = edited(a);
  const fleet = fleetMerge([{name: 'a.json', report: a}, {name: 'b.json', report: b}, {name: 'c.json', report: c}, {name: 'dup.json', report: structuredClone(a)}, {name: 'bad.json', report: bad}, {name: 'x.json', report: seal({schema: 'localsutra.audit.v1'})}, 42, {name: 'junk', report: {}}, {name: 'r', readError: 'Could not read: x'}]);
  assert.ok(verifySeal(JSON.parse(JSON.stringify(fleet))));
  assert.equal(fleet.schema, 'localsutra.fleet.v1');
  assert.deepEqual(fleet.machines.map(m => m.name), ['a.json', 'b.json', 'c.json']);
  assert.equal(fleet.inputs.accepted, 3); assert.equal(fleet.inputs.duplicates, 1); assert.equal(fleet.inputs.refused, 5);
  assert.deepEqual(fleet.duplicates, [{name: 'dup.json', duplicateOf: 'a.json'}]);
  assert.ok(fleet.refused.some(r => r.name === 'bad.json' && /seal does not match/.test(r.reason)));
  assert.ok(fleet.refused.some(r => /not accepted/.test(r.reason)));
  assert.ok(fleet.refused.some(r => r.name === 'r'));
  const s = fleet.summary;
  assert.equal(s.machines, 3);
  assert.equal(s.ramGB.min, 8); assert.equal(s.ramGB.median, 32); assert.equal(s.ramGB.max, 64);
  assert.deepEqual(s.ramGB.distribution, {'<8 GB': 0, '8-15 GB': 1, '16-31 GB': 0, '32-63 GB': 1, '64+ GB': 1});
  assert.equal(s.vramGB.distribution['24+ GB'], 1); assert.equal(s.vramGB.distribution['none or unknown'], 2);
  assert.deepEqual(s.osMix, {'darwin/arm64': 1, 'linux/x64': 2});
  assert.equal(s.gpuVendors.nvidia, 1); assert.equal(s.toolsPresent.ollama, 2); assert.equal(s.toolsPresent.llamaServer, 0 + (b.profile.tools.llamaServer ? 1 : 0));
  assert.equal(s.trust.sealed, 3);
});

test('fleetMerge: trustUnsealed marks unverified, caps and order independence', () => {
  const a = profile(1), e = edited(profile(2));
  const trusted = fleetMerge([{name: 'e', report: e}, {name: 'a', report: a}], {trustUnsealed: true});
  assert.deepEqual(trusted.machines.map(m => [m.name, m.trust]), [['a', 'sealed'], ['e', 'unverified']]);
  const capped = fleetMerge([a, profile(2), profile(3)], {maxReports: 2});
  assert.equal(capped.inputs.accepted, 2); assert.equal(capped.inputs.overCap, 1);
  assert.equal(fleetMerge([a], {maxReports: 1e9}).inputs.maxReports, MAX_REPORTS);
  assert.equal(fleetMerge([a], {notRead: 7}).inputs.overCap, 7);
  const b = profile(2);
  const one = fleetMerge([{name: 'a', report: a}, {name: 'b', report: b}]), two = fleetMerge([{name: 'b', report: b}, {name: 'a', report: a}]);
  assert.deepEqual(one.machines.map(m => m.id), two.machines.map(m => m.id));
  assert.throws(() => fleetMerge('no'), /array/);
  assert.equal(fleetMerge([]).summary.ramGB, null);
  const many = fleetMerge(Array.from({length: 205}, (_, i) => ({name: `n${i}`, readError: 'bad'})));
  assert.equal(many.refused.length, 200); assert.equal(many.refusedListTruncated, true); assert.equal(many.inputs.refused, 205);
});

test('fleetMerge: fit and exposure attach by profile hash, hostile values are cleaned', () => {
  const a = profile(1, {ram: 16e9, free: 12e9});
  const fleet0 = fleetMerge([a]);
  const hash = fleet0.machines[0].profileSha256;
  const fit = seal({schema: 'localsutra.fit.v1', inputs: {profileSha256: hash}, model: {id: 'm7'}, estimate: {fitCategory: 'tight'}});
  const expo = seal({schema: 'localsutra.exposure.v1', inputs: {profileSha256: hash}, listeners: [{}, {}]});
  const stray = seal({schema: 'localsutra.fit.v1', inputs: {profileSha256: 'f'.repeat(64)}});
  const f = fleetMerge([a, fit, expo, stray, {...fit, model: {id: 'tampered'}}]);
  assert.deepEqual(f.machines[0].fit, {model: 'm7', category: 'tight'}); assert.deepEqual(f.machines[0].exposure, {listeners: 2});
  assert.equal(f.inputs.attachments.attached, 2); assert.equal(f.inputs.attachments.unmatched, 1); assert.equal(f.inputs.refused, 1);
  const hostile = structuredClone(a);
  hostile.profile.cpuModel = '=HYPERLINK("http://x")\u202e';
  hostile.profile.gpu = {status: 'detected', devices: [{name: 'Radeon <b>X</b>', vramBytes: 4e9}], vramBytes: 4e9};
  hostile.profile.tools = 'nope';
  const sealed = seal({...(({evidence, ...r}) => r)(hostile)});
  const m = fleetMerge([sealed]).machines[0];
  assert.equal(m.gpuVendor, 'amd'); assert.deepEqual(m.tools, {ollama: false, llamaServer: false, nvidiaSmi: false});
  assert.ok(!m.cpuModel.includes('\u202e'));
  const odd = machineFromProfile({profileSha256: 'a'.repeat(64), trust: 'sealed', report: {profile: {gpu: {status: 'detected', devices: [{vendor: 'Apple', name: 'M3'}, {name: 'Intel Arc'}, 'x']}, cpuLogical: -3}}}, 'odd');
  assert.equal(odd.gpuVendor, 'apple'); assert.equal(odd.cpuLogical, null);
  const none = machineFromProfile({profileSha256: 'b'.repeat(64), trust: 'sealed', report: {profile: {gpu: 'x'}}}, 'none');
  assert.equal(none.gpuVendor, 'none_or_unknown');
  assert.equal(machineFromProfile({profileSha256: 'c'.repeat(64), trust: 'sealed', report: {profile: {gpu: {status: 'detected', source: 'nvidia-smi', devices: []}}}}, 'n').gpuVendor, 'nvidia');
  assert.equal(machineFromProfile({profileSha256: 'd'.repeat(64), trust: 'sealed', report: {profile: {gpu: {status: 'detected', devices: [{name: 'Unnamed'}]}}}}, 'n').gpuVendor, 'unknown');
  assert.equal(machineFromProfile({profileSha256: 'e'.repeat(64), trust: 'sealed', report: {profile: {gpu: {status: 'detected', devices: [{name: 'Quadro'}]}}}}, 'n').gpuVendor, 'nvidia');
  assert.equal(machineFromProfile({profileSha256: 'f'.repeat(64), trust: 'sealed', report: {profile: {gpu: {status: 'detected', devices: [{name: 'Intel Iris'}]}}}}, 'n').gpuVendor, 'intel');
});

test('whichCanRun: sorted by category, uses fitModel', () => {
  const big = profile(1, {ram: 64e9, free: 56e9, gpu: {name: 'RTX Big', mb: 24576, freeMb: 24000}});
  const mid = profile(2, {ram: 16e9, free: 12e9});
  const small = profile(3, {ram: 8e9, free: 4e9});
  const fleet = fleetMerge([{name: 'small', report: small}, {name: 'big', report: big}, {name: 'mid', report: mid}]);
  const model = {parametersB: 7, bitsPerWeight: 4, contextTokens: 4096, kvBytesPerToken: 131072};
  const r = whichCanRun(fleet, model);
  assert.deepEqual(r.results.map(x => x.name), ['big', 'mid', 'small']);
  assert.deepEqual(r.results.map(x => x.category), ['fits_comfortably', 'fits_comfortably', 'does_not_fit']);
  assert.equal(r.results[0].vram, 'fits_vram'); assert.equal(r.kvCacheKnown, true);
  assert.equal(r.counts.does_not_fit, 1);
  const huge = whichCanRun(fleet, {parametersB: 70, bitsPerWeight: 4, kvBytesPerToken: 1e5});
  assert.deepEqual(huge.results.map(x => x.category), ['fits_comfortably', 'does_not_fit', 'does_not_fit']);
  const noKv = whichCanRun(fleet, {parametersB: 7, bitsPerWeight: 4});
  assert.ok(noKv.results.every(x => x.category === 'unknown')); assert.equal(noKv.kvCacheKnown, false);
  assert.ok(whichCanRun(fleet.machines, model, {headroom: 2}).results.length === 3);
  assert.throws(() => whichCanRun(fleet, {parametersB: -1, bitsPerWeight: 4}), /parametersB/);
  assert.throws(() => whichCanRun(null, model), /fleet/);
  const broken = whichCanRun([{id: 'x', name: 'x', ramBytes: null, freeRamBytes: null}, {id: 'y', name: 'y', ramBytes: 8e9, freeRamBytes: 9e9}], model);
  assert.ok(broken.results.every(x => x.category === 'unknown' && x.reason));
  const embedded = fleetMerge([big, mid], {model});
  assert.equal(embedded.canRun.results.length, 2); assert.ok(verifySeal(embedded));
});

test('CSV: formula injection protection and RFC 4180 quoting', () => {
  for (const [input, expected] of [['=1+1', "'=1+1"], ['+1', "'+1"], ['-2', "'-2"], ['@SUM(A1)', "'@SUM(A1)"], ['\tx', "'\tx"], ['\rx', "\"'\rx\""], ['plain', 'plain'], ['a,b', '"a,b"'], ['say "hi"', '"say ""hi"""'], ['line\nbreak', '"line\nbreak"'], [null, ''], [undefined, ''], [5, '5'], [true, 'true'], ['=a,"b"', '"\'=a,""b"""'], ['x=1', 'x=1']]) assert.equal(csvCell(input), expected, JSON.stringify(input));
  const evil = profile(1, {cpu: '=cmd|\' /C calc\'!A0'});
  const csv = fleetToCsv(fleetMerge([{name: '@evil,"name"', report: evil}]));
  const lines = csv.split('\r\n');
  assert.equal(lines.at(-1), '');
  assert.ok(lines[1].includes('"\'@evil,""name"""'));
  assert.ok(lines[1].includes("'=cmd|"));
  assert.ok(lines[0].startsWith('id,name,os'));
  const model = {parametersB: 1, bitsPerWeight: 4, kvBytesPerToken: 1000};
  const withFit = fleetToCsv(fleetMerge([evil], {model})).split('\r\n');
  assert.ok(withFit[0].endsWith('model_fit,model_vram')); assert.ok(withFit[1].split(',').length > 17);
  assert.throws(() => fleetToCsv({}), /fleet report/);
  assert.ok(JSON.parse(fleetToJson(fleetMerge([evil]))).machines.length === 1);
});

test('performance: 100 sealed reports merge in under 2 seconds', () => {
  const reports = Array.from({length: 100}, (_, i) => ({name: `m${i}.json`, report: profile(i, {ram: (4 + (i % 8) * 8) * 1e9, free: (2 + (i % 8) * 4) * 1e9, gpu: i % 3 === 0 ? {} : null, tools: i % 2 ? ['ollama'] : []})}));
  const start = performance.now();
  const fleet = fleetMerge(reports, {model: {parametersB: 7, bitsPerWeight: 4, kvBytesPerToken: 131072}});
  const ms = performance.now() - start;
  assert.equal(fleet.machines.length, 100);
  assert.ok(ms < 2000, `merge took ${ms.toFixed(0)} ms`);
});

// ---------- policy ----------

test('versions and globs', () => {
  assert.equal(compareVersions('0.17.1', '0.17.1'), 0);
  assert.equal(compareVersions('0.9', '0.17.1'), -1);
  assert.equal(compareVersions('v1.0.0', '0.99.99'), 1);
  assert.equal(compareVersions('1.2.3-rc1', '1.2.3'), -1);
  assert.equal(compareVersions('1.2.3', '1.2.3-rc1'), 1);
  assert.equal(compareVersions('1.2.3-a', '1.2.3-b'), -1);
  assert.equal(compareVersions('1.2.3-b', '1.2.3-a'), 1);
  assert.equal(compareVersions('1.2.3-a', '1.2.3-a'), 0);
  assert.equal(compareVersions('1.2.3+build5', '1.2.3'), 0);
  for (const bad of ['abc', '', '1.x', null, 5, 'v', '1'.repeat(70), '1.2.3.4.5']) assert.equal(compareVersions(bad, '1.0.0'), 'unknown', String(bad));
  assert.equal(parseVersion('2').nums.join('.'), '2.0.0.0');
  assert.ok(globMatch('llama3*', 'llama3:8b')); assert.ok(globMatch('*', '')); assert.ok(globMatch('a?c', 'abc'));
  assert.ok(!globMatch('llama3', 'llama3:8b')); assert.ok(!globMatch('a?c', 'ac'));
  const t = performance.now();
  assert.equal(globMatch('*a*a*a*a*a*a*a*b', 'a'.repeat(5000)), false);
  assert.ok(performance.now() - t < 1000);
});

const POLICY = {schema: 'localsutra.policy.v1', name: 'lab', allowedModels: ['llama3*', 'qwen2.5:*'], minVersions: {ollama: '0.17.1'}, noExposedPorts: true, forbidAddresses: ['0.0.0.0', '::'], noSecrets: true, minRamGB: 16, requireGpu: true};

test('validatePolicy is strict', () => {
  const ok = validatePolicy({...POLICY, strictVersions: true});
  assert.equal(ok.minVersions.ollama, '0.17.1'); assert.equal(ok.name, 'lab');
  assert.deepEqual(validatePolicy({schema: 'localsutra.policy.v1'}), {schema: 'localsutra.policy.v1'});
  const bad = [
    null, [], 'x', {}, {schema: 'localsutra.policy.v2'}, {...POLICY, extra: 1}, {...POLICY, allowedModels: []}, {...POLICY, allowedModels: ['a b']}, {...POLICY, allowedModels: [5]}, {...POLICY, allowedModels: 'x'},
    {...POLICY, allowedModels: ['x'.repeat(201)]}, {...POLICY, minVersions: {}}, {...POLICY, minVersions: {ollama: 'latest'}}, {...POLICY, minVersions: {'bad name': '1.0'}}, {...POLICY, minVersions: []},
    {...POLICY, noSecrets: 'yes'}, {...POLICY, requireGpu: 1}, {...POLICY, strictVersions: null}, {...POLICY, forbidAddresses: []}, {...POLICY, forbidAddresses: ['not an ip!']}, {...POLICY, forbidAddresses: [1]},
    {...POLICY, minRamGB: '16'}, {...POLICY, minRamGB: -1}, {...POLICY, minRamGB: Infinity}, {...POLICY, minRamGB: 1e9}, {...POLICY, name: 5}, {...POLICY, name: 'n'.repeat(81)},
    Object.fromEntries(Array.from({length: 25}, (_, i) => [`k${i}`, 1]))
  ];
  for (const x of bad) assert.throws(() => validatePolicy(x), undefined, JSON.stringify(x)?.slice(0, 60));
});

const rt = (extra = {}) => seal({schema: 'localsutra.runtime.v1', runtime: 'ollama', status: 'responding', models: [{name: 'llama3:8b', sizeBytes: 1}, {name: 'mystery-model:latest', sizeBytes: 1}], ...extra});
const hw = (opts = {}) => profile(9, {ram: 32e9, free: 20e9, gpu: {}, tools: ['ollama'], ...opts});
const rules = v => v.map(x => x.rule);

test('evaluatePolicy: every rule', () => {
  const facts = {hardware: hw(), runtime: rt({version: '0.16.0'}), exposure: {listeners: [{address: '0.0.0.0', port: 11434, service: 'ollama'}, {address: '127.0.0.1', port: 8080}, {address: '[::]', port: 80}, {port: 9}]}, scan: {schema: 'localsutra.scan.v1', findings: [{ruleId: 'hardcoded-secret', file: 'a/.env', value: 'SUPERSECRETVALUE'}, {ruleId: 'prompt-injection', file: 'b.md'}]}};
  const v = evaluatePolicy(POLICY, facts);
  assert.deepEqual([...new Set(rules(v))].sort(), ['addresses.forbidden', 'models.allowed', 'ports.no_exposed', 'secrets.none', 'versions.min.ollama']);
  assert.equal(rules(v).filter(r => r === 'ports.no_exposed').length, 2);
  assert.equal(rules(v).filter(r => r === 'addresses.forbidden').length, 2);
  assert.ok(v.every(x => x.evidence && x.fix));
  assert.ok(!JSON.stringify(v).includes('SUPERSECRETVALUE'));
  assert.match(v.find(x => x.rule === 'models.allowed').evidence, /mystery-model:latest/);
  const detail = evaluatePolicyDetailed(POLICY, facts);
  assert.ok(detail.notEvaluated.some(n => /no address/.test(n.reason)));
  assert.ok(detail.evaluated.includes('hardware.min_ram'));
  const clean = evaluatePolicy(POLICY, {hardware: hw(), runtime: [rt({version: '0.17.1', models: [{name: 'qwen2.5:7b'}, 'llama3.1']})], exposure: [{host: '127.0.0.1', port: 1}, {address: '::1'}, {address: 'localhost'}], scan: {findings: [{ruleId: 'x'}]}});
  assert.deepEqual(clean, []);
});

test('evaluatePolicy: hardware rules, versions, unknowns', () => {
  const small = evaluatePolicy({schema: 'localsutra.policy.v1', minRamGB: 64, requireGpu: true}, {hardware: profile(1, {ram: 8e9, free: 4e9})});
  assert.deepEqual(rules(small).sort(), ['hardware.min_ram', 'hardware.require_gpu']);
  assert.match(small.find(x => x.rule === 'hardware.min_ram').evidence, /8\.0 GB/);
  assert.deepEqual(evaluatePolicy({schema: 'localsutra.policy.v1', requireGpu: true}, {hardware: {profile: {gpu: {devices: [{name: 'x'}]}}}}), []);
  const policy = {schema: 'localsutra.policy.v1', minVersions: {ollama: '0.17.1', 'llama.cpp': '1.0.0'}};
  const facts = {hardware: hw(), runtime: seal({schema: 'localsutra.runtime.v1', runtime: 'ollama', status: 'responding'})};
  const lenient = evaluatePolicyDetailed(policy, facts);
  assert.equal(lenient.violations.length, 0); assert.ok(lenient.notEvaluated.some(n => /version is unknown/.test(n.reason)));
  const strict = evaluatePolicy({...policy, strictVersions: true}, facts);
  assert.deepEqual(rules(strict), ['versions.min.ollama']);
  assert.match(strict[0].evidence, /unknown/);
  const old = evaluatePolicy({...policy, strictVersions: true}, {...facts, versions: {Ollama: '0.1.0', llama: '2.0.0'}, hardware: hw({tools: ['ollama', 'llama-server']})});
  assert.deepEqual(rules(old), ['versions.min.ollama']);
  const garbage = evaluatePolicy({schema: 'localsutra.policy.v1', minVersions: {ollama: '1.0'}, strictVersions: true}, {hardware: hw(), versions: {ollama: 'weird!'}});
  assert.equal(garbage.length, 1);
  assert.equal(evaluatePolicy(policy, {hardware: profile(1)}).length, 0, 'absent tool is not a violation');
  const none = evaluatePolicyDetailed({...POLICY}, {});
  assert.equal(none.violations.length, 0); assert.ok(none.notEvaluated.length >= 6); assert.equal(none.evaluated.length, 0);
  const hwOnly = evaluatePolicyDetailed({schema: 'localsutra.policy.v1', minRamGB: 1}, {hardware: {profile: {}}});
  assert.equal(hwOnly.notEvaluated[0].rule, 'hardware.min_ram');
  assert.equal(evaluatePolicyDetailed({schema: 'localsutra.policy.v1', requireGpu: true}, {}).notEvaluated[0].rule, 'hardware.require_gpu');
  assert.equal(normalizeListeners('nope'), null); assert.equal(normalizeListeners({}), null);
  assert.equal(normalizeListeners({ports: [{address: 'x'.repeat(100)}, 5]}).length, 1);
  const wrongTypes = evaluatePolicyDetailed({schema: 'localsutra.policy.v1', noSecrets: true}, {scan: {findings: 'x'}});
  assert.equal(wrongTypes.notEvaluated[0].rule, 'secrets.none');
  const many = evaluatePolicy({schema: 'localsutra.policy.v1', noSecrets: true}, {scan: {findings: [{category: 'secret'}, 7, null, {title: 'API key found', file: 'f'}]}});
  assert.match(many[0].evidence, /2 secret findings/);
});

test('policyCheckReport verdicts', () => {
  const pass = policyCheckReport({policy: {schema: 'localsutra.policy.v1', minRamGB: 1}, facts: {hardware: hw()}});
  assert.equal(pass.verdict, 'PASS'); assert.equal(pass.exitCode, 0); assert.ok(verifySeal(JSON.parse(JSON.stringify(pass))));
  assert.equal(policyCheckReport({policy: {schema: 'localsutra.policy.v1', noSecrets: true, minRamGB: 1}, facts: {hardware: hw()}}).verdict, 'PASS_WITH_GAPS');
  const fail = policyCheckReport({policy: {schema: 'localsutra.policy.v1', minRamGB: 999}, facts: {hardware: hw()}});
  assert.equal(fail.verdict, 'FAIL'); assert.equal(fail.exitCode, 1); assert.equal(fail.policy.name, 'unnamed');
});

// ---------- CLI ----------

test('check CLI: exit codes, sealed inputs, reports', async () => {
  const policyFile = write('policy.json', POLICY);
  const ok = hw();
  const profileFile = write('hw.json', ok);
  const runtimeFile = write('rt.json', rt({version: '0.17.2', models: [{name: 'llama3:8b'}]}));
  const scanFile = write('scan.json', seal({schema: 'localsutra.scan.v1', findings: []}));
  const exposureFile = write('exp.json', seal({schema: 'localsutra.exposure.v1', listeners: [{address: '127.0.0.1', port: 11434}]}));
  process.exitCode = undefined;
  const pass = JSON.parse(await cli(['check', '--policy', policyFile, '--profile', profileFile, '--runtime', runtimeFile, '--scan', scanFile, '--exposure', exposureFile]));
  assert.equal(pass.schema, 'localsutra.policycheck.v1'); assert.equal(pass.verdict, 'PASS'); assert.ok(verifySeal(pass));
  assert.ok(!process.exitCode);
  const failScan = write('scan-bad.json', seal({schema: 'localsutra.scan.v1', findings: [{rule: 'secret-in-file', file: 'x.env'}]}));
  const failed = JSON.parse(await cli(['check', '--policy', policyFile, '--profile', profileFile, '--runtime', runtimeFile, '--scan', failScan, '--exposure', exposureFile]));
  assert.equal(failed.verdict, 'FAIL'); assert.equal(process.exitCode, 1); process.exitCode = undefined;
  const md = await cli(['check', '--policy', policyFile, '--profile', profileFile, '--format', 'md']);
  assert.match(md, /Not evaluated/); assert.ok(!process.exitCode);
  const mdFail = await cli(['check', '--policy', write('p2.json', {schema: 'localsutra.policy.v1', minRamGB: 999}), '--profile', profileFile, '--format', 'html']);
  assert.match(mdFail, /minimum|hardware\.min_ram/); assert.equal(process.exitCode, 1); process.exitCode = undefined;
  checkDeps.hostProfile = () => ok;
  const hostOnly = await cli(['check', '--policy', write('p3.json', {schema: 'localsutra.policy.v1', minRamGB: 0.001})]);
  checkDeps.hostProfile = null;
  assert.equal(JSON.parse(hostOnly).inputs.profile.source, 'this host');
  // unsafe input
  const unsafe = async args => assert.rejects(() => cli(args), e => e.exitCode === 3, args.join(' '));
  await unsafe(['check', '--policy', write('p4.json', {schema: 'localsutra.policy.v1', evil: true})]);
  await unsafe(['check', '--policy', write('p5.json', 'not json')]);
  await unsafe(['check', '--policy', policyFile, '--profile', write('hw-bad.json', edited(ok))]);
  await unsafe(['check', '--policy', policyFile, '--profile', profileFile, '--scan', write('scan-un.json', {schema: 'localsutra.scan.v1', findings: []})]);
  await unsafe(['check', '--policy', policyFile, '--profile', profileFile, '--scan', runtimeFile]);
  await unsafe(['check', '--policy', policyFile, '--profile', profileFile, '--runtime', path.join(tmp, 'missing.json')]);
  const trusted = JSON.parse(await cli(['check', '--policy', policyFile, '--profile', write('hw-bad2.json', edited(ok)), '--trust-unsealed']));
  assert.equal(trusted.inputs.profile.trust, 'unverified');
  await assert.rejects(() => cli(['check']), e => e.exitCode === 2);
  process.exitCode = undefined;
});

test('fleet CLI: dir, reports, exports, bounds', async () => {
  const dir = path.join(tmp, 'fleet-dir');
  fs.mkdirSync(path.join(dir, 'sub'), {recursive: true});
  const reports = [profile(1, {ram: 8e9, free: 4e9}), profile(2, {ram: 64e9, free: 50e9, gpu: {}}), profile(3)];
  reports.forEach((r, i) => fs.writeFileSync(path.join(dir, `m${i}.json`), JSON.stringify(r)));
  fs.writeFileSync(path.join(dir, 'tampered.json'), JSON.stringify(edited(reports[0])));
  fs.writeFileSync(path.join(dir, 'broken.json'), '{nope');
  fs.writeFileSync(path.join(dir, 'huge.json'), ' '.repeat(1_000_100));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignored');
  fs.writeFileSync(path.join(dir, 'sub', 'deep.json'), JSON.stringify(profile(77)));
  const link = path.join(dir, 'link.json');
  const linked = trySymlink({skip() {}}, path.join(dir, 'm0.json'), link, 'file');
  const f = JSON.parse(await cli(['fleet', '--dir', dir]));
  assert.equal(f.schema, 'localsutra.fleet.v1');
  assert.equal(f.inputs.accepted, 3);
  const reasons = Object.fromEntries(f.refused.map(r => [r.name, r.reason]));
  assert.match(reasons['tampered.json'], /seal does not match/); assert.match(reasons['broken.json'], /Could not read/); assert.match(reasons['huge.json'], /Could not read/);
  assert.ok(!('deep.json' in reasons) && !f.machines.some(m => m.name === 'deep.json'));
  if (linked) assert.ok(!f.machines.some(m => m.name === 'link.json') && !('link.json' in reasons), 'symlink is not a regular file and is skipped');
  const csv = path.join(tmp, 'out', 'fleet.csv'), jsonx = path.join(tmp, 'out', 'fleet.json');
  const withModel = JSON.parse(await cli(['fleet', '--reports', [0, 1, 2].map(i => path.join(dir, `m${i}.json`)).join(','), '--model-params', '7', '--model-bits', '4', '--model-kv-bytes', '131072', '--csv', csv, '--json-export', jsonx]));
  assert.equal(withModel.canRun.results[0].name, 'm1.json');
  assert.ok(fs.readFileSync(csv, 'utf8').includes('model_fit')); assert.ok(JSON.parse(fs.readFileSync(jsonx, 'utf8')).machines.length === 3);
  await assert.rejects(() => cli(['fleet', '--reports', path.join(dir, 'm0.json'), '--csv', csv]), /Refusing to overwrite/);
  await cli(['fleet', '--reports', path.join(dir, 'm0.json'), '--csv', csv, '--force']);
  assert.equal(fs.readFileSync(csv, 'utf8').trim().split('\r\n').length, 2);
  const md = await cli(['fleet', '--dir', dir, '--format', 'md', '--model-params', '7', '--model-bits', '4']);
  assert.match(md, /Which machines can run/); assert.match(md, /Refused reports/);
  const html = await cli(['fleet', '--dir', dir, '--format', 'html']);
  assert.match(html, /<!doctype html>/); assert.match(html, /Fleet Summary/);
  const unsealedOk = JSON.parse(await cli(['fleet', '--reports', path.join(dir, 'tampered.json'), '--trust-unsealed', 'true']));
  assert.equal(unsealedOk.machines[0].trust, 'unverified');
  const usage = async (args, re) => assert.rejects(() => cli(args), e => e.exitCode === 2 && re.test(e.message), args.join(' '));
  await usage(['fleet'], /exactly one/);
  await usage(['fleet', '--dir', dir, '--reports', 'x'], /exactly one/);
  await usage(['fleet', '--dir', path.join(tmp, 'nope')], /--dir/);
  await usage(['fleet', '--reports', ' , '], /at least one/);
  await usage(['fleet', '--dir', dir, '--trust-unsealed', 'maybe'], /true or false/);
  await usage(['fleet', '--dir', dir, '--model-params', '7'], /go together/);
  await usage(['fleet', '--dir', dir, '--model-kv-bytes', '5'], /need --model-params/);
  await usage(['fleet', '--dir', dir, '--model-params', '-1', '--model-bits', '4'], /model-params/);
});
