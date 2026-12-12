// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  inventoryHost,
  INVENTORY_SCHEMA,
  toCycloneDx,
  toSpdx,
  cycloneDxHasRequiredFields,
  normalizeRoots,
  parsePipListJson,
  parseComposeImages,
  parsePackageLockPackages,
  parseOllamaVersionJson,
  parseVersionLine,
  pickPythonAiPackages,
  parseDockerImagesText,
  probeRuntimeComponent,
  detectPythonPackages
} from '../packages/core/inventory.mjs';
import {verifySeal} from '../packages/core/util.mjs';
import {renderMarkdown} from '../packages/reporting/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'fixtures', 'intel', 'inventory');
const STACK = path.join(FIX, 'stack');

function ggufTiny() {
  const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
  const u64 = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
  const str = s => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s, 'utf8')]);
  const kv = [['general.architecture', 8, str('llama')], ['general.name', 8, str('fixture')]];
  const tensors = [];
  const parts = [Buffer.from('GGUF'), u32(3), u64(tensors.length), u64(kv.length)];
  for (const [key, type, val] of kv) parts.push(str(key), u32(type), val);
  return Buffer.concat(parts);
}

test('pip list parser picks AI libraries', () => {
  const text = fs.readFileSync(path.join(STACK, 'pip-list.json'), 'utf8');
  const parsed = parsePipListJson(text);
  assert.equal(parsed.ok, true);
  const ai = pickPythonAiPackages(parsed.packages);
  assert.ok(ai.some(p => p.name === 'torch'));
  assert.ok(ai.every(p => p.purl.startsWith('pkg:pypi/')));
});

test('compose and lockfile parsers read planted stack', () => {
  const compose = parseComposeImages(fs.readFileSync(path.join(STACK, 'docker-compose.yml'), 'utf8'));
  assert.ok(compose.some(c => c.name === 'ollama/ollama'));
  const lock = parsePackageLockPackages(fs.readFileSync(path.join(STACK, 'package-lock.json'), 'utf8'));
  assert.equal(lock.ok, true);
  assert.ok(lock.packages.some(p => p.name === 'ollama' && p.aiRelevant));
  assert.ok(lock.packages.some(p => p.name === '@xenova/transformers' && p.aiRelevant));
});

test('Ollama loopback version JSON parser is bounded', () => {
  const ok = parseOllamaVersionJson('{"version":"0.5.7"}');
  assert.equal(ok.status, 'detected');
  assert.equal(ok.version, '0.5.7');
  assert.equal(parseOllamaVersionJson('{"constructor":{"prototype":{"polluted":true}}}').status, 'unknown');
});

test('normalizeRoots rejects hostile paths', () => {
  assert.throws(() => normalizeRoots(['a\0b']));
  assert.throws(() => normalizeRoots(Array.from({length: 20}, (_, i) => String(i))));
  const one = normalizeRoots([STACK], {cwd: ROOT, homedir: () => '/fake/home'});
  assert.equal(one[0], path.resolve(STACK));
});

test('inventoryHost on fixture stack with injectable exec/commands/fs', async () => {
  const modelDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ls-inv-'));
  const ggufPath = path.join(modelDir, 'tiny.gguf');
  fs.writeFileSync(ggufPath, ggufTiny());
  const pipFixture = fs.readFileSync(path.join(STACK, 'pip-list.json'), 'utf8');
  const commands = name => ['ollama', 'pip', 'docker'].includes(name);
  const exec = (file, args) => {
    if (file === 'ollama' && args[0] === '--version') return 'ollama version 0.5.7\n';
    if (file === 'pip' && args[0] === 'list') return pipFixture;
    if (file === 'docker' && args[0] === 'images') return 'REPOSITORY  TAG      IMAGE ID\nollama/ollama  0.5.7  abcdef\n';
    return '';
  };
  const inv = await inventoryHost({
    roots: [STACK, modelDir],
    exec,
    commands,
    now: () => new Date('2026-01-15T12:00:00.000Z'),
    homedir: () => path.join(modelDir, 'home')
  });
  assert.equal(inv.schema, INVENTORY_SCHEMA);
  assert.ok(verifySeal(inv));
  assert.equal(inv.summary.composeImages, 2);
  assert.ok(inv.python.packages.some(p => p.name === 'torch'));
  assert.ok(inv.node.packages.some(p => p.name === 'ollama'));
  assert.ok(inv.python.packages.some(p => p.name === 'langchain'));
  assert.ok(inv.runtimes.some(r => r.id === 'ollama' && r.version === '0.5.7'));
  assert.ok(inv.models.artifacts.some(m => m.fileName === 'tiny.gguf'));
  const cdx = toCycloneDx(inv);
  assert.ok(cycloneDxHasRequiredFields(cdx));
  assert.ok(cdx.components.some(c => c.type === 'application' && c.name === 'ollama'));
  const spdx = toSpdx(inv);
  assert.equal(spdx.spdxVersion, 'SPDX-3.0');
  assert.ok(spdx.packages.some(p => p.name === 'ollama'));
  const md = renderMarkdown(inv);
  assert.match(md, /localsutra\.inventory\.v1/);
  assert.ok(!/\bsafe\b/i.test((inv.limitations ?? []).join(' ')));
  await fs.promises.rm(modelDir, {recursive: true, force: true});
});

