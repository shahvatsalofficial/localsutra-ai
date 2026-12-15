// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
//
// Local report files. On POSIX, mode 0o600 is owner read/write.
// On Windows, Node sets the mode bits it can. POSIX 0600 is not the Windows ACL.
// Optional AES-256-GCM uses a 32-byte key from the caller. There is no password prompt
// and no password-based key derivation. This module does not contact a network.

import {chmod, lstat, open, rename, rm} from 'node:fs/promises';
import {createCipheriv, createDecipheriv, randomBytes} from 'node:crypto';
import path from 'node:path';

export const REPORT_FILE_MODE = 0o600;
export const MAX_REPORT_BYTES = 5_000_000;
export const WINDOWS_ACL_NOTE = 'POSIX 0600 is not the Windows ACL. On Windows, Node sets the mode bits it can; that is not a discretionary access control list.';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const VERSION = 1;
const HEADER_BYTES = 1 + IV_BYTES + TAG_BYTES;

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

function toBody(body) {
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  throw new Error('report body must be a string or bytes');
}

function keyBytes(key) {
  if (typeof key === 'string') {
    throw new Error('key must be 32 bytes; this helper does not derive a key from a password');
  }
  const buf = Buffer.isBuffer(key) ? key : (key instanceof Uint8Array ? Buffer.from(key) : null);
  assert(buf && buf.length === KEY_BYTES, 'key must be 32 bytes; this helper does not derive a key from a password');
  return buf;
}

/**
 * Write `body` to `file` with mode 0o600.
 * Refuses an existing path, including a symlink. The parent directory must already exist.
 * On Windows the returned `note` states that POSIX 0600 is not the Windows ACL.
 * @param {string} file
 * @param {string | Uint8Array} body
 */
export async function writeReportFile(file, body) {
  assert(typeof file === 'string' && file.length > 0 && file.length <= 1000 && !file.includes('\0'), 'report path must be a short path');
  const dest = path.resolve(file);
  const bytes = toBody(body);
  assert(bytes.length > 0 && bytes.length <= MAX_REPORT_BYTES, `report body must be 1..${MAX_REPORT_BYTES} bytes`);
  const dir = path.dirname(dest);
  let parent;
  try {
    parent = await lstat(dir);
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('report directory does not exist');
    throw e;
  }
  assert(parent.isDirectory() && !parent.isSymbolicLink(), 'report directory must be a real directory');
  const existing = await lstat(dest).catch(e => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  assert(!existing, 'report file already exists');
  const tmp = path.join(dir, `.report-${randomBytes(6).toString('hex')}.tmp`);
  let handle;
  try {
    handle = await open(tmp, 'wx', REPORT_FILE_MODE);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(tmp, dest);
    try {
      await chmod(dest, REPORT_FILE_MODE);
    } catch (e) {
      if (process.platform !== 'win32') throw e;
    }
  } catch (e) {
    if (handle) await handle.close().catch(() => {});
    await rm(tmp, {force: true}).catch(() => {});
    throw e;
  }
  const windows = process.platform === 'win32';
  return {
    path: dest,
    mode: REPORT_FILE_MODE,
    note: windows ? WINDOWS_ACL_NOTE : 'POSIX mode 0600 (owner read and write).'
  };
}

/**
 * Encrypt bytes with AES-256-GCM. `key` is 32 raw bytes from the caller.
 * Layout: version byte 1, 12-byte IV, 16-byte tag, ciphertext.
 * @param {string | Uint8Array} plaintext
 * @param {Uint8Array} key
 * @returns {Buffer}
 */
export function encryptReport(plaintext, key) {
  const body = toBody(plaintext);
  assert(body.length <= MAX_REPORT_BYTES, `report body must be at most ${MAX_REPORT_BYTES} bytes`);
  const keyBuf = keyBytes(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', keyBuf, iv);
  const ciphertext = Buffer.concat([cipher.update(body), cipher.final()]);
  const tag = cipher.getAuthTag();
  assert(tag.length === TAG_BYTES, 'unexpected GCM tag length');
  return Buffer.concat([Buffer.from([VERSION]), iv, tag, ciphertext]);
}

/**
 * Decrypt a blob from `encryptReport`. Authentication failure throws.
 * @param {Uint8Array} payload
 * @param {Uint8Array} key
 * @returns {Buffer}
 */
export function decryptReport(payload, key) {
  const blob = Buffer.isBuffer(payload) ? payload : (payload instanceof Uint8Array ? Buffer.from(payload) : null);
  assert(blob && blob.length >= HEADER_BYTES && blob.length <= HEADER_BYTES + MAX_REPORT_BYTES, 'report ciphertext is the wrong size');
  assert(blob[0] === VERSION, 'report ciphertext version is not supported');
  const keyBuf = keyBytes(key);
  const iv = blob.subarray(1, 1 + IV_BYTES);
  const tag = blob.subarray(1 + IV_BYTES, HEADER_BYTES);
  const ciphertext = blob.subarray(HEADER_BYTES);
  try {
    const decipher = createDecipheriv('aes-256-gcm', keyBuf, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('report ciphertext failed authentication');
  }
}
