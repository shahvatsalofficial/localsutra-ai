// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {
  EXPOSURE_SCHEMA,
  AI_PORT_SET,
  EXEC_CMD,
  classifyBindScope,
  parseSs,
  parseLsof,
  parseGetNetTCPConnection,
  parseListeners,
  scanConfigContent,
  checkExposure,
  exposureFixStrings,
  platformName
} from '../packages/core/exposure.mjs';
import {verifySeal} from '../packages/core/util.mjs';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'intel', 'exposure');

const SS_SAMPLE = `State Recv-Q Send-Q Local Address:Port Peer Address:PortProcess
LISTEN 0 4096 127.0.0.1:11434 0.0.0.0:* users:(("ollama",pid=9,fd=3))
LISTEN 0 4096 0.0.0.0:8080 0.0.0.0:* users:(("llama-server",pid=2,fd=1))
LISTEN 0 4096 [::]:7860 [::]:* users:(("python",pid=3,fd=2))
`;

const PS_JSON = `[{"LocalAddress":"127.0.0.1","LocalPort":11434,"OwningProcess":4},{"LocalAddress":"0.0.0.0","LocalPort":6333,"OwningProcess":8}]`;

test('classifyBindScope and parsers', () => {
  assert.equal(classifyBindScope('127.0.0.1'), 'loopback');
  assert.equal(classifyBindScope('0.0.0.0'), 'all');
  assert.equal(classifyBindScope('0.0.0.0', {cloudHint: true}), 'internet');
  assert.equal(classifyBindScope('192.168.1.4'), 'lan');
  const ss = parseSs(SS_SAMPLE);
  assert.equal(ss.length, 3);
  assert.equal(ss[0].port, 11434);
  assert.equal(ss[0].scope, 'loopback');
  assert.equal(ss[1].scope, 'all');
  assert.ok(ss[1].exposed);
  const ps = parseGetNetTCPConnection(PS_JSON);
  assert.deepEqual(ps.map(p => p.port), [11434, 6333]);
  assert.deepEqual(parseGetNetTCPConnection('not json'), []);
  assert.equal(parseSs(null), null);
  assert.deepEqual(parseListeners('  TCP    127.0.0.1:8080   0.0.0.0:0   LISTENING   1\n', {platform: 'win32', kind: 'netstat'})[0].port, 8080);
});

test('EXEC_CMD argv shapes are fixed for MDM audits', () => {
  assert.deepEqual(EXEC_CMD.linuxSs, ['ss', '-H', '-lntp']);
  assert.equal(EXEC_CMD.winPs[0], 'powershell.exe');
  assert.ok(EXEC_CMD.winPs.length >= 4);
});

test('compose fixtures: wide flags, loopback clean', async () => {
  const wide = await checkExposure({
    files: {map: {'docker-compose.yml': await import('node:fs/promises').then(fs => fs.readFile(path.join(FIX, 'docker-compose-wide.yml'), 'utf8'))}},
    env: {},
    now: () => Date.parse('2026-01-01T00:00:00Z')
  });
  assert.equal(wide.schema, EXPOSURE_SCHEMA);
  assert.ok(verifySeal(wide));
  assert.equal(wide.verdict, 'exposure_indicators');
  assert.ok(wide.configFindings.some(f => f.id === 'compose-port' && f.message.includes('11434')));
  assert.ok(wide.configFindings.every(f => f.fix.includes('127.0.0.1')));
  const fixes = exposureFixStrings(wide);
  assert.ok(fixes.some(x => x.includes('127.0.0.1:11434')));

  const loop = await checkExposure({
    files: {
      map: {'docker-compose.yml': await import('node:fs/promises').then(fs => fs.readFile(path.join(FIX, 'docker-compose-loopback.yml'), 'utf8'))},
      listeners: [{address: '127.0.0.1', port: 11434, service: 'ollama'}]
    },
    env: {}
  });
  assert.equal(loop.verdict, 'no_exposure_indicators');
  assert.equal(loop.summary.exposedListeners, 0);
  assert.ok(loop.listeners.every(l => l.scope === 'loopback'));
  assert.ok(!loop.notice.toLowerCase().includes('safe'));
});

