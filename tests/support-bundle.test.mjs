// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {UsageError, UnsafeError, parse} from '../packages/cli/index.mjs';
import issue from '../packages/cli/commands/issue.mjs';
import supportBundle from '../packages/cli/commands/support-bundle.mjs';
import {VERSION} from '../packages/core/version.mjs';
import {buildIssueMarkdown, describeErrorCode, githubIssueUrl, hostIdentity, redactSupportText} from '../packages/trust/support.mjs';
import {crc32, unzipStore, zipStore} from '../packages/trust/zip-store.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOC = fs.readFileSync(path.join(ROOT, 'documents', 'md', '18-error-codes.md'), 'utf8');
const IDENTITY = {username: 'PatFixture', hostname: 'box-fixture', homedir: 'C:\\Users\\Someone'};
const FIXTURE = 'PatFixture on box-fixture opened C:\\Users\\Someone\\notes from 192.168.1.20 key AKIAIOSFODNN7EXAMPLE sk-abcdef1234567890';

function helpers(extra = {}) {
  return {UsageError, UnsafeError, root: ROOT, required(o, k) { if (!o[k]) throw new UsageError(`Missing --${k}`); return o[k]; }, ...extra};
}

async function capture(fn) {
  const logs = [];
  const orig = console.log;
  console.log = (...args) => logs.push(args.join(' '));
  try { await fn(); }
  finally { console.log = orig; }
  return logs.join('\n');
}

test('crc32 matches the ISO check value', () => {
  assert.equal(crc32('123456789'), 0xcbf43926);
});

test('zip store rejects empty, duplicate, and damaged archives', () => {
  assert.throws(() => zipStore([]), /refused/);
  assert.throws(() => zipStore([{name: 'a.txt', data: 'x'}, {name: 'a.txt', data: 'y'}]), /refused/);
  assert.throws(() => zipStore([{name: 'a:b.txt', data: 'x'}]), /refused/);
  assert.throws(() => zipStore([{name: 'a\\b.txt', data: 'x'}]), /traversal/);
  assert.throws(() => unzipStore('this is not a zip archive'), /truncated|missing/);
  const raw = zipStore([{name: 'a.txt', data: 'hi'}]);
  assert.equal(unzipStore(Uint8Array.from(raw))[0].data.toString('utf8'), 'hi');
  const comment = Buffer.from(raw);
  comment.writeUInt16LE(1, comment.length - 2);
  assert.throws(() => unzipStore(comment), /comment/);
  const disk = Buffer.from(raw);
  disk.writeUInt16LE(1, disk.length - 18);
  assert.throws(() => unzipStore(disk), /disk/);
  assert.throws(() => unzipStore(Buffer.alloc(8)), /truncated|missing/);
  const flags = Buffer.from(raw);
  const centralAt = flags.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  flags.writeUInt16LE(1, centralAt + 8);
  assert.throws(() => unzipStore(flags), /flags/);
  const local = Buffer.from(raw);
  local.writeUInt32LE(0, 0);
  assert.throws(() => unzipStore(local), /local header/);
  const renamed = Buffer.from(raw);
  const nameAt = renamed.indexOf(Buffer.from('a.txt'), centralAt);
  renamed.write('b.txt', nameAt);
  assert.throws(() => unzipStore(renamed), /name mismatch/);
  const count = Buffer.from(raw);
  count.writeUInt16LE(2, count.length - 12);
  assert.throws(() => unzipStore(count), /directory/);
});

