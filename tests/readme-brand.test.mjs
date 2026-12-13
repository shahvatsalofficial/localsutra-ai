// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const README = () => fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');

const PROMISE =
  'Can your computer run local AI? Check fit, speed and exposure. Offline.';

test('README brand header contract (picture, logos, promise, relative paths)', () => {
  const text = README();

  assert.match(text, /<picture[\s>]/i, 'README must use a <picture> element for the logo');
  assert.match(
    text,
    /brand\/svg\/logo-horizontal-dark\.svg/,
    'README must reference brand/svg/logo-horizontal-dark.svg',
  );
  assert.match(
    text,
    /brand\/svg\/logo-horizontal-light\.svg/,
    'README must reference brand/svg/logo-horizontal-light.svg',
  );
  assert.match(
    text,
    /alt=["']LocalSutra AI["']/,
    'README logo must have alt="LocalSutra AI"',
  );
  assert.match(
    text,
    new RegExp(PROMISE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
    'README must include the one-line promise',
  );

  const logoUrlAttrs = [
    ...text.matchAll(/\b(?:src|srcset)=["']([^"']*logo-horizontal[^"']*)["']/gi),
  ];
  assert.ok(
    logoUrlAttrs.length > 0,
    'README must declare at least one src or srcset for a horizontal logo asset',
  );
  for (const [, value] of logoUrlAttrs) {
    for (const part of value.split(',').map(s => s.trim().split(/\s+/)[0])) {
      assert.equal(
        /^https?:\/\//i.test(part),
        false,
        `logo image must use a relative path, not ${part}`,
      );
    }
  }
});