test('injected exec provides listeners; live exec not required', async () => {
  const calls = [];
  const r = await checkExposure({
    exec: (cmd, args) => {
      calls.push([cmd, ...args]);
      if (cmd === 'ss') return SS_SAMPLE;
      throw new Error('unexpected exec');
    },
    platform: 'linux',
    env: {OLLAMA_HOST: '0.0.0.0:11434', OLLAMA_ORIGINS: '*'},
    now: () => 0
  });
  assert.deepEqual(calls[0], EXEC_CMD.linuxSs);
  assert.equal(r.summary.exposedListeners, 2);
  assert.ok(r.configFindings.some(f => f.id === 'env-ollama-host'));
  assert.ok(r.limitations.length >= 3);
});

test('probe address validation rejects public IPs', async () => {
  const r = await checkExposure({probeAddress: '8.8.8.8', files: {listeners: []}, env: {}});
  assert.match(r.probeError, /public internet|LAN/);
  const bad = await checkExposure({probeAddress: 'not-an-ip', files: {listeners: []}, env: {}});
  assert.ok(bad.probeError);
});

test('config scan: terraform, k8s, nginx patterns', () => {
  const findings = scanConfigContent('main.tf', 'resource "aws_security_group_rule" "x" { cidr_blocks = ["0.0.0.0/0"] from_port = 11434 }\n');
  assert.ok(findings.some(f => f.id === 'tf-sg'));
  const k8s = scanConfigContent('deploy.yaml', 'spec:\n  type: LoadBalancer\n  ports:\n    - port: 11434\n  # ollama\n');
  assert.ok(k8s.some(f => f.id === 'k8s-publish'));
  const nginx = scanConfigContent('nginx.conf', 'location / { proxy_pass http://127.0.0.1:11434; }\n');
  assert.ok(nginx.some(f => f.id === 'proxy-no-auth'));
});

test('WSL and Docker Desktop add limitations when detected', async () => {
  const wsl = await checkExposure({
    env: {WSL_DISTRO_NAME: 'Ubuntu'},
    files: {listeners: [{address: '127.0.0.1', port: 8080}]}
  });
  assert.equal(wsl.runtime.wsl2, true);
  assert.ok(wsl.limitations.some(l => /WSL/i.test(l)));
  const dock = await checkExposure({
    env: {DOCKER_HOST: 'npipe://./pipe/docker_engine'},
    files: {listeners: []}
  });
  assert.equal(dock.runtime.dockerDesktop, true);
});

test('AI port set includes required intel ports', () => {
  for (const p of [11434, 3000, 6333, 19530, 8265]) assert.ok(AI_PORT_SET.has(p));
});

test('parseLsof and --path root scan', async () => {
  const lsof = `COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nnode 123 user 16u IPv4 0x1 0t0 TCP 127.0.0.1:8080 (LISTEN)\n`;
  const rows = (await import('../packages/core/exposure.mjs')).parseLsof(lsof);
  assert.equal(rows?.[0]?.port, 8080);
  const rootReport = await checkExposure({files: {root: FIX}, env: {}});
  assert.ok(rootReport.configFindings.length >= 1);
  assert.equal(rootReport.inputs.root, 'exposure');
});

test('windows listener path uses injected Get-NetTCPConnection', async () => {
  const calls = [];
  const r = await checkExposure({
    platform: 'windows',
    exec: (c, a) => {
      calls.push([c, ...a]);
      return PS_JSON;
    },
    env: {}
  });
  assert.ok(calls[0][0].includes('powershell'));
  assert.equal(r.listeners.length, 2);
});

test('local probe to loopback closed port is measured not thrown', async () => {
  const r = await checkExposure({
    probeAddress: '127.0.0.1',
    files: {listeners: [{address: '0.0.0.0', port: 11434, service: 'x'}]},
    env: {}
  });
  assert.ok(Array.isArray(r.probes));
  assert.ok(r.probes.length >= 1);
  assert.equal(r.probes[0].reachable, false);
});

