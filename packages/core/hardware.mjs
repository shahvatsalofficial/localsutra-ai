import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {assert, number, seal, cleanText, verifySeal, hash, canonical} from './util.mjs';

// Finds an executable on PATH without running it. "On PATH" is not "installed and working".
export function findCommand(name, {env = process.env, platform = process.platform} = {}) {
  const dirs = (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const ext = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const d of dirs) for (const x of ext) {
    const f = path.join(d, name + x);
    try { if (fs.statSync(f).isFile()) { fs.accessSync(f, fs.constants.X_OK); return true; } } catch { /* keep searching */ }
  }
  return false;
}

// Fixed argv, no shell, short timeout, bounded output. Returns stdout text or null.
function runNvidiaSmi() {
  try {
    return execFileSync('nvidia-smi', ['--query-gpu=name,memory.total,memory.free,driver_version', '--format=csv,noheader,nounits'], {timeout: 4000, encoding: 'utf8', windowsHide: true, maxBuffer: 65536, stdio: ['ignore', 'pipe', 'ignore']});
  } catch { return null; }
}

// Parses nvidia-smi CSV strictly. Anything unexpected yields "unknown", never a guessed GPU.
export function parseNvidiaSmi(text) {
  if (typeof text !== 'string' || !text.trim()) return {status: 'unknown', reason: 'nvidia-smi produced no output'};
  const devices = [];
  for (const line of text.trim().split(/\r?\n/).slice(0, 16)) {
    const parts = line.split(',').map(s => s.trim());
    const [name, total, free, driver] = parts;
    if (parts.length !== 4 || !name || name.length > 120 || !/^[A-Za-z0-9 ._()+\/-]+$/.test(name) || !/^\d{2,7}$/.test(total) || !/^\d{1,7}$/.test(free) || !/^[\d.]{1,16}$/.test(driver)) {
      return {status: 'unknown', reason: 'nvidia-smi output did not match the expected format'};
    }
    devices.push({name: cleanText(name), vramBytes: Number(total) * 1024 * 1024, freeVramBytes: Number(free) * 1024 * 1024, driver});
  }
  const top = devices.reduce((a, b) => (a.vramBytes >= b.vramBytes ? a : b));
  return {status: 'detected', source: 'nvidia-smi', devices, vramBytes: top.vramBytes, freeVramBytes: top.freeVramBytes};
}

export function parseMemAvailable(text) {
  if (typeof text !== 'string') return null;
  const match = text.match(/^MemAvailable:\s+(\d+)\s+kB$/m);
  if (!match) return null;
  const bytes = Number(match[1]) * 1024;
  return Number.isSafeInteger(bytes) ? bytes : null;
}

export function parseVmStat(text, pageSize = 16384) {
  if (typeof text !== 'string' || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1024 * 1024) return null;
  if (!/^Pages free:/m.test(text)) return null;
  const pages = name => {
    const match = text.match(new RegExp(`^Pages ${name}:\\s+(\\d+)\\.`, 'm'));
    return match ? Number(match[1]) : 0;
  };
  const bytes = (pages('free') + pages('inactive') + pages('speculative')) * pageSize;
  return Number.isSafeInteger(bytes) ? bytes : null;
}

function availableBytes(system) {
  if (system !== os) return {bytes: system.freemem?.() || 0, source: 'fixture'};
  try {
    if (process.platform === 'linux') {
      const bytes = parseMemAvailable(fs.readFileSync('/proc/meminfo', 'utf8'));
      if (bytes != null) return {bytes, source: 'linux-memavailable'};
    } else if (process.platform === 'darwin') {
      const page = Number(String(execFileSync('sysctl', ['-n', 'hw.pagesize'], {timeout: 2000, encoding: 'utf8'})).trim());
      const text = execFileSync('vm_stat', {timeout: 2000, encoding: 'utf8', maxBuffer: 65536});
      const bytes = parseVmStat(text, page);
      if (bytes != null) return {bytes, source: 'macos-vm_stat'};
    } else if (process.platform === 'win32') {
      const text = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory'], {timeout: 4000, encoding: 'utf8', windowsHide: true, maxBuffer: 4096});
      const kb = Number(String(text).trim());
      if (Number.isSafeInteger(kb) && kb > 0) return {bytes: kb * 1024, source: 'windows-free-physical'};
    }
  } catch { /* measured free memory is optional; os.freemem remains the fallback */ }
  return {bytes: system.freemem?.() || 0, source: 'os.freemem'};
}

