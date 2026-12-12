// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
//
// Offline host inventory for local-AI stacks: runtimes, Python/Node deps, containers, GPU stack, model artifacts.
// Read-only probes and bounded file reads. No network except optional injectable loopback (default: skip).
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {assert, cleanText, seal, parseBounded, hash as sha256Hex} from './util.mjs';

export const INVENTORY_SCHEMA = 'localsutra.inventory.v1';

const MAX_TEXT = 262144;
const MAX_ROOTS = 16;
const MAX_WALK_ENTRIES = 8000;
const MAX_MODEL_FILES = 48;
const MAX_LOCKFILES = 32;
const MAX_COMPOSE = 24;
const CHEAP_HASH_BYTES = 1_048_576;
const SMALL_FILE_BYTES = 10_485_760;

const PY_AI_LIBS = new Set([
  'torch', 'transformers', 'llama-cpp-python', 'vllm', 'langchain', 'llama-index', 'gradio', 'mlflow', 'ray', 'onnxruntime'
]);

const NODE_AI_DEPS = new Set([
  'ollama', '@xenova/transformers', 'langchain', 'llama-index', 'onnxruntime-node', '@mlc-ai/web-llm'
]);

const MODEL_EXT = new Set(['.gguf', '.safetensors', '.pt', '.pkl', '.bin', '.ckpt', '.pickle']);
const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', '.tox', 'dist', 'build', '.next']);

const RUNTIME_DEFS = Object.freeze([
  {id: 'ollama', binaries: ['ollama'], versionArgs: [['--version']], loopbackPath: '/api/version'},
  {id: 'llama.cpp', binaries: ['llama-server', 'llama-cli', 'llama.cpp'], versionArgs: [['--version'], ['-v']]},
  {id: 'vllm', binaries: ['vllm'], versionArgs: [['--version']], pyModule: 'vllm'},
  {id: 'sglang', binaries: ['sglang'], versionArgs: [['--version']], pyModule: 'sglang'},
  {id: 'lm-studio', binaries: ['lmstudio', 'lms'], versionArgs: [['--version']]},
  {id: 'jan', binaries: ['jan'], versionArgs: [['--version']]},
  {id: 'localai', binaries: ['local-ai', 'localai'], versionArgs: [['version'], ['--version']]},
  {id: 'koboldcpp', binaries: ['koboldcpp', 'koboldcpp.exe'], versionArgs: [['--version']]},
  {id: 'text-generation-webui', binaries: ['text-generation-webui'], versionArgs: [['--version']], markers: ['text-generation-webui', 'oobabooga']},
  {id: 'open-webui', binaries: ['open-webui'], versionArgs: [['--version']], markers: ['open-webui']},
  {id: 'comfyui', binaries: ['comfyui'], versionArgs: [['--version']], markers: ['ComfyUI']},
  {id: 'mlc-llm', binaries: ['mlc_llm', 'mlc-chat'], versionArgs: [['--version']]},
  {id: 'tgi', binaries: ['text-generation-launcher'], versionArgs: [['--help']], markers: ['text-generation-inference']}
]);

const isText = t => typeof t === 'string' && t.length > 0 && t.length <= MAX_TEXT;
const unknown = reason => ({status: 'unknown', reason: cleanText(reason, 200)});
const detected = (extra = {}) => ({status: 'detected', ...extra});

function safeExec(exec, file, args) {
  if (typeof exec !== 'function' || typeof file !== 'string' || !/^[A-Za-z0-9._\\/:-]{1,64}$/.test(file)) return null;
  if (!Array.isArray(args)) return null;
  try {
    const out = exec(file, args.map(String));
    return isText(out) ? out.trim() : (out == null ? null : String(out).trim().slice(0, MAX_TEXT));
  } catch { return null; }
}

export function parseVersionLine(text) {
  if (!isText(text)) return null;
  const semver = text.match(/\b(\d+\.\d+\.\d+(?:[-+][\w.]+)?)\b/);
  if (semver) return cleanText(semver[1], 40);
  const build = text.match(/\bb(\d{3,6})\b/i);
  if (build) return `b${build[1]}`;
  const loose = text.match(/\b(\d+\.\d+(?:\.\d+)?)\b/);
  return loose ? cleanText(loose[1], 40) : cleanText(text.split(/\r?\n/)[0], 40);
}