test('cycloneDX required fields present for empty inventory shell', async () => {
  const inv = await inventoryHost({
    roots: [STACK],
    exec: () => '',
    commands: () => false,
    now: () => new Date('2026-01-15T12:00:00.000Z'),
    homedir: () => path.join(os.tmpdir(), 'no-such-home')
  });
  const bom = toCycloneDx(inv);
  assert.ok(cycloneDxHasRequiredFields(bom));
  assert.equal(bom.specVersion, '1.6');
});

test('parseVersionLine handles llama.cpp build numbers', () => {
  assert.equal(parseVersionLine('llama.cpp b4567 build'), 'b4567');
  assert.equal(parseVersionLine('no version here'), 'no version here');
});

test('parser failures are explicit', () => {
  assert.equal(parsePipListJson('').ok, false);
  assert.equal(parsePackageLockPackages('not json').ok, false);
  assert.throws(() => toCycloneDx({schema: 'other'}));
});

test('uv, conda, loopback, gpu headers, manifests and pickle artifacts', async () => {
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ls-inv2-'));
  const pipFixture = fs.readFileSync(path.join(STACK, 'pip-list.json'), 'utf8');
  const hub = path.join(tmp, 'hfhome', 'hub');
  const modelDir = path.join(hub, 'models--fixture--demo');
  await fs.promises.mkdir(path.join(modelDir, 'refs'), {recursive: true});
  await fs.promises.writeFile(path.join(modelDir, 'refs', 'main'), 'sha');
  await fs.promises.writeFile(path.join(modelDir, 'config.json'), '{}');
  const ollamaModels = path.join(tmp, '.ollama', 'models', 'manifests', 'registry.ollama.ai', 'library', 'llama3');
  await fs.promises.mkdir(ollamaModels, {recursive: true});
  await fs.promises.writeFile(path.join(ollamaModels, 'latest'), JSON.stringify({layers: [{digest: 'sha256:abc'}]}));
  const picklePath = path.join(STACK, 'model.pkl');
  await fs.promises.writeFile(picklePath, Buffer.from([0x80, 0x02, 0x2e]));

  const header = fs.readFileSync(path.join(ROOT, 'fixtures', 'gpu', 'nvidia-smi-header.txt'), 'utf8');
  const inv = await inventoryHost({
    roots: [STACK, tmp],
    homedir: () => tmp,
    env: {OLLAMA_HOST: '127.0.0.1:11434', HF_HOME: path.join(tmp, 'hfhome')},
    commands: name => ['uv', 'conda', 'python', 'nvidia-smi', 'rocm-smi', 'sycl-ls', 'llama-server'].includes(name),
    exec: (file, args) => {
      if (file === 'uv') return pipFixture;
      if (file === 'conda') return JSON.stringify([{name: 'vllm', version: '0.5.5'}]);
      if (file === 'python' && args[1] === 'vllm') return '0.6.1.post1';
      if (file === 'llama-server') return 'version: b5000';
      if (file === 'nvidia-smi' && args.length === 0) return header;
      if (file === 'rocm-smi') return 'AMD gfx1100\n';
      if (file === 'sycl-ls') return 'Level-Zero GPU device';
      return null;
    },
    fetchLoopback: async () => '{"version":"0.5.9"}',
    probes: {
      nvidia: () => ({
        devices: [{vendor: 'nvidia', name: 'Fixture GPU', vramBytes: 8e9, freeVramBytes: 4e9, driver: '551.61', label: 'measured'}],
        tried: [{tool: 'nvidia-smi', result: 'ok'}],
        reasons: [],
        npus: []
      })
    },
    now: () => new Date('2026-02-01T00:00:00.000Z')
  });
  assert.equal(inv.python.source, 'uv');
  assert.ok(inv.python.packages.some(p => p.name === 'torch'));
  assert.ok(inv.runtimes.some(r => r.id === 'ollama' && r.loopback?.version === '0.5.9'));
  assert.ok(inv.runtimes.some(r => r.id === 'llama.cpp' && r.version === 'b5000'));
  assert.ok(inv.gpuStack.cuda?.cudaVersion);
  assert.ok(inv.gpuStack.rocm);
  assert.ok(inv.gpuStack.oneapi);
  assert.ok(inv.models.ollamaManifests.length >= 1);
  assert.ok(inv.models.huggingFaceCache.length >= 1);
  assert.ok(inv.models.artifacts.some(a => a.fileName === 'model.pkl' && a.pickle === true));
  await fs.promises.rm(picklePath, {force: true});
  await fs.promises.rm(tmp, {recursive: true, force: true});
});

