// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {createHash, timingSafeEqual} from 'node:crypto';
import {lstat, open, realpath} from 'node:fs/promises';
import path from 'node:path';

const MAX_FILES = 10000;
const MAX_PATH = 512;
const MAX_BYTES = 32 * 1024 * 1024;
const HEX64 = /^[0-9a-f]{64}$/;

function fail(message) {
  const error = new Error(message);
  error.validation = true;
  throw error;
}

function manifestPath(rel) {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > MAX_PATH) fail('Manifest path is empty or longer than 512 characters');
  if (rel.includes('\\') || rel.includes('\0')) fail('Manifest path must use forward slashes and must not contain NUL');
  if (path.posix.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) fail('Manifest path must be relative');
  const parts = rel.split('/');
  if (parts.some(part => part === '' || part === '.' || part === '..')) fail('Manifest path must stay inside the install root');
  return parts;
}

function sameBytes(left, right) {
  const a = Buffer.from(left, 'hex');
  const b = Buffer.from(right, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function digestFile(file) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile()) return {refused: 'not a regular file'};
    if (info.size > MAX_BYTES) return {refused: 'file is larger than 32 MiB'};
    const hash = createHash('sha256');
    const buf = Buffer.alloc(65536);
    let offset = 0;
    while (offset < info.size) {
      const {bytesRead} = await handle.read(buf, 0, buf.length, offset);
      if (!bytesRead) break;
      hash.update(buf.subarray(0, bytesRead));
      offset += bytesRead;
    }
    const again = await handle.stat();
    if (offset !== info.size || again.size !== info.size) return {refused: 'file changed while it was read'};
    return {hex: hash.digest('hex')};
  } finally {
    await handle.close();
  }
}

function staysInside(rootReal, fileReal) {
  const rootCmp = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal;
  const fileCmp = process.platform === 'win32' ? fileReal.toLowerCase() : fileReal;
  const prefix = rootCmp.endsWith(path.sep) ? rootCmp : rootCmp + path.sep;
  return fileCmp.startsWith(prefix);
}

// Compares listed files to sha256 hex in the manifest.
// A match returns the report. A changed, missing or refused file throws Error
// with result.ok === false. Paths not listed in the manifest are not walked.
export async function verifyInstall(root, manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) fail('Manifest must be a JSON object');
  if (manifest.schema !== undefined && manifest.schema !== 'localsutra.install-manifest.v1') fail('Manifest schema must be localsutra.install-manifest.v1');
  if (manifest.algorithm !== undefined && manifest.algorithm !== 'sha256') fail('Manifest algorithm must be sha256');
  if (!manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) fail('Manifest files must be an object of relative path to sha256');
  const entries = Object.entries(manifest.files);
  if (entries.length > MAX_FILES) fail(`Manifest lists more than ${MAX_FILES} files`);

  let rootReal;
  try { rootReal = await realpath(root); }
  catch { fail('--root must be an existing directory'); }
  const rootStat = await lstat(rootReal);
  if (!rootStat.isDirectory()) fail('--root must be an existing directory');

  const mismatches = [];
  const missing = [];
  const refused = [];
  let matches = 0;

  for (const [rel, expected] of entries) {
    const parts = manifestPath(rel);
    if (typeof expected !== 'string' || !HEX64.test(expected)) fail(`Manifest hash for ${rel} must be 64 lowercase hex characters`);
    const candidate = path.join(rootReal, ...parts);
    let info;
    try { info = await lstat(candidate); }
    catch (error) {
      if (error.code === 'ENOENT') { missing.push(rel); continue; }
      refused.push({path: rel, reason: 'could not stat'});
      continue;
    }
    if (info.isSymbolicLink()) { refused.push({path: rel, reason: 'symlink'}); continue; }
    if (!info.isFile()) { refused.push({path: rel, reason: 'not a regular file'}); continue; }
    let fileReal;
    try { fileReal = await realpath(candidate); }
    catch { refused.push({path: rel, reason: 'could not resolve'}); continue; }
    if (!staysInside(rootReal, fileReal)) { refused.push({path: rel, reason: 'resolved outside the install root'}); continue; }
    const hashed = await digestFile(fileReal);
    if (hashed.refused) { refused.push({path: rel, reason: hashed.refused}); continue; }
    if (!sameBytes(expected, hashed.hex)) mismatches.push({path: rel, expected, actual: hashed.hex});
    else matches += 1;
  }

  const ok = mismatches.length === 0 && missing.length === 0 && refused.length === 0;
  const result = {
    schema: 'localsutra.install-verify.v1',
    ok,
    algorithm: 'sha256',
    checked: entries.length,
    matches,
    mismatches,
    missing,
    refused,
    covers: 'Only paths listed in the manifest. Other files in the tree are not hashed.',
    summary: ok
      ? `Install manifest matches (${matches} files).`
      : `Install manifest does not match: ${mismatches.length} changed, ${missing.length} missing, ${refused.length} refused`
  };
  if (!ok) {
    const error = new Error(result.summary);
    error.result = result;
    throw error;
  }
  return result;
}
