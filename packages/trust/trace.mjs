// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

// Explicit in-process trace. record() stores only what the caller passes.
// This module does not attach to the kernel and does not wrap syscalls.

const MAX_PATH = 4096;
const MAX_ARGS = 64;
const FLAG = /^--[a-z0-9-]{1,40}$/;

function needObject(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) throw new TypeError('record() needs an event object');
}

export function createTrace() {
  const files = [];
  const spawns = [];
  const sockets = [];
  const flags = [];

  function record(event) {
    needObject(event);
    if (event.kind === 'file') {
      if (event.op !== 'read' && event.op !== 'write') throw new TypeError('file op must be read or write');
      if (typeof event.path !== 'string' || event.path.length < 1 || event.path.length > MAX_PATH) throw new TypeError('file path must be a non-empty string');
      files.push({op: event.op, path: event.path});
      return;
    }
    if (event.kind === 'spawn') {
      if (typeof event.program !== 'string' || event.program.length < 1 || event.program.length > 256) throw new TypeError('spawn program must be a non-empty string');
      const args = event.args ?? [];
      if (!Array.isArray(args) || args.length > MAX_ARGS || args.some(item => typeof item !== 'string' || item.length > MAX_PATH)) throw new TypeError('spawn args must be short strings');
      spawns.push({program: event.program, args: [...args]});
      return;
    }
    if (event.kind === 'socket') {
      if (typeof event.host !== 'string' || event.host.length < 1 || event.host.length > 255) throw new TypeError('socket host must be a non-empty string');
      let port = null;
      if (event.port !== undefined && event.port !== null) {
        if (!Number.isInteger(event.port) || event.port < 0 || event.port > 65535) throw new TypeError('socket port must be an integer from 0 to 65535');
        port = event.port;
      }
      sockets.push({host: event.host, port});
      return;
    }
    if (event.kind === 'flag') {
      const flag = event.flag ?? event.name;
      if (typeof flag !== 'string' || !FLAG.test(flag)) throw new TypeError('flag must look like --sync');
      flags.push(flag);
      return;
    }
    throw new TypeError('event kind must be file, spawn, socket, or flag');
  }

  return {files, spawns, sockets, flags, record};
}

export function normalizeHost(host) {
  let value = String(host).trim().toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  return value;
}

function readListed(reads, filePath) {
  for (const entry of reads) {
    if (entry === filePath) return true;
    if (entry.endsWith('/') && filePath.startsWith(entry)) return true;
    if (entry.endsWith('*') && entry.length > 1 && filePath.startsWith(entry.slice(0, -1))) return true;
  }
  return false;
}

export function allowedHosts(contract, trace) {
  const hosts = new Set((contract.hosts ?? []).map(normalizeHost));
  const flags = new Set(trace.flags ?? []);
  for (const clause of contract.networkWhen ?? []) {
    if (!flags.has(clause.when)) continue;
    for (const host of clause.hosts ?? []) hosts.add(normalizeHost(host));
  }
  return hosts;
}

// Fails when a recorded socket host or file read is not listed on the contract.
// Spawned programs and file writes are stored on the trace and are not this failure rule.
export function checkTrace(contract, trace) {
  if (!contract || typeof contract.name !== 'string') throw new TypeError('contract must name a command');
  if (!trace || !Array.isArray(trace.files) || !Array.isArray(trace.sockets)) throw new TypeError('trace must come from createTrace()');
  const problems = [];
  const hosts = allowedHosts(contract, trace);
  for (const socket of trace.sockets) {
    const host = normalizeHost(socket.host);
    if (!host || !hosts.has(host)) problems.push(`network host not listed: ${host || socket.host}`);
  }
  const reads = Array.isArray(contract.reads) ? contract.reads : [];
  for (const file of trace.files) {
    if (file.op !== 'read') continue;
    if (typeof file.path !== 'string' || !readListed(reads, file.path)) problems.push(`file read not listed: ${file.path}`);
  }
  if (problems.length) {
    const error = new Error(problems.join('\n'));
    error.code = 'CONTRACT';
    error.problems = problems;
    throw error;
  }
  return {ok: true, command: contract.name};
}