export function parseOllamaVersionJson(text) {
  if (!isText(text)) return unknown('no JSON body');
  let body;
  try { body = parseBounded(text, {maxDepth: 8, maxArray: 200, maxString: 2000, maxValues: 500}); }
  catch (e) { return unknown(e.message); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return unknown('version JSON is not an object');
  const version = typeof body.version === 'string' ? cleanText(body.version, 40) : null;
  return version ? detected({version, label: 'runtime-reported'}) : unknown('version field missing');
}

export function parsePipListJson(text) {
  if (!isText(text)) return {ok: false, reason: 'empty pip list'};
  let data;
  try { data = parseBounded(text, {maxDepth: 6, maxArray: 5000, maxString: 200, maxValues: 15000}); }
  catch (e) { return {ok: false, reason: e.message}; }
  const list = Array.isArray(data) ? data : null;
  if (!list) return {ok: false, reason: 'pip list is not a JSON array'};
  const packages = [];
  for (const row of list.slice(0, 5000)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const name = typeof row.name === 'string' ? row.name.toLowerCase() : null;
    const version = typeof row.version === 'string' ? cleanText(row.version, 80) : null;
    if (name && version) packages.push({name, version, label: 'runtime-reported', purl: `pkg:pypi/${encodeURIComponent(name)}@${encodeURIComponent(version)}`});
  }
  return {ok: true, packages};
}

export function pickPythonAiPackages(packages) {
  return packages.filter(p => PY_AI_LIBS.has(p.name));
}

export function parseComposeImages(text, rel = 'docker-compose.yml') {
  if (!isText(text)) return [];
  const images = [];
  for (let i = 0; i < text.split(/\r?\n/).length && images.length < 64; i++) {
    const line = text.split(/\r?\n/)[i];
    const m = /^\s*image:\s*['"]?([^'"#\s]+)['"]?\s*$/i.exec(line);
    if (!m) continue;
    const raw = cleanText(m[1], 200);
    const [name, tag = 'latest'] = raw.includes(':') ? raw.split(':') : [raw, 'latest'];
    images.push({
      name: cleanText(name, 120),
      tag: cleanText(tag, 80),
      reference: raw,
      source: rel,
      line: i + 1,
      label: 'structural',
      purl: `pkg:docker/${cleanText(name, 120)}@${cleanText(tag, 80)}`
    });
  }
  return images;
}

export function parseDockerImagesText(text) {
  if (!isText(text)) return [];
  const out = [];
  for (const line of text.trim().split(/\r?\n/).slice(0, 200)) {
    const cols = line.trim().split(/\s{2,}/);
    if (cols.length < 2 || /^REPOSITORY/i.test(cols[0])) continue;
    const repo = cleanText(cols[0], 120);
    const tag = cleanText(cols[1], 80);
    if (!repo || repo === '<none>') continue;
    out.push({name: repo, tag, reference: `${repo}:${tag}`, label: 'runtime-reported', purl: `pkg:docker/${repo}@${tag}`});
  }
  return out;
}

export function parsePackageLockPackages(text, rel = 'package-lock.json') {
  if (!isText(text)) return {ok: false, reason: 'empty lockfile'};
  let data;
  try { data = parseBounded(text, {maxDepth: 24, maxArray: 20000, maxString: 400, maxValues: 80000}); }
  catch (e) { return {ok: false, reason: e.message}; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {ok: false, reason: 'lockfile root is not an object'};
  const lockVersion = typeof data.lockfileVersion === 'number' ? data.lockfileVersion : 'unknown';
  const packages = [];
  const pkgs = data.packages && typeof data.packages === 'object' ? data.packages : {};
  for (const [pkgPath, meta] of Object.entries(pkgs).slice(0, 15000)) {
    if (!meta || typeof meta !== 'object') continue;
    if (pkgPath === '') continue;
    const name = pkgPath.replace(/^node_modules\//, '').split('node_modules/').pop();
    const version = typeof meta.version === 'string' ? cleanText(meta.version, 80) : null;
    if (!name || !version) continue;
    const base = name.startsWith('@') ? name : name.split('/')[0];
    const entry = {
      name: cleanText(name, 160),
      version,
      lockfile: rel,
      label: 'structural',
      purl: `pkg:npm/${encodeURIComponent(name)}@${encodeURIComponent(version)}`
    };
    if (NODE_AI_DEPS.has(base) || NODE_AI_DEPS.has(name)) entry.aiRelevant = true;
    packages.push(entry);
  }
  return {ok: true, lockVersion, packages};
}

export function normalizeRoots(inputs, {cwd = process.cwd(), homedir = () => os.homedir()} = {}) {
  assert(inputs == null || Array.isArray(inputs), 'roots must be an array when provided');
  const raw = inputs?.length ? inputs : [cwd];
  assert(raw.length >= 1 && raw.length <= MAX_ROOTS, `roots must be 1..${MAX_ROOTS}`);
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    assert(typeof item === 'string' && item.length > 0 && item.length < 4096 && !item.includes('\0'), 'root path invalid');
    const resolved = path.resolve(item);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    out.push(resolved);
  }
  const home = homedir();
  const extras = [];
  if (home) {
    extras.push(path.join(home, '.ollama', 'models'));
    extras.push(process.env.HF_HOME ? path.join(process.env.HF_HOME, 'hub') : path.join(home, '.cache', 'huggingface', 'hub'));
  }
  for (const e of extras) {
    if (e && !seen.has(e)) { seen.add(e); out.push(e); }
  }
  return out.slice(0, MAX_ROOTS + 4);
}

function cheapFileDigest(fs, filePath, size) {
  const limit = size <= SMALL_FILE_BYTES ? size : CHEAP_HASH_BYTES;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(Number(limit));
    const read = fs.readSync(fd, buf, 0, limit, 0);
    const h = crypto.createHash('sha256').update(buf.subarray(0, read));
    if (size > limit) h.update(`;partial;size=${size}`);
    return {algorithm: 'sha256', hex: h.digest('hex'), bytesHashed: read, partial: size > limit, label: size > limit ? 'estimated' : 'measured'};
  } finally { fs.closeSync(fd); }
}

function walkBounded(fs, root, {onFile, onDir, max = MAX_WALK_ENTRIES} = {}) {
  let count = 0;
  const stack = [root];
  while (stack.length && count < max) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, {withFileTypes: true}); }
    catch { continue; }
    for (const ent of entries) {
      if (count >= max) break;
      const name = ent.name;
      if (name === '.' || name === '..') continue;
      if (name.includes('\0')) continue;
      const full = path.join(dir, name);
      count += 1;
      let st;
      try { st = fs.lstatSync(full); } catch { continue; }
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) {
        if (SKIP_DIRS.has(name)) continue;
        if (onDir?.(full, name) === false) continue;
        stack.push(full);
      } else if (st.isFile()) onFile?.(full, name, st);
    }
  }
  return count;
}