test('inventory CLI writes SBOM sidecars', async () => {
  const inventoryCmd = (await import('../packages/cli/commands/inventory.mjs')).default;
  const outDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ls-inv-cli-'));
  const stem = path.join(outDir, 'report');
  class UsageError extends Error {}
  await inventoryCmd.run({path: STACK, sbom: 'both', out: stem, force: true}, {UsageError});
  assert.ok(fs.existsSync(`${stem}.cdx.json`));
  assert.ok(fs.existsSync(`${stem}.spdx.json`));
  const cdx = JSON.parse(fs.readFileSync(`${stem}.cdx.json`, 'utf8'));
  assert.ok(cycloneDxHasRequiredFields(cdx));
  await fs.promises.rm(outDir, {recursive: true, force: true});
});

test('inventory CLI quiet mode and invalid sbom', async () => {
  const inventoryCmd = (await import('../packages/cli/commands/inventory.mjs')).default;
  class UsageError extends Error {}
  let logged = '';
  const orig = console.log;
  console.log = msg => { logged = msg; };
  try {
    const r = await inventoryCmd.run({path: STACK, quiet: true}, {UsageError});
    assert.equal(r, undefined);
    assert.match(logged, /localsutra inventory:/);
    await assert.rejects(() => inventoryCmd.run({path: STACK, sbom: 'bad'}, {UsageError}));
  } finally {
    console.log = orig;
  }
});

test('conda-only python enumeration and bad gguf header', async () => {
  const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ls-inv3-'));
  const bad = path.join(tmp, 'bad.gguf');
  fs.writeFileSync(bad, Buffer.from('NOTGGUF'));
  const inv = await inventoryHost({
    roots: [tmp],
    commands: name => name === 'conda',
    exec: () => JSON.stringify([{name: 'ray', version: '2.31.0'}, {name: 'wheel', version: '0.43.0'}]),
    homedir: () => tmp,
    now: () => new Date('2026-03-01T00:00:00.000Z')
  });
  assert.equal(inv.python.source, 'conda');
  assert.ok(inv.python.packages.some(p => p.name === 'ray'));
  const art = inv.models.artifacts.find(a => a.fileName === 'bad.gguf');
  assert.ok(art?.error);
  await fs.promises.rm(tmp, {recursive: true, force: true});
});

test('probeRuntimeComponent branches', async () => {
  const ollama = {id: 'ollama', binaries: ['ollama'], versionArgs: [['--version']], loopbackPath: '/api/version'};
  const vllm = {id: 'vllm', binaries: ['vllm'], versionArgs: [['--version']], pyModule: 'vllm'};
  const comfy = {id: 'comfyui', binaries: ['comfyui'], versionArgs: [['--version']], markers: ['ComfyUI']};
  const none = await probeRuntimeComponent(ollama, {commands: () => false, exec: () => '', env: {}});
  assert.equal(none.status, 'not_found');
  const binOnly = await probeRuntimeComponent({id: 'jan', binaries: ['jan'], versionArgs: [['--version']]}, {commands: n => n === 'jan', exec: () => '', env: {}});
  assert.equal(binOnly.status, 'detected');
  assert.equal(binOnly.version, null);
  const ver = await probeRuntimeComponent(ollama, {commands: n => n === 'ollama', exec: () => 'ollama 0.1.2', env: {}});
  assert.equal(ver.version, '0.1.2');
  const py = await probeRuntimeComponent(
    {id: 'vllm', binaries: [], versionArgs: [], pyModule: 'vllm'},
    {commands: n => n === 'python', exec: () => '0.6.0', env: {}}
  );
  assert.equal(py.version, '0.6.0');
  assert.equal(py.binary, 'python');
  const loop = await probeRuntimeComponent(ollama, {
    commands: () => false,
    exec: () => '',
    env: {OLLAMA_HOST: '127.0.0.1:11434'},
    fetchLoopback: async () => '{"version":"0.2.0"}'
  });
  assert.equal(loop.loopback?.version, '0.2.0');
  const badHost = await probeRuntimeComponent(ollama, {commands: () => false, exec: () => '', env: {OLLAMA_HOST: '0.0.0.0:11434'}, fetchLoopback: async () => '{"version":"0.2.0"}'});
  assert.equal(badHost.status, 'not_found');
  const throwFetch = await probeRuntimeComponent(ollama, {commands: () => false, exec: () => '', env: {OLLAMA_HOST: '127.0.0.1:11434'}, fetchLoopback: async () => { throw new Error('nope'); }});
  assert.equal(throwFetch.status, 'not_found');
  const marker = await probeRuntimeComponent(comfy, {commands: n => n === 'ComfyUI', exec: () => '', env: {}});
  assert.equal(marker.status, 'present_version_unknown');
  const altArgs = await probeRuntimeComponent({id: 'llama.cpp', binaries: ['llama-server'], versionArgs: [['--version'], ['-v']]}, {commands: () => true, exec: (f, a) => (a[0] === '-v' ? 'b999' : ''), env: {}});
  assert.equal(altArgs.version, 'b999');
});