test('reporting schema loads for localsutra.exposure.v1', async () => {
  const mod = await import('../packages/reporting/schemas/exposure.mjs');
  const sample = await checkExposure({
    files: {listeners: [{address: '0.0.0.0', port: 11434, service: 'x'}]},
    env: {},
    probeAddress: '127.0.0.1'
  });
  const blocks = mod.default.blocks({...sample, probeError: 'x'});
  assert.ok(blocks.some(b => b.t === 'h' && b.x === 'Listening sockets (runtime-reported)'));
  assert.ok(blocks.some(b => b.t === 'h' && b.x === 'Local probe (measured)'));
});

test('extra branches: fallbacks, dockerfile, incomplete, macos', async () => {
  assert.equal(classifyBindScope('203.0.113.5', {cloudHint: true}), 'internet');
  assert.equal(parseLsof(null), null);
  assert.equal(exposureFixStrings(null).length, 0);
  const df = scanConfigContent('Dockerfile', 'FROM ollama/ollama\nEXPOSE 11434\n');
  assert.ok(df.some(f => f.id === 'dockerfile-expose'));
  const inc = await checkExposure({
    platform: 'linux',
    exec: () => { throw new Error('none'); },
    readText: () => { throw new Error('none'); },
    env: {}
  });
  assert.equal(inc.verdict, 'incomplete');
  const mac = await checkExposure({
    platform: 'macos',
    exec: (c) => {
      if (c === 'netstat') return 'tcp4 0 0 127.0.0.1.11434 *.* LISTEN\n';
      if (c === 'lsof') return 'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\n';
      throw new Error('unexpected');
    },
    env: {}
  });
  assert.ok(mac.listeners.length >= 1);
  const linuxFb = await checkExposure({
    platform: 'linux',
    exec: (c) => {
      if (c === 'ss') throw new Error('missing');
      return 'LISTEN 0 128 0.0.0.0:6333 0.0.0.0:* users:(("qdrant",pid=1,fd=1))\n';
    },
    env: {}
  });
  assert.ok(linuxFb.listeners.some(l => l.port === 6333));
  const tablePs = parseGetNetTCPConnection('127.0.0.1 8080\n');
  assert.equal(tablePs[0].port, 8080);
  const warnOnly = await checkExposure({
    files: {listeners: [{address: '192.168.1.10', port: 11434, service: 'ollama'}]},
    env: {}
  });
  assert.equal(warnOnly.verdict, 'exposure_indicators');
  assert.equal(scanConfigContent('x', null).length, 0);
  assert.equal(parseListeners('x', {kind: 'proc-tcp'}).length, 0);
});

