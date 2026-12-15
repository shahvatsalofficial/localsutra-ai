#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {generateMinisignKey, publicKeyFile, signFile} from '../packages/trust/minisign.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sumsPath = path.join(root, 'packaging', 'SHA256SUMS');
const pubPath = path.join(root, 'packaging', 'minisign.pub');
const sigPath = path.join(root, 'packaging', 'SHA256SUMS.minisig');
const secretPath = path.join(os.homedir(), '.localsutra', 'minisign.secret.json');

let saved;
try {
  saved = JSON.parse(await readFile(secretPath, 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw e;
  const fresh = generateMinisignKey();
  saved = {
    keyId: Buffer.from(fresh.keyId).toString('hex'),
    seed: Buffer.from(fresh.seed).toString('hex'),
    pubRaw: Buffer.from(fresh.pubRaw).toString('hex')
  };
  await mkdir(path.dirname(secretPath), {recursive: true});
  await writeFile(secretPath, JSON.stringify(saved), {flag: 'wx', mode: 0o600});
}

const key = {
  keyId: Buffer.from(saved.keyId, 'hex'),
  seed: Buffer.from(saved.seed, 'hex'),
  pubRaw: Buffer.from(saved.pubRaw, 'hex')
};
const message = await readFile(sumsPath);
const signed = signFile(message, key, {fileName: 'SHA256SUMS', trustedComment: 'timestamp:1765756800\tfile:SHA256SUMS'});
await writeFile(pubPath, publicKeyFile(key));
await writeFile(sigPath, signed.text);
process.stdout.write(`public ${saved.keyId.toUpperCase()}\n`);
