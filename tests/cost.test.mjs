// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseNvidiaPower, readRapl, measurePower, estimatePower, deviceClassFromProfile, costReport, tokensPerSecondFromReport, POWER_CLASSES} from '../packages/core/cost.mjs';
import {seal, verifySeal} from '../packages/core/util.mjs';
import {main} from '../packages/cli/index.mjs';
import costCommand, {deps} from '../packages/cli/commands/cost.mjs';
import {fmt} from '../packages/reporting/schemas/cost.mjs';
import {buildExample, loadFixture, DOC, FIXTURE} from '../scripts/cost-example.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-cost-'));
test.after(() => fs.rmSync(tmp, {recursive: true, force: true}));

async function cli(args) {
  const lines = [], orig = console.log;
  console.log = (...a) => lines.push(a.join(' '));
  try { await main(args); } finally { console.log = orig; }
  return lines.join('\n');
}
const write = (name, x) => { const f = path.join(tmp, name); fs.writeFileSync(f, typeof x === 'string' ? x : JSON.stringify(x)); return f; };
const inference = (rates, phases) => seal({schema: 'localsutra.inference.v1', samples: rates.map((r, i) => ({run: i + 1, phase: phases?.[i] ?? (i === 0 ? 'cold_or_first' : 'warm'), reportedTokensPerSecond: r}))});

test('parseNvidiaPower is total', () => {
  assert.deepEqual(parseNvidiaPower('212.40\n'), {status: 'measured', watts: 212.4, devices: 1});
  assert.equal(parseNvidiaPower('100.5\n50\n').watts, 150.5);
  for (const bad of ['', '   ', '[N/A]', 'abc', '-5', '99999', '3000', 'x'.repeat(5000), null, 7, Array(20).fill('1').join('\n'), '1,2']) assert.equal(parseNvidiaPower(bad).status, 'unknown', String(bad).slice(0, 20));
});

function raplFs({before, after, max, throwCode, names = ['intel-rapl:0', 'intel-rapl:0:0', 'intel-rapl-mmio:0'], elapsed = 1000}) {
  let reads = 0, t = 0;
  return {
    listDir: () => names,
    readFile: f => {
      if (throwCode) throw Object.assign(new Error('x'), {code: throwCode});
      if (f.endsWith('max_energy_range_uj')) { if (max === undefined) throw new Error('missing'); return String(max); }
      reads += 1;
      return String(reads === 1 ? before : after);
    },
    sleep: async () => { t += elapsed; },
    now: () => t
  };
}

test('readRapl: delta, wrap, errors', async () => {
  const a = await readRapl(raplFs({before: 5_000_000, after: 35_000_000}));
  assert.equal(a.status, 'measured'); assert.equal(a.watts, 30); assert.equal(a.domains, 1);
  const wrap = await readRapl(raplFs({before: 9_900_000, after: 5_000_000, max: 10_000_000}));
  assert.equal(wrap.status, 'measured'); assert.equal(wrap.watts, 5.1);
  assert.equal((await readRapl(raplFs({before: 9, after: 1}))).status, 'unknown');
  assert.equal((await readRapl(raplFs({before: 9, after: 1, max: 5}))).status, 'unknown');
  const denied = await readRapl(raplFs({throwCode: 'EACCES'}));
  assert.equal(denied.status, 'unknown'); assert.equal(denied.code, 'permission_denied');
  assert.match((await readRapl(raplFs({throwCode: 'EIO'}))).reason, /could not be read/);
  assert.equal((await readRapl({listDir: () => { throw Object.assign(new Error('n'), {code: 'ENOENT'}); }})).status, 'unknown');
  assert.match((await readRapl({listDir: () => ['nothing']})).reason, /no intel-rapl/);
  assert.match((await readRapl({listDir: () => 'bad'})).reason, /no intel-rapl/);
  assert.equal((await readRapl({...raplFs({before: 1, after: 2}), readFile: () => 'abc'})).status, 'unknown');
  assert.match((await readRapl(raplFs({before: 1, after: 2, elapsed: 5}))).reason, /window/);
  assert.match((await readRapl(raplFs({before: 0, after: 9e15}))).reason, /outside 0..5000/);
  // second read fails
  let n = 0;
  const f2 = raplFs({before: 1, after: 2});
  const flaky = {...f2, readFile: file => { n += 1; if (n >= 3 && !file.endsWith('max_energy_range_uj')) throw Object.assign(new Error('x'), {code: 'EACCES'}); return f2.readFile(file); }};
  assert.match((await readRapl(flaky)).reason, /not readable/);
  n = 0;
  const flaky2 = {...f2, readFile: file => { n += 1; if (n >= 3 && !file.endsWith('max_energy_range_uj')) throw new Error('x'); return f2.readFile(file); }};
  assert.match((await readRapl(flaky2)).reason, /re-read/);
});