export async function probeRuntimeComponent(def, {commands, exec, env, fetchLoopback}) {
  const binHit = def.binaries.find(b => commands(b, {env}));
  let version = null;
  let versionSource = 'unknown';
  let binary = binHit ?? null;
  if (binHit) {
    for (const args of def.versionArgs ?? [['--version']]) {
      const out = safeExec(exec, binHit, args);
      const v = parseVersionLine(out);
      if (v) { version = v; versionSource = 'runtime-reported'; break; }
    }
  }
  if (!version && def.pyModule && commands('python', {env})) {
    const out = safeExec(exec, 'python', ['-m', def.pyModule, '--version']);
    const v = parseVersionLine(out);
    if (v) { version = v; versionSource = 'runtime-reported'; binary = 'python'; }
  }
  let loopback = null;
  if (def.loopbackPath && typeof fetchLoopback === 'function') {
    const host = env.OLLAMA_HOST || '127.0.0.1:11434';
    const m = String(host).match(/^(127\.0\.0\.1|\[::1\]|localhost):(\d{2,5})$/i);
    if (m) {
      try {
        const url = `http://${m[1] === '[::1]' ? '[::1]' : '127.0.0.1'}:${m[2]}${def.loopbackPath}`;
        const body = await fetchLoopback(url);
        const parsed = parseOllamaVersionJson(body);
        if (parsed.status === 'detected') {
          loopback = {endpoint: url, version: parsed.version, label: 'runtime-reported'};
          if (!version) { version = parsed.version; versionSource = 'runtime-reported'; }
        }
      } catch { /* optional */ }
    }
  }
  const markerHit = !binHit && def.markers?.some(m => commands(m, {env}));
  if (!binHit && !markerHit && !loopback && !version) {
    return {id: def.id, status: 'not_found', binary: null, version: null, label: 'unknown', evidence: []};
  }
  return {
    id: def.id,
    status: version || binHit || loopback ? 'detected' : 'present_version_unknown',
    binary: binary ? cleanText(binary, 40) : null,
    version: version ?? null,
    versionLabel: version ? versionSource : 'unknown',
    loopback,
    label: version ? versionSource : (binHit || loopback ? 'structural' : 'unknown'),
    evidence: [
      ...(binHit ? [{kind: 'path', detail: `${binHit} on PATH`, label: 'structural'}] : []),
      ...(loopback ? [{kind: 'loopback', detail: loopback.endpoint, label: loopback.label}] : [])
    ]
  };
}

