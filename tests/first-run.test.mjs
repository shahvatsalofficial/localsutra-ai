// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {performance, PerformanceObserver} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';
import {loadJSON} from '../packages/core/util.mjs';
import {firstRunLines, nextChoice, NEXT_COMMANDS, colourOn} from '../packages/cli/first-run.mjs';
import {completionScript, COMMAND_NAMES} from '../packages/cli/completions.mjs';
import nextCommand from '../packages/cli/commands/next.mjs';
import explainCommand, {lookupContract} from '../packages/cli/commands/explain.mjs';
import completionsCommand from '../packages/cli/commands/completions.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'packages', 'cli', 'index.mjs');
const ANSI = /\u001b/;

class UsageError extends Error {
  constructor(message) {
    super(message);
    this.exitCode = 2;
  }
}

const required = (o, k) => {
  if (!o[k]) throw new UsageError(`Missing --${k}`);
  return o[k];
};

function helpers(root) {
  return {required, UsageError, loadJSON, root};
}

async function capture(fn) {
  const lines = [];
  const orig = console.log;
  console.log = (...parts) => { lines.push(parts.map(String).join(' ')); };
  try { await fn(); }
  finally { console.log = orig; }
  return lines.join('\n');
}

function withNoColor(value, fn) {
  const prev = process.env.NO_COLOR;
  if (value === undefined) delete process.env.NO_COLOR;
  else process.env.NO_COLOR = value;
  try { return fn(); }
  finally {
    if (prev === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = prev;
  }
}

test('plain first-run text has no ANSI and lists three commands', () => {
  const home = os.homedir();
  const user = os.userInfo().username;
  const profile = {
    schema: 'localsutra.hardware.v1',
    profile: {
      os: 'win32',
      architecture: 'x64',
      cpuLogical: 8,
      cpuModel: `${home} ${user}`,
      ramBytes: 16e9,
      gpu: {status: 'detected', name: user},
      storage: {path: home},
      tools: {ollama: home},
      wsl: false
    }
  };
  const plain = withNoColor('1', () => firstRunLines(profile, {plain: true}).join('\n'));
  assert.equal(ANSI.test(plain), false);
  assert.equal(plain.includes(home), false);
  if (user.length >= 3) assert.equal(plain.includes(user), false);
  for (const command of Object.values(NEXT_COMMANDS)) assert.ok(plain.includes(command), command);
  assert.match(plain, /Windows, x64, 8 logical CPUs, about 16\.0 GB RAM/);
  assert.match(plain, /GPU status: detected/);
  assert.match(plain, /Start with command 3/);
  assert.equal(colourOn({plain: true}), false);
});

test('NO_COLOR strips ANSI and colour stays when neither plain nor NO_COLOR is set', () => {
  const coloured = withNoColor(undefined, () => firstRunLines(null).join('\n'));
  const muted = withNoColor('', () => firstRunLines(null).join('\n'));
  assert.match(coloured, ANSI);
  assert.equal(ANSI.test(muted), false);
  assert.equal(coloured.replace(/\u001b\[[0-9;]*m/g, ''), muted);
  assert.equal(withNoColor(undefined, () => firstRunLines(null, {plain: true}).join('\n')).includes('\u001b'), false);
});

test('a null profile starts at doctor and a WSL profile does not print paths', () => {
  const none = firstRunLines(null, {plain: true}).join('\n');
  assert.match(none, /No hardware profile was passed in/);
  assert.match(none, /Start with command 1/);
  assert.equal(none.includes('WSL'), false);
  const wsl = firstRunLines({
    os: 'linux', architecture: 'x64', cpuLogical: 4, ramBytes: 8e9, wsl: true,
    gpu: {status: 'unknown'}, tools: {ollama: 'C:\\Users\\secret\\ollama.exe'}
  }, {plain: true}).join('\n');
  assert.match(wsl, /from WSL/);
  assert.equal(wsl.includes('secret'), false);
  assert.equal(wsl.includes('ollama.exe'), false);
  assert.match(wsl, /Start with command 2/);
  assert.throws(() => firstRunLines(['nope']), TypeError);
});

test('nextChoice stays local and does not echo a tool path', () => {
  assert.equal(nextChoice(null).command, NEXT_COMMANDS.doctor);
  const probe = nextChoice({ramBytes: 32e9, gpu: {status: 'detected'}, tools: {ollama: 'C:\\Users\\secret\\ollama.exe'}});
  assert.equal(probe.command, NEXT_COMMANDS.probe);
  assert.equal(probe.why.includes('secret'), false);
  assert.match(nextChoice({ramBytes: 8e9, wsl: true}).why, /WSL/);
});

test('next command prints a local decision and refuses a report file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-next-'));
  try {
    const bare = await capture(() => nextCommand.run({}, helpers(dir)));
    assert.match(bare, /localsutra doctor --out hardware/);
    assert.equal(bare.includes(dir), false);
    const file = path.join(dir, 'profile.json');
    await writeFile(file, JSON.stringify({
      schema: 'localsutra.hardware.v1',
      profile: {ramBytes: 16e9, gpu: {status: 'detected'}, tools: {ollama: true}}
    }));
    const picked = await capture(() => nextCommand.run({profile: file}, helpers(dir)));
    assert.match(picked, /localsutra probe --runtime ollama/);
    assert.equal(picked.includes(dir), false);
    const asJson = await capture(() => nextCommand.run({profile: file, json: true}, helpers(dir)));
    const parsed = JSON.parse(asJson);
    assert.equal(parsed.network, false);
    assert.equal(parsed.schema, 'localsutra.next.v1');
    await assert.rejects(() => nextCommand.run({out: 'x'}, helpers(dir)), UsageError);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('explain uses the built-in map, then a local contracts file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-explain-'));
  try {
    const h = helpers(dir);
    const builtin = await capture(() => explainCommand.run({code: 'offline-check'}, h));
    assert.match(builtin, /does not prove the whole machine is offline/);
    assert.match(builtin, /built-in map/);
    assert.equal(ANSI.test(builtin), false);
    await mkdir(path.join(dir, 'docs'));
    await writeFile(path.join(dir, 'docs', 'command-contracts.json'), JSON.stringify({
      commands: {doctor: {summary: 'FROM_CONTRACT_DOCTOR', example: 'localsutra doctor --out hardware'}}
    }));
    const fromFile = await capture(() => explainCommand.run({code: 'Doctor'}, h));
    assert.match(fromFile, /FROM_CONTRACT_DOCTOR/);
    assert.match(fromFile, /Source: docs\/command-contracts\.json/);
    assert.equal(fromFile.includes(dir), false);
    const fit = await capture(() => explainCommand.run({code: 'fit'}, h));
    assert.match(fit, /built-in map/);
    const row = lookupContract({commands: [{name: 'probe', summary: 'ARRAY_PROBE'}]}, 'probe');
    assert.equal(row.summary, 'ARRAY_PROBE');
    await assert.rejects(() => explainCommand.run({code: 'not-a-command'}, h), /No explanation/);
    await writeFile(path.join(dir, 'docs', 'command-contracts.json'), '{');
    await assert.rejects(() => explainCommand.run({code: 'fit'}, h), /Could not read docs\/command-contracts\.json/);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('completions for bash, zsh, fish, and PowerShell mention doctor', async () => {
  const home = os.homedir();
  assert.ok(COMMAND_NAMES.includes('doctor'));
  for (const shell of ['bash', 'zsh', 'fish', 'PowerShell']) {
    const script = completionScript(shell);
    assert.match(script, /\bdoctor\b/);
    assert.equal(script.includes(home), false);
    assert.equal(ANSI.test(script), false);
    const printed = await capture(() => completionsCommand.run({shell}, helpers(ROOT)));
    assert.match(printed, /\bdoctor\b/);
  }
  await assert.rejects(() => completionsCommand.run({shell: 'cmd'}, helpers(ROOT)), /bash, zsh, fish or powershell/);
});

test('no arguments print the first-run lines and explain accepts a bare command name', () => {
  const none = spawnSync(process.execPath, [CLI], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 45_000,
    env: {...process.env, NO_COLOR: '1'}
  });
  assert.equal(none.status, 0, none.stderr || none.error);
  assert.match(none.stdout, /without calling the network/);
  assert.match(none.stdout, /localsutra doctor --out hardware/);
  assert.equal(none.stdout.includes(os.userInfo().username), false);
  const explained = spawnSync(process.execPath, [CLI, 'explain', 'doctor'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 15_000,
    env: {...process.env, NO_COLOR: '1'}
  });
  assert.equal(explained.status, 0, explained.stderr);
  assert.match(explained.stdout, /^doctor: /);
  const offline = spawnSync(process.execPath, [CLI, 'explain', 'offline-check'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 15_000,
    env: {...process.env, NO_COLOR: '1'}
  });
  assert.equal(offline.status, 0, offline.stderr);
  assert.doesNotMatch(offline.stdout, /There is no offline-check command/);
});

test('help cold start is measured with performance hooks and fails only above 5s', () => {
  let hooked = null;
  const observer = new PerformanceObserver((list) => {
    hooked = list.getEntries().find(entry => entry.name === 'localsutra-help-cold-start') ?? hooked;
  });
  observer.observe({entryTypes: ['measure']});
  performance.mark('help-cold-start');
  const ran = spawnSync(process.execPath, [CLI, 'help'], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 15_000,
    env: {...process.env, NO_COLOR: '1'}
  });
  performance.mark('help-cold-end');
  const entry = performance.measure('localsutra-help-cold-start', 'help-cold-start', 'help-cold-end');
  const fromObserver = observer.takeRecords().find(item => item.name === 'localsutra-help-cold-start') ?? hooked;
  observer.disconnect();
  const ms = (fromObserver ?? entry).duration;
  console.log(`measured help cold start: ${ms.toFixed(1)} ms on ${process.platform} ${process.version} (one sample of \`node packages/cli/index.mjs help\`; useful-first-answer acceptance target is under 30s; this test fails only above 5000 ms)`);
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /\bdoctor\b/);
  assert.ok(Number.isFinite(ms) && ms >= 0);
  assert.ok(ms < 5000, `help cold start ${ms.toFixed(1)} ms exceeded 5s`);
});
