// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Cross-platform test runner: cmd.exe does not expand shell globs on older Node versions.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = fs.readdirSync(path.join(root, 'tests')).filter(f => f.endsWith('.test.mjs')).sort().map(f => path.join('tests', f));
const r = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], {cwd: root, stdio: 'inherit', env: {...process.env, LOCALSUTRA_SKIP_SLOW_PROBES: '1'}});
process.exit(r.status ?? 1);
