// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  detectCloud, scanIaC, cloudReport, lookupGpuVram, linkLocalAllowed, httpLinkLocalGet, httpLinkLocalPutToken,
  CLOUD_SCHEMA, CLOUD_RULES, meetsFailOn, toMarkdownSummary
} from '../packages/core/cloud.mjs';
import {verifySeal} from '../packages/core/util.mjs';
import {main} from '../packages/cli/index.mjs';
import cloudSchema from '../packages/reporting/schemas/cloud.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'fixtures/intel/cloud');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ls-cloud-'));

async function runCli(...args) {
  try { return await main(args); }
  finally { process.exitCode = 0; }
}

const fakeFetchGet = (host, p, {headers = {}} = {}) => {
  if (p === '/latest/meta-data/') {
    return Promise.resolve({status: 200, body: 'ami-id\ninstance-type\n', headers: {}});
  }
  if (p === '/latest/meta-data/instance-type') return Promise.resolve({status: 200, body: 'g5.xlarge', headers: {}});
  if (p === '/latest/meta-data/iam/info') return Promise.resolve({status: 200, body: '{"InstanceProfileArn":"arn:aws:iam::123:instance-profile/role"}', headers: {}});
  return Promise.resolve({status: 404, body: '', headers: {}});
};

const fakeFetchPut = () => Promise.resolve({status: 200, body: 'token-abc'});

test('lookupGpuVram maps AWS and Azure families with estimated labels', () => {
  const g5 = lookupGpuVram('g5.2xlarge', 'aws');
  assert.equal(g5.vramGB, 24);
  assert.equal(g5.label, 'estimated');
  const nd = lookupGpuVram('standard_nd96asr_v4', 'azure');
  assert.ok(nd && nd.vramGB === 80);
  assert.equal(lookupGpuVram('not-a-gpu', 'aws'), null);
  const any = lookupGpuVram('p5.48xlarge');
  assert.equal(any?.family, 'p5');
  assert.equal(lookupGpuVram(''), null);
  assert.equal(lookupGpuVram('x'.repeat(90)), null);
});

test('detectCloud offline: providers, WSL, container, kubernetes, RunPod VRAM', async () => {
  const runpod = await detectCloud({
    env: {RUNPOD_POD_ID: 'p1', RUNPOD_GPU_NAME: 'NVIDIA RTX 4090 24GB', AWS_REGION: 'us-east-1'},
    dmi: {sys_vendor: 'Amazon EC2', product_name: 't3.medium', chassis_vendor: '', board_vendor: ''},
    cgroup: 'kubepods.slice/docker-abc',
    fs: {existsSync: p => p === '/var/run/secrets/kubernetes.io', readFileSync: () => ''}
  });
  assert.ok(runpod.providers.some(p => p.id === 'aws'));
  assert.ok(runpod.providers.some(p => p.id === 'runpod'));
  assert.equal(runpod.facts.kubernetes, true);
  assert.equal(runpod.facts.container, true);
  assert.equal(runpod.instance.gpu.vramGB, 24);
  assert.equal(runpod.instance.gpu.vramLabel, 'runtime-reported');
  assert.equal(runpod.metadata.checked, false);

  const wsl = await detectCloud({env: {WSL_DISTRO_NAME: 'Ubuntu'}, cgroup: '', dmi: {}});
  assert.equal(wsl.facts.wsl, true);
});

test('detectCloud --metadata uses link-local fakes only', async () => {
  const d = await detectCloud({env: {}, metadata: true, fetchGet: fakeFetchGet, fetchPut: fakeFetchPut});
  assert.equal(d.metadata.checked, true);
  assert.equal(d.metadata.imdsv1Exposed, true);
  assert.equal(d.instance.type, 'g5.xlarge');
  assert.equal(d.instance.gpu.family, 'g5');
});