export function detectPythonPackages({commands, exec, env}) {
  const attempts = [];
  if (commands('pip', {env})) {
    const out = safeExec(exec, 'pip', ['list', '--format=json']);
    const parsed = parsePipListJson(out ?? '');
    attempts.push({tool: 'pip', ...parsed});
    if (parsed.ok) return {source: 'pip', packages: pickPythonAiPackages(parsed.packages), allCount: parsed.packages.length, attempts};
  }
  if (commands('uv', {env})) {
    const out = safeExec(exec, 'uv', ['pip', 'list', '--format=json']);
    const parsed = parsePipListJson(out ?? '');
    attempts.push({tool: 'uv', ...parsed});
    if (parsed.ok) return {source: 'uv', packages: pickPythonAiPackages(parsed.packages), allCount: parsed.packages.length, attempts};
  }
  if (commands('conda', {env})) {
    const out = safeExec(exec, 'conda', ['list', '--json']);
    let data;
    try { data = out ? parseBounded(out, {maxDepth: 6, maxArray: 8000, maxString: 200, maxValues: 25000}) : null; } catch { data = null; }
    const packages = [];
    if (Array.isArray(data)) {
      for (const row of data.slice(0, 8000)) {
        if (!row || typeof row !== 'object') continue;
        const name = typeof row.name === 'string' ? row.name.toLowerCase() : null;
        const version = typeof row.version === 'string' ? cleanText(row.version, 80) : null;
        if (name && version) packages.push({name, version, label: 'runtime-reported', purl: `pkg:conda/${encodeURIComponent(name)}@${encodeURIComponent(version)}`});
      }
      attempts.push({tool: 'conda', ok: true, packages});
      return {source: 'conda', packages: pickPythonAiPackages(packages), allCount: packages.length, attempts};
    }
    attempts.push({tool: 'conda', ok: false, reason: 'conda list did not parse'});
  }
  return {source: null, packages: [], allCount: 0, attempts};
}

async function detectGpuStack({exec, commands, env, probes}) {
  const {detectAccelerators, parseNvidiaSmiHeader, runTool} = await import('./gpus.mjs');
  const platform = process.platform;
  const accel = detectAccelerators({platform, arch: process.arch, commands, exec: exec ?? runTool, probes});
  const gpu = accel.gpu ?? unknown('gpu probe missing');
  let cuda = null;
  let rocm = null;
  let oneapi = null;
  const nvidiaHeader = safeExec(exec ?? runTool, 'nvidia-smi', []);
  if (nvidiaHeader) {
    const h = parseNvidiaSmiHeader(nvidiaHeader);
    if (h.status === 'detected') cuda = {driverVersion: h.driverVersion, cudaVersion: h.cudaVersion, label: h.label};
  }
  const rocmOut = safeExec(exec ?? runTool, 'rocm-smi', ['--showproductname']);
  if (rocmOut && /AMD|gfx/i.test(rocmOut)) rocm = {label: 'runtime-reported', detail: cleanText(rocmOut.split(/\r?\n/)[0], 120)};
  const sycl = safeExec(exec ?? runTool, 'sycl-ls', []);
  if (sycl && /Level-Zero|OpenCL/i.test(sycl)) oneapi = {label: 'runtime-reported', detail: 'sycl-ls listed devices'};
  const metal = platform === 'darwin' && gpu.status === 'detected' && gpu.devices?.some(d => /apple/i.test(d.vendor ?? d.name ?? ''))
    ? {label: 'runtime-reported', detail: 'Metal GPU reported via Apple probes'} : null;
  return {gpu, npu: accel.npu ?? unknown('npu probe missing'), cuda, rocm, oneapi, metal, label: gpu.label ?? 'unknown'};
}

