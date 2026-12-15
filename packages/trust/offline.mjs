// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {createHook} from 'node:async_hooks';
import {getActiveResourcesInfo} from 'node:process';

// Handles that mean this process asked the network stack for something new.
// PIPEs, TTYs and timers are not in this set.
const NETWORK_TYPES = new Set([
  'TCPWRAP',
  'UDPWRAP',
  'DNSCHANNEL',
  'GETADDRINFOREQWRAP',
  'GETNAMEINFOREQWRAP'
]);

export const CAN_SEE = [
  'New TCPWRAP, UDPWRAP, DNSCHANNEL, GETADDRINFOREQWRAP and GETNAMEINFOREQWRAP handles created in this Node process while the observer is enabled',
  'Type names of libuv handles still active when the check ends (process.getActiveResourcesInfo). Those names have no remote address and no payload'
];

export const CANNOT_SEE = [
  'Other processes, including the shell that started this command, a browser, Ollama or llama.cpp',
  'Sockets opened before the observer starts, including anything the CLI did while loading modules',
  'Child processes and native code that never enter Node async hooks',
  'Whether this machine has a route to the internet, or what a firewall will allow next',
  'Bytes on a socket, and any connection that never enters this process',
  'Code that is not executed here, including a dependency added later',
  'The offline-denied CI job. That job is a separate iptables control and is not read from here'
];

export const CLAIM = 'This check reports whether this process opened a new network handle during its own observation window. A passing result does not mean the machine has no network.';

// Runs fn with a hook around it. The hook records new network handles only.
// It does not call DNS, connect, or replace net.Socket.
export async function observe(fn) {
  if (typeof fn !== 'function') throw new Error('observe requires a function');
  const events = [];
  const hook = createHook({
    init(_asyncId, type) {
      if (NETWORK_TYPES.has(type)) events.push({type});
    }
  });
  hook.enable();
  try {
    const result = await fn();
    await new Promise(resolve => { setImmediate(resolve); });
    return {result, events: events.slice()};
  } finally {
    hook.disable();
  }
}

export async function offlineReport() {
  const {events, result: activeHandleTypes} = await observe(() => getActiveResourcesInfo());
  const openedDuringCheck = events.map(event => event.type);
  const ok = openedDuringCheck.length === 0;
  return {
    schema: 'localsutra.offline.v1',
    ok,
    claim: CLAIM,
    openedDuringCheck,
    activeHandleTypes,
    canSee: CAN_SEE,
    cannotSee: CANNOT_SEE,
    summary: ok
      ? 'No new network handle was created in this process during the observation window.'
      : `This process created network handles during the observation window: ${openedDuringCheck.join(', ')}`
  };
}
