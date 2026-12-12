// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  scanSecrets,
  publishCheck,
  shareSafeReportCheck,
  redact,
  secretsInLine,
  maskEnvValue,
  responseGuide,
  SECRETS_SCHEMA,
  PUBLISH_SCHEMA,
  SECRET_RULE_COUNT,
  containsRawSecret
} from '../packages/core/secrets.mjs';
import {verifySeal, redact as utilRedact} from '../packages/core/util.mjs';
import secretsSchema from '../packages/reporting/schemas/secrets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'fixtures', 'intel', 'secrets');

function collectSamples(dir) {
  const samples = [];
  const walk = d => {
    for (const name of fs.readdirSync(d)) {
      const p = path.join(d, name);
      const st = fs.statSync(p);
      if (st.isDirectory()) walk(p);
      else if (name === '.env.example' || name === 'README.md' || name === 'notice.json') continue;
      else {
        const text = fs.readFileSync(p, 'utf8');
        for (const line of text.split(/\r?\n/)) {
          const m = /=([^#\s]+)/.exec(line);
          if (m) samples.push(m[1].replace(/^["']|["']$/g, ''));
          const url = /(https?:\/\/\S+)/.exec(line);
          if (url) samples.push(url[1]);
          const bearer = /Bearer\s+(\S+)/.exec(line);
          if (bearer) samples.push(bearer[1]);
        }
      }
    }
  };
  walk(dir);
  return [...new Set(samples)].filter(s => s.length > 8 && !/your-key|password@localhost|xxxxxxxx/.test(s));
}

test('pattern catalog has at least 20 rules', () => {
  assert.ok(SECRET_RULE_COUNT >= 20);
});

test('secretsInLine and maskEnvValue branches', () => {
  const a = 'sk-' + 'ab'.repeat(10);
  const b = 'hf_' + 'c1'.repeat(12);
  const line = `keys ${a} and ${b} end`;
  const hits = secretsInLine(line, false);
  assert.ok(hits.length >= 2);
  assert.equal(maskEnvValue(''), '[empty]');
  assert.equal(maskEnvValue('tiny'), '[set]');
  assert.ok(responseGuide('not_a_real_kind').provider);
  assert.equal(secretsInLine('API_KEY=changeme', false).length, 0);
});

test('redact stays compatible with util.redact and scan expectations', () => {
  const sample = 'ghp_abcdefghijklmnopqrstu PASSWORD=hunter2';
  assert.equal(redact(sample), utilRedact(sample));
  assert.ok(!redact('API_KEY=supersecretvalue').includes('supersecretvalue'));
});

test('fixture corpus: planted formats found; .env.example placeholders ignored', async () => {
  const samples = collectSamples(FIX);
  assert.ok(samples.length >= 20, `expected >=20 samples, got ${samples.length}`);
  const r = await scanSecrets(FIX, {env: {}, opts: {scanEnv: false}});
  assert.equal(r.schema, SECRETS_SCHEMA);
  assert.ok(verifySeal(r));
  assert.ok(r.summary.findings >= 20);
  const kinds = new Set(r.findings.map(f => f.kind));
  assert.ok(kinds.size >= 20, `distinct kinds ${kinds.size}`);
  assert.ok(!r.findings.some(f => f.file === '.env.example'));
  const json = JSON.stringify(r) + JSON.stringify(secretsSchema.blocks(r));
  for (const s of samples) {
    assert.ok(!json.includes(s), `leaked sample ${s.slice(0, 12)}`);
  }
  assert.ok(r.findings.every(f => !f.excerpt || !samples.some(s => f.excerpt.includes(s))));
});

test('process env: names reported with masked values only', async () => {
  const tok = 'hf_' + 'Ab1'.repeat(10);
  const r = await scanSecrets(FIX, {
    env: {HF_TOKEN: tok, PATH: '/usr/bin'},
    opts: {files: ['notice.json'], scanEnv: true}
  });
  assert.ok(r.environment.some(e => e.name === 'HF_TOKEN'));
  assert.ok(!JSON.stringify(r).includes(tok));
  assert.ok(r.environment.find(e => e.name === 'HF_TOKEN').masked.includes('…'));
  assert.ok(!r.environment.some(e => e.name === 'PATH'));
});

test('git history scan is opt-in and injectable', async () => {
  const planted = 'sk-ant-localsutrafakehist000000001';
  const patch = `+++ b/formats/hist.txt\n@@ -0,0 +1 @@\n+${planted}\n`;
  const r = await scanSecrets('/virtual', {
    env: {},
    fs: {readFile: async () => '{}'},
    git: {exec: () => patch},
    opts: {files: ['notice.json'], gitHistory: true}
  });
  assert.ok(r.findings.some(f => f.source === 'git-history' && f.kind === 'anthropic'));
  assert.ok(!JSON.stringify(r).includes(planted));
  const off = await scanSecrets(FIX, {env: {}, opts: {scanEnv: false}});
  assert.ok(off.limitations.some(l => /Git history was not scanned/.test(l)));
});

test('publishCheck seals publish schema and flags .env filename', async () => {
  const r = await publishCheck(FIX, {env: {}, opts: {scanEnv: false}});
  assert.equal(r.schema, PUBLISH_SCHEMA);
  assert.ok(verifySeal(r));
  assert.ok(r.findings.some(f => f.kind === 'publish-blocked-filename' && /\.env$/.test(f.file)));
});

test('shareSafeReportCheck flags secrets and home paths', () => {
  const bad = sealLike({
    schema: 'localsutra.test.v1',
    note: 'C:\\Users\\alice\\project\\secret.txt',
    nested: {key: 'sk-localsutrafakeshare0000001'}
  });
  const check = shareSafeReportCheck(bad);
  assert.equal(check.safe, false);
  assert.ok(check.issues.length >= 2);
  assert.ok(!JSON.stringify(check).includes('sk-localsutrafakeshare0000001'));
});

function sealLike(x) {
  return {...x, evidence: {algorithm: 'sha256', canonicalVersion: 1, sha256: '0'.repeat(64)}};
}

test('containsRawSecret helper', () => {
  const s = 'x=' + 'sk-' + 'ab'.repeat(10);
  assert.ok(containsRawSecret(s, [s]));
  assert.ok(!containsRawSecret('no keys here', [s]));
});

test('well-known token paths, shell history, and loose file modes', async () => {
  const hf = 'hf_' + 'x1'.repeat(12);
  const r = await scanSecrets('/virtual', {
    env: {},
    fs: {
      readFile: async () => '{}',
      readAbsolute: async p => (p.includes('hf') ? hf : `export API=${'sk-' + 'cd'.repeat(10)}`),
      statAbsolute: async () => ({isFile: () => true, mode: 0o100644})
    },
    opts: {
      files: ['a.txt'],
      hfTokenPath: '/home/user/.cache/huggingface/token',
      ollamaKeyPath: '/home/user/.ollama/id_ed25519',
      shellHistory: true,
      shellHistoryPath: '/home/user/.bash_history'
    }
  });
  assert.ok(r.findings.some(f => f.id === 'LS-INT-FILE-001'));
  assert.ok(r.findings.some(f => f.source === 'shell-history'));
  assert.ok(!JSON.stringify(r).includes(hf));
});

test('git history failures and missing git injector', async () => {
  const noExec = await scanSecrets(FIX, {env: {}, git: {}, opts: {files: ['notice.json'], gitHistory: true, scanEnv: false}});
  assert.ok(noExec.limitations.some(l => /no git\.exec injector/.test(l)));
  const fail = await scanSecrets('/v', {
    env: {},
    fs: {readFile: async () => '{}'},
    git: {exec: () => { const e = new Error('nope'); e.code = 'ENOENT'; throw e; }},
    opts: {files: ['x'], gitHistory: true, scanEnv: false}
  });
  assert.ok(fail.limitations.some(l => /git not available|git log failed/.test(l)));
  const fail2 = await scanSecrets('/v', {
    env: {},
    fs: {readFile: async () => '{}'},
    git: {exec: () => { throw new Error('git log failed'); }},
    opts: {files: ['x'], gitHistory: true, scanEnv: false}
  });
  assert.ok(fail2.limitations.some(l => /git log failed/.test(l)));
});

test('publishCheck warns on sensitive credential filenames', async () => {
  const virtual = await publishCheck('/v', {
    env: {},
    opts: {files: ['subdir/credentials.json', 'ok.txt'], scanEnv: false},
    fs: {readFile: async () => 'hello'}
  });
  assert.ok(virtual.findings.some(f => f.kind === 'publish-sensitive-filename'));
});

test('shareSafeReportCheck clean report', () => {
  const good = {schema: 'localsutra.hardware.v1', note: 'loopback only', count: 3};
  const check = shareSafeReportCheck(good);
  assert.equal(check.safe, true);
  assert.equal(check.issueCount, 0);
});

test('shell history read without readAbsolute helper', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-sh-'));
  const hist = path.join(dir, 'hist.txt');
  const planted = 'sk-' + 'ef'.repeat(12);
  fs.writeFileSync(hist, `line\n${planted}\n`);
  try {
    const r = await scanSecrets(dir, {env: {}, opts: {shellHistory: true, shellHistoryPath: hist, scanEnv: false}});
    assert.ok(r.findings.some(f => f.source === 'shell-history'));
    assert.ok(!JSON.stringify(r).includes(planted));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('scanSecrets validation and injected walk errors', async () => {
  await assert.rejects(() => scanSecrets('', {}), /root must/);
  await assert.rejects(() => scanSecrets('/v', {fs: {readFile: async () => ''}, opts: {}}), /files is required/);
  const bad = await scanSecrets('/v', {env: {}, opts: {files: ['../escape', 'ok.txt'], maxFiles: 1}, fs: {readFile: async rel => (rel === 'ok.txt' ? 'x' : null)}});
  assert.ok(bad.counters.unsafePath >= 1);
});

test('extra paths via filesystem read and secure modes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-hf-'));
  const tokPath = path.join(dir, 'token');
  const tok = 'hf_' + 'd1'.repeat(12);
  fs.writeFileSync(tokPath, tok);
  try {
    try { fs.chmodSync(tokPath, 0o600); } catch { /* Windows may ignore */ }
    const r = await scanSecrets(dir, {env: {}, opts: {hfTokenPath: tokPath, scanEnv: false}});
    assert.ok(r.findings.some(f => f.kind === 'huggingface'));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  const r2 = await scanSecrets('/v', {
    env: {},
    fs: {
      readFile: async () => '{}',
      readAbsolute: async () => 'hf_' + 'e1'.repeat(12),
      statAbsolute: async () => { throw new Error('missing'); }
    },
    opts: {files: ['a'], hfTokenPath: '/x/token', scanEnv: false}
  });
  assert.ok(r2.findings.some(f => f.kind === 'huggingface'));
});

test('shareSafe hostname issue and scanEnv disabled', async () => {
  const host = shareSafeReportCheck({msg: 'db.corp.internal reached'});
  assert.ok(host.issues.some(i => i.kind === 'hostname'));
  const off = await scanSecrets(FIX, {env: {SECRET_TOKEN: 'x'}, opts: {scanEnv: false, files: ['notice.json']}});
  assert.equal(off.environment.length, 0);
});

test('maxFiles counter and binary skip', async () => {
  const r = await scanSecrets(FIX, {env: {}, opts: {maxFiles: 2, scanEnv: false}});
  assert.ok(r.counters.limit > 0 || r.limitations.some(l => /maxFiles/.test(l)));
});

test('database-url, aws-secret env, git bad paths, read skips', async () => {
  const db = 'postgres://u:localsutrafakepass123@127.0.0.1/db';
  assert.ok(secretsInLine(db, false).some(h => h.name === 'database-url'));
  assert.ok(secretsInLine('aws_secret_access_key=localsutrafakeawssecret99', false).some(h => h.name === 'aws-secret'));
  const patch = `+++ b/formats/ok.txt\n@@ +1 @@\n+${'sk-' + 'jk'.repeat(10)}\n`;
  const g = await scanSecrets('/v', {env: {}, fs: {readFile: async () => '{}'}, git: {exec: () => patch}, opts: {files: ['a'], gitHistory: true, scanEnv: false}});
  assert.ok(g.findings.some(f => f.source === 'git-history'));
  const r = await scanSecrets('/v', {env: {}, fs: {readFile: async () => null}, opts: {files: ['a.txt', 'package-lock.json'], scanEnv: false}});
  assert.ok(r.counters.unreadable >= 1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ls-envskip-'));
  try {
    fs.writeFileSync(path.join(dir, '.gitignore'), '.env\n');
    fs.writeFileSync(path.join(dir, '.env'), `X=${'sk-' + 'lm'.repeat(10)}\n`);
    const envSkip = await scanSecrets(dir, {env: {}, opts: {scanEnv: false}});
    assert.ok(!envSkip.findings.some(f => f.file === '.env' && f.kind === 'openai'));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('pem detection, publish deny list, and stat miss', async () => {
  const pem = `-----BEGIN PRIVATE KEY-----\n${'A'.repeat(48)}\n-----END PRIVATE KEY-----`;
  assert.ok(secretsInLine(pem, false).some(h => h.name === 'pem'));
  assert.equal(secretsInLine('[REDACTED:openai]', false).length, 0);
  const pub = await publishCheck('/v', {env: {}, opts: {files: ['id_rsa', 'secrets.pem'], scanEnv: false}, fs: {readFile: async () => ''}});
  assert.ok(pub.findings.filter(f => f.kind === 'publish-blocked-filename').length >= 2);
  const miss = await scanSecrets('/v', {
    env: {},
    fs: {readFile: async () => '{}', readAbsolute: async () => 'hf_' + 'f1'.repeat(12), statAbsolute: async () => ({isFile: () => false})},
    opts: {files: ['a'], hfTokenPath: '/nope', scanEnv: false}
  });
  assert.ok(miss.findings.length >= 1);
});

test('shareSafe depth and assignment code-file branch', () => {
  let deep = {leaf: 'loopback ok'};
  for (let i = 0; i < 30; i++) deep = {nested: deep};
  assert.ok(shareSafeReportCheck(deep, {maxDepth: 4}));
  const tok = 'sk-' + 'mn'.repeat(10);
  assert.ok(secretsInLine(`const k = "${tok}";`, true).length >= 1);
  try {
    shareSafeReportCheck(null);
    assert.fail('expected throw');
  } catch (e) {
    assert.match(e.message, /must be an object/);
  }
});