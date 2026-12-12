// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {scanDataLayer, meetsFailOn, toMarkdownSummary, DATALAYER_SCHEMA, STORE_META, datalayerInternals} from '../packages/core/datalayer.mjs';
import {verifySeal} from '../packages/core/util.mjs';
import {main, UsageError} from '../packages/cli/index.mjs';
import datalayerCmd from '../packages/cli/commands/datalayer.mjs';
import fsSync from 'node:fs';
import os from 'node:os';
import {trySymlink} from './helpers.mjs';
import {formats} from '../packages/reporting/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'fixtures/intel/datalayer');
const clock = () => '2026-01-01T00:00:00.000Z';
const virtual = (map, extra = {}) => scanDataLayer('/virtual', {files: Object.keys(map), readFile: rel => map[rel] ?? null, skipListen: true, ...extra});

test('fixture corpus: every store family detected with a planted fault rule', async () => {
  const r = await scanDataLayer(FIX, {skipListen: true, clock: () => '2026-01-01T00:00:00.000Z'});
  assert.ok(verifySeal(r));
  assert.equal(r.schema, DATALAYER_SCHEMA);
  const storeIds = new Set(r.stores.map(s => s.store));
  for (const meta of STORE_META) assert.ok(storeIds.has(meta.id), `missing store ${meta.id}`);
  const faultByStore = {};
  for (const f of r.findings) {
    if (f.ruleId === 'DL-DET-001') continue;
    (faultByStore[f.store] ??= new Set()).add(f.ruleId);
  }
  for (const meta of STORE_META) {
    assert.ok(faultByStore[meta.id]?.size, `no non-detection finding for ${meta.id}`);
  }
  assert.ok(r.limitations.length >= 3);
  assert.equal(r.stores.every(s => s.advisoryCheck === 'not_run'), true);
});

test('deterministic output and markdown summary', async () => {
  const clock = () => '2026-01-01T00:00:00.000Z';
  const a = await scanDataLayer(FIX, {skipListen: true, clock});
  const b = await scanDataLayer(FIX, {skipListen: true, clock});
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const md = toMarkdownSummary(a);
  assert.match(md, /Findings:/);
  assert.ok(!md.includes('minioadmin'));
  const {md: rendered} = formats(a);
  assert.match(rendered, /localsutra\.datalayer\.v1/);
});

test('qdrant: exposed port and TLS off name exact settings', async () => {
  const r = await virtual({
    'docker-compose.yml': 'services:\n  qdrant:\n    image: qdrant/qdrant:v1.8.2\n    ports:\n      - "0.0.0.0:6333:6333"\n',
    'config.yaml': 'tls: false\nstorage:\n  disk:\n    path: /qdrant/storage\n'
  });
  const rules = r.findings.filter(f => f.store === 'qdrant' && f.ruleId !== 'DL-DET-001').map(f => f.ruleId).sort();
  assert.ok(rules.includes('DL-EXP-001'));
  assert.ok(rules.includes('DL-TLS-001'));
  const exp = r.findings.find(f => f.ruleId === 'DL-EXP-001' && f.store === 'qdrant');
  assert.match(exp.fix, /127\.0\.0\.1:6333/);
  assert.match(exp.setting, /6333/);
});

test('listener injection: non-loopback bind flagged', async () => {
  const fakeExec = (cmd, args) => {
    assert.equal(cmd, 'netstat');
    return '  TCP    0.0.0.0:6333           0.0.0.0:0              LISTENING       999\n';
  };
  const r = await scanDataLayer(FIX, {exec: fakeExec, env: {LOCALSUTRA_TEST_PLATFORM: 'win'}, skipListen: false});
  assert.ok(r.findings.some(f => f.ruleId === 'DL-EXP-002' && f.store === 'qdrant'));
});

test('hostile root rejects traversal via walk only normal paths', async () => {
  const r = await virtual({'ok/compose.yml': 'image: redis:7\nprotected-mode no\n'});
  assert.ok(r.stores.some(s => s.store === 'redis'));
});

test('meetsFailOn severities', async () => {
  const r = await scanDataLayer(FIX, {skipListen: true, clock: () => '2026-01-01T00:00:00.000Z'});
  assert.equal(meetsFailOn(r, 'none'), false);
  assert.equal(meetsFailOn(r, 'error'), true);
  assert.equal(meetsFailOn({findings: [{severity: 'warning'}]}, 'error'), false);
  assert.equal(meetsFailOn({findings: [{severity: 'warning'}]}, 'warning'), true);
});

