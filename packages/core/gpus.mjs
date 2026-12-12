// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
//
// GPU and NPU probing: strict, total parsers plus one orchestrator.
// Every parser returns {status:'detected', ...} or {status:'unknown', reason}. It never throws and never guesses.
// All external commands go through ONE injectable runner exec(file, args) -> stdout text | null.
// Parsers were written from vendor documentation and fixture samples (see fixtures/gpu/README.md),
// not verified on real AMD, Intel, Apple, Vulkan or Windows hardware by the maintainers.
import {execFileSync} from 'node:child_process';
import {cleanText} from './util.mjs';

const MAX_TEXT = 262144;
const MAX_DEVICES = 16;
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
const unknown = reason => ({status: 'unknown', reason});
const isText = t => typeof t === 'string' && t.trim().length > 0 && t.length <= MAX_TEXT;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const SAFE_NAME = /^[\x20-\x7E]{1,120}$/;
const NA = /^(\[?N\/A\]?|\[?Not Supported\]?|\[?Unknown Error\]?)$/i;

// The single runner. Fixed argv, no shell, bounded output, no console window. Default timeout 4 s.
export function runTool(file, args = [], opts = {}) {
  try {
    if (typeof file !== 'string' || !/^[A-Za-z0-9._-]{1,40}$/.test(file) || !Array.isArray(args)) return null;
    // Test and CI speed-up only: a cold PowerShell costs 2 to 4 s per probe on Windows. Never set by the CLI itself.
    if (process.env.LOCALSUTRA_SKIP_SLOW_PROBES === '1' && /^powershell/i.test(file)) return null;
    const timeout = Number.isFinite(opts?.timeoutMs) && opts.timeoutMs > 0 ? Math.min(opts.timeoutMs, 60000) : 4000;
    return execFileSync(file, args.map(String), {timeout, encoding: 'utf8', windowsHide: true, maxBuffer: 262144, stdio: ['ignore', 'pipe', 'ignore']});
  } catch { return null; }
}

function parseJson(text) {
  if (!isText(text)) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

// Totals across devices. Unknown VRAM is excluded from the sum and flagged, never counted as zero.
export function computeTotals(devices) {
  const list = Array.isArray(devices) ? devices : [];
  const known = list.filter(d => Number.isFinite(d.vramBytes));
  const freeKnown = list.filter(d => Number.isFinite(d.freeVramBytes));
  const sum = xs => xs.reduce((a, b) => a + b, 0);
  let label = 'unknown';
  if (known.length) label = known.every(d => d.label === 'measured') ? 'measured' : known.some(d => d.label === 'estimated') ? 'estimated' : 'runtime-reported';
  return {
    deviceCount: list.length,
    vramBytes: known.length ? sum(known.map(d => d.vramBytes)) : null,
    freeVramBytes: freeKnown.length ? sum(freeKnown.map(d => d.freeVramBytes)) : null,
    vramComplete: list.length > 0 && known.length === list.length,
    label
  };
}

function device(o) {
  return {
    vendor: o.vendor, name: cleanText(o.name), vramBytes: o.vramBytes ?? null, freeVramBytes: o.freeVramBytes ?? null,
    driver: o.driver ? cleanText(o.driver, 40) : 'unknown', label: o.label, ...o.extra
  };
}

function summarise(devices, source) {
  const withVram = devices.filter(d => Number.isFinite(d.vramBytes));
  const top = withVram.length ? withVram.reduce((a, b) => (a.vramBytes >= b.vramBytes ? a : b)) : null;
  return {status: 'detected', source, devices, vramBytes: top ? top.vramBytes : null, freeVramBytes: top ? top.freeVramBytes : null, totals: computeTotals(devices)};
}

// ---------------------------------------------------------------- NVIDIA

export const NVIDIA_LEGACY_ARGS = ['--query-gpu=name,memory.total,memory.free,driver_version', '--format=csv,noheader,nounits'];
export const NVIDIA_QUERY_FIELDS = ['index', 'name', 'memory.total', 'memory.free', 'driver_version', 'pcie.link.gen.current', 'pcie.link.width.current', 'power.limit', 'clocks_throttle_reasons.active', 'compute_cap'];
export const NVIDIA_EXTENDED_ARGS = [`--query-gpu=${NVIDIA_QUERY_FIELDS.join(',')}`, '--format=csv,noheader,nounits'];

const NAME_RE = /^[A-Za-z0-9 ._()+\/-]+$/;

// Legacy 4-column parser (name,memory.total,memory.free,driver_version). Kept strict and backward compatible.
export function parseNvidiaSmi(text) {
  if (typeof text !== 'string' || !text.trim()) return unknown('nvidia-smi produced no output');
  if (text.length > MAX_TEXT) return unknown('nvidia-smi output did not match the expected format');
  const devices = [];
  for (const line of text.trim().split(/\r?\n/).slice(0, MAX_DEVICES)) {
    const parts = line.split(',').map(s => s.trim());
    const [name, total, free, driver] = parts;
    if (parts.length !== 4 || !name || name.length > 120 || !NAME_RE.test(name) || !/^\d{2,7}$/.test(total) || !/^\d{1,7}$/.test(free) || !/^[\d.]{1,16}$/.test(driver)) {
      return unknown('nvidia-smi output did not match the expected format');
    }
    devices.push(device({vendor: 'nvidia', name, vramBytes: Number(total) * MIB, freeVramBytes: Number(free) * MIB, driver, label: 'measured'}));
  }
  return summarise(devices, 'nvidia-smi');
}

// NVML clocksThrottleReason bit names (nvml.h). Unknown bits are reported, not dropped.
export const THROTTLE_BITS = [
  [0x1n, 'gpu_idle'], [0x2n, 'applications_clocks_setting'], [0x4n, 'sw_power_cap'], [0x8n, 'hw_slowdown'],
  [0x10n, 'sync_boost'], [0x20n, 'sw_thermal_slowdown'], [0x40n, 'hw_thermal_slowdown'], [0x80n, 'hw_power_brake_slowdown'], [0x100n, 'display_clock_setting']
];
const THROTTLING_MASK = 0x4n | 0x8n | 0x20n | 0x40n | 0x80n;

export function decodeThrottleReasons(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(value.trim())) return unknown('throttle reasons are not a 0x hex bitmask');
  const mask = BigInt(value.trim());
  const reasons = THROTTLE_BITS.filter(([bit]) => (mask & bit) !== 0n).map(([, n]) => n);
  const known = THROTTLE_BITS.reduce((a, [b]) => a | b, 0n);
  const rest = mask & ~known;
  return {status: 'detected', mask: `0x${mask.toString(16).padStart(16, '0')}`, reasons, unknownBits: rest ? `0x${rest.toString(16)}` : null, throttling: (mask & THROTTLING_MASK) !== 0n};
}

