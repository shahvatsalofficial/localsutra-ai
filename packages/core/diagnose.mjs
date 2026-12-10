// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import os from 'node:os';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {assert, seal, hash, canonical, cleanText} from './util.mjs';

// Deterministic rule engine: "why is my local AI slow or failing?".
// Reads facts. Prints fix commands. NEVER runs them and never changes the system.

export const DIAGNOSE_SCHEMA = 'localsutra.diagnose.v1';
const GB = 1e9;
const MAX_FACTS_BYTES = 2_000_000;

// ---------- small total helpers ----------
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const num = (v, min = 0, max = 1e18) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null);
const str = (v, max = 120) => (typeof v === 'string' ? cleanText(v, max) : null);
const arr = (v, max = 64) => (Array.isArray(v) ? v.slice(0, max) : []);
const gb = b => `${(b / GB).toFixed(1)} GB`;
const ev = (text, label = 'measured') => ({text, label});

export function osName(platform) {
  const p = String(platform ?? '').toLowerCase();
  if (p === 'win32' || p === 'windows') return 'windows';
  if (p === 'darwin' || p === 'macos') return 'macos';
  if (p === 'linux') return 'linux';
  return 'unknown';
}

// dotted version compare: -1, 0, 1. Non numeric parts count as 0.
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(x => parseInt(x, 10) || 0), pb = String(b).split('.').map(x => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

// ---------- error catalogue ----------
// Known runtime error strings. `causes` is ordered: the first cause is the most likely one.
export const ERROR_CATALOGUE = Object.freeze([
  {code: 'cuda-oom', pattern: 'CUDA out of memory|cudaMalloc failed: out of memory|CUDA error: out of memory', example: 'CUDA out of memory', causes: ['vram-taken-by-other-apps', 'context-too-large', 'oversized-quantisation', 'ollama-max-loaded-models']},
  {code: 'cuda-malloc', pattern: 'cudaMalloc failed', example: 'cudaMalloc failed', causes: ['vram-taken-by-other-apps', 'model-will-not-load', 'context-too-large']},
  {code: 'system-memory', pattern: 'model requires more system memory|requires more system memory', example: 'model requires more system memory', causes: ['model-will-not-load', 'oversized-quantisation']},
  {code: 'addr-in-use', pattern: 'address already in use|EADDRINUSE|Only one usage of each socket address', example: 'address already in use', causes: ['port-conflict']},
  {code: 'runner-terminated', pattern: 'llama runner process has terminated', example: 'llama runner process has terminated', causes: ['model-will-not-load', 'driver-mismatch', 'vram-taken-by-other-apps']},
  {code: 'no-cuda-device', pattern: 'no CUDA-capable device|CUDA driver version is insufficient|ggml_cuda_init: failed', example: 'no CUDA-capable device', causes: ['driver-mismatch', 'wrong-runtime-build']},
  {code: 'conn-refused', pattern: 'ECONNREFUSED|connection refused', example: 'connection refused', causes: ['port-conflict']},
  {code: 'load-failed', pattern: 'failed to load model|unable to load model', example: 'failed to load model', causes: ['model-will-not-load']}
].map(e => Object.freeze({...e, re: new RegExp(e.pattern, 'i')})));

const CAUSE_WEIGHTS = [0.8, 0.55, 0.4, 0.3];

// Total: returns [{code, causes, text}] for the error strings that match the catalogue.
export function matchErrors(texts) {
  const hits = [];
  for (const raw of arr(texts, 32)) {
    const text = str(typeof raw === 'string' ? raw : '', 400);
    if (!text) continue;
    for (const entry of ERROR_CATALOGUE) if (entry.re.test(text)) hits.push({code: entry.code, causes: entry.causes, text});
  }
  return hits;
}

// ---------- driver table (minimal local copy) ----------
// Minimum NVIDIA driver for a CUDA runtime major, minor version compatibility. From the CUDA Toolkit
// release notes table. Verify against NVIDIA's current notes before relying on it.
export const MIN_DRIVER = Object.freeze({
  11: {linux: '450.80.02', windows: '452.39'},
  12: {linux: '525.60.13', windows: '527.41'},
  13: {linux: '580.65.06', windows: '580.65'}
});

export function localDriverCompat(driver, cudaVersion, osKey) {
  const major = parseInt(String(cudaVersion), 10);
  const row = MIN_DRIVER[major];
  if (!row || !/^\d+(\.\d+)*$/.test(String(driver)) || (osKey !== 'windows' && osKey !== 'linux')) return {known: false};
  const min = row[osKey];
  return {known: true, ok: compareVersions(driver, min) >= 0, minDriver: min, source: 'local table'};
}

async function loadDriverCompat() {
  try {
    const mod = await import('./gpus.mjs');
    return typeof mod.driverCompat === 'function' ? mod.driverCompat : null;
  } catch { return null; }
}

function driverVerdict(f) {
  const device = f.gpu.devices.find(d => d.driver);
  const cuda = f.runtimeBuild?.cudaVersion;
  if (!device || !cuda) return {known: false};
  const local = localDriverCompat(device.driver, cuda, f.os);
  if (typeof f.driverCompat === 'function') {
    try {
      const r = f.driverCompat(device.driver, cuda);
      if (isObj(r) && (r.ok === false || r.compatible === false)) return {known: true, ok: false, minDriver: str(String(r.minDriver ?? r.min ?? local.minDriver ?? 'unknown'), 40), source: 'gpus.mjs driverCompat', driver: device.driver, cuda};
      if (isObj(r) && (r.ok === true || r.compatible === true)) return {known: true, ok: true, source: 'gpus.mjs driverCompat', driver: device.driver, cuda};
    } catch { /* fall back to the local table */ }
  }
  return local.known ? {...local, driver: device.driver, cuda} : {known: false};
}

// ---------- facts normalisation ----------
function normaliseGpu(profile) {
  const g = isObj(profile?.gpu) ? profile.gpu : {};
  const devices = arr(g.devices, 16).filter(isObj).map(d => ({
    name: str(d.name, 80) ?? 'unknown', vramBytes: num(d.vramBytes), freeVramBytes: num(d.freeVramBytes), driver: str(d.driver, 40),
    throttleReasons: arr(d.throttleReasons ?? d.clocksThrottleReasons, 16).filter(x => typeof x === 'string').map(x => cleanText(x, 60).toLowerCase())
  }));
  const top = devices.reduce((a, b) => ((b.vramBytes ?? 0) > (a?.vramBytes ?? -1) ? b : a), null);
  const topLevel = arr(g.throttleReasons, 16).filter(x => typeof x === 'string').map(x => cleanText(x, 60).toLowerCase());
  return {
    status: g.status === 'detected' ? 'detected' : 'unknown', devices,
    vramBytes: num(g.vramBytes) ?? top?.vramBytes ?? null, freeVramBytes: num(g.freeVramBytes) ?? top?.freeVramBytes ?? null,
    throttleReasons: [...new Set([...topLevel, ...devices.flatMap(d => d.throttleReasons)])].sort()
  };
}

function normalisePlacement(raw) {
  if (!isObj(raw)) return null;
  const size = num(raw.sizeBytes), vram = num(raw.sizeVramBytes);
  let kind = ['full_gpu', 'partial', 'cpu_only'].includes(raw.kind) ? raw.kind : null;
  if (!kind && size && vram !== null) kind = vram === 0 ? 'cpu_only' : vram >= size * 0.99 ? 'full_gpu' : 'partial';
  if (!kind) return null;
  return {kind, gpuFraction: size && vram !== null ? Math.min(1, vram / size) : num(raw.gpuFraction, 0, 1), source: str(raw.source, 60) ?? 'supplied'};
}

function normaliseModel(m) {
  if (!isObj(m)) return null;
  return {
    id: str(m.id ?? m.name ?? m.source, 100), quantisation: str(m.quantisation, 30), bits: num(m.quantBitsPerWeightEffective, 0.5, 64),
    weightBytes: num(m.weightBytes), layers: num(m.layers, 1, 10000), embeddingLength: num(m.embeddingLength, 1, 1e6), headCount: num(m.headCount, 1, 1e5),
    headCountKv: num(m.headCountKv, 1, 1e5), headDim: num(m.headDim, 1, 1e5), contextLength: num(m.contextLength, 1, 1e8)
  };
}

function normaliseExactfit(e) {
  if (!isObj(e)) return null;
  const rawCat = e.verdict ?? e.fitCategory ?? e.category ?? e.fit?.category ?? e.fit?.fitCategory;
  return {category: str(String(rawCat ?? ''), 40) || null, contextTokens: num(e.contextTokens ?? e.inputs?.contextTokens, 1, 1e8), maxContext: num(e.maxContextThatFits, 0, 1e8)};
}

// Accepts the raw facts object (or sealed reports under their own keys) and returns the cleaned, bounded form.
export function normaliseFacts(raw) {
  assert(isObj(raw), 'Facts must be a JSON object');
  assert(Buffer.byteLength(JSON.stringify(raw)) <= MAX_FACTS_BYTES, 'Facts are too large');
  const hw = raw.hardware ?? raw.profile ?? null;
  const profile = isObj(hw?.profile) ? hw.profile : isObj(hw) ? hw : {};
  const sys = isObj(raw.system) ? raw.system : {};
  const env = {};
  if (isObj(raw.env)) for (const k of ['OLLAMA_NUM_PARALLEL', 'OLLAMA_MAX_LOADED_MODELS', 'OLLAMA_KEEP_ALIVE', 'OLLAMA_FLASH_ATTENTION', 'OLLAMA_HOST', 'OLLAMA_KV_CACHE_TYPE']) {
    if (typeof raw.env[k] === 'string') env[k] = cleanText(raw.env[k], 40);
  }
  const runtime = isObj(raw.runtime) ? raw.runtime : null;
  const inference = isObj(raw.inference) ? raw.inference : null;
  const samples = arr(inference?.samples, 10).filter(isObj).map(s => ({phase: str(s.phase, 30), wallMs: num(s.wallMs, 0, 1e9)}));
  const build = isObj(raw.runtimeBuild) ? {name: str(raw.runtimeBuild.name, 40), backend: str(raw.runtimeBuild.backend, 20)?.toLowerCase() ?? 'unknown', cudaVersion: str(raw.runtimeBuild.cudaVersion, 12)} : null;
  const settings = isObj(raw.settings) ? {contextTokens: num(raw.settings.contextTokens, 1, 1e8), kvQuant: ['f16', 'q8_0', 'q4_0'].includes(raw.settings.kvQuant) ? raw.settings.kvQuant : 'f16'} : {contextTokens: null, kvQuant: 'f16'};
  return {
    os: osName(raw.os ?? profile.os), collected: raw.collected === 'live' ? 'live' : 'file',
    ramBytes: num(profile.ramBytes), freeRamBytes: num(profile.freeRamBytes), gpu: normaliseGpu(profile),
    model: normaliseModel(raw.model), exactfit: normaliseExactfit(raw.exactfit ?? raw.fit),
    runtime: runtime ? {kind: str(runtime.runtime, 20), status: str(runtime.status, 30), failureCode: str(runtime.failureCode, 30), endpoint: str(runtime.endpoint, 100), port: (() => { try { return Number(new URL(runtime.endpoint).port) || null; } catch { return null; } })()} : null,
    inference: inference ? {samples} : null, measure: isObj(raw.measure) ? {present: true, schema: str(raw.measure.schema, 40)} : null,
    placement: normalisePlacement(raw.placement ?? runtime?.placement),
    loadedModels: Array.isArray(raw.loadedModels) ? raw.loadedModels.slice(0, 16).map(x => str(typeof x === 'string' ? x : x?.name, 80)).filter(Boolean) : null,
    gpuProcesses: arr(raw.gpuProcesses, 16).filter(isObj).map(p => ({name: str(p.name, 60) ?? 'unknown', usedBytes: num(p.usedBytes)})),
    runtimeBuild: build, settings, env,
    system: {
      swapTotalBytes: num(sys.swapTotalBytes), swapUsedBytes: num(sys.swapUsedBytes), onBattery: typeof sys.onBattery === 'boolean' ? sys.onBattery : null,
      powerPlan: str(sys.powerPlan, 60), throttleReasons: arr(sys.throttleReasons, 16).filter(x => typeof x === 'string').map(x => cleanText(x, 60).toLowerCase())
    },
    listeningPorts: Array.isArray(raw.listeningPorts) ? raw.listeningPorts.slice(0, 200).filter(isObj).map(p => ({port: num(p.port, 1, 65535), address: str(p.address, 45) ?? 'unknown', process: str(p.process, 60)})).filter(p => p.port) : null,
    errors: arr(raw.errors, 32).filter(x => typeof x === 'string').map(x => cleanText(x, 400)),
    driverCompat: typeof raw.driverCompat === 'function' ? raw.driverCompat : null
  };
}

// ---------- rule helpers ----------
const lab = f => (f.collected === 'live' ? 'measured' : 'user-supplied');
const throttleThermal = r => /thermal|hw_slowdown/.test(r);
const throttlePower = r => /power/.test(r);
const hasGpu = f => f.gpu.status === 'detected' && f.gpu.devices.length > 0;
const gpuFree = f => (hasGpu(f) && f.gpu.freeVramBytes > 0 ? f.gpu.freeVramBytes : null);
// Memory the model has to fit into: free VRAM when a GPU is detected, otherwise free RAM.
const avail = f => gpuFree(f) ?? f.freeRamBytes;
const loadedCount = f => (f.loadedModels ? f.loadedModels.length : null);

export function kvBytes(m, ctx, quant = 'f16') {
  if (!m?.layers || !m.headCountKv || !ctx) return null;
  const headDim = m.headDim ?? (m.embeddingLength && m.headCount ? m.embeddingLength / m.headCount : null);
  if (!headDim) return null;
  const bytes = {f16: 2, q8_0: 1.0625, q4_0: 0.5625}[quant] ?? 2;
  return 2 * m.layers * m.headCountKv * headDim * ctx * bytes;
}

export function parseDurationSeconds(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (/^-\d+$/.test(s) || s === 'inf' || s === 'infinity') return Infinity;
  const m = s.match(/^(\d+(?:\.\d+)?)(ms|s|m|h)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'ms' ? n / 1000 : m[2] === 'm' ? n * 60 : m[2] === 'h' ? n * 3600 : n;
}

const ollamaEnv = (name, value) => ({
  windows: [`setx ${name} ${value}`, '# then quit Ollama from the system tray and start it again'],
  linux: ['sudo systemctl edit ollama.service', `# add under [Service]:  Environment="${name}=${value}"`, 'sudo systemctl daemon-reload', 'sudo systemctl restart ollama', `# without systemd:  ${name}=${value} ollama serve`],
  macos: [`launchctl setenv ${name} ${value}`, '# then quit the Ollama menu bar app and open it again']
});
const same = cmds => ({windows: cmds, linux: cmds, macos: cmds});
const m = (confidence, evidence) => ({matched: true, confidence, evidence});
const NO = {matched: false, confidence: 0, evidence: []};

const SEVERITY = {critical: 3, high: 2, medium: 1, low: 0};

// ---------- rules ----------
export const RULES = Object.freeze([
  {
    id: 'model-spilled-to-cpu', title: 'Model is partly or fully running on the CPU', severity: 'high',
    means: 'The runtime placed some or all model layers in system memory instead of GPU memory. Generation then runs at the speed of system RAM, which is far slower than VRAM.',
    confirm: ['Run `ollama ps` and read the PROCESSOR column (for example "100% GPU", or a CPU/GPU split).', 'For llama.cpp, read the "offloaded N/M layers to GPU" line in the start-up log.'],
    cause: 'The weights plus the KV cache do not fit in free GPU memory, so the runtime offloaded only part of the model (or none).',
    fix: same(['ollama ps', '# lower the context so the KV cache shrinks:  ollama run <model>  then  /set parameter num_ctx 4096', '# or choose a smaller quantisation:  ollama pull <model>:<smaller-quant-tag>', '# llama.cpp: llama-server -m <model.gguf> -ngl 99 -c 4096']),
    expect: '`ollama ps` shows the model at 100% GPU and generation speed rises. If it still splits, the model needs a smaller quantisation or a shorter context.',
    test(f) {
      const p = f.placement;
      if (!p || p.kind === 'full_gpu') return NO;
      if (p.kind === 'cpu_only' && !hasGpu(f)) return NO;
      const frac = p.gpuFraction === null ? 'fraction unknown' : `${Math.round(p.gpuFraction * 100)}% of the model in GPU memory`;
      if (p.kind === 'cpu_only') return m(f.runtimeBuild?.backend === 'cpu' ? 0.6 : 0.9, [ev(`Placement is CPU only although a GPU is present (${frac})`, 'runtime-reported')]);
      return m(0.9, [ev(`Placement is partial: ${frac}`, 'runtime-reported')]);
    }
  },
  {
    id: 'swap-in-use', title: 'The system is swapping memory to disk', severity: 'high',
    means: 'The operating system moved memory pages to the swap file or partition. Disk is orders of magnitude slower than RAM, so token generation stalls.',
    confirm: ['Linux: `free -h` and `swapon --show`.', 'macOS: `sysctl vm.swapusage`.', 'Windows does not expose the same figure here; check Task Manager, Performance, Memory, "Committed".'],
    cause: 'Running programs together need more memory than the machine has, or the model loaded with mmap pages that no longer fit.',
    fix: {
      windows: ['Get-Process | Sort-Object WS -Descending | Select-Object -First 10 Name,@{n="WS_MB";e={[int]($_.WS/1MB)}}', '# close the large programs you do not need, then reload the model'],
      linux: ['free -h', 'swapon --show', 'ps aux --sort=-rss | head -n 10', '# close large programs, or choose a smaller model or quantisation'],
      macos: ['sysctl vm.swapusage', 'vm_stat', 'top -o mem -l 1 -n 10', '# close large programs, or choose a smaller model or quantisation']
    },
    expect: 'Swap used falls towards zero after the large programs are closed, and generation speed recovers.',
    test(f) {
      const used = f.system.swapUsedBytes;
      if (used === null || used < 256 * 1024 * 1024) return NO;
      const lowFree = f.ramBytes && f.freeRamBytes !== null && f.freeRamBytes < 0.1 * f.ramBytes;
      const e = [ev(`Swap in use: ${gb(used)}${f.system.swapTotalBytes ? ` of ${gb(f.system.swapTotalBytes)}` : ''}`, lab(f))];
      if (lowFree) e.push(ev(`Free RAM is ${gb(f.freeRamBytes)} of ${gb(f.ramBytes)}`));
      return m(used >= GB || lowFree ? 0.8 : 0.5, e);
    }
  },
  {
    id: 'thermal-throttling', title: 'The GPU is slowing down because of heat', severity: 'high',
    means: 'The GPU reduced its clock speed to stay below a temperature limit. Speed drops during long generations even though the model fits.',
    confirm: ['`nvidia-smi -q -d PERFORMANCE` and look for "Active" under thermal slowdown reasons.', 'Watch `nvidia-smi --query-gpu=temperature.gpu,clocks.sm --format=csv -l 2` while generating.'],
    cause: 'Poor airflow, dust, a hot room or a laptop chassis forced the GPU to lower its clocks.',
    fix: {
      windows: ['nvidia-smi -q -d PERFORMANCE', 'nvidia-smi --query-gpu=temperature.gpu,clocks.sm --format=csv -l 2', '# clean vents, raise the fan curve in your vendor tool, use a cooling stand'],
      linux: ['nvidia-smi -q -d PERFORMANCE', 'nvidia-smi --query-gpu=temperature.gpu,clocks.sm --format=csv -l 2', '# clean vents, check case airflow and fan curves'],
      macos: ['sudo powermetrics --samplers thermal -n 1', '# improve airflow; avoid running on soft surfaces']
    },
    expect: 'Temperature stays lower and the SM clock stays steady during generation, so tokens per second stops falling over time.',
    test(f) {
      const r = [...f.gpu.throttleReasons, ...f.system.throttleReasons].filter(throttleThermal);
      return r.length ? m(0.9, [ev(`GPU throttle reasons include: ${[...new Set(r)].join(', ')}`, lab(f))]) : NO;
    }
  },
  {
    id: 'power-throttling', title: 'The GPU is limited by its power cap', severity: 'medium',
    means: 'The GPU hit its power limit and lowered its clocks to stay under it.',
    confirm: ['`nvidia-smi -q -d PERFORMANCE` and look for "SW Power Cap" or "HW Power Brake Slowdown" marked Active.'],
    cause: 'The board power limit is low, the power supply or laptop adapter is too small, or a vendor profile caps power.',
    fix: {
      windows: ['nvidia-smi -q -d POWER', '# show the allowed range, then (administrator, within the printed range):', 'nvidia-smi -pl <watts>'],
      linux: ['nvidia-smi -q -d POWER', '# show the allowed range, then (root, within the printed range):', 'sudo nvidia-smi -pl <watts>'],
      macos: ['pmset -g custom', '# use the power adapter that came with the machine']
    },
    expect: 'The power-cap reason stops showing as Active under load and clocks rise. Heat and power draw rise too.',
    test(f) {
      const r = [...f.gpu.throttleReasons, ...f.system.throttleReasons].filter(x => throttlePower(x) && !throttleThermal(x));
      return r.length ? m(0.75, [ev(`GPU throttle reasons include: ${[...new Set(r)].join(', ')}`, lab(f))]) : NO;
    }
  },
  {
    id: 'battery-or-power-saver', title: 'The laptop is on battery or in a power-saver mode', severity: 'medium',
    means: 'The operating system limits CPU and GPU clocks to save battery. Local models slow down noticeably.',
    confirm: ['Windows: `powercfg /getactivescheme`.', 'macOS: `pmset -g batt`.', 'Linux: `powerprofilesctl get` and `cat /sys/class/power_supply/BAT*/status`.'],
    cause: 'The machine runs on battery power, or the active power plan favours battery life.',
    fix: {
      windows: ['powercfg /getactivescheme', 'powercfg /list', 'powercfg /setactive SCHEME_MIN', '# SCHEME_MIN is the High performance plan. Plug in the charger.'],
      linux: ['powerprofilesctl get', 'powerprofilesctl set performance', '# plug in the charger'],
      macos: ['pmset -g batt', 'sudo pmset -b lowpowermode 0', '# plug in the charger']
    },
    expect: 'On power and a performance plan, clock speeds are no longer capped and generation speed rises.',
    test(f) {
      const e = [];
      if (f.system.onBattery === true) e.push(ev('The machine reports it is running on battery', lab(f)));
      if (f.system.powerPlan && /saver|battery|low power/i.test(f.system.powerPlan)) e.push(ev(`Active power plan: ${f.system.powerPlan}`, lab(f)));
      return e.length ? m(e.length > 1 ? 0.85 : 0.7, e) : NO;
    }
  },
  {
    id: 'vram-taken-by-other-apps', title: 'Other programs are holding the GPU memory', severity: 'high',
    means: 'Most of the GPU memory is already in use by something other than the model, so the model cannot be placed on the GPU.',
    confirm: ['`nvidia-smi` and read "Memory-Usage" with no model loaded.', '`nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv`.'],
    cause: 'Browsers, games, video tools, a second model server or a remote desktop session hold GPU memory.',
    fix: {
      windows: ['nvidia-smi', 'nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv', 'Get-Process -Id <pid>', '# close the program you do not need, or:  Stop-Process -Id <pid>'],
      linux: ['nvidia-smi', 'nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv', 'ps -p <pid> -o pid,comm', '# close the program you do not need, or:  kill <pid>'],
      macos: ['sudo powermetrics --samplers gpu_power -n 1', '# close graphics-heavy programs; Apple GPUs share system memory']
    },
    expect: 'Free VRAM rises close to the total and the model can be offloaded to the GPU on the next load.',
    test(f) {
      if (!hasGpu(f) || !f.gpu.vramBytes || f.gpu.freeVramBytes === null) return NO;
      const taken = 1 - f.gpu.freeVramBytes / f.gpu.vramBytes;
      if (taken < 0.4) return NO;
      const loaded = loadedCount(f);
      if (f.placement || (loaded !== null && loaded > 0)) return NO;
      const e = [ev(`Free VRAM ${gb(f.gpu.freeVramBytes)} of ${gb(f.gpu.vramBytes)} (${Math.round(taken * 100)}% in use)`)];
      if (loaded === 0) e.push(ev('No model is loaded in the runtime', 'user-supplied'));
      for (const p of f.gpuProcesses.slice(0, 5)) e.push(ev(`GPU process: ${p.name}${p.usedBytes ? ` (${gb(p.usedBytes)})` : ''}`, 'measured'));
      return m(loaded === 0 || f.gpuProcesses.length ? 0.85 : 0.55, e);
    }
  },
  {
    id: 'context-too-large', title: 'The context window is too large for the memory', severity: 'high',
    means: 'The KV cache grows with the context length. A very long context can push a model that fits out of GPU or system memory.',
    confirm: ['Check the `num_ctx` value you set (`ollama show <model>` lists parameters).', 'Compare `localsutra` exact-fit output for several context sizes.'],
    cause: 'The requested context needs more KV cache memory than is free once the weights are loaded.',
    fix: {
      windows: ['ollama run <model>', '# inside: /set parameter num_ctx 8192', '# or in a Modelfile:  PARAMETER num_ctx 8192'],
      linux: ['ollama run <model>', '# inside: /set parameter num_ctx 8192', '# llama.cpp:  llama-server -m <model.gguf> -c 8192', '# optional: halve the KV cache with flash attention + OLLAMA_KV_CACHE_TYPE=q8_0'],
      macos: ['ollama run <model>', '# inside: /set parameter num_ctx 8192', '# llama.cpp:  llama-server -m <model.gguf> -c 8192']
    },
    expect: 'The model stays fully on the GPU at the lower context. Pick the largest context that still fits.',
    test(f) {
      const ctx = f.settings.contextTokens ?? f.exactfit?.contextTokens ?? null;
      if (!ctx) return NO;
      const e = [];
      let c = 0;
      if (f.exactfit?.maxContext !== null && f.exactfit?.maxContext !== undefined && f.exactfit.maxContext > 0 && ctx > f.exactfit.maxContext) {
        e.push(ev(`Requested context ${ctx} tokens is above the largest context that fits (${f.exactfit.maxContext}) in the exact-fit report`, 'estimated'));
        c = 0.9;
      }
      const kv = kvBytes(f.model, ctx, f.settings.kvQuant), a = avail(f);
      if (kv !== null && f.model.weightBytes && a) {
        const w = f.model.weightBytes * 1.05;
        if (w <= a && w + kv > a) { e.push(ev(`Weights ${gb(f.model.weightBytes)} fit in ${gb(a)} free, but the ${gb(kv)} KV cache at ${ctx} tokens (${f.settings.kvQuant}) does not`, 'estimated')); c = Math.max(c, 0.8); }
      }
      if (f.model?.contextLength && ctx > f.model.contextLength) { e.push(ev(`Requested context ${ctx} is above the model's trained context ${f.model.contextLength}`, 'runtime-reported')); c = Math.max(c, 0.5); }
      return c ? m(c, e) : NO;
    }
  },
  {
    id: 'oversized-quantisation', title: 'The quantisation is larger than this machine needs', severity: 'medium',
    means: 'A high-precision file (F16, F32, Q8) uses two to four times the memory of a 4-bit file. The model may no longer fit the GPU although a smaller quantisation would.',
    confirm: ['`ollama show <model>` prints the quantisation.', '`localsutra` model inspection prints the effective bits per weight.'],
    cause: 'The installed file stores weights with many bits each, so it overflows free memory.',
    fix: same(['ollama show <model>', 'ollama pull <model>:<q4-or-q5-tag>', '# list the tags on the model page of the Ollama library, then pick a 4-bit or 5-bit one']),
    expect: 'The 4-bit file is roughly a third to a quarter of the F16 size and loads fully on the GPU. Quality can drop slightly; compare outputs.',
    test(f) {
      const mo = f.model;
      if (!mo?.bits || mo.bits < 7.5 || !mo.weightBytes) return NO;
      const a = avail(f);
      if (!a || mo.weightBytes <= 0.6 * a) return NO;
      const small = mo.weightBytes * 4.85 / mo.bits;
      if (small > 0.7 * a) return NO;
      return m(f.placement && f.placement.kind !== 'full_gpu' ? 0.85 : 0.8, [ev(`${mo.quantisation ?? 'quantisation'} uses about ${mo.bits.toFixed(1)} bits per weight; weights are ${gb(mo.weightBytes)} against ${gb(a)} free`, 'runtime-reported'), ev(`A 4-bit file of this model would be about ${gb(small)}`, 'estimated')]);
    }
  },
  {
    id: 'driver-mismatch', title: 'The GPU driver is too old for the CUDA runtime', severity: 'critical',
    means: 'The runtime was built for a CUDA version that needs a newer NVIDIA driver, so it cannot start the GPU and falls back to the CPU or fails.',
    confirm: ['`nvidia-smi` prints the driver version and the highest CUDA version it supports.'],
    cause: 'The installed NVIDIA driver is older than the minimum driver for the CUDA runtime the build uses.',
    fix: {
      windows: ['nvidia-smi', '# install a newer driver from https://www.nvidia.com/Download/index.aspx , then restart the runtime'],
      linux: ['nvidia-smi', 'sudo ubuntu-drivers devices', 'sudo ubuntu-drivers autoinstall', '# other distributions: install the driver package of your distribution, then reboot'],
      macos: ['# CUDA is not available on macOS. Apple Silicon uses Metal and needs no driver.']
    },
    expect: '`nvidia-smi` shows a driver at or above the minimum, and the runtime lists the GPU as a compute device.',
    test(f) {
      const v = driverVerdict(f);
      if (!v.known || v.ok) return NO;
      return m(0.9, [ev(`Driver ${v.driver} is below the minimum ${v.minDriver} for CUDA ${v.cuda} (${v.source})`, 'estimated')]);
    }
  },
  {
    id: 'wrong-runtime-build', title: 'The runtime build has no GPU support', severity: 'high',
    means: 'The installed runtime is a CPU-only build, so it never uses the GPU even though one is present.',
    confirm: ['llama.cpp: `llama-server --list-devices` shows no GPU device.', 'Ollama: `ollama ps` shows the model at 100% CPU and the server log lists no GPU.'],
    cause: 'A CPU-only llama.cpp build or package was installed, or the GPU backend library failed to load.',
    fix: {
      windows: ['llama-server --list-devices', '# download the CUDA (or Vulkan) release zip of llama.cpp, or reinstall Ollama from https://ollama.com/download'],
      linux: ['llama-server --list-devices', 'cmake -B build -DGGML_CUDA=ON', 'cmake --build build --config Release', '# or reinstall Ollama'],
      macos: ['llama-server --list-devices', 'cmake -B build', 'cmake --build build --config Release', '# Metal is enabled by default on Apple Silicon builds']
    },
    expect: 'The device list shows the GPU, and the log reports layers offloaded to it.',
    test(f) {
      const b = f.runtimeBuild;
      if (!b || b.backend !== 'cpu') return NO;
      const appleSilicon = f.os === 'macos' && f.gpu.status !== 'detected';
      if (!hasGpu(f) && !appleSilicon) return NO;
      return m(hasGpu(f) ? 0.9 : 0.7, [ev(`Runtime ${b.name ?? 'build'} is a CPU backend`, 'user-supplied'), ev(hasGpu(f) ? `GPU detected: ${f.gpu.devices[0].name}` : 'Apple Silicon host (GPU not probed)', hasGpu(f) ? 'measured' : 'estimated')]);
    }
  },
  {
    id: 'ollama-num-parallel', title: 'OLLAMA_NUM_PARALLEL multiplies KV cache memory', severity: 'medium',
    means: 'Each parallel request slot gets its own context, so the KV cache is multiplied by OLLAMA_NUM_PARALLEL.',
    confirm: ['Windows: `echo %OLLAMA_NUM_PARALLEL%`. Linux and macOS: `echo $OLLAMA_NUM_PARALLEL`.', '`ollama ps` after loading shows the loaded size, including that cache.'],
    cause: 'A value above 1 reserves memory for several simultaneous chats, which can push the model off the GPU.',
    fix: ollamaEnv('OLLAMA_NUM_PARALLEL', 1),
    expect: 'The loaded size in `ollama ps` shrinks and the model fits on the GPU again. Only one request is then served at a time.',
    test(f) {
      const n = Number(f.env.OLLAMA_NUM_PARALLEL);
      if (!Number.isInteger(n) || n < 2) return NO;
      const e = [ev(`OLLAMA_NUM_PARALLEL=${n}`, lab(f))];
      const ctx = f.settings.contextTokens ?? 4096, kv = kvBytes(f.model, ctx, f.settings.kvQuant), a = avail(f);
      let c = 0.4;
      if (kv !== null && f.model.weightBytes && a) {
        e.push(ev(`KV cache grows from ${gb(kv)} to ${gb(kv * n)} at ${ctx} tokens`, 'estimated'));
        if (f.model.weightBytes * 1.05 + kv <= a && f.model.weightBytes * 1.05 + kv * n > a) { e.push(ev(`${gb(a)} is free, so the multiplied cache no longer fits`, 'estimated')); c = 0.85; }
      }
      if (f.placement && f.placement.kind !== 'full_gpu') { e.push(ev('The model is not fully on the GPU', 'runtime-reported')); c = Math.max(c, 0.6); }
      return m(c, e);
    }
  },
  {
    id: 'ollama-max-loaded-models', title: 'Several models are kept loaded at once', severity: 'medium',
    means: 'OLLAMA_MAX_LOADED_MODELS lets more than one model stay in memory, so models compete for the same GPU memory.',
    confirm: ['`ollama ps` lists every model currently loaded.', 'Check `OLLAMA_MAX_LOADED_MODELS` in the environment of the Ollama service.'],
    cause: 'More than one model is resident, so each one gets less GPU memory and may spill to the CPU.',
    fix: ollamaEnv('OLLAMA_MAX_LOADED_MODELS', 1),
    expect: 'Only one model stays loaded; it gets all the free GPU memory and `ollama ps` shows it fully on the GPU.',
    test(f) {
      const n = Number(f.env.OLLAMA_MAX_LOADED_MODELS), loaded = loadedCount(f);
      if (!Number.isInteger(n) || n < 2) return NO;
      const e = [ev(`OLLAMA_MAX_LOADED_MODELS=${n}`, lab(f))];
      if (loaded !== null && loaded > 1) {
        e.push(ev(`${loaded} models are loaded: ${f.loadedModels.join(', ')}`, 'runtime-reported'));
        return m(f.placement && f.placement.kind !== 'full_gpu' ? 0.8 : 0.6, e);
      }
      return m(0.3, e);
    }
  },
  {
    id: 'ollama-keep-alive', title: 'The model is unloaded too quickly and reloaded each time', severity: 'low',
    means: 'OLLAMA_KEEP_ALIVE controls how long an idle model stays in memory. A short value makes each new request pay the full load time.',
    confirm: ['Compare the first and later runs of `localsutra infer`: a much slower first run is the load time.', '`ollama ps` shows the "UNTIL" time of a loaded model.'],
    cause: 'The keep-alive time is shorter than the gap between your requests.',
    fix: ollamaEnv('OLLAMA_KEEP_ALIVE', '30m'),
    expect: 'The model stays loaded between requests, so the first reply after a pause is no longer slow.',
    test(f) {
      const s = parseDurationSeconds(f.env.OLLAMA_KEEP_ALIVE ?? '');
      if (s === null || s === Infinity || s >= 300) return NO;
      const samples = f.inference?.samples ?? [];
      const cold = samples.find(x => x.phase && /cold|first/.test(x.phase) && x.wallMs), warm = samples.filter(x => x.phase === 'warm' && x.wallMs).map(x => x.wallMs);
      if (!cold || !warm.length) return NO;
      const med = warm.sort((a, b) => a - b)[Math.floor(warm.length / 2)];
      const ratio = cold.wallMs / med;
      if (ratio < 3) return NO;
      return m(0.7, [ev(`OLLAMA_KEEP_ALIVE=${f.env.OLLAMA_KEEP_ALIVE}`, lab(f)), ev(`First run took ${ratio.toFixed(1)} times the median warm run`, 'measured')]);
    }
  },
  {
    id: 'flash-attention-off', title: 'Flash attention is off while memory is tight', severity: 'low',
    means: 'Flash attention reduces the memory used by attention and allows a quantised KV cache. Without it a long context costs more memory.',
    confirm: ['Check `OLLAMA_FLASH_ATTENTION` in the environment of the Ollama service.', 'llama.cpp: check for the `-fa` option in the start command.'],
    cause: 'Flash attention is not enabled and the context is large enough that memory is under pressure.',
    fix: ollamaEnv('OLLAMA_FLASH_ATTENTION', 1),
    expect: 'Memory used by the KV cache falls (more so with OLLAMA_KV_CACHE_TYPE=q8_0), so a longer context or the whole model fits the GPU. Not every model or GPU supports it.',
    test(f) {
      const v = (f.env.OLLAMA_FLASH_ATTENTION ?? '').toLowerCase();
      if (v === '1' || v === 'true') return NO;
      const ctx = f.settings.contextTokens ?? f.exactfit?.contextTokens ?? null;
      if (!ctx || ctx < 8192) return NO;
      const kv = kvBytes(f.model, ctx, f.settings.kvQuant), a = avail(f);
      const squeezed = (kv !== null && a && kv > 0.25 * a) || (f.placement && f.placement.kind !== 'full_gpu');
      if (!squeezed) return NO;
      return m(0.5, [ev(v ? `OLLAMA_FLASH_ATTENTION=${v}` : 'OLLAMA_FLASH_ATTENTION is not set', lab(f)), ev(`Context is ${ctx} tokens and memory is under pressure`, 'estimated')]);
    }
  },
  {
    id: 'port-conflict', title: 'Something else is using the runtime port, or nothing is listening', severity: 'critical',
    means: 'The runtime check could not reach the expected local port. Either another program owns the port, the runtime listens on a different address, or the runtime is not running.',
    confirm: ['Windows: `netstat -ano | findstr :11434`.', 'Linux: `ss -ltnp | grep :11434`.', 'macOS: `lsof -nP -iTCP:11434 -sTCP:LISTEN`.'],
    cause: 'The port is held by another process (or the runtime bound a different address), or the runtime has not been started.',
    fix: {
      windows: ['netstat -ano | findstr :11434', 'Get-NetTCPConnection -LocalPort 11434 | Select-Object LocalAddress,State,OwningProcess', 'tasklist /FI "PID eq <pid>"', '# stop the other program, or start the runtime on a free port:  setx OLLAMA_HOST 127.0.0.1:11435'],
      linux: ['ss -ltnp | grep :11434', 'ps -p <pid> -o pid,comm', '# stop the other program, or start the runtime on a free port:  OLLAMA_HOST=127.0.0.1:11435 ollama serve'],
      macos: ['lsof -nP -iTCP:11434 -sTCP:LISTEN', 'ps -p <pid> -o pid,comm', '# stop the other program, or start the runtime on a free port:  OLLAMA_HOST=127.0.0.1:11435 ollama serve']
    },
    expect: 'The port shows the runtime as its only listener and `localsutra probe` reports the runtime as responding. A different port needs `--allow-port` in LocalSutra.',
    test(f) {
      const r = f.runtime;
      if (!r || !r.failureCode || r.status === 'responding') return NO;
      const port = r.port ?? (r.kind === 'llama' ? 8080 : 11434);
      const owners = f.listeningPorts ? f.listeningPorts.filter(p => p.port === port) : null;
      const e = [ev(`Runtime check ${r.kind ?? ''} failed with ${r.failureCode} on port ${port}`, 'runtime-reported')];
      if (owners && owners.length) {
        const o = owners[0];
        const who = o.process ? ` by ${o.process}` : '';
        if (o.process && /ollama|llama/i.test(o.process) && r.failureCode === 'unreachable') return NO;
        e.push(ev(`Port ${port} is listening on ${o.address}${who}`, lab(f)));
        const wrongAddr = r.failureCode === 'unreachable' && !/^(127\.0\.0\.1|::1|0\.0\.0\.0|::)$/.test(o.address);
        return m(wrongAddr ? 0.7 : (r.failureCode === 'unreachable' ? 0.6 : 0.9), e);
      }
      if (r.failureCode === 'unreachable') {
        if (owners) { e.push(ev(`Nothing is listening on port ${port}`, lab(f))); return m(0.5, e); }
        e.push(ev('Listening ports were not collected', 'unknown'));
        return m(0.35, e);
      }
      return NO;
    }
  },
  {
    id: 'model-will-not-load', title: 'The model needs more memory than this machine has', severity: 'critical',
    means: 'Even with the GPU and system memory combined, the weights plus working memory exceed what is free, so the runtime cannot load the model.',
    confirm: ['`ollama show <model>` prints the size.', 'Compare it with free RAM and free VRAM from `localsutra doctor`.'],
    cause: 'The model is too large for the free memory, with the context and runtime overhead included.',
    fix: same(['ollama show <model>', '# choose a smaller model or a smaller quantisation:  ollama pull <smaller-model-or-tag>', '# close other programs to free memory, then retry']),
    expect: 'A smaller model or quantisation loads. Check `localsutra fit` for the memory range before pulling.',
    test(f) {
      const e = [];
      let c = 0;
      if (f.exactfit?.category === 'does_not_fit') { e.push(ev('The exact-fit report says does_not_fit', 'estimated')); c = 0.9; }
      const w = f.model?.weightBytes, total = (f.freeRamBytes ?? 0) + (gpuFree(f) ?? 0);
      if (w && total && w * 1.1 > total) { e.push(ev(`Weights ${gb(w)} (plus 10%) exceed all free memory ${gb(total)}`, 'estimated')); c = Math.max(c, 0.8); }
      return c ? m(c, e) : NO;
    }
  }
]);

// ---------- engine ----------
function runRule(rule, f) {
  try {
    const r = rule.test(f);
    return {id: rule.id, matched: Boolean(r?.matched), confidence: Number(r?.confidence) || 0, evidence: arr(r?.evidence, 12)};
  } catch {
    return {id: rule.id, matched: false, confidence: 0, evidence: [], error: true};
  }
}

function fixFor(rule, osKey) {
  const key = osKey === 'unknown' ? 'linux' : osKey;
  return {os: osKey, commands: [...(rule.fix[key] ?? [])], otherSystems: Object.keys(rule.fix).filter(k => k !== key), notice: 'Printed only. LocalSutra never runs these commands.'};
}

// Pure and deterministic: same facts -> same report. Never touches the system.
export async function diagnose(rawFacts, {inputs = {}, driverCompat} = {}) {
  const f = normaliseFacts(rawFacts);
  f.driverCompat = driverCompat ?? f.driverCompat ?? await loadDriverCompat();
  const hits = matchErrors(f.errors);
  const byCause = new Map();
  for (const h of hits) h.causes.forEach((id, i) => { const w = CAUSE_WEIGHTS[Math.min(i, CAUSE_WEIGHTS.length - 1)]; if (!byCause.has(id) || byCause.get(id).weight < w) byCause.set(id, {weight: w, code: h.code, text: h.text}); });
  const causes = [], notMatched = [];
  let ruleErrors = 0;
  for (const rule of RULES) {
    const r = runRule(rule, f);
    if (r.error) ruleErrors++;
    const err = byCause.get(rule.id);
    if (err) {
      r.matched = true;
      r.confidence = Math.max(r.confidence, err.weight);
      r.evidence = [...r.evidence, ev(`Error text matches catalogue entry "${err.code}": ${err.text}`, 'runtime-reported')];
    }
    if (!r.matched) { notMatched.push(rule.id); continue; }
    causes.push({
      id: rule.id, title: rule.title, severity: rule.severity, confidence: Math.round(Math.min(1, r.confidence) * 100) / 100, confidenceLabel: 'heuristic',
      evidence: r.evidence, cause: rule.cause, fix: fixFor(rule, f.os), expect: rule.expect, docs: `docs/diagnose/${rule.id}.md`
    });
  }
  causes.sort((a, b) => b.confidence - a.confidence || SEVERITY[b.severity] - SEVERITY[a.severity] || (a.id < b.id ? -1 : 1));
  causes.forEach((c, i) => { c.rank = i + 1; });
  const unknown = [];
  if (!f.ramBytes) unknown.push('hardware profile');
  if (f.system.swapUsedBytes === null) unknown.push('swap use');
  if (f.system.onBattery === null && !f.system.powerPlan) unknown.push('battery and power plan');
  if (hasGpu(f) && !f.gpu.throttleReasons.length && !f.system.throttleReasons.length) unknown.push('GPU throttle reasons');
  if (!f.placement) unknown.push('model placement (GPU or CPU)');
  if (!f.listeningPorts) unknown.push('listening ports');
  return seal({
    schema: DIAGNOSE_SCHEMA,
    verdict: causes.length ? 'causes_found' : 'no_cause_found',
    systemChanges: 'none',
    notice: 'LocalSutra diagnose only reads facts and prints advice. It never runs the commands it prints and never changes your system.',
    os: f.os,
    inputs: {factsSha256: hash(canonical({...f, driverCompat: null})), ...inputs},
    topCause: causes[0]?.id ?? null,
    causes, notMatched, unknownFacts: unknown, errorMatches: hits.map(h => ({code: h.code, text: h.text, causes: h.causes})),
    rulesChecked: RULES.length, ruleErrors,
    limitations: [
      'Causes are ranked by heuristic confidence from the facts supplied. They are not proof of the real cause.',
      'Missing facts stay unknown and are listed in unknownFacts. An unmatched rule means the facts did not show it, not that it is absent.',
      'Memory estimates (KV cache, 4-bit size) are formula estimates and carry the label estimated.',
      'The local driver table is a minimal copy of NVIDIA release-note minimums. Verify against NVIDIA documentation.',
      'Fix commands are printed for you to review. Some need administrator rights and change system settings.',
      'No model was executed by this command and no network request was made.'
    ]
  });
}

// ---------- live fact collection ----------
const MAX_READ = 262144;
function defaultReadFile(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(MAX_READ);
    const n = fs.readSync(fd, buf, 0, MAX_READ, 0);
    return buf.toString('utf8', 0, n);
  } finally { fs.closeSync(fd); }
}
function defaultExec(file, args) {
  return execFileSync(file, args, {timeout: 4000, encoding: 'utf8', windowsHide: true, maxBuffer: 262144, stdio: ['ignore', 'pipe', 'ignore']});
}

export function parseMeminfoSwap(text) {
  if (typeof text !== 'string') return null;
  const t = text.match(/^SwapTotal:\s+(\d+)\s+kB$/m), fr = text.match(/^SwapFree:\s+(\d+)\s+kB$/m);
  if (!t || !fr) return null;
  const total = Number(t[1]) * 1024, free = Number(fr[1]) * 1024;
  return Number.isSafeInteger(total) && free <= total ? {swapTotalBytes: total, swapUsedBytes: total - free} : null;
}
export function parseProcSwaps(text) {
  if (typeof text !== 'string') return null;
  const lines = text.split(/\r?\n/).slice(1).filter(l => l.trim());
  let total = 0, used = 0;
  for (const l of lines) {
    const p = l.trim().split(/\s+/);
    if (p.length < 4 || !/^\d+$/.test(p[2]) || !/^\d+$/.test(p[3])) return null;
    total += Number(p[2]) * 1024; used += Number(p[3]) * 1024;
  }
  return {swapTotalBytes: total, swapUsedBytes: used};
}
export function parseSwapUsage(text) {
  if (typeof text !== 'string') return null;
  const t = text.match(/total = ([\d.]+)M/), u = text.match(/used = ([\d.]+)M/);
  return t && u ? {swapTotalBytes: Math.round(Number(t[1]) * 1048576), swapUsedBytes: Math.round(Number(u[1]) * 1048576)} : null;
}
export function parsePowercfg(text) {
  if (typeof text !== 'string') return null;
  const mt = text.match(/Power Scheme GUID:\s*[0-9a-f-]{36}\s*\(([^)]{1,60})\)/i);
  return mt ? cleanText(mt[1], 60) : null;
}
export function parsePmsetBatt(text) {
  if (typeof text !== 'string') return null;
  if (/Now drawing from 'Battery Power'/i.test(text)) return {onBattery: true};
  if (/Now drawing from 'AC Power'/i.test(text)) return {onBattery: false};
  return null;
}
const PORT_SET = new Set([11434, 8080, 1234, 8000, 5000, 7860, 8188]);
export function parseNetstat(text, platform) {
  if (typeof text !== 'string') return null;
  const out = [];
  for (const line of text.split(/\r?\n/).slice(0, 5000)) {
    const w = line.trim().split(/\s+/);
    if (platform === 'windows' && w[0] === 'TCP' && w[3] === 'LISTENING') {
      const mt = w[1].match(/^(.+):(\d+)$/);
      if (mt) out.push({port: Number(mt[2]), address: mt[1].replace(/^\[|\]$/g, '')});
    } else if (platform === 'macos' && /^tcp/.test(w[0] ?? '') && w[5] === 'LISTEN') {
      const mt = w[3].match(/^(.+)\.(\d+)$/);
      if (mt) out.push({port: Number(mt[2]), address: mt[1] === '*' ? '0.0.0.0' : mt[1]});
    }
  }
  return out;
}
export function parseProcNetTcp(text, v6 = false) {
  if (typeof text !== 'string') return null;
  const out = [];
  for (const line of text.split(/\r?\n/).slice(1, 5000)) {
    const w = line.trim().split(/\s+/);
    if (w.length < 4 || w[3] !== '0A') continue;
    const [addr, port] = (w[1] ?? '').split(':');
    if (!/^[0-9A-F]+$/i.test(addr ?? '') || !/^[0-9A-F]{4}$/i.test(port ?? '')) continue;
    let address = 'other';
    if (!v6) address = addr === '0100007F' ? '127.0.0.1' : addr === '00000000' ? '0.0.0.0' : 'other';
    else address = /^0+$/.test(addr) ? '::' : addr.toUpperCase() === '00000000000000000000000001000000' ? '::1' : 'other';
    out.push({port: parseInt(port, 16), address});
  }
  return out;
}

