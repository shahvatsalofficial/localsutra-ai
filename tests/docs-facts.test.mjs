// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('audit check count in the docs matches the audit source', () => {
  const n = (read('packages/core/audit.mjs').match(/await add\(/g) ?? []).length;
  for (const file of ['README.md', 'llms.txt', 'documents/md/01-executive-summary.md', 'documents/md/13-assurance-and-evidence.md']) {
    assert.match(read(file), new RegExp(String(n)), file);
  }
});

test('retired fit label and Node 20 claim stay out of the sources', () => {
  const files = ['README.md', 'llms.txt', 'scripts/install.ps1', 'scripts/install.sh', 'documents/site/figures.mjs'];
  for (const name of fs.readdirSync(path.join(ROOT, 'documents/md'))) files.push(path.join('documents/md', name));
  for (const file of files) {
    const text = read(file);
    assert.equal(text.includes('possibly_fits'), false, file);
    assert.equal(text.includes('possibly fits'), false, file);
    assert.equal(/Node(?:\.js)? 20\+/.test(text), false, file);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'brand/svg/logo-horizontal-light.svg')));
  assert.match(read('README.md'), /brand\/svg\/logo-horizontal-light\.svg/);
});