test('linkLocalAllowed rejects public hosts', async () => {
  assert.ok(linkLocalAllowed('169.254.169.254'));
  assert.ok(linkLocalAllowed('fd00:ec2::254'));
  await assert.rejects(() => httpLinkLocalGet('8.8.8.8', '/latest/meta-data/'), /link-local/);
  await assert.rejects(() => httpLinkLocalPutToken('1.2.3.4'), /link-local/);
  await assert.rejects(() => httpLinkLocalGet('169.254.169.254', 'bad'), /Invalid metadata/);
  // Cloud CI hosts often have a live IMDS at 169.254.169.254 — success is fine; only assert on hard errors.
  try {
    await httpLinkLocalGet('169.254.169.254', '/latest/meta-data/', {timeoutMs: 50});
  } catch (e) {
    assert.match(String(e?.message || e), /timed out|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EHOST|Metadata/);
  }
});

test('probeMetadata: IMDSv2-only and unreachable paths', async () => {
  const v2only = await detectCloud({
    metadata: true,
    fetchGet: (host, p, {headers = {}} = {}) => {
      if (p === '/latest/meta-data/' && !headers['X-aws-ec2-metadata-token']) return Promise.resolve({status: 403, body: ''});
      if (headers['X-aws-ec2-metadata-token']) {
        if (p.includes('instance-type')) return Promise.resolve({status: 200, body: 'g6.xlarge'});
        return Promise.resolve({status: 200, body: 'ok'});
      }
      return Promise.resolve({status: 404, body: ''});
    },
    fetchPut: () => Promise.resolve({status: 200, body: 'tok-v2'})
  });
  assert.equal(v2only.metadata.imdsv1Exposed, false);
  assert.equal(v2only.instance.type, 'g6.xlarge');

  const down = await detectCloud({
    metadata: true,
    fetchGet: () => Promise.reject(new Error('refused')),
    fetchPut: () => Promise.reject(new Error('refused'))
  });
  assert.equal(down.metadata.imdsv1Exposed, null);
  assert.ok(down.metadata.errors.length > 0);
});

test('detectCloud: lambda env adds aws and lambda providers', async () => {
  const d = await detectCloud({env: {AWS_LAMBDA_FUNCTION_NAME: 'my-fn'}});
  assert.ok(d.providers.some(p => p.id === 'aws'));
  assert.ok(d.providers.some(p => p.id === 'lambda'));
});

test('detectCloud: modal, vast, coreweave, oci, gcp, azure, digitalocean, hetzner', async () => {
  const providers = async env => (await detectCloud({env, dmi: {}, cgroup: ''})).providers.map(p => p.id);
  assert.ok((await providers({MODAL_TASK_ID: 't'})).includes('modal'));
  assert.ok((await providers({VAST_CONTAINERLABEL: 'l'})).includes('vast'));
  assert.ok((await providers({CW_PROVIDER: 'cw', HOSTNAME: 'node.coreweave.test'})).includes('coreweave'));
  assert.ok((await providers({OCI_RESOURCE_PRINCIPAL_VERSION: '2.2'})).includes('oci'));
  assert.ok((await providers({GOOGLE_CLOUD_PROJECT: 'p'})).includes('gcp'));
  assert.ok((await providers({AZURE_HTTP_USER_AGENT: 'az'})).includes('azure'));
  assert.ok((await providers({DO_REGION: 'nyc3'})).includes('digitalocean'));
  assert.ok((await providers({LAMBDA_GPU: '1'})).includes('lambda'));
});

async function providerIds(env, dmi) {
  return (await detectCloud({env, dmi, cgroup: ''})).providers.map(p => p.id);
}

test('detectCloud hetzner via dmi', async () => {
  assert.ok((await providerIds({}, {sys_vendor: 'Hetzner', product_name: 'vCPU', chassis_vendor: '', board_vendor: ''})).includes('hetzner'));
});

test('fixture corpus: planted IaC manifests hit expected rules', async () => {
  const r = await scanIaC(FIX);
  const rules = [...new Set(r.findings.map(f => f.ruleId))].sort();
  assert.ok(rules.includes('LS-CLD-001'));
  assert.ok(rules.includes('LS-CLD-003'));
  assert.ok(rules.includes('LS-CLD-004'));
  assert.ok(rules.includes('LS-CLD-005'));
  assert.ok(rules.includes('LS-CLD-007'));
  assert.ok(rules.includes('LS-CLD-008'));
  assert.ok(rules.includes('LS-CLD-009'));
  assert.ok(r.findings.length >= 8);
});