test('issue markdown drops the fixture user, home path, and ipv4', () => {
  const {markdown, removed} = buildIssueMarkdown({
    version: '9.9.9-test',
    platform: 'win32',
    node: 'v22.0.0',
    command: 'diagnose',
    code: 'unreachable',
    error: FIXTURE,
    identity: IDENTITY,
    docText: DOC
  });
  assert.match(markdown, /\| Version \| 9\.9\.9-test \|/);
  assert.match(markdown, /\| Platform \| win32 \|/);
  assert.match(markdown, /\| Node \| v22\.0\.0 \|/);
  assert.match(markdown, /\| Command \| diagnose \|/);
  assert.match(markdown, /\| Error code \| unreachable \|/);
  assert.match(markdown, /documents\/md\/18-error-codes\.md#code-catalogue/);
  for (const secret of ['PatFixture', 'box-fixture', 'C:\\Users\\Someone', 'Someone', '192.168.1.20', 'AKIAIOSFODNN7EXAMPLE', 'sk-abcdef1234567890']) {
    assert.equal(markdown.includes(secret), false, secret);
  }
  assert.ok(removed.some(row => row.field === 'username' && row.count >= 1));
  assert.ok(removed.some(row => row.field === 'home-path' && row.count >= 1));
  assert.ok(removed.some(row => row.field === 'ipv4' && row.count >= 1));
});

test('builtin map covers exit 2, 3, and 4 when the chapter is missing', () => {
  for (const [code, label] of [['2', 'usage'], ['exit 3', 'unsafe'], ['4', 'seal']]) {
    const described = describeErrorCode(code, null);
    assert.equal(described.label, label);
    assert.equal(described.anchor, null);
    const {markdown} = buildIssueMarkdown({version: '0', platform: 'test', node: 'v0', code, error: '', identity: {}, docText: null});
    assert.match(markdown, new RegExp(`Meaning: ${label}`));
    assert.equal(markdown.includes('18-error-codes.md#'), false);
  }
  assert.equal(describeErrorCode('4', DOC).anchor, 'exit-codes-process');
  assert.equal(describeErrorCode('timeout', DOC).anchor, 'code-catalogue');
});

test('github flag prints a title-only URL and keeps the body local', async () => {
  const out = await capture(() => issue.run({
    command: 'diagnose',
    code: 'unreachable',
    error: FIXTURE,
    github: true
  }, helpers({identity: IDENTITY})));
  assert.equal(out.includes('PatFixture'), false);
  assert.equal(out.includes('Someone'), false);
  assert.equal(out.includes('192.168.1.20'), false);
  assert.match(out, /Paste the note above into the issue body yourself/);
  const url = out.split('\n').find(line => line.startsWith('https://'));
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, 'https://github.com/shahvatsalofficial/localsutra-ai/issues/new');
  assert.deepEqual([...parsed.searchParams.keys()], ['title']);
  assert.equal(url.includes('body='), false);
  assert.equal(parsed.searchParams.get('title').includes('PatFixture'), false);
  assert.equal(parsed.searchParams.get('title').includes('/'), false);
  assert.equal(parsed.searchParams.get('title').includes('\\'), false);
  assert.match(parsed.searchParams.get('title'), /^LocalSutra diagnose unreachable$/);
  const poisoned = githubIssueUrl({command: 'C:\\Users\\PatFixture\\tool', code: '192.168.1.20', identity: IDENTITY});
  assert.equal(poisoned.includes('PatFixture'), false);
  assert.equal(poisoned.includes('192.168'), false);
  assert.equal(poisoned.includes('Users'), false);
  assert.equal(new URL(poisoned).searchParams.get('body'), null);
});