async function scanModelArtifact(file, fs, opts) {
  const st = fs.statSync(file);
  const ext = path.extname(file).toLowerCase();
  const base = {
    path: cleanText(file, 400),
    fileName: cleanText(path.basename(file), 120),
    sizeBytes: st.size,
    format: ext.replace(/^\./, '') || 'unknown',
    label: 'measured'
  };
  let digest = null;
  try { digest = cheapFileDigest(fs, file, st.size); } catch { digest = null; }
  if (ext === '.gguf' || ext === '.safetensors') {
    try {
      const {inspectModel} = await import('./gguf.mjs');
      const info = await inspectModel(file, {
        homedir: opts.homedir,
        env: opts.env,
        limits: {maxHeaderBytes: 2 * 1024 * 1024, maxSafetensorsHeader: 2 * 1024 * 1024}
      });
      return {
        ...base,
        sha256: info.sha256 ?? digest?.hex ?? null,
        sha256Label: info.sha256 ? 'measured-from-file' : digest?.label ?? 'unknown',
        quantisation: info.quantisation ?? null,
        architecture: info.architecture ?? null,
        parametersB: info.parametersB ?? null,
        source: info.source ?? null,
        schema: info.schema ?? null,
        digest
      };
    } catch (e) {
      return {...base, sha256: digest?.hex ?? null, sha256Label: digest?.label ?? 'unknown', error: cleanText(e.message, 200), digest};
    }
  }
  const pickle = ['.pt', '.pkl', '.bin', '.ckpt', '.pickle'].includes(ext);
  return {
    ...base,
    sha256: digest?.hex ?? null,
    sha256Label: digest?.label ?? 'unknown',
    pickle,
    note: pickle ? 'Pickle-family artifact; version and provenance are not verified here' : null,
    digest
  };
}

function scanOllamaManifests(fs, modelsDir, manifestEntries, limit = 24) {
  const manDir = path.join(modelsDir, 'manifests');
  if (!fs.existsSync(manDir)) return;
  walkBounded(fs, manDir, {
    max: 500,
    onFile: (full, name) => {
      if (manifestEntries.length >= limit) return;
      if (name !== name.toLowerCase() && !name.endsWith('.json')) { /* allow */ }
      let text;
      try { text = fs.readFileSync(full, 'utf8'); } catch { return; }
      if (text.length > 512_000) return;
      let data;
      try { data = parseBounded(text, {maxDepth: 12, maxArray: 200, maxString: 200, maxValues: 4000}); } catch { return; }
      const layers = Array.isArray(data?.layers) ? data.layers : [];
      const digests = layers.map(l => l?.digest).filter(Boolean).slice(0, 8);
      manifestEntries.push({
        kind: 'ollama-manifest',
        path: cleanText(full, 400),
        name: cleanText(path.basename(full), 80),
        layerDigests: digests.map(d => cleanText(d, 120)),
        label: 'structural'
      });
    }
  });
}

function scanHfCache(fs, hubRoot, entries, limit = 24) {
  if (!hubRoot || !fs.existsSync(hubRoot)) return;
  walkBounded(fs, hubRoot, {
    max: 1200,
    onDir: (full, name) => name.startsWith('models--') || name.startsWith('.'),
    onFile: (full, name, st) => {
      if (entries.length >= limit) return;
      if (name !== 'refs' && name !== 'config.json' && !name.endsWith('.safetensors')) return;
      entries.push({
        kind: 'huggingface-cache',
        path: cleanText(full, 400),
        fileName: cleanText(name, 80),
        sizeBytes: st.size,
        label: 'structural'
      });
    }
  });
}