test('readRapl default dependencies fail closed on a host without powercap', async () => {
  const r = await readRapl({base: path.join(tmp, 'no-such-powercap'), windowMs: 1});
  assert.equal(r.status, 'unknown');
});

test('measurePower: platforms', async () => {
  let calls = [];
  const exec = (cmd, args) => { calls.push([cmd, ...args]); return '120.0\n'; };
  const rapl = raplFs({before: 0, after: 40_000_000});
  const linux = await measurePower({exec, platform: 'linux', ...rapl});
  assert.equal(linux.status, 'measured'); assert.equal(linux.watts, 160); assert.equal(linux.components.length, 2);
  assert.deepEqual(calls[0], ['nvidia-smi', '--query-gpu=power.draw', '--format=csv,noheader,nounits']);
  calls = [];
  const mac = await measurePower({exec, platform: 'darwin'});
  assert.equal(mac.status, 'needs_root_not_run'); assert.equal(calls.length, 0, 'powermetrics and nvidia-smi are not run on macOS');
  assert.equal(mac.watts, null);
  const win = await measurePower({exec, platform: 'win32'});
  assert.equal(win.status, 'measured'); assert.equal(win.watts, 120);
  const none = await measurePower({exec: () => { throw new Error('ENOENT'); }, platform: 'win32'});
  assert.equal(none.status, 'unknown'); assert.equal(none.components.length, 0);
  const lin = await measurePower({exec: () => 'garbage', platform: 'linux', listDir: () => { throw new Error('no'); }});
  assert.equal(lin.status, 'unknown');
  const defaults = await measurePower({platform: 'darwin'});
  assert.equal(defaults.status, 'needs_root_not_run');
});

test('estimatePower and device class', () => {
  const e = estimatePower({deviceClass: 'gpu-midrange'});
  assert.equal(e.label, 'estimated'); assert.ok(e.range.low < e.watts && e.watts < e.range.high);
  for (const bad of [undefined, 'toaster', 'constructor', '__proto__', 7]) assert.equal(estimatePower({deviceClass: bad}).status, 'unknown');
  assert.equal(estimatePower().status, 'unknown');
  for (const [k, v] of Object.entries(POWER_CLASSES)) assert.ok(v.low < v.likely && v.likely < v.high, k);
  const p = gpu => ({profile: {os: 'linux', architecture: 'x64', gpu}});
  assert.equal(deviceClassFromProfile(p({status: 'detected', vramBytes: 8e9})), 'gpu-entry');
  assert.equal(deviceClassFromProfile(p({status: 'detected', vramBytes: 12e9})), 'gpu-midrange');
  assert.equal(deviceClassFromProfile(p({status: 'detected', devices: [{vramBytes: 24e9}]})), 'gpu-highend');
  assert.equal(deviceClassFromProfile({profile: {os: 'darwin', architecture: 'arm64', gpu: {status: 'unknown'}}}), 'apple-silicon');
  assert.equal(deviceClassFromProfile(p({status: 'unknown'})), null);
  assert.equal(deviceClassFromProfile(null), null);
  assert.equal(deviceClassFromProfile({profile: {os: 'linux', architecture: 'x64'}}), null);
});

