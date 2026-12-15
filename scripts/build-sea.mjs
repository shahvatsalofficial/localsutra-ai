#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

/**
 * Build a Node.js single-executable preparation blob for the OS you are on.
 *
 * Node writes `sea-prep.blob` from `--experimental-sea-config`. That blob is
 * one file for this platform (`process.platform` / `process.arch`) only.
 * This script does not produce Windows, macOS, and Linux binaries, and it does
 * not inject the blob into a `node` executable (that needs a separate tool
 * such as postject, which this repository does not vendor).
 *
 *   node scripts/build-sea.mjs --out DIR [--main FILE]
 *
 * Exit 0: blob and sea-build.json written under DIR.
 * Exit 2: usage mistake, or SEA config failed (stderr starts with "SEA config failed:").
 * The blob stays in DIR. Do not commit it.
 */

import {spawnSync} from 'node:child_process';
import {mkdir, realpath, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export class SeaConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SeaConfigError';
    this.exitCode = 2;
  }
}

const USAGE = 'Usage: node scripts/build-sea.mjs --out DIR [--main FILE]';

export function parseSeaArgs(argv) {
  const opt = {outDir: '', main: '', help: false};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      opt.help = true;
      continue;
    }
    if (token === '--out' || token === '--main') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new SeaConfigError(`${USAGE}\nMissing value for ${token}`);
      i += 1;
      if (token === '--out') opt.outDir = value;
      else opt.main = value;
      continue;
    }
    if (token.startsWith('--out=')) {
      opt.outDir = token.slice('--out='.length);
      continue;
    }
    if (token.startsWith('--main=')) {
      opt.main = token.slice('--main='.length);
      continue;
    }
    throw new SeaConfigError(`${USAGE}\nUnexpected argument: ${token}`);
  }
  if (opt.help) return opt;
  if (typeof opt.outDir !== 'string' || opt.outDir.length < 1 || opt.outDir.length > 1024) {
    throw new SeaConfigError(`${USAGE}\nMissing --out.`);
  }
  if (opt.main && opt.main.length > 1024) throw new SeaConfigError(`${USAGE}\n--main path is too long`);
  return opt;
}

function entrySource() {
  const facts = {
    tool: 'localsutra-sea-prep',
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    note: 'Preparation entry fused into sea-prep.blob for this OS only. Not three OS binaries. Not an injected node executable. On the offline machine run: node packages/cli/index.mjs doctor',
  };
  return `console.log(${JSON.stringify(JSON.stringify(facts))});\n`;
}

/**
 * @param {{outDir: string, main?: string, execPath?: string}} options
 */
export async function buildSea({outDir, main = '', execPath = process.execPath} = {}) {
  if (typeof outDir !== 'string' || outDir.length < 1) throw new SeaConfigError('SEA config failed: missing output directory');
  await mkdir(outDir, {recursive: true});
  const mainName = 'sea-main.mjs';
  const blobName = 'sea-prep.blob';
  if (main) {
    try {
      const st = await stat(main);
      if (!st.isFile()) throw new SeaConfigError(`SEA config failed: main script is not a file: ${main}`);
    } catch (e) {
      if (e instanceof SeaConfigError) throw e;
      throw new SeaConfigError(`SEA config failed: main script not found: ${main}`);
    }
  } else {
    await writeFile(path.join(outDir, mainName), entrySource(), 'utf8');
  }
  const config = {
    main: main ? path.resolve(main) : mainName,
    output: blobName,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
  };
  const configPath = path.join(outDir, 'sea-config.json');
  await writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  const child = spawnSync(execPath, ['--experimental-sea-config', configPath], {
    cwd: outDir,
    encoding: 'utf8',
    timeout: 60_000,
    windowsHide: true,
  });
  if (child.error) {
    throw new SeaConfigError(`SEA config failed: could not start node (${child.error.message}). No blob was written. Only the current OS was targeted.`);
  }
  if (child.status !== 0) {
    const detail = (child.stderr || child.stdout || '').trim();
    throw new SeaConfigError(`SEA config failed: node --experimental-sea-config exited ${child.status}. ${detail}`.trim());
  }
  let blobStat;
  try {
    blobStat = await stat(path.join(outDir, blobName));
  } catch {
    throw new SeaConfigError('SEA config failed: node exited 0 but sea-prep.blob is missing');
  }
  if (!blobStat.isFile() || blobStat.size < 1) {
    throw new SeaConfigError('SEA config failed: sea-prep.blob is empty');
  }
  const manifest = {
    schema: 'localsutra.sea-build.v1',
    built: true,
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    blob: blobName,
    blobBytes: blobStat.size,
    osesBuilt: [process.platform],
    threeOsBinaries: false,
    injectedExecutable: false,
    postject: false,
    note: 'Preparation blob for the current OS only. Node SEA config succeeded. The blob was not injected into a node executable. Other operating systems were not built.',
  };
  await writeFile(path.join(outDir, 'sea-build.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

async function cli() {
  try {
    const opt = parseSeaArgs(process.argv.slice(2));
    if (opt.help) {
      console.log(USAGE);
      console.log('Writes sea-prep.blob for the current OS only. Exit 2 if SEA config fails. Do not commit the blob.');
      return;
    }
    const manifest = await buildSea({outDir: opt.outDir, main: opt.main});
    console.log(`SEA preparation blob written for ${manifest.platform}/${manifest.arch} only (${manifest.blobBytes} bytes). Not three OS binaries. Not an injected executable.`);
    console.log(JSON.stringify(manifest));
  } catch (e) {
    console.error(e.message);
    process.exitCode = e.exitCode || 1;
  }
}

const invoked = process.argv[1] && await realpath(process.argv[1]).then(
  p => p === fileURLToPath(import.meta.url),
  () => false,
);
if (invoked) await cli();
