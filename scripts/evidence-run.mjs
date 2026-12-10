// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Runs the offline commands on this machine and keeps the sealed reports. Used by the evidence workflow on
// GitHub-hosted runners (Linux, Windows, macOS) so every published number comes from a real, named machine.
// It never contacts a model runtime and never invents a figure: a command that fails is recorded as failed.
import {spawnSync} from 'node:child_process';
import {mkdirSync, writeFileSync, appendFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'packages/cli/index.mjs');
const outDir = path.resolve(process.argv[2] ?? 'evidence-out');
mkdirSync(outDir, {recursive: true});

// 4.1 GB read per token is the size of a 7B Q4 file. It is an input for the formula, not a model that was run.
const STEPS = [
  ['doctor', ['doctor']],
  ['benchmark', ['benchmark', '--runs', '5']],
  ['speed', ['speed', '--bytes-per-token', '4100000000', '--context', '4096']],
  ['scan', ['scan', '--path', ROOT, '--fail-on', 'none']],
  ['audit-summary', ['verify', '--report', path.join(ROOT, 'docs/proof/audit-sample/audit-report.json')]]
];

const rows = [];
for (const [name, args] of STEPS) {
  const started = Date.now();
  const r = spawnSync(process.execPath, [CLI, ...args], {encoding: 'utf8', timeout: 180000, maxBuffer: 20 * 1024 * 1024, env: {...process.env, LOCALSUTRA_HOME: path.join(outDir, 'home')}});
  const ok = r.status === 0;
  writeFileSync(path.join(outDir, `${name}.json`), r.stdout || '{}\n');
  if (!ok) writeFileSync(path.join(outDir, `${name}.error.txt`), `${r.stderr ?? ''}\nexit ${r.status}\n`);
  rows.push({name, ok, seconds: ((Date.now() - started) / 1000).toFixed(1)});
}

const lines = [`## LocalSutra evidence run: ${os.platform()}/${os.arch()} (Node ${process.version}, ${os.cpus()[0]?.model ?? 'cpu unknown'}, ${(os.totalmem() / 1e9).toFixed(1)} GB RAM)`, '', '| Step | Result | Seconds |', '|---|---|---|', ...rows.map(r => `| ${r.name} | ${r.ok ? 'ok' : 'failed'} | ${r.seconds} |`), '', 'Reports are sealed JSON and are attached as a workflow artifact. A hosted runner is a virtual machine: its speed numbers describe that VM, not a typical desktop.', ''];
writeFileSync(path.join(outDir, 'summary.md'), lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
console.log(lines.join('\n'));
process.exitCode = rows.every(r => r.ok) ? 0 : 1;