test('detectPythonPackages tool order', () => {
  const pipFixture = fs.readFileSync(path.join(STACK, 'pip-list.json'), 'utf8');
  const pip = detectPythonPackages({commands: n => n === 'pip', exec: () => pipFixture, env: {}});
  assert.equal(pip.source, 'pip');
  const uv = detectPythonPackages({commands: n => n === 'uv', exec: () => pipFixture, env: {}});
  assert.equal(uv.source, 'uv');
  const empty = detectPythonPackages({commands: () => false, exec: () => '', env: {}});
  assert.equal(empty.packages.length, 0);
});

test('conda parse failure falls through to empty python packages', async () => {
  const inv = await inventoryHost({
    roots: [STACK],
    commands: name => name === 'conda',
    exec: () => '{"not":"array"}',
    homedir: () => STACK,
    now: () => new Date('2026-04-01T00:00:00.000Z')
  });
  assert.equal(inv.python.source, null);
  assert.ok(inv.python.attempts.some(a => a.tool === 'conda' && a.ok === false));
});

test('pip failure then uv success and docker image table', async () => {
  const pipFixture = fs.readFileSync(path.join(STACK, 'pip-list.json'), 'utf8');
  const inv = await inventoryHost({
    roots: [STACK],
    commands: name => ['pip', 'uv', 'docker'].includes(name),
    exec: (file, args) => {
      if (file === 'pip') return '{';
      if (file === 'uv') return pipFixture;
      if (file === 'docker') return 'REPOSITORY  TAG\nmy/vllm  0.6.0\n';
      return null;
    },
    now: () => new Date('2026-04-02T00:00:00.000Z')
  });
  assert.equal(inv.python.source, 'uv');
  assert.ok(parseDockerImagesText('REPOSITORY  TAG\nx  1\n').length >= 1);
  assert.ok(inv.containers.dockerImages.length >= 1);
});

test('inventory CLI single SBOM formats', async () => {
  const inventoryCmd = (await import('../packages/cli/commands/inventory.mjs')).default;
  const outDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ls-inv-cli2-'));
  class UsageError extends Error {}
  await inventoryCmd.run({path: STACK, sbom: 'cyclonedx', out: path.join(outDir, 'a'), force: true}, {UsageError});
  await inventoryCmd.run({path: STACK, sbom: 'spdx', out: path.join(outDir, 'b'), force: true}, {UsageError});
  assert.ok(fs.existsSync(path.join(outDir, 'a.cdx.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'b.spdx.json')));
  await fs.promises.rm(outDir, {recursive: true, force: true});
});

test('reporting schema renders minimal and rich inventories', async () => {
  const schema = (await import('../packages/reporting/schemas/inventory.mjs')).default;
  const minimal = schema.blocks({schema: INVENTORY_SCHEMA, summary: {}, runtimes: [], limitations: ['fixture']});
  assert.ok(minimal.some(b => b.t === 'verdict'));
  const rich = schema.blocks({
    schema: INVENTORY_SCHEMA,
    summary: {runtimesDetected: 1, pythonAiPackages: 1, nodeAiPackages: 1, composeImages: 1, dockerImages: 0, modelArtifacts: 1, componentCount: 3},
    runtimes: [{id: 'ollama', status: 'detected', version: '0.5.7', versionLabel: 'runtime-reported'}],
    python: {packages: [{name: 'torch', version: '2.4.0', label: 'runtime-reported'}]},
    node: {packages: [{name: 'ollama', version: '0.5.8', lockfile: 'package-lock.json'}]},
    containers: {composeImages: [{reference: 'ollama/ollama:0.5.7', source: 'docker-compose.yml', line: 1}]},
    gpuStack: {gpu: {status: 'detected'}, cuda: {driverVersion: '550', cudaVersion: '12.4'}},
    models: {artifacts: [{fileName: 'm.gguf', format: 'gguf', sizeBytes: 10, sha256: 'a'.repeat(64)}]},
    limitations: ['fixture']
  });
  assert.ok(rich.length > minimal.length);
});