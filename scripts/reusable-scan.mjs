#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {spawnSync} from 'node:child_process';
import {appendFileSync, existsSync} from 'node:fs';
import path from 'node:path';

const failOn = process.env.LS_FAIL_ON || 'error';
if (!['error', 'warning', 'none'].includes(failOn)) {
  process.stderr.write('LS_FAIL_ON must be error, warning, or none\n');
  process.exit(2);
}
const root = path.resolve(process.env.LS_ROOT || process.cwd());
const rel = process.env.LS_PATH || '.';
if (rel.includes('\0') || /[\r\n]/.test(rel) || path.isAbsolute(rel) || rel.length > 240) {
  process.stderr.write('LS_PATH must be a relative path inside the checkout\n');
  process.exit(2);
}
const full = path.resolve(root, rel);
const inside = path.relative(root, full);
if (inside.startsWith('..') || path.isAbsolute(inside)) {
  process.stderr.write('LS_PATH leaves the checkout\n');
  process.exit(2);
}
const cli = process.env.LS_CLI || (existsSync(path.join(root, 'packages', 'cli', 'index.mjs')) ? path.join(root, 'packages', 'cli', 'index.mjs') : '');
if (!cli || !existsSync(cli)) {
  process.stderr.write('LocalSutra CLI is not in this checkout. Install localsutra-ai before this step, or call the workflow from the localsutra-ai repository.\n');
  process.exit(1);
}
const run = spawnSync(process.execPath, [cli, 'scan', '--path', full, '--fail-on', failOn, '--quiet'], {encoding: 'utf8'});
const text = `${run.stdout ?? ''}`;
const match = text.match(/(\d+) finding/);
const count = match ? match[1] : '0';
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `findings=${count}\n`);
process.stdout.write(text);
if (run.stderr) process.stderr.write(run.stderr);
process.exit(run.status ?? 1);