// Extended 10-column query. "[N/A]" style cells become null. A malformed cell rejects the whole output.
export function parseNvidiaSmiExtended(text) {
  const bad = unknown('nvidia-smi extended output did not match the expected format');
  if (!isText(text)) return unknown('nvidia-smi produced no output');
  const lines = text.trim().split(/\r?\n/);
  if (lines.length > MAX_DEVICES) return bad;
  const devices = [];
  const optional = (v, re) => (NA.test(v) ? null : re.test(v) ? v : undefined);
  for (const line of lines) {
    const p = line.split(',').map(s => s.trim());
    if (p.length !== NVIDIA_QUERY_FIELDS.length) return bad;
    const [index, name, total, free, driver, gen, width, power, throttle, cc] = p;
    if (!/^\d{1,2}$/.test(index) || !name || name.length > 120 || !NAME_RE.test(name) || !/^\d{2,7}$/.test(total) || !/^\d{1,7}$/.test(free) || Number(free) > Number(total) || !/^[\d.]{1,16}$/.test(driver)) return bad;
    const g = optional(gen, /^[1-9]$/), w = optional(width, /^\d{1,2}$/), pw = optional(power, /^\d{1,5}(\.\d{1,2})?$/), cp = optional(cc, /^\d{1,2}\.\d{1,2}$/);
    const t = NA.test(throttle) ? null : decodeThrottleReasons(throttle);
    if (g === undefined || w === undefined || pw === undefined || cp === undefined || (t && t.status !== 'detected')) return bad;
    devices.push(device({
      vendor: 'nvidia', name, vramBytes: Number(total) * MIB, freeVramBytes: Number(free) * MIB, driver, label: 'measured',
      extra: {index: Number(index), pcieLinkGen: g === null ? null : Number(g), pcieLinkWidth: w === null ? null : Number(w), powerLimitWatts: pw === null ? null : Number(pw), throttle: t, computeCapability: cp}
    }));
  }
  return summarise(devices, 'nvidia-smi');
}

// Plain `nvidia-smi` header: "NVIDIA-SMI 551.23   Driver Version: 551.23   CUDA Version: 12.4".
export function parseNvidiaSmiHeader(text) {
  if (!isText(text) || !/NVIDIA-SMI/.test(text)) return unknown('nvidia-smi header not found');
  const driver = text.match(/Driver Version:\s*([\d.]{1,16})\b/);
  const cuda = text.match(/CUDA Version:\s*(\d{1,2}\.\d{1,2})\b/);
  if (!driver || !cuda) return unknown('nvidia-smi header lacks Driver Version or CUDA Version');
  return {status: 'detected', driverVersion: driver[1], cudaVersion: cuda[1], cudaMajor: Number(cuda[1].split('.')[0]), label: 'measured'};
}

