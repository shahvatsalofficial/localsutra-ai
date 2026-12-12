// Keeps the files shared by Claude Code, Cursor and Antigravity from drifting apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {VERSION} from '../packages/core/version.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const POINTERS = ['CLAUDE.md', 'GEMINI.md', '.cursor/rules/localsutra.mdc', '.agents/rules/localsutra.md'];

test('every tool entry file points to the shared rules and context and stays short', () => {
  for (const f of POINTERS) {
    const text = read(f);
    assert.match(text, /AGENTS\.md/, f);
    assert.match(text, /CONTEXT\.md/, f);
    assert.ok(text.split('\n').length <= 15, `${f} is growing its own rules`);
  }
  assert.match(read('.cursor/rules/localsutra.mdc'), /^alwaysApply: true$/m);
});

test('AGENTS.md only names npm scripts that exist and files that exist', () => {
  const agents = read('AGENTS.md'), scripts = JSON.parse(read('package.json')).scripts;
  for (const [, name] of agents.matchAll(/npm run ([a-z0-9:-]+)/g)) assert.ok(scripts[name], `missing script ${name}`);
  for (const [, link] of agents.matchAll(/\]\(([^)#:]+)\)/g)) assert.ok(fs.existsSync(path.join(ROOT, link)), `missing ${link}`);
});

test('CONTEXT.md version row matches the code', () => {
  assert.ok(read('CONTEXT.md').includes(`| Version on \`main\` | ${VERSION} |`));
});

test('release:prep refuses bad, old or unlogged versions and changes nothing', () => {
  const before = read('package.json') + read('CONTEXT.md') + read('CITATION.cff');
  for (const [arg, message] of [['abc', /like 1\.2\.3/], [VERSION, /not newer/], ['0.0.1', /not newer/], ['999.0.0', /CHANGELOG/]]) {
    const r = spawnSync(process.execPath, ['scripts/release-prep.mjs', arg], {cwd: ROOT, encoding: 'utf8', timeout: 240000});
    assert.equal(r.status, 1, arg);
    assert.match(r.stderr, message);
  }
  assert.equal(read('package.json') + read('CONTEXT.md') + read('CITATION.cff'), before);
});

const SKILL_NAMES = ['benchmark-lab', 'compatibility-bridge', 'evidence-ledger', 'fleet-policy', 'hardware-atlas', 'history-trends', 'ide-bridge', 'inference-witness', 'install-steward', 'memory-guardian', 'model-fit', 'model-provenance', 'model-sanity', 'offline-proof', 'prime', 'quantization-lens', 'release-auditor', 'runtime-doctor', 'security-scan', 'setup-mentor'].map(n => 'localsutra-' + n);

test('skills/ holds exactly the 20 named skills, each mirrored by an agent role file and a manifest role', () => {
  const dirs = fs.readdirSync(path.join(ROOT, 'skills'), {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name).sort();
  assert.deepEqual(dirs, SKILL_NAMES);
  const manifest = JSON.parse(read('agents/manifest.json'));
  assert.deepEqual(manifest.roles.map(r => r.id).sort(), SKILL_NAMES);
  assert.equal(manifest.chief, 'localsutra-prime');
  assert.deepEqual(fs.readdirSync(path.join(ROOT, '.claude/agents')).map(f => f.replace(/\.md$/, '')).sort(), SKILL_NAMES);
  for (const n of SKILL_NAMES) assert.match(read('.claude/agents/' + n + '.md'), new RegExp('skills/' + n + '/SKILL\\.md'));
});