const safe = fn => { try { return fn(); } catch { return null; } };

// Gathers OS level extras. Every reader is injectable. Total: any failure becomes null (unknown).
export function collectFacts({exec = defaultExec, env = process.env, system = os, readFile = defaultReadFile, listDir = d => fs.readdirSync(d)} = {}) {
  const platform = osName(safe(() => system.platform()));
  const facts = {os: platform, collected: 'live', env: {}, system: {swapTotalBytes: null, swapUsedBytes: null, onBattery: null, powerPlan: null}, listeningPorts: null};
  for (const k of ['OLLAMA_NUM_PARALLEL', 'OLLAMA_MAX_LOADED_MODELS', 'OLLAMA_KEEP_ALIVE', 'OLLAMA_FLASH_ATTENTION', 'OLLAMA_HOST', 'OLLAMA_KV_CACHE_TYPE']) {
    if (typeof env?.[k] === 'string') facts.env[k] = cleanText(env[k], 40);
  }
  const s = facts.system;
  if (platform === 'linux') {
    const swap = safe(() => parseMeminfoSwap(readFile('/proc/meminfo'))) ?? safe(() => parseProcSwaps(readFile('/proc/swaps')));
    if (swap) Object.assign(s, swap);
    const names = safe(() => listDir('/sys/class/power_supply')) ?? [];
    let battery = null, mains = null;
    for (const n of names.filter(x => typeof x === 'string' && /^[A-Za-z0-9_.-]{1,30}$/.test(x)).slice(0, 16)) {
      const type = safe(() => readFile(`/sys/class/power_supply/${n}/type`)?.trim());
      if (type === 'Battery') { const st = safe(() => readFile(`/sys/class/power_supply/${n}/status`)?.trim()); if (st) battery = st; }
      else if (type === 'Mains') { const on = safe(() => readFile(`/sys/class/power_supply/${n}/online`)?.trim()); if (on) mains = on === '1'; }
    }
    if (battery !== null) s.onBattery = battery === 'Discharging' || (mains === false && battery !== 'Full');
    else if (mains !== null) s.onBattery = !mains;
    const ports = [...(safe(() => parseProcNetTcp(readFile('/proc/net/tcp'))) ?? []), ...(safe(() => parseProcNetTcp(readFile('/proc/net/tcp6'), true)) ?? [])];
    facts.listeningPorts = ports.length || safe(() => readFile('/proc/net/tcp')) ? ports : null;
  } else if (platform === 'windows') {
    s.powerPlan = safe(() => parsePowercfg(exec('powercfg', ['/getactivescheme'])));
    facts.listeningPorts = safe(() => parseNetstat(exec('netstat', ['-ano', '-p', 'TCP']), 'windows'));
  } else if (platform === 'macos') {
    const sw = safe(() => parseSwapUsage(exec('sysctl', ['vm.swapusage'])));
    if (sw) Object.assign(s, sw);
    const b = safe(() => parsePmsetBatt(exec('pmset', ['-g', 'batt'])));
    if (b) s.onBattery = b.onBattery;
    facts.listeningPorts = safe(() => parseNetstat(exec('netstat', ['-an', '-p', 'tcp']), 'macos'));
  }
  if (Array.isArray(facts.listeningPorts)) {
    const hostPort = Number((env?.OLLAMA_HOST ?? '').match(/:(\d{2,5})$/)?.[1]);
    facts.listeningPorts = facts.listeningPorts.filter(p => PORT_SET.has(p.port) || p.port === hostPort).slice(0, 50);
  }
  return facts;
}