test('costReport: math, labels and unknowns', () => {
  const r = costReport({
    tokensPerSecond: {value: 10, label: 'measured'}, watts: {value: 100, label: 'measured'}, currency: 'eur', electricityPerKWh: 0.3,
    apiPricePerMTokIn: 1, apiPricePerMTokOut: 10, gridGCO2PerKWh: 400, hoursPerDay: 2, hardwareCost: 1000
  });
  assert.ok(verifySeal(JSON.parse(JSON.stringify(r))));
  const x = r.results;
  assert.ok(Math.abs(x.energyPerMTokKWh.value - 100 / 36) < 1e-12);
  assert.equal(x.energyPerMTokKWh.label, 'measured');
  assert.ok(Math.abs(x.localCostPerMTok.value - (100 / 36) * 0.3) < 1e-12);
  assert.equal(x.localCostPerMTok.label, 'user-supplied');
  assert.equal(x.cloudCostPerMTokOut.value, 10);
  const saving = 10 - (100 / 36) * 0.3;
  assert.ok(Math.abs(x.savingsPerMTok.value - saving) < 1e-12);
  const tokens = 1000 / (saving / 1e6);
  assert.ok(Math.abs(x.breakEvenTokens.value - tokens) < 1);
  assert.ok(Math.abs(x.breakEvenHours.value - tokens / 36000) < 1e-6);
  assert.ok(Math.abs(x.breakEvenDays.value - tokens / 36000 / 2) < 1e-6);
  assert.ok(Math.abs(x.carbonGPerMTok.value - (100 / 36) * 400) < 1e-9);
  assert.equal(x.tokensPerDay.value, 72000);
  assert.equal(r.inputs.currency.value, 'EUR');
  for (const v of [...Object.values(r.inputs), ...Object.values(x)]) assert.ok(['measured', 'estimated', 'user-supplied', 'unknown'].includes(v.label));
});

test('costReport: no built-in prices, weakest label wins, ranges', () => {
  const bare = costReport({tokensPerSecond: 20, watts: {value: 50, label: 'estimated', range: {low: 20, high: 100}}});
  for (const k of ['electricityPerKWh', 'apiPricePerMTokIn', 'apiPricePerMTokOut', 'gridGCO2PerKWh', 'hoursPerDay', 'hardwareCost']) assert.equal(bare.inputs[k].value, 'unknown', k);
  for (const k of ['localCostPerMTok', 'cloudCostPerMTokOut', 'savingsPerMTok', 'breakEvenTokens', 'breakEvenHours', 'breakEvenDays', 'carbonGPerMTok', 'tokensPerDay', 'localCostPerDay', 'cloudCostPerDay', 'cloudCostPerMTokIn']) assert.equal(bare.results[k].value, 'unknown', k);
  assert.equal(bare.results.energyPerMTokKWh.label, 'estimated');
  assert.ok(Math.abs(bare.results.energyPerMTokKWh.range.low - 20 / 72) < 1e-12);
  assert.ok(Math.abs(bare.results.energyPerMTokKWh.range.high - 100 / 72) < 1e-12);
  assert.equal(bare.inputs.currency.label, 'unknown');
  const priced = costReport({tokensPerSecond: {value: 20, label: 'estimated', range: {low: 10, high: 30}}, watts: {value: 50, label: 'estimated', range: {low: 20, high: 100}}, electricityPerKWh: 1, gridGCO2PerKWh: 100});
  assert.ok(Math.abs(priced.results.energyPerMTokKWh.range.low - 20 / (3.6 * 30)) < 1e-12);
  assert.ok(Math.abs(priced.results.energyPerMTokKWh.range.high - 100 / (3.6 * 10)) < 1e-12);
  assert.ok(priced.results.localCostPerMTok.range && priced.results.carbonGPerMTok.range);
  assert.equal(priced.results.localCostPerMTok.label, 'estimated');
});

test('costReport: never break-even, missing hardware, bad input', () => {
  const never = costReport({tokensPerSecond: 1, watts: 1000, currency: 'USD', electricityPerKWh: 5, apiPricePerMTokOut: 0.1, hardwareCost: 500});
  assert.equal(never.results.breakEvenTokens.value, 'never_at_these_prices');
  const noHw = costReport({tokensPerSecond: 10, watts: 100, currency: 'USD', electricityPerKWh: 0.1, apiPricePerMTokOut: 5});
  assert.equal(noHw.results.breakEvenTokens.value, 'unknown');
  const noHours = costReport({tokensPerSecond: 10, watts: 100, currency: '$', electricityPerKWh: 0.1, apiPricePerMTokOut: 5, hardwareCost: 100});
  assert.equal(noHours.results.breakEvenDays.value, 'unknown'); assert.equal(typeof noHours.results.breakEvenHours.value, 'number');
  const noOut = costReport({tokensPerSecond: 10, watts: 100, hardwareCost: 100, apiPricePerMTokIn: 2, currency: 'EUR'});
  assert.equal(noOut.results.breakEvenTokens.value, 'unknown'); assert.equal(noOut.results.cloudCostPerMTokIn.value, 2);
  const withHours = costReport({tokensPerSecond: 10, watts: 100, hoursPerDay: 1, apiPricePerMTokOut: 5});
  assert.equal(withHours.results.localCostPerDay.value, 'unknown'); assert.equal(withHours.results.cloudCostPerDay.value, 0.18);
  const rejects = [
    null, {}, {tokensPerSecond: 0}, {tokensPerSecond: 'NaN'}, {tokensPerSecond: NaN}, {tokensPerSecond: 1e9}, {tokensPerSecond: ''},
    {tokensPerSecond: 5, watts: -1}, {tokensPerSecond: 5, watts: {value: 5, label: 'guess'}}, {tokensPerSecond: 5, currency: 'EURO'}, {tokensPerSecond: 5, currency: '<b>'},
    {tokensPerSecond: 5, watts: {value: 5, range: {low: 6, high: 9}}}, {tokensPerSecond: 5, hoursPerDay: 25}, {tokensPerSecond: 5, gridGCO2PerKWh: -3}
  ];
  for (const bad of rejects) assert.throws(() => costReport(bad), undefined, JSON.stringify(bad));
  assert.ok(costReport({tokensPerSecond: 5, notes: ['n1', 'n2']}).limitations.includes('n1'));
  assert.equal(fmt('x'), 'x'); assert.equal(fmt(0), '0'); assert.equal(fmt(1.4e9), '1.400e+9'); assert.equal(fmt(0.0001), '1.000e-4'); assert.equal(fmt(12.3456), '12.35');
});