test('support bundle zip round-trips and the manifest lists removals', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-support-'));
  const out = path.join(dir, 'note.zip');
  const include = path.join(dir, 'extra.txt');
  try {
    await writeFile(include, 'see PatFixture at 2001:db8::1\n');
    const logs = await capture(() => supportBundle.run({
      out,
      command: 'diagnose',
      code: '2',
      error: FIXTURE,
      include: 'extra.txt'
    }, helpers({identity: IDENTITY, cwd: dir})));
    assert.match(logs, /Nothing was sent/);
    assert.equal(logs.includes(dir), false);
    const buf = await readFile(out);
    assert.equal(buf.readUInt16LE(8), 0);
    assert.equal(buf.includes(Buffer.from('PatFixture')), false);
    assert.equal(buf.includes(Buffer.from('Someone')), false);
    assert.equal(buf.includes(Buffer.from('192.168.1.20')), false);
    assert.equal(buf.includes(Buffer.from('2001:db8::1')), false);
    const files = unzipStore(buf);
    assert.deepEqual(files.map(file => file.name), ['issue.md', 'extra.txt', 'manifest.json']);
    const issueMd = files[0].data.toString('utf8');
    assert.match(issueMd, new RegExp(VERSION.replace(/[.]/g, '\\.')));
    assert.match(issueMd, new RegExp(process.platform));
    assert.match(issueMd, new RegExp(process.version.replace(/[.]/g, '\\.')));
    assert.equal(issueMd.includes('PatFixture'), false);
    const manifest = JSON.parse(files[2].data.toString('utf8'));
    assert.deepEqual(manifest.files, ['issue.md', 'extra.txt', 'manifest.json']);
    for (const field of ['username', 'home-path', 'ipv4', 'ipv6']) {
      assert.ok(manifest.removed.some(row => row.field === field && row.count >= 1), field);
    }
    const again = zipStore(files.map(file => ({name: file.name, data: file.data})));
    const round = unzipStore(again);
    assert.equal(round[0].data.toString('utf8'), files[0].data.toString('utf8'));
    assert.equal(round[2].data.toString('utf8'), files[2].data.toString('utf8'));
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('path traversal is refused for zip names, includes, and output', async () => {
  assert.throws(() => zipStore([{name: '../evil.txt', data: 'no'}]), /traversal/i);
  const packed = zipStore([{name: 'note.txt', data: 'hello'}]);
  const bad = Buffer.from(packed);
  const from = Buffer.from('note.txt');
  const to = Buffer.from('../a.txt');
  let at = 0;
  while ((at = bad.indexOf(from, at)) !== -1) { to.copy(bad, at); at += from.length; }
  assert.throws(() => unzipStore(bad), /traversal/i);
  const deflated = Buffer.from(packed);
  deflated.writeUInt16LE(8, 8);
  const central = deflated.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  deflated.writeUInt16LE(8, central + 10);
  assert.throws(() => unzipStore(deflated), /compression/i);
  const flipped = Buffer.from(packed);
  flipped[30 + 'note.txt'.length] ^= 0xff;
  assert.throws(() => unzipStore(flipped), /checksum/i);
  const opened = unzipStore(packed);
  assert.equal(opened[0].data.toString('utf8'), 'hello');
  await assert.rejects(() => supportBundle.run({out: path.join('..', 'note.zip'), error: 'x'}, helpers()), /traversal/i);
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-support-no-'));
  try {
    await assert.rejects(() => supportBundle.run({out: path.join(dir, 'a.zip'), include: path.join('..', 'secret.txt')}, helpers({cwd: dir})), /traversal/i);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('issue and support-bundle register as local commands', () => {
  const issueOpts = parse(['--command', 'diagnose', '--code', 'unreachable', '--error', 'loopback', '--github'], 'issue');
  assert.equal(issueOpts.github, true);
  assert.equal(issueOpts.error, 'loopback');
  const bundleOpts = parse(['--out', 'note.zip', '--include', 'note.txt'], 'support-bundle');
  assert.equal(bundleOpts.out, 'note.zip');
  assert.equal(bundleOpts.include, 'note.txt');
  const files = [
    'packages/trust/support.mjs',
    'packages/trust/zip-store.mjs',
    'packages/cli/commands/issue.mjs',
    'packages/cli/commands/support-bundle.mjs'
  ];
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(text, /SPDX-License-Identifier: Apache-2\.0/);
    assert.equal(text.includes('child_process'), false, file);
    assert.equal(text.includes('node:http'), false, file);
    assert.equal(text.includes('node:https'), false, file);
    assert.equal(/\bfetch\s*\(/.test(text), false, file);
    assert.equal(/\bspawn\s*\(/.test(text), false, file);
    assert.equal(/\bexecFile\s*\(/.test(text), false, file);
  }
});

test('missing error-code chapter, overwrite, and bad include stay local', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ls-support-edge-'));
  const marker = path.join(dir, 'not-a-directory');
  const out = path.join(dir, 'note.zip');
  try {
    await writeFile(marker, 'x');
    const fromMissing = await capture(() => issue.run({error: 'x', code: '3'}, helpers({root: marker, identity: IDENTITY})));
    assert.match(fromMissing, /Meaning: unsafe/);
    assert.equal(fromMissing.includes('18-error-codes.md#'), false);
    await assert.rejects(() => issue.run({error: 'x'}, helpers({root: 'bad\0root', identity: IDENTITY})), /error codes/);
    const note = await capture(() => issue.run({code: '2'}, helpers({root: dir, identity: IDENTITY})));
    assert.match(note, /Meaning: usage/);
    assert.equal(note.includes('18-error-codes.md#'), false);
    await assert.rejects(() => issue.run({error: 'z'.repeat(16001)}, helpers({identity: IDENTITY})), /too long/);
    await assert.rejects(() => supportBundle.run({out: path.join(dir, 'bad-root.zip'), error: 'a'}, helpers({root: 'bad\0root', cwd: dir})), /error codes/);
    const blocker = path.join(dir, 'blocker');
    await writeFile(blocker, 'x');
    await assert.rejects(() => supportBundle.run({out: path.join(blocker, 'note.zip'), error: 'a'}, helpers({root: dir, cwd: dir})), /Could not write|Output file exists/);
    await assert.rejects(() => issue.run({command: 'c'.repeat(201)}, helpers({root: dir})), /command/);
    await assert.rejects(() => issue.run({code: 'c'.repeat(81)}, helpers({root: dir})), /code/);
    await capture(() => supportBundle.run({out, error: 'first', code: 'no-such-code'}, helpers({root: dir, identity: IDENTITY, cwd: dir})));
    await assert.rejects(() => supportBundle.run({out, error: 'second'}, helpers({identity: IDENTITY, cwd: dir})), /--force/);
    await capture(() => supportBundle.run({out, error: 'second', force: true}, helpers({identity: IDENTITY, cwd: dir})));
    await assert.rejects(() => supportBundle.run({out: path.join(dir, 'other.zip'), include: 'missing.txt'}, helpers({identity: IDENTITY, cwd: dir})), /Include file refused/);
    await writeFile(path.join(dir, 'issue.md'), 'nope');
    await assert.rejects(() => supportBundle.run({out: path.join(dir, 'named.zip'), include: 'issue.md'}, helpers({root: dir, identity: IDENTITY, cwd: dir})), /refused/);
    await assert.rejects(() => supportBundle.run({out: path.join(dir, 'long.zip'), error: 'z'.repeat(16001)}, helpers({cwd: dir})), /too long/);
    await capture(() => issue.run({}, helpers({root: dir})));
    assert.match(githubIssueUrl({}), /^https:\/\/github\.com\/shahvatsalofficial\/localsutra-ai\/issues\/new\?title=LocalSutra%20support$/);
    const id = hostIdentity();
    assert.equal(typeof id.username, 'string');
    assert.equal(typeof id.homedir, 'string');
    assert.equal(describeErrorCode('no-such-code', null).source, 'none');
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('redaction covers both home styles, a token, and a fenced detail', () => {
  const pem = '-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----';
  const {text, removed} = redactSupportText(`C:\\Users\\Someone and /home/other ${pem} github_pat_${'a'.repeat(20)}`, IDENTITY);
  assert.equal(text.includes('Someone'), false);
  assert.equal(text.includes('/home/other'), false);
  assert.equal(text.includes('BEGIN PRIVATE KEY'), false);
  assert.equal(text.includes('github_pat_'), false);
  assert.ok(removed.filter(row => row.field === 'home-path').length === 1);
  const fenced = buildIssueMarkdown({version: '', platform: '', node: '', command: '', code: '', error: '```\nsecret\n```', identity: {}, docText: null});
  assert.match(fenced.markdown, /~~~~text/);
  assert.match(fenced.markdown, /\| Command \| \(not given\) \|/);
});

test('clock-like text is kept and a hex private key is removed', () => {
  const {markdown, removed} = buildIssueMarkdown({
    version: '1',
    platform: 'linux',
    node: 'v22.0.0',
    command: 'probe',
    code: 'exit 4',
    error: 'at 12:30:00 key ' + 'ab'.repeat(32) + ' and ::1',
    identity: {username: 'PatFixture', hostname: 'box', homedir: '/home/PatFixture'},
    docText: null
  });
  assert.match(markdown, /12:30:00/);
  assert.equal(markdown.includes('ab'.repeat(32)), false);
  assert.equal(markdown.includes('::1'), false);
  assert.equal(markdown.includes('/home/PatFixture'), false);
  assert.ok(removed.some(row => row.field === 'hex-private-key'));
  assert.match(markdown, /Meaning: seal/);
});
