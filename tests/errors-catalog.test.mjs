// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {ERROR_CATALOG} from '../packages/core/errors.mjs';

test('ERROR_CATALOG exposes one LS-E id per existing catalogue code', () => {
  const file = JSON.parse(readFileSync(new URL('../docs/error-catalogue.json', import.meta.url), 'utf8'));
  assert.equal(ERROR_CATALOG.length, file.codes.length);
  assert.equal(ERROR_CATALOG.length, 17);
  const seen = new Set();
  for (const [i, row] of ERROR_CATALOG.entries()) {
    assert.equal(row.id, `LS-E${String(i + 1).padStart(3, '0')}`);
    assert.equal(row.code, file.codes[i].code);
    assert.equal(row.plain, file.codes[i].plain);
    assert.equal(seen.has(row.id), false);
    seen.add(row.id);
  }
});