test('tokensPerSecondFromReport', () => {
  assert.equal(tokensPerSecondFromReport(inference([5, 40, 44])).value, 42);
  assert.match(tokensPerSecondFromReport(inference([5, 40, 44])).source, /warm/);
  const cold = inference([30], ['cold_or_first']);
  assert.match(tokensPerSecondFromReport(cold).source, /all samples/);
  assert.throws(() => tokensPerSecondFromReport(inference([null, null])), /no runtime-reported/);
  assert.throws(() => tokensPerSecondFromReport({...inference([5, 6]), samples: []}), /seal/);
  assert.throws(() => tokensPerSecondFromReport(seal({schema: 'localsutra.hardware.v1'})), /inference/);
  assert.throws(() => tokensPerSecondFromReport(null), /object/);
  const speedM = seal({schema: 'localsutra.speed.v1', measuredComparison: {measured: 33}, prediction: {}});
  assert.deepEqual([tokensPerSecondFromReport(speedM).value, tokensPerSecondFromReport(speedM).label], [33, 'measured']);
  const speedP = seal({schema: 'localsutra.speed.v1', measuredComparison: null, prediction: {decodeTokensPerSecond: {low: 5, likely: 8, high: 12, label: 'estimated'}}});
  const p = tokensPerSecondFromReport(speedP);
  assert.equal(p.label, 'estimated'); assert.deepEqual(p.range, {low: 5, high: 12});
  assert.throws(() => tokensPerSecondFromReport(seal({schema: 'localsutra.speed.v1', prediction: {decodeTokensPerSecond: {low: 9, likely: 8, high: 12}}})), /neither/);
});

test('worked example doc matches the script output exactly (regenerate and compare)', () => {
  const fx = loadFixture();
  assert.match(fx.notice, /FORMAT SAMPLE/); assert.match(fx.notice, /NOT recorded from a real machine/);
  assert.ok(FIXTURE.endsWith(path.join('fixtures', 'cost', 'recorded-run.json')));
  const generated = buildExample(fx);
  const onDisk = fs.readFileSync(DOC, 'utf8').replaceAll('\r\n', '\n');
  assert.equal(onDisk, generated, 'run: node scripts/cost-example.mjs');
  assert.equal(buildExample(fx), generated, 'deterministic');
  assert.match(generated, /Format sample/);
  assert.throws(() => buildExample({...fx, nvidiaSmiPowerDraw: 'n/a'}), /did not parse/);
});

