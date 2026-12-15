// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as api from '../packages/api/index.mjs';
import {profileHost as coreProfileHost, fitCatalog as coreFitCatalog} from '../packages/core/hardware.mjs';
import {privacyAudit as corePrivacyAudit} from '../packages/core/privacy.mjs';
import {verifySeal as coreVerifySeal} from '../packages/core/util.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// Subset of JSON Schema draft 2020-12. See documents/md/24-api.md.
// additionalProperties omitted or true: unknown keys allowed.
// additionalProperties false: unknown keys fail.
// schemaVersion.const on a schema object must match the instance schema property.
// $ref is local (#/...) and sibling keywords on a $ref object are ignored.
function typeOk(type, value) {
  if (type === 'null') return value === null;
  if (type === 'array') return Array.isArray(value);
  if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  return typeof value === type;
}

function resolveRef(root, schema) {
  if (!schema || typeof schema.$ref !== 'string') return schema;
  assert.equal(schema.$ref.startsWith('#/'), true, schema.$ref);
  let cur = root;
  for (const part of schema.$ref.slice(2).split('/')) cur = cur?.[part];
  assert.ok(cur, schema.$ref);
  return cur;
}

function check(root, schema, value, at, errors) {
  schema = resolveRef(root, schema);
  if (!schema || typeof schema !== 'object') return;
  if (schema.schemaVersion?.const !== undefined && value?.schema !== schema.schemaVersion.const) {
    errors.push(`${at}.schema must equal schemaVersion const ${JSON.stringify(schema.schemaVersion.const)}`);
  }
  if (Object.prototype.hasOwnProperty.call(schema, 'const') && !Object.is(schema.const, value)) {
    errors.push(`${at} must be ${JSON.stringify(schema.const)}`);
    return;
  }
  if (Array.isArray(schema.enum) && !schema.enum.some(item => Object.is(item, value))) {
    errors.push(`${at} is not an allowed value`);
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some(type => typeOk(type, value))) {
      errors.push(`${at} has the wrong type`);
      return;
    }
  }
  if (typeof value === 'string' && typeof schema.pattern === 'string' && !new RegExp(schema.pattern).test(value)) {
    errors.push(`${at} does not match ${schema.pattern}`);
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${at} is below minimum`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${at} is above maximum`);
  }
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push(`${at} has too few items`);
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) errors.push(`${at} has too many items`);
    if (schema.items) value.forEach((item, i) => check(root, schema.items, item, `${at}[${i}]`, errors));
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const props = schema.properties ?? {};
    for (const key of schema.required ?? []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(`${at}.${key} is required`);
    }
    for (const key of Object.keys(value)) {
      if (props[key]) check(root, props[key], value[key], `${at}.${key}`, errors);
      else if (schema.additionalProperties === false) errors.push(`${at}.${key} is not allowed`);
    }
  }
}

function validate(schema, value) {
  const errors = [];
  check(schema, schema, value, '$', errors);
  return errors;
}

function loadSchema(name) {
  const schema = JSON.parse(read(`schemas/v1/${name}.schema.json`));
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(typeof schema.schemaVersion.const, 'string');
  assert.equal(schema.properties.schema.const, schema.schemaVersion.const);
  return schema;
}

const system = {
  platform: () => 'linux',
  arch: () => 'x64',
  release: () => '6.8.0-fixture',
  totalmem: () => 16e9,
  freemem: () => 8e9,
  cpus: () => [{model: 'Fixture CPU'}, {model: 'Fixture CPU'}]
};
const hostOpts = {system, commands: () => false, exec: () => null, disk: () => ({freeBytes: 1_000_000_000})};

function without(value, key) {
  const copy = structuredClone(value);
  delete copy[key];
  return copy;
}

test('api re-exports the core functions unchanged', () => {
  assert.equal(api.profileHost, coreProfileHost);
  assert.equal(api.fitCatalog, coreFitCatalog);
  assert.equal(api.privacyAudit, corePrivacyAudit);
  assert.equal(api.verifySeal, coreVerifySeal);
});