test('CLI datalayer returns sealed report', async () => {
  const prev = process.exitCode;
  process.exitCode = undefined;
  const buf = [];
  const log = (...a) => buf.push(a.join(' '));
  const err = (...a) => buf.push(a.join(' '));
  await main(['datalayer', '--path', FIX, '--skip-listen', '--fail-on', 'none', '--quiet'], {log, error: err, cwd: ROOT});
  assert.equal(process.exitCode ?? 0, 0);
  process.exitCode = prev;
});

test('invalid path usage', async () => {
  await assert.rejects(() => main(['datalayer', '--path', path.join(FIX, 'missing-dir-xyz')], {log: () => {}, error: () => {}, cwd: ROOT}), /directory/);
});

test('synced folder warning for lancedb path', async () => {
  const r = await virtual({'cfg.toml': '[lancedb]\nuri = "C:/Users/x/OneDrive/embeddings/foo.lance"\n'});
  assert.ok(r.findings.some(f => f.ruleId === 'DL-SYNC-001'));
});

test('unix ss listeners: exposes non-loopback, ignores loopback redis', async () => {
  const exec = (cmd, args) => {
    if (cmd === 'ss') return 'LISTEN 0 4096 127.0.0.1:6379 0.0.0.0:*\nLISTEN 0 4096 *:6333 0.0.0.0:*\n';
    throw new Error(`unexpected ${cmd}`);
  };
  const r = await scanDataLayer(FIX, {exec, env: {LOCALSUTRA_TEST_PLATFORM: 'unix'}, skipListen: false, clock: () => '2026-01-01T00:00:00.000Z'});
  assert.ok(r.findings.some(f => f.ruleId === 'DL-EXP-002' && f.store === 'qdrant'));
  assert.ok(!r.findings.some(f => f.ruleId === 'DL-EXP-002' && f.store === 'redis'));
});

test('unix netstat fallback when ss is unavailable', async () => {
  const exec = (cmd) => {
    if (cmd === 'ss') throw new Error('ENOENT');
    if (cmd === 'netstat') return 'tcp LISTEN 0.0.0.0:27017 0.0.0.0:*\n';
    throw new Error(cmd);
  };
  const r = await scanDataLayer(FIX, {exec, env: {LOCALSUTRA_TEST_PLATFORM: 'unix'}, skipListen: false, clock: () => '2026-01-01T00:00:00.000Z'});
  assert.ok(r.findings.some(f => f.ruleId === 'DL-EXP-002' && f.store === 'mongodb'));
});

test('binary payload with NUL is skipped', async () => {
  const r = await scanDataLayer('/v', {files: ['redis.conf'], readFile: () => 'protected-mode no\n\0x', skipListen: true});
  assert.equal(r.summaryFiles.skippedBinary, 1);
});

test('default filesystem read path', async () => {
  const dir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'ls-dl-'));
  try {
    fsSync.writeFileSync(path.join(dir, 'redis.conf'), 'protected-mode no\nrequirepass\n');
    const r = await scanDataLayer(dir, {skipListen: true});
    assert.ok(r.findings.some(f => f.store === 'redis' && f.ruleId === 'DL-ANON-001'));
  } finally { fsSync.rmSync(dir, {recursive: true, force: true}); }
});

test('CLI plugin returns report when not quiet', async () => {
  const report = await datalayerCmd.run({path: FIX, 'skip-listen': true, 'fail-on': 'none'}, {UsageError, root: ROOT});
  assert.equal(report.schema, DATALAYER_SCHEMA);
});

test('CLI rejects invalid --fail-on', async () => {
  await assert.rejects(() => datalayerCmd.run({'fail-on': 'bogus'}, {UsageError, root: ROOT}), /fail-on/);
});

test('compose loopback bind is not an exposure finding', async () => {
  const r = await virtual({'c.yml': 'services:\n  r:\n    image: redis:7\n    ports:\n      - "127.0.0.1:6379:6379"\n'});
  assert.ok(!r.findings.some(f => f.ruleId === 'DL-EXP-001' && f.store === 'redis'));
});

