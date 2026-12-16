// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'error-catalogue.json');
const raw = JSON.parse(readFileSync(file, 'utf8'));
if (!raw || !Array.isArray(raw.codes)) throw new Error('error catalogue has no codes');

export const ERROR_CATALOG = Object.freeze(raw.codes.map(row => {
  if (!row || typeof row.id !== 'string' || typeof row.code !== 'string') throw new Error('error catalogue row is missing id or code');
  return Object.freeze({id: row.id, code: row.code, plain: row.plain, action: row.action});
}));