// `nvidia-smi -L`. UUIDs are validated but deliberately not kept (they identify a machine).
export function parseNvidiaSmiList(text) {
  if (!isText(text)) return unknown('nvidia-smi -L produced no output');
  const gpus = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const g = raw.match(/^GPU (\d{1,2}): ([A-Za-z0-9 ._()+\/-]{1,120}) \(UUID: [A-Za-z0-9-]{4,80}\)\s*$/);
    const m = raw.match(/^\s+MIG ([0-9a-z.+-]{2,24})\s+Device\s+(\d{1,2}): \(UUID: [A-Za-z0-9-]{4,80}\)\s*$/);
    if (g) gpus.push({index: Number(g[1]), name: cleanText(g[2]), migInstances: []});
    else if (m && gpus.length) gpus[gpus.length - 1].migInstances.push({profile: m[1], device: Number(m[2])});
    else return unknown('nvidia-smi -L output did not match the expected format');
    if (gpus.length > MAX_DEVICES) return unknown('too many GPUs listed');
  }
  if (!gpus.length) return unknown('nvidia-smi -L listed no GPUs');
  const count = gpus.reduce((a, g) => a + g.migInstances.length, 0);
  return {status: 'detected', gpus, migInstanceCount: count, migInstancesPresent: count > 0, note: 'MIG instances are listed. VRAM per slice is not measured here.'};
}

// ---------------------------------------------------------------- AMD

const lower = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));
const BYTES = /^\d{1,15}$/;

// rocm-smi --showproductname --showmeminfo vram --json
export function parseRocmSmi(text) {
  const bad = unknown('rocm-smi JSON did not match the expected format');
  const j = parseJson(text);
  if (!isObj(j)) return bad;
  const devices = [];
  const cards = Object.keys(j).filter(k => /^card\d{1,2}$/.test(k)).sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
  if (!cards.length || cards.length > MAX_DEVICES) return bad;
  const sys = isObj(j.system) ? lower(j.system) : {};
  const driver = typeof sys['driver version'] === 'string' && /^[\w.+-]{1,40}$/.test(sys['driver version']) ? sys['driver version'] : null;
  for (const key of cards) {
    if (!isObj(j[key])) return bad;
    const c = lower(j[key]);
    const name = c['card series'] ?? c['card model'];
    const total = c['vram total memory (b)'];
    const used = c['vram total used memory (b)'];
    if (typeof name !== 'string' || !SAFE_NAME.test(name) || typeof total !== 'string' || !BYTES.test(total) || Number(total) <= 0) return bad;
    if (used !== undefined && (typeof used !== 'string' || !BYTES.test(used) || Number(used) > Number(total))) return bad;
    devices.push(device({vendor: 'amd', name, vramBytes: Number(total), freeVramBytes: used === undefined ? null : Number(total) - Number(used), driver, label: 'measured', extra: {index: Number(key.slice(4))}}));
  }
  return summarise(devices, 'rocm-smi');
}

const UNIT = {b: 1, kb: 1024, mb: MIB, gb: GIB};
function sized(v) {
  if (!isObj(v) || typeof v.unit !== 'string' || !has(UNIT, v.unit.toLowerCase())) return null;
  const n = typeof v.value === 'string' && /^\d{1,12}(\.\d{1,3})?$/.test(v.value) ? Number(v.value) : v.value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e12) return null;
  return Math.round(n * UNIT[v.unit.toLowerCase()]);
}
function amdList(text) {
  const j = parseJson(text);
  const list = Array.isArray(j) ? j : isObj(j) && Array.isArray(j.gpu_data) ? j.gpu_data : null;
  return list && list.length >= 1 && list.length <= MAX_DEVICES && list.every(isObj) ? list : null;
}

// amd-smi static --json
export function parseAmdSmiStatic(text) {
  const bad = unknown('amd-smi static JSON did not match the expected format');
  const list = amdList(text);
  if (!list) return bad;
  const devices = [];
  for (const e of list) {
    const name = isObj(e.asic) ? e.asic.market_name : undefined;
    if (!Number.isInteger(e.gpu) || e.gpu < 0 || e.gpu > 63 || typeof name !== 'string' || !SAFE_NAME.test(name)) return bad;
    const size = isObj(e.vram) ? sized(e.vram.size) : null;
    const ver = isObj(e.driver) && typeof e.driver.version === 'string' && /^[\w.+-]{1,40}$/.test(e.driver.version) ? e.driver.version : null;
    devices.push(device({vendor: 'amd', name, vramBytes: size, driver: ver, label: 'measured', extra: {index: e.gpu}}));
  }
  return {status: 'detected', source: 'amd-smi', devices};
}

// amd-smi metric --json (VRAM usage only)
export function parseAmdSmiMetric(text) {
  const bad = unknown('amd-smi metric JSON did not match the expected format');
  const list = amdList(text);
  if (!list) return bad;
  const entries = [];
  for (const e of list) {
    if (!Number.isInteger(e.gpu) || e.gpu < 0 || e.gpu > 63 || !isObj(e.mem_usage)) return bad;
    const total = sized(e.mem_usage.total_vram), used = sized(e.mem_usage.used_vram), free = sized(e.mem_usage.free_vram);
    if (total === null || (used !== null && used > total)) return bad;
    entries.push({index: e.gpu, vramBytes: total, freeVramBytes: free ?? (used === null ? null : total - used)});
  }
  return {status: 'detected', source: 'amd-smi', entries};
}