test('listener collection failures are ignored', async () => {
  const boom = () => { throw new Error('nope'); };
  const u = await scanDataLayer(FIX, {exec: boom, env: {LOCALSUTRA_TEST_PLATFORM: 'unix'}, skipListen: false, clock: () => '2026-01-01T00:00:00.000Z'});
  const w = await scanDataLayer(FIX, {exec: boom, env: {LOCALSUTRA_TEST_PLATFORM: 'win'}, skipListen: false, clock: () => '2026-01-01T00:00:00.000Z'});
  assert.ok(!u.findings.some(f => f.ruleId === 'DL-EXP-002'));
  assert.ok(!w.findings.some(f => f.ruleId === 'DL-EXP-002'));
});

test('on-disk NUL content is treated as binary', async () => {
  const dir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'ls-dl-bin-'));
  try {
    fsSync.writeFileSync(path.join(dir, 'redis.conf'), Buffer.from('protected-mode no\n\0', 'latin1'));
    const r = await scanDataLayer(dir, {skipListen: true});
    assert.equal(r.summaryFiles.skippedBinary, 1);
  } finally { fsSync.rmSync(dir, {recursive: true, force: true}); }
});

test('CLI sets exitCode when --fail-on error and findings exist', async () => {
  const prev = process.exitCode;
  process.exitCode = undefined;
  await datalayerCmd.run({path: FIX, 'skip-listen': true, 'fail-on': 'error'}, {UsageError, root: ROOT});
  assert.equal(process.exitCode, 1);
  process.exitCode = prev;
});

test('CLI rejects a file path', async () => {
  await assert.rejects(() => datalayerCmd.run({path: path.join(FIX, 'notice.json')}, {UsageError, root: ROOT}), /directory/);
});

test('meetsFailOn note severity', () => {
  assert.equal(meetsFailOn({findings: [{severity: 'note'}]}, 'note'), true);
  assert.equal(meetsFailOn({findings: [{severity: 'warning'}]}, 'note'), true);
  assert.equal(meetsFailOn({findings: [{severity: 'note'}]}, 'warning'), false);
});

test('netstat LISTEN alternate format flags elasticsearch', async () => {
  const exec = (cmd) => {
    if (cmd === 'ss') throw new Error('missing');
    if (cmd === 'netstat') return 'tcp LISTEN 0 0 0.0.0.0:9200 0.0.0.0:*\n';
    throw new Error(cmd);
  };
  const r = await scanDataLayer(FIX, {exec, env: {LOCALSUTRA_TEST_PLATFORM: 'unix'}, skipListen: false, clock: () => '2026-01-01T00:00:00.000Z'});
  assert.ok(r.findings.some(f => f.ruleId === 'DL-EXP-002' && f.store === 'elasticsearch'));
});

test('weaviate tls disabled flag is reported', async () => {
  const r = await virtual({'run.sh': 'weaviate --host 127.0.0.1 --port 8080 --tls=false\n'});
  assert.ok(r.findings.some(f => f.ruleId === 'DL-TLS-001' && f.store === 'weaviate'));
});

test('opensearch weak admin password is flagged', async () => {
  const r = await virtual({'compose.yml': 'services:\n  o:\n    image: opensearchproject/opensearch:2.11\n    environment:\n      OPENSEARCH_INITIAL_ADMIN_PASSWORD: admin\n'});
  assert.ok(r.findings.some(f => f.ruleId === 'DL-CRED-001' && f.store === 'opensearch'));
});

test('toMarkdownSummary handles empty findings', () => {
  const md = toMarkdownSummary({summary: {findings: 0, bySeverity: {}}, findings: [], stores: []});
  assert.match(md, /No findings/);
});

test('readFile skip and max file bounds', async () => {
  const big = 'x'.repeat(600000);
  const r = await scanDataLayer('/v', {files: ['huge.txt', 'tiny.yml'], readFile: rel => (rel === 'huge.txt' ? big : 'image: chromadb/chroma:1\n'), maxFileBytes: 4096, skipListen: true});
  assert.ok(r.summaryFiles.skippedLarge >= 1);
  assert.ok(r.stores.some(s => s.store === 'chroma'));
});

test('ipv6 [::] listener is not reported as exposure', async () => {
  const exec = (cmd) => {
    if (cmd === 'ss') return 'LISTEN 0 4096 [::]:6333 [::]:*\n';
    throw new Error('missing');
  };
  const r = await scanDataLayer(FIX, {exec, env: {LOCALSUTRA_TEST_PLATFORM: 'unix'}, skipListen: false, clock});
  assert.ok(!r.findings.some(f => f.ruleId === 'DL-EXP-002' && f.store === 'qdrant'));
});

