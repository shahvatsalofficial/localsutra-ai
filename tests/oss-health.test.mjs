// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const FILES = [
  'CONTRIBUTING.md',
  'CODE_OF_CONDUCT.md',
  '.github/ISSUE_TEMPLATE/bug.yml',
  '.github/ISSUE_TEMPLATE/feature.yml',
  '.github/ISSUE_TEMPLATE/config.yml',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'docs/roadmap.md',
  'docs/good-first-issues.md',
  'docs/adr/0001-one-epic-one-release.md',
  'documents/md/33-project.md',
];

test('oss health files exist', () => {
  for (const rel of FILES) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), true, rel);
  }
});

test('CONTRIBUTING mentions npm test and keeps the logo block', () => {
  const text = read('CONTRIBUTING.md');
  assert.match(text, /npm test/);
  assert.match(text, /npm run docs/);
  assert.match(text, /<picture[\s>]/);
  assert.match(text, /brand\/svg\/logo-horizontal-dark\.svg/);
  assert.match(text, /brand\/svg\/logo-horizontal-light\.svg/);
  assert.match(text, /SPDX-License-Identifier: Apache-2\.0/);
  assert.match(text, /node:test/);
});

test('CODE_OF_CONDUCT exists and names a contact', () => {
  const text = read('CODE_OF_CONDUCT.md');
  assert.ok(text.length > 0);
  assert.match(text, /Treat contributors respectfully/);
  assert.match(text, /Vatsal Shah/);
  assert.match(text, /security\/advisories\/new/);
});

test('issue forms point vulnerabilities at advisories and refuse secrets', () => {
  const config = read('.github/ISSUE_TEMPLATE/config.yml');
  assert.match(config, /https:\/\/github\.com\/shahvatsalofficial\/localsutra-ai\/security\/advisories\/new/);
  assert.match(config, /secrets/);
  assert.match(config, /blank_issues_enabled:\s*false/);
  for (const rel of ['.github/ISSUE_TEMPLATE/bug.yml', '.github/ISSUE_TEMPLATE/feature.yml']) {
    const text = read(rel);
    assert.match(text, /<picture[\s>]/, rel);
    assert.match(text, /no_secrets/, rel);
    assert.match(text, /secrets/, rel);
  }
});

test('pull request template has the docs checklist', () => {
  const text = read('.github/PULL_REQUEST_TEMPLATE.md');
  assert.match(text, /<picture[\s>]/);
  assert.match(text, /README\.md/);
  assert.match(text, /CHANGELOG\.md/);
  assert.match(text, /llms\.txt/);
  assert.match(text, /documents\/md\//);
});

test('roadmap keeps 0.6.0 in progress', () => {
  const text = read('docs/roadmap.md');
  assert.match(text, /0\.4\.0/);
  assert.match(text, /0\.5\.0/);
  assert.match(text, /0\.6\.0/);
  assert.match(text, /In progress/);
  assert.match(text, /Vatsal Shah/);
  assert.match(text, /one minor/i);
  assert.equal(/0\.6\.0 is done|EE is done|0\.6\.0 shipped/i.test(text), false);
});

test('good-first file has 20 numbered proposals', () => {
  const text = read('docs/good-first-issues.md');
  const numbered = text.split(/\r?\n/).filter((line) => /^\d+\. \S/.test(line));
  assert.deepEqual(
    numbered.map((line) => Number(line.split('.')[0])),
    Array.from({length: 20}, (_, i) => i + 1),
  );
  assert.match(text, /proposals/i);
  assert.match(text, /not open GitHub issues/i);
  assert.equal(/two volunteers/i.test(text), false);
});

test('project chapter has a site-builder title and does not mark EE done', () => {
  const text = read('documents/md/33-project.md');
  assert.match(text, /^# \S/m);
  assert.match(text, /0\.6\.0/);
  assert.match(text, /In progress/);
  assert.equal(/EE is done|0\.6\.0 shipped/i.test(text), false);
});