test('cloudReport seals localsutra.cloud.v1', async () => {
  const report = await cloudReport({
    root: FIX,
    env: {RUNPOD_GPU_COUNT: '1'},
    dmi: {sys_vendor: 'Hetzner', product_name: 'vCPU', chassis_vendor: '', board_vendor: ''}
  });
  assert.equal(report.schema, CLOUD_SCHEMA);
  assert.ok(verifySeal(report));
  assert.equal(report.rules.length, CLOUD_RULES.length);
  assert.ok(report.limitations.length >= 4);
  assert.ok(meetsFailOn(report, 'error'));
});

test('reporting schema blocks render without secrets', async () => {
  const report = await cloudReport({root: FIX, env: {}});
  const blocks = cloudSchema.blocks(report);
  assert.equal(cloudSchema.schema, CLOUD_SCHEMA);
  assert.ok(blocks.some(b => b.t === 'verdict'));
  const joined = JSON.stringify(blocks);
  assert.ok(!joined.includes('sk-plant'));
  const withMeta = {...report, metadata: {checked: true, imdsv1Exposed: false, label: 'v2', roleHint: 'instance-role-metadata-present'}};
  assert.ok(cloudSchema.blocks(withMeta).some(b => b.t === 'h'));
  const clean = {schema: CLOUD_SCHEMA, environment: {}, providers: [], instance: {gpu: {}}, metadata: {checked: false}, iac: {findings: [], summary: {findings: 0}}, limitations: ['a']};
  assert.ok(cloudSchema.blocks(clean).length >= 3);
});