export function mergeAmdSmi(staticResult, metricResult) {
  if (staticResult?.status !== 'detected') return unknown('amd-smi static data unavailable');
  const metric = metricResult?.status === 'detected' ? metricResult.entries : [];
  const devices = staticResult.devices.map(d => {
    const m = metric.find(e => e.index === d.index);
    return m ? {...d, vramBytes: m.vramBytes ?? d.vramBytes, freeVramBytes: m.freeVramBytes} : d;
  });
  return summarise(devices, 'amd-smi');
}

// ---------------------------------------------------------------- Intel

// xpu-smi discovery -j
export function parseXpuSmi(text) {
  const bad = unknown('xpu-smi discovery JSON did not match the expected format');
  const j = parseJson(text);
  if (!isObj(j) || !Array.isArray(j.device_list) || !j.device_list.length || j.device_list.length > MAX_DEVICES) return bad;
  const devices = [];
  for (const e of j.device_list) {
    if (!isObj(e) || !Number.isInteger(e.device_id) || e.device_id < 0 || typeof e.device_name !== 'string' || !SAFE_NAME.test(e.device_name)) return bad;
    const mem = e.memory_physical_size_byte;
    if (mem !== undefined && (typeof mem !== 'string' || !BYTES.test(mem))) return bad;
    devices.push(device({vendor: 'intel', name: e.device_name, vramBytes: mem === undefined || Number(mem) === 0 ? null : Number(mem), label: 'measured', extra: {index: e.device_id}}));
  }
  return summarise(devices, 'xpu-smi');
}

const SYCL_LINE = /^\[(opencl|level_zero|cuda|hip|native_cpu|ext_oneapi_\w+):(gpu|cpu|acc|fpga|npu):(\d{1,2})\]\s+([^,]{1,80}),\s+(.{1,200})$/;
// sycl-ls: "[level_zero:gpu:0] Intel(R) Level-Zero, Intel(R) Arc(TM) A770 Graphics 1.3 [1.3.26241]"
export function parseSyclLs(text) {
  const bad = unknown('sycl-ls output did not match the expected format');
  if (!isText(text)) return bad;
  const entries = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (!line.startsWith('[')) return bad;
    const m = line.match(SYCL_LINE);
    if (!m) return bad;
    let rest = m[5];
    let driver = null;
    const d = rest.match(/\s+\[([\w.+-]{1,40})\]$/);
    if (d) { driver = d[1]; rest = rest.slice(0, d.index); }
    rest = rest.replace(/\s+(?:OpenCL\s+)?\d+\.\d+(?:\.\d+)?(?:\s+NEO)?$/, '').trim();
    if (!SAFE_NAME.test(rest)) return bad;
    entries.push({backend: m[1], type: m[2], index: Number(m[3]), platform: cleanText(m[4], 80), name: cleanText(rest), driver});
    if (entries.length > 64) return bad;
  }
  if (!entries.length) return bad;
  const gpus = entries.filter(e => e.type === 'gpu');
  const backend = gpus.some(e => e.backend === 'level_zero') ? 'level_zero' : gpus[0]?.backend;
  const devices = gpus.filter(e => e.backend === backend).slice(0, MAX_DEVICES).map(e => device({
    vendor: /intel/i.test(e.name) ? 'intel' : /nvidia/i.test(e.name) ? 'nvidia' : /amd|radeon/i.test(e.name) ? 'amd' : 'unknown',
    name: e.name, driver: e.driver, label: 'runtime-reported', extra: {index: e.index, backend: e.backend}
  }));
  const npus = entries.filter(e => e.type === 'npu').map(e => ({vendor: /intel/i.test(e.name) ? 'intel' : 'unknown', name: e.name, source: 'sycl-ls'}));
  if (!devices.length && !npus.length) return unknown('sycl-ls listed no GPU or NPU devices');
  return {status: 'detected', source: 'sycl-ls', devices, npus, totals: computeTotals(devices)};
}

// ---------------------------------------------------------------- Apple Silicon

export function parseSysctlMemsize(text) {
  if (typeof text !== 'string' || text.length > 64 || !/^\d{1,16}\s*$/.test(text)) return unknown('hw.memsize is not an integer');
  const bytes = Number(text.trim());
  if (!Number.isSafeInteger(bytes) || bytes < GIB || bytes > 16e12) return unknown('hw.memsize is outside 1 GiB..16 TB');
  return {status: 'detected', bytes, label: 'measured'};
}

export function parseCpuBrandString(text) {
  if (typeof text !== 'string' || text.length > 128) return unknown('brand string missing');
  const t = text.trim();
  if (!/^Apple [MA]\d{1,2}(?: (?:Pro|Max|Ultra))?$/.test(t)) return unknown('brand string is not a recognised Apple Silicon chip');
  return {status: 'detected', chip: t};
}

export function parseSystemProfilerDisplays(text) {
  const bad = unknown('system_profiler display JSON did not match the expected format');
  const j = parseJson(text);
  if (!isObj(j) || !Array.isArray(j.SPDisplaysDataType) || j.SPDisplaysDataType.length > 8) return bad;
  const e = j.SPDisplaysDataType.find(x => isObj(x) && typeof x.spdisplays_vendor === 'string' && /apple/i.test(x.spdisplays_vendor));
  if (!e) return bad;
  const chip = e.sppci_model ?? e._name;
  if (typeof chip !== 'string' || !/^Apple [MA]\d{1,2}(?: (?:Pro|Max|Ultra))?$/.test(chip)) return bad;
  const cores = e.sppci_cores;
  if (cores !== undefined && (typeof cores !== 'string' || !/^\d{1,3}$/.test(cores))) return bad;
  return {status: 'detected', chip, gpuCores: cores === undefined ? null : Number(cores)};
}

