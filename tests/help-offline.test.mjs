// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {helpTopic, searchDocs} from '../packages/cli/help-topics.mjs';
import docs from '../packages/cli/commands/docs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'packages/cli/index.mjs');
const STATUS = 'Status: machine draft. Native-speaker review has not been done.';
const LANGS = ['hi', 'es', 'de', 'ja', 'pt'];

class UsageError extends Error {
  constructor(message) { super(message); this.exitCode = 2; }
}

test('helpTopic(19-trust) returns the chapter or a 404 list', () => {
  const body = helpTopic('19-trust');
  const trust = path.join(ROOT, 'documents', 'md', '19-trust.md');
  if (existsSync(trust)) {
    assert.match(body, /^# /);
    assert.match(body, /trust/i);
  } else {
    assert.match(body, /^404 /);
    assert.match(body, /19-trust/);
    assert.match(body, /01-executive-summary/);
  }
});

test('searchDocs finds doctor in README or the executive summary', () => {
  const titles = searchDocs('doctor', ROOT);
  assert.ok(Array.isArray(titles));
  assert.ok(titles.length > 0);
  const readme = readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const summary = readFileSync(path.join(ROOT, 'documents', 'md', '01-executive-summary.md'), 'utf8');
  assert.ok(/doctor/i.test(readme) || /doctor/i.test(summary));
  assert.ok(titles.includes('README') || titles.includes('Executive Summary'));
});

test('searchDocs finds a known heading', () => {
  const titles = searchDocs('The problem', ROOT);
  assert.ok(titles.includes('The problem'));
  assert.ok(searchDocs('Executive Summary', ROOT).includes('Executive Summary'));
});

test('docs search function stays on disk when fetch is blocked', () => {
  const prev = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('network used'); };
  try {
    const titles = searchDocs('doctor', ROOT);
    assert.ok(titles.includes('README') || titles.includes('Executive Summary'));
  } finally {
    globalThis.fetch = prev;
  }
});

test('docs command --search prints a known heading offline', async () => {
  const lines = [];
  const orig = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    const ret = await docs.run({search: 'The problem'}, {root: ROOT, UsageError});
    assert.equal(ret, undefined);
  } finally {
    console.log = orig;
  }
  assert.match(lines.join('\n'), /The problem/);
});

test('helpTopic plain strips markdown and leaves an already-plain file unchanged', () => {
  const raw = helpTopic('01-executive-summary', ROOT);
  const plain = helpTopic('01-executive-summary', ROOT, {plain: true});
  assert.match(raw, /^# Executive Summary/);
  assert.doesNotMatch(plain, /^# /m);
  assert.equal(plain.includes('**'), false);
  assert.match(plain, /Executive Summary/);
  assert.match(plain, /LocalSutra AI/);

  const dir = mkdtempSync(path.join(tmpdir(), 'localsutra-help-'));
  try {
    const md = path.join(dir, 'documents', 'md');
    mkdirSync(md, {recursive: true});
    const body = 'Already plain.\nSecond line.\n';
    writeFileSync(path.join(md, 'plain-note.md'), body);
    assert.equal(helpTopic('plain-note', dir, {plain: true}), body);
    assert.equal(helpTopic('plain-note', {root: dir, plain: true}), body);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('quickstarts carry the machine-draft status line', () => {
  for (const lang of LANGS) {
    const file = path.join(ROOT, 'docs', 'i18n', lang, 'quickstart.md');
    const text = readFileSync(file, 'utf8');
    const lines = text.replace(/\n$/, '').split(/\r?\n/);
    assert.equal(lines[0], STATUS, lang);
    assert.ok(lines.length >= 36 && lines.length <= 48, `${lang} has ${lines.length} lines`);
    assert.doesNotMatch(text, /native-speaker review is complete/i);
    assert.doesNotMatch(text, /live reviewed/i);
  }
});

test('access chapter records axe was not run and plain-text lead wiring', () => {
  const chapter = readFileSync(path.join(ROOT, 'documents', 'md', '32-access.md'), 'utf8');
  assert.match(chapter, /^# Access/);
  assert.match(chapter, /axe was not run/i);
  assert.match(chapter, /zero npm dependencies/i);
  assert.match(chapter, /NO_COLOR/);
  assert.match(chapter, /--plain/);
  assert.doesNotMatch(chapter, /axe-core was run/i);
});

test('man page names doctor, fit, probe, and the trust chapter', () => {
  const page = readFileSync(path.join(ROOT, 'man', 'localsutra.1'), 'utf8');
  for (const section of ['NAME', 'SYNOPSIS', 'DESCRIPTION', 'FILES', 'SEE ALSO']) {
    assert.match(page, new RegExp(`\\.SH "?${section}`));
  }
  assert.match(page, /\.B doctor|\.B\s+doctor|\\fBdoctor|^\.B doctor/m);
  assert.match(page, /doctor/);
  assert.match(page, /fit/);
  assert.match(page, /probe/);
  assert.match(page, /19-trust/);
  assert.match(page, /NO_COLOR/);
});

test('localsutra docs --search doctor works through the CLI', () => {
  const ran = spawnSync(process.execPath, [CLI, 'docs', '--search', 'doctor'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {...process.env, NO_COLOR: '1'},
    timeout: 60_000
  });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stdout, /README|User Guide|Executive Summary/);
});
