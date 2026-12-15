// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

// First screen and the local "what next" choice. No network, no user name, no home path.

export const NEXT_COMMANDS = Object.freeze({
  doctor: 'localsutra doctor --out hardware',
  fit: 'localsutra fit --catalog CATALOG.json --profile hardware.json',
  probe: 'localsutra probe --runtime ollama'
});

const PLATFORMS = new Set(['linux', 'win32', 'darwin', 'freebsd', 'openbsd', 'aix', 'android', 'sunos', 'haiku']);
const GPU_STATUS = new Set(['detected', 'unknown']);

export function colourOn(opts = {}) {
  if (opts?.plain === true) return false;
  if (process.env.NO_COLOR !== undefined) return false;
  return true;
}

function unwrap(profile) {
  if (profile == null) return null;
  if (typeof profile !== 'object' || Array.isArray(profile)) throw new TypeError('profile must be an object or null');
  if (profile.profile && typeof profile.profile === 'object' && !Array.isArray(profile.profile)) return profile.profile;
  return profile;
}

function ramGb(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0 || bytes > 16e12) return null;
  return (Math.round((bytes / 1e9) * 10) / 10).toFixed(1);
}

function factSentence(profile) {
  if (!profile) return 'No hardware profile was passed in.';
  const bits = [];
  if (PLATFORMS.has(profile.os)) bits.push(profile.os === 'win32' ? 'Windows' : profile.os);
  if (typeof profile.architecture === 'string' && /^[a-z0-9_]{1,20}$/.test(profile.architecture)) bits.push(profile.architecture);
  if (Number.isInteger(profile.cpuLogical) && profile.cpuLogical >= 1 && profile.cpuLogical <= 1024) bits.push(`${profile.cpuLogical} logical CPUs`);
  const gb = ramGb(profile.ramBytes);
  if (gb != null) bits.push(`about ${gb} GB RAM`);
  const head = bits.length ? `${bits.join(', ')}.` : 'The profile had no RAM or CPU figures this screen could show.';
  const gpu = GPU_STATUS.has(profile.gpu?.status) ? profile.gpu.status : null;
  return gpu ? `${head} GPU status: ${gpu}.` : head;
}

function toolPresent(value) {
  return value === true || (typeof value === 'string' && value.length > 0);
}

/** Tiny local choice. profile is a hardware profile, a sealed report, or null. */
export function nextChoice(profile) {
  const inner = unwrap(profile);
  const wsl = inner?.wsl === true ? ' This profile is from WSL, so it may not match the Windows host.' : '';
  if (!inner || ramGb(inner.ramBytes) == null) {
    return {
      id: 'doctor',
      command: NEXT_COMMANDS.doctor,
      why: `No usable RAM figure was passed in. doctor reads this computer and writes a profile. It does not call the network.${wsl}`
    };
  }
  if (inner.gpu?.status === 'detected' && toolPresent(inner.tools?.ollama)) {
    return {
      id: 'probe',
      command: NEXT_COMMANDS.probe,
      why: `The profile has RAM, a detected GPU, and ollama on PATH. probe checks loopback only. It does not call the network.${wsl}`
    };
  }
  return {
    id: 'fit',
    command: NEXT_COMMANDS.fit,
    why: `The profile has a RAM figure. fit compares a catalog file you already have with that profile. It does not call the network.${wsl}`
  };
}

function paint(on, text) {
  return on ? `\u001b[1m${text}\u001b[0m` : text;
}

/** Lines for a no-argument first run. Pass {plain: true} to force plain text. */
export function firstRunLines(profile, opts = {}) {
  const inner = unwrap(profile);
  const on = colourOn(opts);
  const choice = nextChoice(inner);
  const order = [NEXT_COMMANDS.doctor, NEXT_COMMANDS.fit, NEXT_COMMANDS.probe];
  const start = order.indexOf(choice.command) + 1;
  const lines = [
    'LocalSutra can look at this computer without calling the network.',
    factSentence(inner),
    `Start with command ${start}.`
  ];
  if (inner?.wsl === true) lines.push('This profile is from WSL, so it may not match the Windows host.');
  order.forEach((command, index) => {
    lines.push(`${index + 1}. ${paint(on, command)}`);
  });
  return lines;
}