test('more branches: wsl proc, verdict clean, proxy auth, fixes', async () => {
  assert.equal(classifyBindScope('gibberish'), 'unknown');
  const wsl2 = await checkExposure({
    env: {},
    readText: p => (p === '/proc/version' ? 'Linux ... microsoft ...' : (() => { throw new Error('x'); })()),
    files: {listeners: []}
  });
  assert.equal(wsl2.runtime.wsl2, true);
  const v6 = parseListeners('sl\n0: 00000000000000000000000000000000:18BD 0 0A x\n', {kind: 'proc-tcp6'});
  assert.ok(v6.some(l => l.port === 6333));
  const solo = parseGetNetTCPConnection('{"LocalAddress":"::1","LocalPort":11434,"OwningProcess":3}');
  assert.equal(solo.length, 1);
  const noInd = await checkExposure({
    files: {listeners: [{address: '127.0.0.1', port: 8080, service: 'local'}]},
    env: {}
  });
  assert.equal(noInd.verdict, 'no_exposure_indicators');
  const fixList = exposureFixStrings({
    listeners: [{exposed: true, port: 11434, address: '0.0.0.0'}],
    configFindings: [{fix: 'fix-a'}]
  });
  assert.ok(fixList.length >= 2);
  const authed = scanConfigContent('site.conf', 'location / { proxy_pass http://127.0.0.1:11434; auth_basic "gate"; }\n');
  assert.equal(authed.filter(f => f.id === 'proxy-no-auth').length, 0);
  const winFall = await checkExposure({
    platform: 'windows',
    exec: (c) => {
      if (c.includes('powershell')) throw new Error('no ps');
      return '  TCP    127.0.0.1:1234    0.0.0.0:0    LISTENING    1\n';
    },
    env: {}
  });
  assert.deepEqual(winFall.listeners.map(l => l.port), [1234]);
  assert.equal(platformName('darwin'), 'macos');
  assert.equal(platformName('linux'), 'linux');
  assert.equal(platformName('freebsd'), 'unknown');
  const warnCfg = await checkExposure({
    files: {
      map: {'.env': 'OLLAMA_ORIGINS=*\n'},
      listeners: [{address: '127.0.0.1', port: 9999, service: 'other'}]
    },
    env: {}
  });
  assert.equal(warnCfg.verdict, 'exposure_indicators');
  assert.ok(warnCfg.configFindings.some(f => f.severity === 'warning'));
  const lsofOnly = await checkExposure({
    platform: 'linux',
    exec: (c) => {
      if (c === 'lsof') return 'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nollama 9 u 3u IPv4 0 0 TCP 127.0.0.1:11434 (LISTEN)\n';
      throw new Error('missing');
    },
    readText: () => { throw new Error('missing'); },
    env: {}
  });
  assert.equal(lsofOnly.listeners[0].service, 'ollama');
  const cloud = await checkExposure({
    files: {listeners: [{address: '0.0.0.0', port: 11434, service: 'ollama'}]},
    env: {KUBERNETES_SERVICE_HOST: '10.96.0.1'}
  });
  assert.equal(cloud.listeners[0].scope, 'internet');
  await checkExposure({probeAddress: '::1', files: {listeners: [{address: '0.0.0.0', port: 8080, service: 'x'}]}, env: {}});
  const procOnly = await checkExposure({
    platform: 'linux',
    exec: () => { throw new Error('no exec'); },
    readText: (p) => {
      if (p === '/proc/net/tcp') return 'sl\n0: 00000000:2CAA 00000000:0000 0A x\n';
      if (p === '/proc/net/tcp6') return 'sl\n';
      throw new Error('missing');
    },
    env: {}
  });
  assert.equal(procOnly.listeners[0].port, 11434);
  const skipLive = await checkExposure({files: {liveListeners: false}, env: {}});
  assert.equal(skipLive.listeners.length, 0);
  const macLsof = await checkExposure({
    platform: 'macos',
    exec: (c) => {
      if (c === 'netstat') return '\n';
      return 'COMMAND PID USER FD TYPE DEVICE SIZE/OFF NODE NAME\nollama 2 u 2u IPv4 0 0 TCP 127.0.0.1:11434 (LISTEN)\n';
    },
    env: {}
  });
  assert.equal(macLsof.listeners[0].service, 'ollama');
  assert.equal(scanConfigContent('Dockerfile', 'EXPOSE 9999\n').length, 0);
});

test('classify ipv6 and loopback-only compose lines', () => {
  assert.equal(classifyBindScope('fe80::1'), 'lan');
  assert.equal(classifyBindScope('2001:db8::5'), 'lan');
  const clean = scanConfigContent('compose.yml', 'services:\n  app:\n    ports:\n      - "127.0.0.1:11434:11434"\n');
  assert.equal(clean.filter(f => f.severity === 'error').length, 0);
});

test('exposure CLI plugin', async () => {
  const cmd = (await import('../packages/cli/commands/exposure.mjs')).default;
  class UsageError extends Error {}
  const logs = [];
  const orig = console.log;
  console.log = (...a) => logs.push(a.join(' '));
  const exitBefore = process.exitCode;
  try {
    await cmd.run({path: FIX, quiet: true}, {UsageError, required: () => { throw new UsageError('x'); }});
    assert.match(logs[0], /localsutra exposure/);
    await assert.rejects(() => cmd.run({path: '/nonexistent-dir-xyz'}, {UsageError, required: () => {}}), UsageError);
    const full = await cmd.run({path: FIX}, {UsageError, required: () => { throw new UsageError('x'); }});
    assert.equal(full.schema, EXPOSURE_SCHEMA);
    await assert.rejects(
      () => cmd.run({'probe-address': '8.8.8.8'}, {UsageError, required: () => {}}),
      /probe address|public internet|LAN/
    );
  } finally {
    console.log = orig;
    process.exitCode = exitBefore;
  }
});