function detectGpu({commands, exec, system}) {
  if (commands('nvidia-smi')) return parseNvidiaSmi(exec());
  const apple = system.platform?.() === 'darwin' && system.arch?.() === 'arm64';
  const hint = apple ? ' Apple Silicon uses unified memory; this adapter does not measure it.' : '';
  return {status: 'unknown', reason: 'No supported GPU probe found (only nvidia-smi is implemented).' + hint};
}

function diskInfo(disk) {
  try { return {status: 'measured', freeBytes: disk().freeBytes, scope: 'working directory volume'}; }
  catch { return {status: 'unknown', reason: 'Free disk space could not be read'}; }
}
const defaultDisk = () => { const s = fs.statfsSync(process.cwd()); return {freeBytes: Number(s.bavail) * Number(s.bsize)}; };

export function profileHost({system = os, commands = findCommand, exec = runNvidiaSmi, disk = defaultDisk} = {}) {
  const cpu = system.cpus?.() || [];
  const total = system.totalmem?.() || 0;
  const mem = availableBytes(system);
  const free = total > 0 ? Math.min(mem.bytes, total) : mem.bytes;
  const release = String(system.release?.() || '');
  const wsl = system.platform?.() === 'linux' && /microsoft|wsl/i.test(release);
  return seal({
    schema: 'localsutra.hardware.v1', source: 'node:os + optional nvidia-smi',
    profile: {
      os: system.platform(), architecture: system.arch(), wsl, cpuLogical: cpu.length, cpuModel: cleanText(cpu[0]?.model || 'unknown'),
      ramBytes: total, freeRamBytes: free, memorySource: mem.source, systemMemoryBytesEstimate: total - free,
      gpu: detectGpu({commands, exec, system}),
      npu: {status: 'unknown', reason: 'No portable NPU probe is implemented'},
      storage: diskInfo(disk),
      tools: {ollama: commands('ollama'), llamaServer: commands('llama-server'), nvidiaSmi: commands('nvidia-smi'), node: true}
    },
    limitations: [
      'Node reports host properties, not the capability of a different target device',
      'GPU detection covers NVIDIA via nvidia-smi only; AMD, Intel, Apple and NPUs are reported unknown, not absent',
      wsl ? 'Running under WSL: GPU, memory and disk figures may differ from the Windows host' : 'No virtualisation restriction detected',
      'Available memory prefers MemAvailable, vm_stat or Windows free physical memory, then falls back to os.freemem. Swap is not counted. A 0.5 GB reserve is applied only in fit.',
      'A tool found on PATH is not proof it is installed correctly or can run a model',
      'No model has been executed by this command'
    ]
  });
}

const RAM_MAX = 16e12;
const RESERVE_GB = 0.5;

export function acceptHardwareProfile(report, {trustUnsealed = false, fileName = 'profile'} = {}) {
  assert(report && report.schema === 'localsutra.hardware.v1' && report.profile, 'Profile schema must be localsutra.hardware.v1');
  const profile = report.profile;
  number(profile.ramBytes, 'ramBytes', 1, RAM_MAX);
  number(profile.freeRamBytes, 'freeRamBytes', 0, profile.ramBytes);
  if (profile.gpu?.vramBytes != null) number(profile.gpu.vramBytes, 'vramBytes', 0, RAM_MAX);
  if (profile.gpu?.freeVramBytes != null) number(profile.gpu.freeVramBytes, 'freeVramBytes', 0, profile.gpu.vramBytes ?? RAM_MAX);
  if (profile.storage?.status === 'measured') number(profile.storage.freeBytes, 'freeBytes', 0, 1e15);
  const sealed = verifySeal(report);
  if (!sealed && !trustUnsealed) throw new Error('Edited or unsealed hardware profile refused. The seal covers the file contents, not a later edit. Pass --trust-unsealed to continue; the fit report will say unverified.');
  const {evidence: _evidence, ...bare} = report;
  return {
    report,
    profileSha256: hash(canonical(bare)),
    profileSource: sealed ? `sealed file ${cleanText(fileName, 80)}` : 'unverified',
    trust: sealed ? 'sealed' : 'unverified'
  };
}

