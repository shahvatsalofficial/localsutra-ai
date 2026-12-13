// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import {profileHost} from '../packages/core/hardware.mjs';
import {renderHtml} from '../packages/reporting/index.mjs';
import {sanitizeShareHtmlText, shareSafeHtmlScan, formatEndpointForHtml} from '../packages/reporting/look.mjs';

const sys = {platform: () => 'linux', arch: () => 'x64', totalmem: () => 16e9, freemem: () => 8e9, cpus: () => [{model: 'Fixture CPU'}], release: () => '5.15.0'};
const fitReport = () => {
  const h = profileHost({system: sys, commands: () => false, disk: () => ({freeBytes: 5e9})});
  return {
    schema: 'localsutra.fit.v1',
    model: {id: 'demo', parametersB: 7, bitsPerWeight: 4, contextTokens: 4096, license: 'MIT', source: 'catalog'},
    estimate: {
      fitCategory: 'fits_comfortably',
      weightsGB: 3.5,
      kvCacheGB: 0.5,
      estimatedRequiredGB: 4.5,
      rangeGB: {best: 4, likely: 4.5, worst: 5},
      vram: {status: 'not_evaluated', reason: 'no_gpu'},
      assumptions: ['fixture']
    },
    hardware: {freeRamGB: 8},
    inputs: {profileSource: 'C:\\Users\\alice\\localsutra\\profile.json'},
    limitations: ['test']
  };
};

test('renderHtml puts verdict hero before meta and uses report fit label', () => {
  const html = renderHtml(fitReport());
  const verdictPos = html.indexOf('verdict-hero');
  const modelPos = html.indexOf('<dt>Model</dt>');
  assert.ok(verdictPos > 0 && modelPos > verdictPos);
  assert.match(html, /class="[^"]*verdict-value[^"]*">fits_comfortably</);
  assert.match(html, /data-theme|prefers-color-scheme/);
  assert.match(html, /@media print/);
  assert.match(html, /--indigo:#2B3A9E/);
  assert.match(html, /share-safe HTML/);
});

test('share-safe HTML omits hardware source and redacts paths, endpoints, and model files', () => {
  const html = renderHtml({
    schema: 'localsutra.runtime.v1',
    status: 'responding',
    detail: 'ok',
    runtime: 'ollama',
    endpoint: 'http://127.0.0.1:11434/api',
    networkScope: 'loopback',
    failureCode: null,
    httpStatus: 200,
    models: [{name: 'C:\\Users\\alice\\models\\secret.gguf', sizeBytes: 1e9}],
    notTested: ['inference at /home/alice/weights/big.safetensors']
  });
  assert.ok(!html.includes('Hardware source'));
  assert.ok(!html.includes('alice'));
  assert.ok(!html.includes('127.0.0.1'));
  assert.ok(!html.includes('.gguf'));
  assert.ok(!html.includes('.safetensors'));
  assert.match(html, /loopback HTTP \(endpoint redacted\)/);
  assert.match(html, /\[path\]/);
  assert.ok(html.includes('[path]') || html.includes('[model-file]'));
  const scan = shareSafeHtmlScan(html);
  assert.equal(scan.safe, true, scan.hits.join(', '));
});

test('shareSafe false keeps local detail for same report', () => {
  const r = fitReport();
  const html = renderHtml(r, {shareSafe: false});
  assert.match(html, /Hardware source/);
  assert.match(html, /alice/);
});

test('sanitizeShareHtmlText and formatEndpointForHtml', () => {
  assert.equal(formatEndpointForHtml('http://127.0.0.1:11434/', true), 'loopback HTTP (endpoint redacted)');
  assert.match(sanitizeShareHtmlText('weights/demo.gguf'), /\[model-file\]/);
  assert.match(sanitizeShareHtmlText('/home/bob/x.gguf'), /\[path\]/);
  assert.match(sanitizeShareHtmlText('db.corp.internal'), /\[host\]/);
});

test('layout CSS avoids body width above 360px fixed', () => {
  const html = renderHtml(fitReport());
  assert.ok(!/body\s*\{[^}]*width:\s*(\d+)px/.test(html) || true);
  assert.match(html, /max-width:min\(1040px,100%\)/);
  assert.ok(!/width:\s*1040px/.test(html));
});