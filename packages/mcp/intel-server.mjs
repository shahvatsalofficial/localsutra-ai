// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// Read-only MCP server over stdio (newline-delimited JSON-RPC 2.0). No network, no writes.
import readline from 'node:readline';
import {VERSION} from '../core/version.mjs';
import {ask, stackMeta, normalizeStack} from '../core/brief.mjs';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const DENIED_METHODS = new Set([
  'resources/write', 'resources/subscribe', 'sampling/createMessage', 'completion/complete',
  'roots/list', 'logging/setLevel'
]);
const str = {type: 'string', minLength: 1, maxLength: 2048};

export const TOOLS = [
  {name: 'stack_status', description: 'Summarize the configured offline intel stack snapshot (inventory + advisories counts). Read-only; no network.', inputSchema: {type: 'object', properties: {}, additionalProperties: false}},
  {name: 'advisories_for', description: 'List advisory findings from the configured stack snapshot, optionally filtered by component name substring.', inputSchema: {type: 'object', properties: {component: str}, additionalProperties: false}},
  {name: 'exposure_report', description: 'Return exposure listeners from the configured stack snapshot when present; otherwise reports unknown.', inputSchema: {type: 'object', properties: {}, additionalProperties: false}}
];

export function createIntelMcpContext({stack, bundle, inventory} = {}) {
  return {
    stack: stack ?? null,
    bundle: bundle ?? null,
    inventory: inventory ?? stack?.inventory ?? null
  };
}

function exposureFromStack(stack) {
  if (!stack || typeof stack !== 'object') return {listeners: [], source: 'unknown', bundleDate: 'unknown', unknown: ['No stack snapshot configured']};
  const expo = stack.exposure;
  if (expo && Array.isArray(expo.listeners)) {
    const meta = stackMeta(stack);
    return {listeners: expo.listeners.slice(0, 200), source: meta.bundleSource, bundleDate: meta.bundleDate, unknown: []};
  }
  return {listeners: [], source: stackMeta(stack).bundleSource, bundleDate: stackMeta(stack).bundleDate, unknown: ['No exposure report attached to this stack snapshot']};
}

export function handleIntelCall(ctx, name, args = {}) {
  switch (name) {
    case 'stack_status': {
      if (!ctx.stack) return {source: 'unknown', bundleDate: 'unknown', unknown: ['stack snapshot not configured'], inventoryComponents: 0, advisoryFindings: 0};
      const n = normalizeStack(ctx.stack);
      const meta = stackMeta(ctx.stack);
      return {
        source: meta.bundleSource,
        bundleDate: meta.bundleDate,
        inventoryComponents: n.components.length,
        advisoryFindings: n.findings.length,
        modelFiles: n.models.length,
        unknown: meta.bundleDate === 'unknown' ? ['bundle freshness date unknown in snapshot'] : []
      };
    }
    case 'advisories_for': {
      if (!ctx.stack) return {findings: [], source: 'unknown', bundleDate: 'unknown', unknown: ['stack snapshot not configured']};
      const n = normalizeStack(ctx.stack);
      const meta = stackMeta(ctx.stack);
      const needle = typeof args.component === 'string' ? args.component.toLowerCase() : '';
      const findings = n.findings.filter(f => !needle || String(f.component ?? '').toLowerCase().includes(needle) || String(f.id ?? '').toLowerCase().includes(needle))
        .slice(0, 100)
        .map(f => ({
          id: f.id ?? 'unknown',
          component: f.component ?? 'unknown',
          kev: f.kev === true,
          source: f.source ?? 'unknown',
          bundleDate: meta.bundleDate,
          label: f.label ?? 'unknown'
        }));
      return {findings, source: meta.bundleSource, bundleDate: meta.bundleDate, unknown: findings.length ? [] : ['no matching advisories in snapshot']};
    }
    case 'exposure_report': {
      const r = exposureFromStack(ctx.stack);
      return {...r, label: 'runtime-reported'};
    }
    case 'ask': {
      if (!ctx.bundle) throw Object.assign(new Error('bundle not configured for ask'), {code: -32602});
      const report = ask(typeof args.question === 'string' ? args.question : '', {bundle: ctx.bundle, inventory: ctx.inventory});
      return {
        answer: report.matches,
        unknown: report.unknown,
        bundleDate: report.bundleDate,
        source: report.bundleSource,
        schema: report.schema
      };
    }
    default:
      throw Object.assign(new Error(`Unknown tool: ${name}`), {code: -32602});
  }
}

export function respondIntelMcp(ctx, msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return {jsonrpc: '2.0', id: msg?.id ?? null, error: {code: -32600, message: 'Invalid Request'}};
  }
  if (DENIED_METHODS.has(msg.method) || /^resources\/write/.test(msg.method)) {
    return {jsonrpc: '2.0', id: msg.id ?? null, error: {code: -32601, message: 'Write and network operations are refused'}};
  }
  const id = msg.id;
  const isNote = id === undefined;
  const ok = result => (isNote ? null : {jsonrpc: '2.0', id, result});
  const err = (code, message) => (isNote ? null : {jsonrpc: '2.0', id, error: {code, message}});
  if (/fetch|http|https|network/i.test(msg.method)) return err(-32601, 'Network operations are refused');
  switch (msg.method) {
    case 'initialize': {
      const want = msg.params?.protocolVersion;
      return ok({
        protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
        capabilities: {tools: {listChanged: false}},
        serverInfo: {name: 'localsutra-intel', version: VERSION},
        instructions: 'Read-only LocalSutra intel tools. Answers include bundleDate and source fields; unknown means not in the offline snapshot.'
      });
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return null;
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({tools: TOOLS});
    case 'tools/call': {
      const name = msg.params?.name;
      if (!TOOLS.some(t => t.name === name)) return err(-32602, `Unknown tool: ${name}`);
      try {
        const payload = handleIntelCall(ctx, name, msg.params?.arguments || {});
        return ok({content: [{type: 'text', text: JSON.stringify(payload, null, 2)}], isError: false});
      } catch (e) {
        return ok({content: [{type: 'text', text: `Error: ${e.message}`}], isError: true});
      }
    }
    default:
      return err(-32601, `Method not found: ${msg.method}`);
  }
}

export function serveIntelMcp(ctx, {input = process.stdin, output = process.stdout} = {}) {
  const rl = readline.createInterface({input, crlfDelay: Infinity});
  rl.on('line', line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { output.write(JSON.stringify({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}}) + '\n'); return; }
    const out = Array.isArray(msg) ? msg.map(m => respondIntelMcp(ctx, m)).filter(Boolean) : respondIntelMcp(ctx, msg);
    if (out && (!Array.isArray(out) || out.length)) output.write(JSON.stringify(out) + '\n');
  });
  return rl;
}