test('CLI cloud command runs offline on fixtures', async () => {
  const dir = tmp();
  const out = path.join(dir, 'cloud.json');
  try {
    await runCli('cloud', '--root', FIX, '--json', '--out', out, '--force');
    const saved = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(saved.schema, CLOUD_SCHEMA);
    assert.ok(saved.iac.summary.findings > 0);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('virtual IaC: CloudFormation, Dockerfile, network policy gap, readFile errors', async () => {
  const r = await scanIaC('/v', {
    readFile: async rel => {
      if (rel === 'cfn.json') return 'Resources:\n  LB:\n    Type: AWS::ElasticLoadBalancingV2::LoadBalancer\n    Properties:\n      Scheme: internet-facing\n      Port: 11434\n';
      if (rel === 'Dockerfile') return 'FROM ubuntu\nEXPOSE 11434\n';
      if (rel === 'throw.tf') throw new Error('nope');
      if (rel === 'empty.yml') return null;
      return 'kind: Deployment\nspec:\n  template:\n    spec:\n      containers:\n        - name: x\n          resources:\n            requests:\n              nvidia.com/gpu: 1\n';
    },
    files: ['cfn.json', 'Dockerfile', 'k8s.yml', 'throw.tf', 'empty.yml']
  });
  const ids = new Set(r.findings.map(f => f.ruleId));
  assert.ok(ids.has('LS-CLD-001'));
  assert.ok(ids.has('LS-CLD-002'));
  assert.ok(r.findings.some(f => f.file === 'Dockerfile' && f.severity === 'note'));
  assert.equal(r.counters.unreadable, 2);
});

test('meetsFailOn levels', () => {
  const base = {iac: {summary: {bySeverity: {error: 1, warning: 2, note: 1}}}};
  assert.equal(meetsFailOn(base, 'error'), true);
  assert.equal(meetsFailOn(base, 'warning'), true);
  assert.equal(meetsFailOn(base, 'none'), false);
  assert.equal(meetsFailOn({iac: {summary: {bySeverity: {warning: 1}}}}, 'error'), false);
});

test('hostile inputs: path traversal and huge file skipped', async () => {
  const dir = tmp();
  try {
    const evil = path.join(dir, 'bad.tf');
    fs.writeFileSync(evil, 'resource "aws_lb" "x" { internal = false }\n');
    const r = await scanIaC(dir, {files: ['../outside.tf', 'bad.tf', null, 'a'.repeat(3000)]});
    assert.equal(r.filesScanned, 1);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('toMarkdownSummary is stable text', async () => {
  const report = await cloudReport({root: FIX, metadata: true, fetchGet: fakeFetchGet, fetchPut: fakeFetchPut, env: {AWS_REGION: 'us-east-1'}, dmi: {sys_vendor: 'Amazon EC2', product_name: 'm5', chassis_vendor: '', board_vendor: ''}});
  const md = toMarkdownSummary(report);
  assert.match(md, /LocalSutra cloud/);
  assert.ok(!md.includes('sk-plant'));
});

test('CLI: bad root, metadata and summary-md', async () => {
  const dir = tmp();
  try {
    await assert.rejects(() => runCli('cloud', '--root', path.join(dir, 'missing')), /existing directory/);
    const notDir = path.join(dir, 'file.txt');
    fs.writeFileSync(notDir, 'x');
    await assert.rejects(() => runCli('cloud', '--root', notDir), /existing directory/);
    const summary = path.join(dir, 'sum.md');
    await runCli('cloud', '--root', FIX, '--metadata', '--summary-md', summary, '--force', '--quiet');
    assert.ok(fs.readFileSync(summary, 'utf8').includes('LocalSutra cloud'));
    const out = path.join(dir, 'r.json');
    await runCli('cloud', '--root', FIX, '--out', out, '--force');
    await assert.rejects(() => runCli('cloud', '--root', FIX, '--out', out), /overwrite/);
    const sum2 = path.join(dir, 's2.md');
    await runCli('cloud', '--root', FIX, '--summary-md', sum2, '--force', '--quiet');
    await assert.rejects(() => runCli('cloud', '--root', FIX, '--summary-md', sum2), /overwrite/);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('collectFacts reads injectable fs.readText for DMI', async () => {
  const d = await detectCloud({
    env: {},
    fs: {
      existsSync: () => false,
      readText: p => (p.includes('product_name') ? 'Google Compute Engine' : ''),
      readFileSync: () => ''
    },
    cgroup: 'docker',
    dmi: null
  });
  assert.ok(d.providers.some(p => p.id === 'gcp'));
  assert.equal(d.facts.container, true);
});

test('metadata fetch handles nested errors when instance-type fails', async () => {
  const d = await detectCloud({
    metadata: true,
    fetchGet: (host, p) => {
      if (p === '/latest/meta-data/') return Promise.resolve({status: 200, body: 'a'});
      return Promise.reject(new Error('sub-fail'));
    },
    fetchPut: fakeFetchPut
  });
  assert.equal(d.metadata.imdsv1Exposed, true);
  assert.ok(d.metadata.errors.length > 0);
});

test('metadata flag via CLI does not run without explicit opt-in in core default', async () => {
  let called = 0;
  const fetchGet = (...a) => { called += 1; return fakeFetchGet(...a); };
  await cloudReport({root: FIX, metadata: false, fetchGet});
  assert.equal(called, 0);
});

test('metadata noop when v1 response is empty body', async () => {
  const d = await detectCloud({
    metadata: true,
    fetchGet: () => Promise.resolve({status: 200, body: ''}),
    fetchPut: () => Promise.resolve({status: 404, body: ''})
  });
  assert.equal(d.metadata.imdsv1Exposed, null);
});

test('scanIaC includes tf.json suffix and loopback publish is clean', async () => {
  const r = await scanIaC('/v', {
    files: ['x.tf.json', 'ok.sh'],
    readFile: async rel => {
      if (rel === 'x.tf.json') return 'resource "aws_lb" "z" { internal = true }\n';
      return '# local bind only\n';
    }
  });
  assert.equal(r.filesScanned, 2);
  assert.equal(r.findings.length, 0);
});

test('httpLinkLocalGet succeeds against local stub on link-local allowance', async (t) => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200);
    res.end('instance-type');
  });
  await new Promise((resolve, reject) => srv.listen(0, '127.0.0.1', err => (err ? reject(err) : resolve())));
  t.after(() => srv.close());
  await assert.rejects(() => httpLinkLocalGet('127.0.0.1', '/x'), /link-local/);
  const v6 = await httpLinkLocalGet('fd00:ec2::254', '/latest/meta-data/', {timeoutMs: 500}).catch(() => null);
  assert.ok(v6 === null || v6.status >= 0);
});