test('cost CLI', async () => {
  const out = JSON.parse(await cli(['cost', '--tps', '40', '--watts', '200', '--electricity', '0.3', '--currency', 'EUR', '--api-in', '1', '--api-out', '4', '--grid-co2', '400', '--hours-per-day', '3', '--hardware-cost', '900']));
  assert.equal(out.schema, 'localsutra.cost.v1'); assert.ok(verifySeal(out));
  assert.equal(out.inputs.watts.label, 'user-supplied'); assert.equal(out.inputs.tokensPerSecond.label, 'user-supplied');
  assert.ok(Math.abs(out.results.energyPerMTokKWh.value - 200 / 144) < 1e-12);
  const md = await cli(['cost', '--tps', '40', '--watts', '200', '--format', 'md']);
  assert.match(md, /Energy per 1M tokens/); assert.match(md, /unknown/);
  const html = await cli(['cost', '--tps', '40', '--watts', '200', '--format', 'html']);
  assert.match(html, /<table>/);
  const infer = write('infer.json', inference([5, 40, 44]));
  const fromInfer = JSON.parse(await cli(['cost', '--infer', infer, '--watts', '100']));
  assert.equal(fromInfer.inputs.tokensPerSecond.label, 'measured'); assert.equal(fromInfer.inputs.tokensPerSecond.value, 42);
  const speed = write('speed.json', seal({schema: 'localsutra.speed.v1', prediction: {decodeTokensPerSecond: {low: 5, likely: 8, high: 12, label: 'estimated'}}}));
  const fromSpeed = JSON.parse(await cli(['cost', '--speed', speed, '--watts', '100']));
  assert.equal(fromSpeed.inputs.tokensPerSecond.label, 'estimated'); assert.deepEqual(fromSpeed.inputs.tokensPerSecond.range, {low: 5, high: 12});
});

test('cost CLI power paths use injected dependencies', async () => {
  const saved = {...deps};
  try {
    deps.hostProfile = () => ({profile: {os: 'linux', architecture: 'x64', gpu: {status: 'unknown'}}});
    deps.measurePower = async () => ({status: 'measured', watts: 150, components: [{source: 'nvidia-smi power.draw'}], attempts: [{source: 'nvidia-smi power.draw', status: 'measured', reason: null}], limitations: ['L']});
    const m = JSON.parse(await cli(['cost', '--tps', '30', '--measure-power']));
    assert.equal(m.inputs.watts.label, 'measured'); assert.equal(m.inputs.watts.value, 150);
    deps.measurePower = async () => ({status: 'needs_root_not_run', watts: null, components: [], attempts: [{source: 'powermetrics', status: 'needs_root_not_run', reason: 'root'}], limitations: []});
    deps.deviceClassFromProfile = () => null;
    const root = JSON.parse(await cli(['cost', '--tps', '30', '--measure-power']));
    assert.equal(root.inputs.watts.value, 'unknown'); assert.ok(root.limitations.some(l => /powermetrics/.test(l)));
    assert.equal(root.power.attempts[0].status, 'needs_root_not_run');
    deps.measurePower = async () => ({status: 'unknown', watts: null, components: [], attempts: [], limitations: []});
    deps.deviceClassFromProfile = () => 'gpu-entry';
    const est = JSON.parse(await cli(['cost', '--tps', '30', '--measure-power']));
    assert.equal(est.inputs.watts.label, 'estimated'); assert.ok(est.inputs.watts.range.high > est.inputs.watts.value);
    const md = await cli(['cost', '--tps', '30', '--format', 'md']);
    assert.match(md, /estimated/);
    assert.match(md, /Power measurement attempts|Limitations/);
  } finally { Object.assign(deps, saved); }
});

test('cost CLI refuses bad input', async () => {
  const bad = async (args, re) => assert.rejects(() => cli(args), re);
  await bad(['cost'], /exactly one of/);
  await bad(['cost', '--tps', '5', '--infer', 'x'], /exactly one of/);
  await bad(['cost', '--tps', '5', '--watts', '3', '--measure-power'], /not both/);
  await bad(['cost', '--tps', '5', '--api-out', '3'], /--currency/);
  await bad(['cost', '--tps', '5', '--api-in', '3', '--currency', 'EUR'], /needs --api-out/);
  await bad(['cost', '--tps', '0'], /tps must be/);
  await bad(['cost', '--tps', '5', '--watts', 'abc'], /watts must be/);
  await bad(['cost', '--tps', '5', '--watts', '5', '--currency', 'EURO', '--electricity', '1'], /currency/);
  const unsealed = write('unsealed.json', {...inference([1, 2]), samples: [{phase: 'warm', reportedTokensPerSecond: 999}]});
  await assert.rejects(() => cli(['cost', '--infer', unsealed, '--watts', '5']), e => e.exitCode === 3);
  const wrong = write('wrong.json', seal({schema: 'localsutra.hardware.v1'}));
  await assert.rejects(() => cli(['cost', '--infer', wrong, '--watts', '5']), e => e.exitCode === 3);
  const empty = write('empty.json', inference([null]));
  await assert.rejects(() => cli(['cost', '--infer', empty, '--watts', '5']), e => e.exitCode === 2);
  assert.equal(costCommand.name, 'cost');
});