function scanTree(fs, roots, state) {
  const lockNames = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml']);
  const composeRe = /^(docker-)?compose[\w.-]*\.ya?ml$/i;
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    walkBounded(fs, root, {
      onFile: (full, name, st) => {
        if (state.modelFiles.length < MAX_MODEL_FILES && MODEL_EXT.has(path.extname(name).toLowerCase())) state.modelFiles.push(full);
        if (state.lockfiles.length < MAX_LOCKFILES && lockNames.has(name)) state.lockfiles.push(full);
        if (state.composeFiles.length < MAX_COMPOSE && composeRe.test(name)) state.composeFiles.push(full);
      }
    });
  }
}

function purlRuntime(r) {
  if (!r.version) return `pkg:generic/${encodeURIComponent(r.id)}`;
  return `pkg:generic/${encodeURIComponent(r.id)}@${encodeURIComponent(r.version)}`;
}

function componentFromItem(item, type = 'library') {
  return {
    type,
    name: item.name ?? item.id ?? 'unknown',
    version: item.version ?? item.tag ?? undefined,
    purl: item.purl ?? (item.id ? purlRuntime(item) : undefined),
    properties: item.label ? [{name: 'localsutra:evidence-label', value: item.label}] : undefined
  };
}

export function toCycloneDx(inv) {
  assert(inv?.schema === INVENTORY_SCHEMA, 'inventory report required');
  const components = [];
  for (const r of inv.runtimes ?? []) {
    if (r.status === 'not_found') continue;
    components.push({
      type: 'application',
      name: r.id,
      version: r.version ?? undefined,
      purl: purlRuntime(r),
      properties: [{name: 'localsutra:evidence-label', value: r.versionLabel ?? r.label ?? 'unknown'}]
    });
  }
  for (const p of inv.python?.packages ?? []) components.push(componentFromItem(p, 'library'));
  for (const p of inv.node?.packages ?? []) if (p.aiRelevant) components.push(componentFromItem(p, 'library'));
  for (const c of inv.containers?.images ?? []) components.push({...componentFromItem(c, 'container'), version: c.tag});
  for (const m of inv.models?.artifacts ?? []) {
    components.push({
      type: 'file',
      name: m.fileName,
      version: m.sha256?.slice(0, 12),
      purl: `pkg:generic/${encodeURIComponent(m.fileName)}@${m.sizeBytes}`,
      hashes: m.sha256 ? [{alg: 'SHA-256', content: m.sha256}] : undefined,
      properties: [
        {name: 'localsutra:format', value: m.format},
        {name: 'localsutra:evidence-label', value: m.sha256Label ?? m.label ?? 'unknown'}
      ]
    });
  }
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${sha256Hex(inv.evidence?.sha256 ?? inv.collectedAt).slice(0, 8)}-4000-8000-${sha256Hex(String(inv.summary?.componentCount ?? 0)).slice(0, 12)}`,
    version: 1,
    metadata: {
      timestamp: inv.collectedAt,
      component: {
        type: 'application',
        name: 'localsutra-inventory',
        version: '0.4.0',
        purl: 'pkg:generic/localsutra-inventory@0.4.0'
      },
      properties: [{name: 'localsutra:schema', value: INVENTORY_SCHEMA}]
    },
    components
  };
}

export function toSpdx(inv) {
  assert(inv?.schema === INVENTORY_SCHEMA, 'inventory report required');
  const packages = [];
  for (const r of inv.runtimes ?? []) {
    if (r.status === 'not_found') continue;
    packages.push({
      SPDXID: `SPDXRef-${cleanText(r.id, 40).replace(/[^a-zA-Z0-9-]/g, '-')}`,
      name: r.id,
      versionInfo: r.version ?? 'NOASSERTION',
      downloadLocation: 'NOASSERTION',
      packageVerificationCode: r.version ? undefined : {packageVerificationCodeValue: 'NOASSERTION'},
      externalRefs: [{referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: purlRuntime(r)}],
      annotations: [{annotationType: 'OTHER', comment: `evidence-label: ${r.versionLabel ?? r.label ?? 'unknown'}`}]
    });
  }
  for (const p of inv.python?.packages ?? []) {
    packages.push({
      SPDXID: `SPDXRef-pypi-${cleanText(p.name, 60).replace(/[^a-zA-Z0-9-]/g, '-')}`,
      name: p.name,
      versionInfo: p.version,
      downloadLocation: 'NOASSERTION',
      externalRefs: [{referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: p.purl}]
    });
  }
  for (const p of inv.node?.packages ?? []) {
    if (!p.aiRelevant) continue;
    packages.push({
      SPDXID: `SPDXRef-npm-${cleanText(p.name, 60).replace(/[^a-zA-Z0-9.-]/g, '-')}`,
      name: p.name,
      versionInfo: p.version,
      downloadLocation: 'NOASSERTION',
      externalRefs: [{referenceCategory: 'PACKAGE-MANAGER', referenceType: 'purl', referenceLocator: p.purl}]
    });
  }
  return {
    spdxVersion: 'SPDX-3.0',
    dataLicense: 'CC0-1.0',
    SPDXID: 'SPDXRef-DOCUMENT',
    name: 'localsutra-inventory',
    creationInfo: {created: inv.collectedAt, creators: ['Tool: localsutra-inventory']},
    documentNamespace: `https://localsutra.local/spdx/${inv.evidence?.sha256 ?? inv.collectedAt}`,
    packages
  };
}