export function parseWiredLimit(text) {
  if (typeof text !== 'string' || text.length > 32 || !/^\d{1,9}\s*$/.test(text)) return unknown('iogpu.wired_limit_mb is not an integer');
  const mb = Number(text.trim());
  return {status: 'detected', wiredLimitMb: mb, isDefault: mb === 0};
}

export const APPLE_WIRED_RULE = 'ESTIMATE: GPU working set = 2/3 of RAM when RAM < 36 GiB, else 3/4 of RAM (community-reported default for recommendedMaxWorkingSetSize, not documented by Apple). iogpu.wired_limit_mb overrides it when it is above 0.';

// Unified memory: CPU and GPU share RAM, so there is no separate VRAM pool. The figure is an ESTIMATE of what Metal may wire.
export function appleUnifiedMemory({memsizeBytes, chip, gpuCores = null, wiredLimitMb = null}) {
  if (!Number.isSafeInteger(memsizeBytes) || memsizeBytes < GIB || typeof chip !== 'string' || !chip) return unknown('Apple Silicon memory or chip missing');
  const configured = Number.isInteger(wiredLimitMb) && wiredLimitMb > 0;
  const bytes = configured ? Math.min(wiredLimitMb * MIB, memsizeBytes) : Math.floor(memsizeBytes < 36 * GIB ? memsizeBytes * 2 / 3 : memsizeBytes * 3 / 4);
  return device({
    vendor: 'apple', name: chip, vramBytes: bytes, driver: null, label: configured ? 'measured' : 'estimated',
    extra: {unifiedMemory: true, ramBytes: memsizeBytes, gpuCores, wiredLimitSource: configured ? 'sysctl iogpu.wired_limit_mb' : 'default heuristic', wiredLimitRule: configured ? 'user-set iogpu.wired_limit_mb (capped at RAM)' : APPLE_WIRED_RULE}
  });
}

// ---------------------------------------------------------------- Vulkan

const VK_VENDOR = {'0x10de': 'nvidia', '0x1002': 'amd', '0x8086': 'intel', '0x106b': 'apple', '0x5143': 'qualcomm', '0x13b5': 'arm'};
const VK_TYPE = {PHYSICAL_DEVICE_TYPE_DISCRETE_GPU: 'discrete', PHYSICAL_DEVICE_TYPE_INTEGRATED_GPU: 'integrated', PHYSICAL_DEVICE_TYPE_VIRTUAL_GPU: 'virtual', PHYSICAL_DEVICE_TYPE_CPU: 'cpu', PHYSICAL_DEVICE_TYPE_OTHER: 'other'};

// vulkaninfo --summary. Vulkan reports no VRAM size here, so vramBytes stays null.
export function parseVulkanSummary(text) {
  const bad = unknown('vulkaninfo --summary output did not match the expected format');
  if (!isText(text)) return bad;
  const blocks = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const h = raw.match(/^GPU(\d{1,2}):\s*$/);
    if (h) { cur = {index: Number(h[1]), kv: {}}; blocks.push(cur); continue; }
    const kv = raw.match(/^\s+(\w{1,40})\s*=\s*(.{0,200})$/);
    if (cur && kv) cur.kv[kv[1]] = kv[2].trim();
    else if (raw.trim()) cur = null;
  }
  if (!blocks.length || blocks.length > MAX_DEVICES) return bad;
  const devices = [], ignored = [];
  for (const b of blocks) {
    const {deviceName: name, deviceType: type, apiVersion: api, driverInfo, driverVersion, vendorID} = b.kv;
    if (!name || !SAFE_NAME.test(name) || !has(VK_TYPE, type ?? '') || !/^\d{1,2}\.\d{1,2}\.\d{1,4}(?:\s*\(\d+\))?$/.test(api ?? '')) return bad;
    const driver = driverInfo || driverVersion;
    if (driver !== undefined && !/^[\x20-\x7E]{1,60}$/.test(driver)) return bad;
    const kind = VK_TYPE[type];
    if (kind === 'cpu') { ignored.push({name: cleanText(name), reason: 'software (CPU) Vulkan device'}); continue; }
    devices.push(device({
      vendor: has(VK_VENDOR, (vendorID ?? '').toLowerCase()) ? VK_VENDOR[vendorID.toLowerCase()] : 'unknown', name, driver, label: 'runtime-reported',
      extra: {index: b.index, deviceType: kind, apiVersion: api.split(/\s/)[0]}
    }));
  }
  if (!devices.length) return unknown('only software (CPU) Vulkan devices were listed');
  return {...summarise(devices, 'vulkaninfo'), ignored};
}

// ---------------------------------------------------------------- Windows

