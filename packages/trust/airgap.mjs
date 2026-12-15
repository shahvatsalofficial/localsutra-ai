// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import {createHash} from 'node:crypto';
import {lstat, readFile, writeFile} from 'node:fs/promises';

export const MAX_CHECKSUM_FILES = 128;
export const MAX_CHECKSUM_PATH = 1024;
export const MAX_CHECKSUM_BYTES = 64 * 1024 * 1024;

export class ChecksumError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ChecksumError';
    this.exitCode = 2;
  }
}

/** Carry steps for a disconnected machine. Intel stays on the intel command. */
export const CARRY_STEPS = Object.freeze([
  'On a connected machine, download this repository folder or build the container image from packaging/Dockerfile. That image does not run npm install.',
  'Copy the folder or the image to the offline machine (removable media or an equivalent hand-off). This command does not download anything.',
  'On the offline machine, from the copied folder, run: node packages/cli/index.mjs doctor',
  'If you copied a container image that is already loaded, run: docker run --rm --network none <image>',
  'Intel import and the other intel actions stay on the existing intel command: intel --import FILE, intel --status, intel --verify, and intel --sync --url HTTPS_URL. There is no intel export subcommand in this tree; copy the bundle directory yourself. The airgap command does not reimplement intel.',
]);

export const CARRY_TEXT = CARRY_STEPS.join('\n');

export function parseFileList(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64_000) {
    throw new ChecksumError('file list must be a non-empty string of at most 64000 characters');
  }
  if (value.includes('\0') || value.includes('\n') || value.includes('\r')) {
    throw new ChecksumError('file list must not contain NUL or newline characters');
  }
  const files = value.split(',').map(part => part.trim()).filter(Boolean);
  return assertFileList(files);
}

export function assertFileList(files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > MAX_CHECKSUM_FILES) {
    throw new ChecksumError(`file list must contain 1..${MAX_CHECKSUM_FILES} paths`);
  }
  for (const file of files) {
    if (typeof file !== 'string' || file.length < 1 || file.length > MAX_CHECKSUM_PATH) {
      throw new ChecksumError(`checksum path must be 1..${MAX_CHECKSUM_PATH} characters`);
    }
    if (file.includes('\0') || file.includes('\n') || file.includes('\r')) {
      throw new ChecksumError('checksum path must not contain NUL or newline characters');
    }
  }
  return files;
}

export async function sha256File(filePath) {
  let st;
  try {
    st = await lstat(filePath);
  } catch {
    throw new ChecksumError(`checksum file not found: ${filePath}`);
  }
  if (st.isSymbolicLink()) throw new ChecksumError(`checksum path is a symlink: ${filePath}`);
  if (!st.isFile()) throw new ChecksumError(`checksum path is not a regular file: ${filePath}`);
  if (st.size > MAX_CHECKSUM_BYTES) throw new ChecksumError(`checksum file exceeds ${MAX_CHECKSUM_BYTES} bytes: ${filePath}`);
  const bytes = await readFile(filePath);
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Write GNU-style sha256 lines (`hex` + two spaces + path) for `files`, in order.
 * @param {string[]} files
 * @param {string} outFile
 * @returns {Promise<string>}
 */
export async function writeSha256Lines(files, outFile) {
  const list = assertFileList(files);
  if (typeof outFile !== 'string' || outFile.length < 1 || outFile.length > MAX_CHECKSUM_PATH) {
    throw new ChecksumError(`checksum output path must be 1..${MAX_CHECKSUM_PATH} characters`);
  }
  if (outFile.includes('\0') || outFile.includes('\n') || outFile.includes('\r')) {
    throw new ChecksumError('checksum output path must not contain NUL or newline characters');
  }
  const lines = ['# sha256  path'];
  for (const file of list) {
    const hex = await sha256File(file);
    lines.push(`${hex}  ${file}`);
  }
  const text = `${lines.join('\n')}\n`;
  try {
    await writeFile(outFile, text, {encoding: 'utf8', flag: 'w'});
  } catch (e) {
    throw new ChecksumError(`could not write checksum file: ${e.message}`);
  }
  return text;
}