test('hardware report matches schema and a missing required field fails', () => {
  const schema = loadSchema('hardware');
  const report = api.profileHost(hostOpts);
  assert.equal(report.schema, schema.schemaVersion.const);
  assert.equal(api.verifySeal(report), true);
  assert.deepEqual(validate(schema, report), []);
  const broken = without(report, 'profile');
  const errors = validate(schema, broken);
  assert.ok(errors.some(e => e.includes('profile is required')));
  const extra = structuredClone(report);
  extra.extra = true;
  assert.ok(validate(schema, extra).some(e => e.includes('extra is not allowed')));
  const wrong = structuredClone(report);
  wrong.schema = 'localsutra.hardware.v0';
  assert.ok(validate(schema, wrong).length > 0);
});

test('fit catalog matches schema and a missing required field fails', () => {
  const schema = loadSchema('fit');
  const hw = api.profileHost(hostOpts);
  const report = api.fitCatalog([{id: 'EXAMPLE-3B-Q4', parametersB: 3, bitsPerWeight: 4, contextTokens: 4096, kvBytesPerToken: 1024}], hw);
  assert.equal(report.schema, 'localsutra.catalog.v1');
  assert.equal(report.results[0].schema, 'localsutra.fit.v1');
  assert.equal(api.verifySeal(report), true);
  assert.equal(api.verifySeal(report.results[0]), true);
  assert.deepEqual(validate(schema, report), []);
  const errors = validate(schema, without(report, 'summary'));
  assert.ok(errors.some(e => e.includes('summary is required')));
  const row = structuredClone(report);
  delete row.results[0].estimate;
  assert.ok(validate(schema, row).some(e => e.includes('estimate is required')));
});

test('privacy report matches schema and a missing required field fails', () => {
  const schema = loadSchema('privacy');
  const report = api.privacyAudit();
  assert.equal(report.schema, schema.schemaVersion.const);
  assert.equal(api.verifySeal(report), true);
  assert.deepEqual(validate(schema, report), []);
  const errors = validate(schema, without(report, 'claims'));
  assert.ok(errors.some(e => e.includes('claims is required')));
  const refused = api.privacyAudit({endpoint: 'http://example.com/'});
  assert.equal(refused.endpointAllowed, false);
  assert.deepEqual(validate(schema, refused), []);
});

test('declarations and support docs name the contract', () => {
  const types = read('types/localsutra.d.ts');
  assert.match(types, /Hand-written declarations/);
  assert.match(types, /not generated/);
  assert.match(types, /export function profileHost/);
  assert.match(types, /export function fitCatalog/);
  assert.match(types, /export function privacyAudit/);
  assert.match(types, /export function verifySeal/);
  assert.match(types, /export interface Report/);
  const dep = read('docs/DEPRECATION.md');
  assert.match(dep, /Semantic Versioning/);
  assert.match(dep, /one later minor version/);
  assert.match(dep, /Node\.js 22 and Node\.js 24/);
  assert.match(dep, /Windows/);
  assert.match(dep, /macOS/);
  assert.match(dep, /Linux/);
  assert.match(dep, /ARM and WSL2 are best-effort/);
  assert.match(dep, /not GitHub-required checks/);
  for (const line of ['| 0 | ok |', '| 1 | failed |', '| 2 | usage |', '| 3 | unsafe |', '| 4 | seal mismatch |']) {
    assert.ok(dep.includes(line), line);
    assert.ok(read('documents/md/24-api.md').includes(line), line);
  }
  const chapter = read('documents/md/24-api.md');
  assert.match(chapter, /^# Library API/);
  assert.match(chapter, /schemas\/v1\/hardware\.schema\.json/);
  assert.match(chapter, /schemas\/v1\/fit\.schema\.json/);
  assert.match(chapter, /schemas\/v1\/privacy\.schema\.json/);
  assert.match(chapter, /additionalProperties/);
});