export const WINDOWS_VIDEO_ARGS = ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json'];
export const WINDOWS_NPU_ARGS = ['-NoProfile', '-NonInteractive', '-Command', "Get-PnpDevice -PresentOnly | Where-Object { $_.Class -in 'ComputeAccelerator','NPU' } | Select-Object FriendlyName,Class,Status | ConvertTo-Json"];
const ADAPTER_RAM_CAP = 4 * GIB - MIB; // Win32_VideoController.AdapterRAM is uint32: values near 4 GiB mean "at least", not the size

function vendorFromName(name) {
  if (/nvidia|geforce|quadro|tesla/i.test(name)) return 'nvidia';
  if (/\bamd\b|radeon/i.test(name)) return 'amd';
  if (/intel/i.test(name)) return 'intel';
  if (/qualcomm|adreno/i.test(name)) return 'qualcomm';
  return 'unknown';
}
function asList(j) { return Array.isArray(j) ? j : isObj(j) ? [j] : null; }

// PowerShell Get-CimInstance Win32_VideoController. AdapterRAM is 32-bit and unreliable for 4 GiB and larger cards.
export function parseWindowsVideoController(text) {
  const bad = unknown('Win32_VideoController JSON did not match the expected format');
  const list = asList(parseJson(text));
  if (!list || !list.length || list.length > MAX_DEVICES) return bad;
  const devices = [], ignored = [];
  for (const e of list) {
    if (!isObj(e) || typeof e.Name !== 'string' || !SAFE_NAME.test(e.Name)) return bad;
    const ram = e.AdapterRAM ?? null;
    if (ram !== null && (!Number.isSafeInteger(ram) || ram < 0 || ram > 0xFFFFFFFF)) return bad;
    const ver = e.DriverVersion ?? null;
    if (ver !== null && (typeof ver !== 'string' || !/^[\d.]{1,32}$/.test(ver))) return bad;
    if (/microsoft basic|remote display|virtual display|indirect display/i.test(e.Name)) { ignored.push({name: cleanText(e.Name), reason: 'software or virtual display adapter'}); continue; }
    const capped = ram !== null && ram >= ADAPTER_RAM_CAP;
    devices.push(device({
      vendor: vendorFromName(e.Name), name: e.Name, vramBytes: ram === null || capped || ram === 0 ? null : ram, driver: ver, label: 'runtime-reported',
      extra: {adapterRamBytes: ram, vramReliable: false, vramNote: capped ? 'AdapterRAM is a 32-bit field capped near 4 GiB; true VRAM is unknown here. Prefer a vendor tool (nvidia-smi, rocm-smi, xpu-smi).' : 'AdapterRAM is a 32-bit field and is not reliable above 4 GiB; prefer a vendor tool.'}
    }));
  }
  if (!devices.length) return unknown('only software or virtual display adapters were listed');
  return {...summarise(devices, 'windows-cim'), ignored};
}

// Windows PnP NPU detection by device class. Detection only: no TOPS, memory or runtime-support claim.
export function parseWindowsPnpNpu(text) {
  const bad = unknown('PnP device JSON did not match the expected format');
  if (typeof text === 'string' && text.trim() === '') return unknown('no NPU-class PnP devices were listed (absence is not proven)');
  const list = asList(parseJson(text));
  if (!list || list.length > 64) return bad;
  const npus = [];
  for (const e of list) {
    if (!isObj(e) || typeof e.FriendlyName !== 'string' || !SAFE_NAME.test(e.FriendlyName) || typeof e.Class !== 'string' || !/^[A-Za-z]{1,40}$/.test(e.Class)) return bad;
    if (!['ComputeAccelerator', 'NPU'].includes(e.Class)) continue;
    const n = e.FriendlyName;
    npus.push({vendor: /intel/i.test(n) ? 'intel' : /qualcomm|hexagon|snapdragon/i.test(n) ? 'qualcomm' : /\bamd\b|ryzen/i.test(n) ? 'amd' : 'unknown', name: cleanText(n), pnpClass: e.Class, source: 'windows-pnp'});
  }
  if (!npus.length) return unknown('no NPU-class PnP devices were listed (absence is not proven)');
  return {status: 'detected', npus};
}

// ---------------------------------------------------------------- Driver compatibility

export const CUDA_DRIVER_TABLE = {
  12: {linux: '525.60.13', win32: '527.41'},
  11: {linux: '450.80.02', win32: '452.39'}
};
export const CUDA_DRIVER_SOURCE = 'NVIDIA CUDA Toolkit release notes, "CUDA Toolkit and Compatible Driver Versions" table (minimum driver for CUDA 12.x: 525.60.13 Linux / 527.41 Windows; CUDA 11.x: 450.80.02 / 452.39). Recorded from documentation, not verified on hardware. Minor-version compatibility within a major is assumed as documented.';

