// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GTM = 'GTM-KRFCN2HG';
const GA = 'G-Y4PL5XP428';

test('docs consent boot denies analytics until Accept and names the live GTM/GA ids', () => {
  const build = readFileSync(path.join(ROOT, 'documents/build.mjs'), 'utf8');
  assert.match(build, new RegExp(`GTM_ID = '${GTM}'`));
  assert.match(build, new RegExp(`GA_ID = '${GA}'`));
  assert.match(build, /analytics_storage:'denied'/);
  assert.match(build, /CONSENT_BOOT/);
  assert.doesNotMatch(build, /GTM-5B9T9DKQ|G-NCE7N2K8JZ/);

  const js = readFileSync(path.join(ROOT, 'documents/site/site.js'), 'utf8');
  assert.match(js, new RegExp(GTM));
  assert.match(js, new RegExp(GA));
  assert.match(js, /Optional visit count/);
  assert.match(js, /Decline keeps the trackers off/);
  assert.match(js, /gtm\.js\?id=/);
  assert.match(js, /data-consent-accept/);
  assert.match(js, /data-consent-decline/);
  assert.match(js, /loadGtm/);

  const css = readFileSync(path.join(ROOT, 'documents/site/site.css'), 'utf8');
  assert.match(css, /\.ls-consent/);
  assert.match(css, /\.ls-consent-btn\.primary/);

  const privacy = readFileSync(path.join(ROOT, 'documents/md/06-security-and-privacy.md'), 'utf8');
  assert.match(privacy, /## Optional visit count/);
  assert.match(privacy, new RegExp(GTM));
  assert.match(privacy, new RegExp(GA));
  assert.match(privacy, /16573932714/);
  assert.match(privacy, /The CLI still sends nothing/);
});

test('docs theme tokens cover auto dark so cards stay readable', () => {
  const css = readFileSync(path.join(ROOT, 'documents/site/site.css'), 'utf8');
  assert.match(css, /\[data-theme=dark\]/);
  assert.match(css, /prefers-color-scheme:dark/);
  assert.match(css, /\[data-theme=auto\]/);
  assert.match(css, /--surface:#171D33/);
  assert.match(css, /IBM Plex Sans/);
  assert.doesNotMatch(css, /font:[^;]*\b(Roboto|Inter)\b/);
  const build = readFileSync(path.join(ROOT, 'documents/build.mjs'), 'utf8');
  assert.match(build, /FONT_LINKS/);
  assert.match(build, /\['05-user-guide\.html', 'Docs'\]/);
  assert.doesNotMatch(build, /\['index\.html', 'Home'\]/);
});