export function fitModel(model, hardware, {headroom = 1.35, profileSource = 'supplied profile', profileSha256 = null} = {}) {
  assert(model && typeof model === 'object', 'Model descriptor required');
  const p = number(model.parametersB, 'parametersB', 0.001, 1000);
  const bits = number(model.bitsPerWeight, 'bitsPerWeight', 1, 32);
  const context = number(model.contextTokens ?? 4096, 'contextTokens', 128, 262144);
  number(headroom, 'headroom', 1, 4);
  const ram = number(hardware?.profile?.ramBytes, 'ramBytes', 1, RAM_MAX);
  const free = number(hardware.profile.freeRamBytes, 'freeRamBytes', 0, ram);
  const weightsGB = p * 1e9 * bits / 8 / 1e9;
  const kvKnown = model.kvBytesPerToken != null;
  const kvGB = kvKnown ? number(model.kvBytesPerToken, 'kvBytesPerToken', 0, 1e9) * context / 1e9 : null;
  const overheadGB = number(model.extraOverheadGB ?? 1.0, 'extraOverheadGB', 0, 1024);
  const bestGB = weightsGB * 1.15 + overheadGB + (kvGB ?? 0);
  const likelyGB = weightsGB * headroom + overheadGB + (kvGB ?? 0);
  const worstGB = weightsGB * 1.5 + overheadGB + (kvGB ?? 0);
  const availableGB = free / 1e9;
  const usableGB = Math.max(0, availableGB - RESERVE_GB);
  const fitCategory = !kvKnown ? 'unknown' : usableGB >= worstGB ? 'fits_comfortably' : usableGB >= likelyGB ? 'tight' : 'does_not_fit';
  const gpu = hardware.profile.gpu ?? {status: 'unknown'};
  let vram;
  if (!kvKnown) vram = {status: 'not_evaluated', reason: 'KV cache was not supplied, so VRAM fit stays unknown'};
  else if (gpu.status !== 'detected' || !gpu.freeVramBytes) vram = {status: 'not_evaluated', reason: gpu.status === 'detected' ? 'Free VRAM was not reported' : `GPU status is ${gpu.status ?? 'unknown'}`};
  else {
    const freeGB = gpu.freeVramBytes / 1e9;
    vram = {status: 'evaluated', vramGB: (gpu.vramBytes ?? gpu.freeVramBytes) / 1e9, freeVramGB: freeGB, category: freeGB >= worstGB ? 'fits_vram' : 'exceeds_single_gpu_vram', note: 'Single-GPU, fully offloaded estimate using free VRAM. Partial offload and multi-GPU are not modelled.'};
  }
  return seal({
    schema: 'localsutra.fit.v1',
    inputs: {profileSource, profileSha256},
    model: {id: cleanText(model.id || 'unspecified'), parametersB: p, bitsPerWeight: bits, contextTokens: context, license: model.license ? cleanText(model.license) : 'unknown', source: model.source ? cleanText(model.source, 200) : 'unspecified'},
    hardware: {os: hardware.profile.os, architecture: hardware.profile.architecture, freeRamGB: availableGB, usableRamGB: usableGB, gpuStatus: gpu.status ?? 'unknown'},
    estimate: {
      weightsGB, kvCacheGB: kvGB, overheadGB, multiplier: headroom, reserveGB: RESERVE_GB,
      rangeGB: {best: bestGB, likely: likelyGB, worst: worstGB}, estimatedRequiredGB: likelyGB,
      fitCategory, kind: 'heuristic_not_measured',
      vram, gpuOffloading: vram.status === 'evaluated' ? 'single_gpu_estimate_only' : 'not_evaluated', speed: 'unknown', modelQuality: 'unknown',
      assumptions: [
        'best = weights x 1.15 + overhead + KV; likely = weights x headroom + overhead + KV; worst = weights x 1.5 + overhead + KV',
        'A missing KV cache is unknown, never a fit',
        '0.5 GB is held back as an OS reserve. Swap is not added',
        'Headroom, reserve and overhead are assumptions, not measurements'
      ]
    },
    limitations: [
      'A static fit estimate is not a load, compatibility or performance guarantee',
      'KV cache is unknown unless kvBytesPerToken is supplied',
      'Fragmentation, runtime implementation, quantisation format and acceleration must be checked separately',
      'Model license and source are copied from the supplied descriptor and are not verified',
      'Free VRAM is used when nvidia-smi reports it. Total VRAM alone is not a fit'
    ]
  });
}

export function fitCatalog(models, hw, meta = {}) {
  assert(Array.isArray(models) && models.length >= 1 && models.length <= 200, 'Bounded model catalog (1..200 entries) required');
  const ids = models.map(m => m?.id).filter(Boolean);
  assert(new Set(ids).size === ids.length, 'Model ids in a catalog must be unique');
  const source = {profileSource: meta.profileSource ?? 'supplied profile', profileSha256: meta.profileSha256 ?? null};
  const results = models.map(model => fitModel(model, hw, source));
  const count = name => results.filter(r => r.estimate.fitCategory === name).length;
  return seal({
    schema: 'localsutra.catalog.v1',
    inputs: {...source, trust: meta.trust ?? 'unspecified'},
    summary: {total: results.length, fitsComfortably: count('fits_comfortably'), tight: count('tight'), doesNotFit: count('does_not_fit'), unknown: count('unknown')},
    results
  });
}