function cmpVersion(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

// driverCompat('cuda-12.4', {version: '535.54.03', platform: 'linux'}) -> compatible | too_old | unknown
export function driverCompat(runtimeName, driverInfo) {
  const out = (status, extra = {}) => ({status, source: CUDA_DRIVER_SOURCE, ...extra});
  const m = typeof runtimeName === 'string' && runtimeName.length <= 40 ? runtimeName.trim().match(/^cuda[ _-]?v?(\d{1,2})(?:\.\d{1,2}){0,2}$/i) : null;
  if (!m) return out('unknown', {reason: 'runtime is not a recognised CUDA toolkit name'});
  if (!isObj(driverInfo) || (driverInfo.vendor !== undefined && driverInfo.vendor !== 'nvidia')) return out('unknown', {reason: 'driver information is missing or not an NVIDIA driver'});
  const row = CUDA_DRIVER_TABLE[Number(m[1])];
  if (!row) return out('unknown', {reason: `CUDA ${m[1]} is not in the recorded table`});
  const platform = driverInfo.platform;
  if (platform !== 'linux' && platform !== 'win32') return out('unknown', {reason: 'driver platform must be linux or win32'});
  const version = driverInfo.version;
  if (typeof version !== 'string' || !/^\d{1,4}(\.\d{1,4}){1,3}$/.test(version)) return out('unknown', {reason: 'driver version missing or malformed'});
  const required = row[platform];
  return out(cmpVersion(version, required) >= 0 ? 'compatible' : 'too_old', {required, driverVersion: version, cudaMajor: Number(m[1]), platform});
}

// ---------------------------------------------------------------- Orchestration

const SOURCE_NAMES = {nvidia: 'nvidia-smi', amd: 'rocm-smi/amd-smi', intel: 'xpu-smi/sycl-ls', apple: 'sysctl+system_profiler', windows: 'windows-cim', vulkan: 'vulkaninfo'};
const NPU_REASON = 'Detected by name or class only. No TOPS, memory or runtime support is claimed.';

// ctx = {platform, arch, commands(name)->bool, exec(file,args)->text|null}. Each probe returns {devices, npus, extra, tried, reasons}.
function step(ctx, out, tool, file, args, parser) {
  if (!ctx.commands(tool)) { out.tried.push({tool, result: 'not_on_path'}); return null; }
  const text = ctx.exec(file, args);
  if (text == null) { out.tried.push({tool, result: 'failed_or_empty'}); return null; }
  const r = parser(text);
  out.tried.push({tool, result: r.status === 'detected' ? 'parsed' : 'no_match'});
  if (r.status !== 'detected') out.reasons.push(`${tool}: ${r.reason}`);
  return r.status === 'detected' ? r : null;
}
const fresh = () => ({devices: [], npus: [], extra: {}, tried: [], reasons: []});

export const DEFAULT_PROBES = {
  nvidia(ctx) {
    const out = fresh();
    if (!ctx.commands('nvidia-smi')) { out.tried.push({tool: 'nvidia-smi', result: 'not_on_path'}); return out; }
    const call = args => ctx.exec('nvidia-smi', args);
    let r = (t => (t == null ? null : parseNvidiaSmiExtended(t)))(call(NVIDIA_EXTENDED_ARGS));
    if (r?.status !== 'detected') {
      const legacy = call(NVIDIA_LEGACY_ARGS);
      r = parseNvidiaSmi(legacy);
      if (r.status !== 'detected') out.reasons.push(`nvidia-smi: ${r.reason}`);
    }
    out.tried.push({tool: 'nvidia-smi', result: r.status === 'detected' ? 'parsed' : 'no_match'});
    if (r.status !== 'detected') return out;
    out.devices = r.devices;
    const head = (t => (t == null ? null : parseNvidiaSmiHeader(t)))(call([]));
    if (head?.status === 'detected') out.extra.cuda = {version: head.cudaVersion, driverVersion: head.driverVersion, label: 'measured'};
    const list = (t => (t == null ? null : parseNvidiaSmiList(t)))(call(['-L']));
    if (list?.status === 'detected') out.extra.mig = {instancesPresent: list.migInstancesPresent, instanceCount: list.migInstanceCount, label: 'measured', note: list.note};
    return out;
  },
  amd(ctx) {
    const out = fresh();
    if (ctx.platform === 'darwin') return out;
    const rocm = step(ctx, out, 'rocm-smi', 'rocm-smi', ['--showproductname', '--showmeminfo', 'vram', '--json'], parseRocmSmi);
    if (rocm) { out.devices = rocm.devices; return out; }
    const st = step(ctx, out, 'amd-smi', 'amd-smi', ['static', '--json'], parseAmdSmiStatic);
    if (st) {
      const mt = ctx.exec('amd-smi', ['metric', '--json']);
      const merged = mergeAmdSmi(st, mt == null ? null : parseAmdSmiMetric(mt));
      out.devices = merged.devices;
    }
    return out;
  },
  intel(ctx) {
    const out = fresh();
    if (ctx.platform === 'darwin') return out;
    const xpu = step(ctx, out, 'xpu-smi', 'xpu-smi', ['discovery', '-j'], parseXpuSmi);
    const sycl = step(ctx, out, 'sycl-ls', 'sycl-ls', [], parseSyclLs);
    if (xpu) out.devices = xpu.devices;
    else if (sycl) out.devices = sycl.devices;
    if (sycl) out.npus = sycl.npus;
    return out;
  },
  apple(ctx) {
    const out = fresh();
    if (ctx.platform !== 'darwin' || ctx.arch !== 'arm64') return out;
    const mem = step(ctx, out, 'sysctl', 'sysctl', ['-n', 'hw.memsize'], parseSysctlMemsize);
    const brand = mem && step(ctx, out, 'sysctl', 'sysctl', ['-n', 'machdep.cpu.brand_string'], parseCpuBrandString);
    if (!mem || !brand) return out;
    const prof = step(ctx, out, 'system_profiler', 'system_profiler', ['SPDisplaysDataType', '-json'], parseSystemProfilerDisplays);
    const wired = step(ctx, out, 'sysctl', 'sysctl', ['-n', 'iogpu.wired_limit_mb'], parseWiredLimit);
    out.devices = [appleUnifiedMemory({memsizeBytes: mem.bytes, chip: brand.chip, gpuCores: prof?.gpuCores ?? null, wiredLimitMb: wired?.wiredLimitMb ?? null})];
    out.npus = [{vendor: 'apple', name: 'Apple Neural Engine', source: 'inferred from Apple Silicon chip name'}];
    return out;
  },
  vulkan(ctx) {
    const out = fresh();
    if (ctx.platform === 'darwin') return out;
    const vk = step(ctx, out, 'vulkaninfo', 'vulkaninfo', ['--summary'], parseVulkanSummary);
    if (vk) out.devices = vk.devices;
    return out;
  },
  windows(ctx) {
    const out = fresh();
    if (ctx.platform !== 'win32') return out;
    const cim = step(ctx, out, 'powershell', 'powershell', WINDOWS_VIDEO_ARGS, parseWindowsVideoController);
    if (cim) out.devices = cim.devices;
    return out;
  },
  npu(ctx) {
    const out = fresh();
    if (ctx.platform !== 'win32') return out;
    const pnp = step(ctx, out, 'powershell', 'powershell', WINDOWS_NPU_ARGS, parseWindowsPnpNpu);
    if (pnp) out.npus = pnp.npus;
    return out;
  }
};

// Tiers: a vendor tool beats the OS CIM view, which beats Vulkan. A later tier never adds a vendor an earlier tier already covered.
const TIERS = [['nvidia', 'amd', 'intel', 'apple'], ['windows'], ['vulkan']];

export function detectAccelerators({platform = process.platform, arch = process.arch, commands, exec = runTool, probes = {}} = {}) {
  const ctx = {platform, arch, commands: typeof commands === 'function' ? commands : () => false, exec: typeof exec === 'function' ? exec : runTool};
  const registry = {...DEFAULT_PROBES};
  if (isObj(probes)) for (const [k, fn] of Object.entries(probes)) if (has(DEFAULT_PROBES, k) && typeof fn === 'function') registry[k] = fn;
  const run = name => {
    try {
      const r = registry[name](ctx) ?? fresh();
      return {...fresh(), ...r};
    } catch { return {...fresh(), reasons: [`${name}: probe failed`]}; }
  };
  const results = {};
  for (const name of Object.keys(registry)) results[name] = run(name);
  const devices = [], covered = new Set(), usedProbes = new Set();
  for (const tier of TIERS) {
    const add = [];
    for (const name of tier) for (const d of results[name].devices) if (!(d.vendor !== 'unknown' && covered.has(d.vendor))) add.push([d, name]);
    for (const [d, name] of add) { devices.push(d); covered.add(d.vendor); usedProbes.add(name); }
  }
  const npuSeen = new Set();
  const npus = Object.values(results).flatMap(r => r.npus).filter(n => { const k = `${n.vendor}|${n.name}`; if (npuSeen.has(k)) return false; npuSeen.add(k); return true; })
    .map(n => ({vendor: n.vendor, name: cleanText(n.name), source: n.source, detectionOnly: true}));
  const tried = Object.values(results).flatMap(r => r.tried);
  const reasons = Object.values(results).flatMap(r => r.reasons);
  const extra = Object.assign({}, ...Object.values(results).map(r => r.extra));
  let gpu;
  if (devices.length) {
    gpu = {...summarise(devices, [...usedProbes].map(n => SOURCE_NAMES[n]).join(', ')), ...extra, probes: tried};
  } else {
    const hint = platform === 'darwin' && arch === 'arm64' ? ' Apple Silicon uses unified memory; its probe did not return a readable result.' : '';
    gpu = {status: 'unknown', reason: (reasons.length ? `No supported GPU probe returned a readable result (${reasons.slice(0, 4).join('; ')}).` : 'No supported GPU probe found (tried nvidia-smi, rocm-smi, amd-smi, xpu-smi, sycl-ls, vulkaninfo, sysctl/system_profiler, Windows CIM; none was on PATH).') + hint, probes: tried};
  }
  const npu = npus.length
    ? {status: 'detected', devices: npus, reason: NPU_REASON}
    : {status: 'unknown', reason: 'No NPU was detected by the available probes (Windows PnP, sycl-ls, Apple Silicon inference). Absence is not proven; capacity is never claimed.'};
  return {gpu, npu};
}