// ---------- documentation pages (generated from the rules so docs cannot drift) ----------
const SYSTEM_NAMES = {windows: 'Windows (PowerShell)', linux: 'Linux', macos: 'macOS'};
export function renderDocPage(rule) {
  const out = [`# ${rule.title}`, '', `Cause id: \`${rule.id}\` · Severity: ${rule.severity} · [All causes](README.md)`, '', '## What it means', '', rule.means, '', '## How to confirm', '', ...rule.confirm.map(x => `- ${x}`), '', '## Why it happens', '', rule.cause, '', '## The fix', '', 'LocalSutra prints these commands and never runs them. Read each one before you run it.', ''];
  for (const k of ['windows', 'linux', 'macos']) out.push(`### ${SYSTEM_NAMES[k]}`, '', '```', ...rule.fix[k], '```', '');
  out.push('## What result to expect', '', rule.expect, '');
  const errs = ERROR_CATALOGUE.filter(e => e.causes.includes(rule.id));
  if (errs.length) out.push('## Error messages that point here', '', ...errs.map(e => `- \`${e.example}\``), '');
  out.push('Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.', '');
  return out.join('\n');
}
export function renderDocIndex() {
  const out = ['# LocalSutra diagnose: causes', '', 'Why is my local AI slow or failing? `localsutra diagnose` checks the facts it has against these causes and ranks them. It prints fix commands for review. It never runs them and never changes your system.', '', '| Cause | Severity | What it covers |', '|---|---|---|'];
  for (const r of RULES) out.push(`| [${r.id}](${r.id}.md) | ${r.severity} | ${r.title} |`);
  out.push('', '## Error messages', '', '| Runtime message | Likely causes (most likely first) |', '|---|---|');
  for (const e of ERROR_CATALOGUE) out.push(`| \`${e.example}\` | ${e.causes.map(c => `[${c}](${c}.md)`).join(', ')} |`);
  out.push('', 'Fixtures used to test the ranking are format samples written from documented behaviour, not captures from real machines.', '');
  return out.join('\n');
}