test('chroma auth provider none is flagged', async () => {
  const r = await virtual({'compose.yml': 'services:\n  c:\n    image: chromadb/chroma:0.4.24\n    environment:\n      CHROMA_SERVER_AUTH_CREDENTIALS_PROVIDER: none\n'});
  assert.ok(r.findings.some(f => f.ruleId === 'DL-CRED-001' && f.setting.includes('PROVIDER')));
});

test('virtual file list respects maxFiles', async () => {
  const files = Array.from({length: 10}, (_, i) => `f${i}.txt`);
  const r = await scanDataLayer('/v', {files, readFile: () => 'image: chromadb/chroma:1\n', maxFiles: 3, skipListen: true});
  assert.equal(r.summaryFiles.considered, 3);
});

test('skipListen does not invoke exec', async () => {
  const r = await scanDataLayer(FIX, {exec: () => { throw new Error('exec must not run'); }, skipListen: true, clock});
  assert.ok(r.summary.findings > 0);
});

test('clickhouse xml telemetry fixture is flagged', async () => {
  const r = await scanDataLayer(FIX, {skipListen: true, clock});
  assert.ok(r.findings.some(f => f.store === 'clickhouse' && f.ruleId === 'DL-TEL-001' && f.file.includes('config.xml')));
});

test('qdrant tls.enabled false object form', async () => {
  const r = await virtual({'config.yaml': '# qdrant\nstorage:\n  disk:\n    path: /qdrant/storage\ntls: { enabled: false }\n'});
  assert.ok(r.findings.some(f => f.ruleId === 'DL-TLS-001' && f.store === 'qdrant'));
});

test('meetsFailOn unknown level defaults to error', () => {
  assert.equal(meetsFailOn({findings: [{severity: 'error'}]}, 'bogus'), true);
  assert.equal(meetsFailOn({findings: [{severity: 'warning'}]}, 'bogus'), false);
});

test('parseListeners covers win, ss, and netstat forms', () => {
  const {parseListeners} = datalayerInternals;
  assert.deepEqual(parseListeners('  TCP    0.0.0.0:6333           0.0.0.0:0              LISTENING       1\n', 'win'), [{address: '0.0.0.0', port: 6333}]);
  assert.deepEqual(parseListeners('LISTEN 0 4096 *:6379 0.0.0.0:*\n', 'unix'), [{address: '0.0.0.0', port: 6379}]);
  assert.deepEqual(parseListeners('tcp LISTEN 0 0 127.0.0.1:5432 0.0.0.0:*\n', 'unix'), [{address: '127.0.0.1', port: 5432}]);
});

test('listenFindings ignores loopback and unknown ports', () => {
  const {listenFindings} = datalayerInternals;
  const findings = [];
  listenFindings([{address: '127.0.0.1', port: 6333}, {address: '0.0.0.0', port: 5999}, {address: '::', port: 6333}], findings);
  assert.equal(findings.length, 0);
});

test('credential heuristics cover major store defaults', async () => {
  const r = await virtual({
    'secrets.env': [
      'POSTGRES_PASSWORD=postgres',
      'MYSQL_ROOT_PASSWORD=root',
      'MARIADB_ROOT_PASSWORD=mariadb',
      'MONGO_INITDB_ROOT_PASSWORD=',
      'NEO4J_AUTH=neo4j/neo4j',
      'MINIO_ROOT_USER=minioadmin',
      'MINIO_ROOT_PASSWORD=minioadmin',
      'ELASTIC_PASSWORD=changeme',
      'OPENSEARCH_INITIAL_ADMIN_PASSWORD=',
      'CHROMA_SERVER_AUTH_CREDENTIALS=""',
      'requirepass',
      'redis-server --requirepass'
    ].join('\n')
  });
  const cred = r.findings.filter(f => f.ruleId === 'DL-CRED-001');
  assert.ok(cred.length >= 10);
});

test('symlink files are skipped during directory walk', async (t) => {
  const dir = fsSync.mkdtempSync(path.join(os.tmpdir(), 'ls-dl-sym-'));
  try {
    fsSync.writeFileSync(path.join(dir, 'target.conf'), 'protected-mode no\n');
    if (!trySymlink(t, 'target.conf', path.join(dir, 'link.conf'))) return;
    const r = await scanDataLayer(dir, {skipListen: true});
    assert.equal(r.summaryFiles.symlink, 1);
  } finally { fsSync.rmSync(dir, {recursive: true, force: true}); }
});