export function cycloneDxHasRequiredFields(bom) {
  if (!bom || typeof bom !== 'object') return false;
  if (bom.bomFormat !== 'CycloneDX' || bom.specVersion !== '1.6') return false;
  if (typeof bom.version !== 'number') return false;
  if (!bom.metadata || typeof bom.metadata !== 'object') return false;
  if (!bom.metadata.component || typeof bom.metadata.component.name !== 'string') return false;
  return Array.isArray(bom.components);
}

export async function inventoryHost(opts = {}) {
  const {
    exec: execOpt,
    commands: commandsOpt,
    fs = fsSync,
    env = process.env,
    now = () => new Date(),
    roots: rootsIn,
    homedir = () => os.homedir(),
    fetchLoopback = null,
    probes = {}
  } = opts;

  const {findCommand} = await import('./hardware.mjs');
  const {runTool} = await import('./gpus.mjs');
  const exec = execOpt ?? runTool;
  const commands = (name, ctx = {}) => {
    if (typeof commandsOpt === 'function') return commandsOpt(name, ctx);
    return findCommand(name, {env: ctx.env ?? env, platform: process.platform});
  };

  const roots = normalizeRoots(rootsIn, {cwd: process.cwd(), homedir});
  const runtimes = [];
  for (const def of RUNTIME_DEFS) runtimes.push(await probeRuntimeComponent(def, {commands, exec, env, fetchLoopback}));

  const python = detectPythonPackages({commands, exec, env});

  const state = {lockfiles: [], composeFiles: [], modelFiles: []};
  scanTree(fs, roots, state);

  const nodePackages = [];
  const lockSummaries = [];
  for (const lf of state.lockfiles) {
    let text;
    try {
      const st = fs.statSync(lf);
      if (st.size > 5_000_000) continue;
      text = fs.readFileSync(lf, 'utf8');
    } catch { continue; }
    if (path.basename(lf) === 'package-lock.json' || path.basename(lf) === 'npm-shrinkwrap.json') {
      const parsed = parsePackageLockPackages(text, path.relative(roots[0], lf) || path.basename(lf));
      lockSummaries.push({file: cleanText(lf, 400), ...parsed});
      if (parsed.ok) nodePackages.push(...parsed.packages.filter(p => p.aiRelevant));
    }
  }

  const composeImages = [];
  for (const cf of state.composeFiles) {
    let text;
    try { text = fs.readFileSync(cf, 'utf8'); } catch { continue; }
    composeImages.push(...parseComposeImages(text, path.relative(roots[0], cf) || path.basename(cf)));
  }

  let dockerImages = [];
  if (commands('docker', {env})) {
    const out = safeExec(exec, 'docker', ['images', '--format', '{{.Repository}}\t{{.Tag}}\t{{.ID}}']);
    if (out) dockerImages = parseDockerImagesText(out.split(/\r?\n/).map(l => l.replace(/\t/g, '  ')).join('\n'));
  }

  const containers = {
    composeFiles: state.composeFiles.map(f => cleanText(f, 400)),
    composeImages: composeImages.slice(0, 64),
    dockerImages: dockerImages.slice(0, 64),
    label: dockerImages.length || composeImages.length ? 'runtime-reported' : 'structural'
  };

  const gpuStack = await detectGpuStack({exec, commands, env, probes});

  const manifestEntries = [];
  const hfEntries = [];
  const hfHub = env.HF_HUB_CACHE
    ? path.resolve(String(env.HF_HUB_CACHE))
    : env.HF_HOME
      ? path.join(path.resolve(String(env.HF_HOME)), 'hub')
      : path.join(homedir(), '.cache', 'huggingface', 'hub');
  const ollamaModelsDir = env.OLLAMA_MODELS
    ? path.resolve(String(env.OLLAMA_MODELS))
    : path.join(homedir(), '.ollama', 'models');
  for (const root of roots) {
    if (root.endsWith(`${path.sep}.ollama${path.sep}models`) || root.includes(`${path.sep}.ollama${path.sep}models`)) scanOllamaManifests(fs, root, manifestEntries);
    if (root.includes('huggingface')) scanHfCache(fs, root, hfEntries);
  }
  if (!manifestEntries.length) scanOllamaManifests(fs, ollamaModelsDir, manifestEntries);
  if (!hfEntries.length) scanHfCache(fs, hfHub, hfEntries);

  const artifacts = [];
  for (const mf of state.modelFiles.slice(0, MAX_MODEL_FILES)) {
    try { artifacts.push(await scanModelArtifact(mf, fs, {homedir, env})); }
    catch (e) { artifacts.push({path: cleanText(mf, 400), error: cleanText(e.message, 200), label: 'unknown'}); }
  }

  const componentCount = runtimes.filter(r => r.status !== 'not_found').length
    + python.packages.length + nodePackages.length + composeImages.length + artifacts.length;

  const collectedAt = new Date(now()).toISOString();

  return seal({
    schema: INVENTORY_SCHEMA,
    collectedAt,
    source: 'read-only host probes and bounded file walks; no telemetry',
    roots: roots.map(r => cleanText(r, 400)),
    summary: {
      runtimesDetected: runtimes.filter(r => r.status !== 'not_found').length,
      pythonAiPackages: python.packages.length,
      nodeAiPackages: nodePackages.length,
      composeImages: composeImages.length,
      dockerImages: dockerImages.length,
      modelArtifacts: artifacts.length,
      componentCount,
      label: 'measured'
    },
    runtimes,
    python: {...python, label: python.source ? 'runtime-reported' : 'unknown'},
    node: {lockfiles: lockSummaries, packages: nodePackages, label: nodePackages.length ? 'structural' : 'unknown'},
    containers,
    gpuStack,
    models: {
      artifacts,
      ollamaManifests: manifestEntries,
      huggingFaceCache: hfEntries,
      label: artifacts.length ? 'measured' : 'structural'
    },
    limitations: [
      'Inventory lists what was found on this host at collection time. Absence is not proof a component is not installed elsewhere',
      'Versions come from CLI output, lockfiles or headers unless marked unknown. They are not compared to advisories in this command',
      'Docker and compose detection may miss rootless or remote engines. Images listed are what docker reported locally',
      'Model hashes may be partial for large files (first 1 MiB plus size). GGUF and safetensors metadata uses the bounded header parser only',
      'Pickle-family model files are listed but not executed or opcode-scanned here (see scan-model in Intel)',
      'Optional loopback version probes run only when an injectable fetch is supplied; default collection stays offline',
      'GPU stack reuse vendor parsers tested on fixtures; unknown hardware stays unknown, not absent'
    ]
  });
}