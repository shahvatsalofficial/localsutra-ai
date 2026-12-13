// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRAND = path.join(ROOT, 'brand');

const HORIZONTAL_LIGHT = path.join(BRAND, 'svg', 'logo-horizontal-light.svg');
const HORIZONTAL_DARK = path.join(BRAND, 'svg', 'logo-horizontal-dark.svg');
const LOGO_MARK = path.join(BRAND, 'svg', 'logo-mark.svg');
const SOCIAL_PREVIEW = path.join(BRAND, 'png', 'github-social-preview-1280x640.png');

const SVG_XMLNS = 'xmlns="http://www.w3.org/2000/svg"';

/** @param {string} file */
function readSvg(file) {
  assert.ok(fs.existsSync(file), `missing ${path.relative(ROOT, file)}`);
  return fs.readFileSync(file, 'utf8');
}

/** @param {string} name @param {string} content */
function assertValidBrandSvg(name, content) {
  const trimmed = content.trimStart();
  assert.ok(
    trimmed.startsWith('<svg') || trimmed.startsWith('<?xml'),
    `${name}: must start with <svg or an XML declaration`,
  );
  assert.ok(!/<script[\s>]/i.test(content), `${name}: must not contain <script`);
  const withoutXmlns = content.replaceAll(SVG_XMLNS, '');
  assert.ok(
    !/https?:\/\//i.test(withoutXmlns),
    `${name}: must not reference external http(s) URLs`,
  );
}

test('core brand SVGs exist and are safe inline XML', () => {
  for (const file of [HORIZONTAL_LIGHT, HORIZONTAL_DARK, LOGO_MARK]) {
    const name = path.relative(ROOT, file);
    assertValidBrandSvg(name, readSvg(file));
  }
});

test('GitHub social preview PNG exists and is non-trivial', () => {
  assert.ok(fs.existsSync(SOCIAL_PREVIEW), `missing ${path.relative(ROOT, SOCIAL_PREVIEW)}`);
  const {size} = fs.statSync(SOCIAL_PREVIEW);
  assert.ok(size > 1000, `github-social-preview-1280x640.png too small (${size} bytes)`);
});