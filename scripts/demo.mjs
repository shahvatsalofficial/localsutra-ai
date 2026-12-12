// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {spawnSync} from 'node:child_process';
const r = spawnSync(process.execPath, ['packages/cli/index.mjs', 'demo', '--out', 'examples/reports', '--force'], {stdio: 'inherit'});
process.exitCode = r.status ?? 1;
