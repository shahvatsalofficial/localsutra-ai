// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readdir, readFile, mkdir, writeFile, lstat, realpath, rm} from 'node:fs/promises';
import {assert, hash} from './util.mjs';
import {VERSION} from './version.mjs';

export const IDE_DIRS = {claude: '.claude/skills', cursor: '.cursor/skills', codex: '.agents/skills', gemini: '.gemini/skills', copilot: '.github/skills', opencode: '.opencode/skills'};
const DEFAULT_SOURCE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../skills');
const MANIFEST = '.localsutra-manifest.json';

async function ensureRealDir(base, segments) {
  let cur = base;
  for (const seg of segments) {
    cur = path.join(cur, seg);
    let st = null;
    try { st = await lstat(cur); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (st) assert(st.isDirectory() && !st.isSymbolicLink(), `Refusing to traverse a symlink or non-directory: ${seg}`);
    else await mkdir(cur);
  }
  return cur;
}

async function projectRoot(project) {
  const target = path.resolve(project);
  const st = await lstat(target);
  assert(st.isDirectory() && !st.isSymbolicLink(), 'Project must be a real directory (not a symlink)');
  return realpath(target);
}

async function planFrom(source) {
  const names = (await readdir(source, {withFileTypes: true})).filter(x => x.isDirectory() && /^localsutra-[a-z0-9-]+$/.test(x.name)).map(x => x.name).sort();
  assert(names.length >= 20, 'Skills source folder incomplete');
  const plan = [];
  for (const name of names) {
    const content = await readFile(path.join(source, name, 'SKILL.md'), 'utf8');
    assert(content.startsWith('---\n') || content.startsWith('---\r\n'), `Invalid skill (no frontmatter): ${name}`);
    assert(new RegExp(`^name:\\s*${name}\\s*$`, 'm').test(content), `Skill frontmatter name must match folder: ${name}`);
    plan.push({name, content, sha256: hash(content)});
  }
  return plan;
}

async function readManifest(file) {
  try {
    const text = await readFile(file, 'utf8');
    const data = JSON.parse(text);
    if (!data || data.schema !== 'localsutra.skills-manifest.v1' || !Array.isArray(data.files)) return null;
    return data;
  } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

export async function installSkills(project, ide, {source = DEFAULT_SOURCE, dryRun = false, update = false} = {}) {
  assert(Object.hasOwn(IDE_DIRS, ide), 'Supported IDE: ' + Object.keys(IDE_DIRS).join(', '));
  const real = await projectRoot(project);
  const plan = await planFrom(source);
  const relDir = IDE_DIRS[ide].split('/');
  const manifestPath = path.join(real, ...relDir, MANIFEST);
  const previous = await readManifest(manifestPath);
  let written = 0, skipped = 0, updated = 0, edited = 0;
  const files = [], editedNames = [], recorded = [];
  for (const item of plan) {
    const rel = [...relDir, item.name];
    files.push(path.posix.join(...rel, 'SKILL.md'));
    if (dryRun) { recorded.push({name: item.name, sha256: item.sha256, managed: true}); continue; }
    const dir = await ensureRealDir(real, rel);
    const dest = path.join(dir, 'SKILL.md');
    let current = null;
    try { current = await readFile(dest, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (current === null) {
      await writeFile(dest, item.content, {flag: 'wx'});
      written++;
      recorded.push({name: item.name, sha256: item.sha256, managed: true});
      continue;
    }
    const currentHash = hash(current);
    if (currentHash === item.sha256) {
      skipped++;
      recorded.push({name: item.name, sha256: item.sha256, managed: true});
      continue;
    }
    const old = previous?.files?.find(f => f.name === item.name);
    if (update && old?.managed && currentHash === old.sha256) {
      await writeFile(dest, item.content);
      updated++;
      recorded.push({name: item.name, sha256: item.sha256, managed: true});
      continue;
    }
    skipped++;
    edited++;
    editedNames.push(item.name);
    recorded.push({name: item.name, sha256: currentHash, managed: false});
  }
  const manifest = {schema: 'localsutra.skills-manifest.v1', packageVersion: VERSION, ide, files: recorded};
  if (!dryRun) {
    await ensureRealDir(real, relDir);
    const next = JSON.stringify(manifest, null, 2) + '\n';
    if (previous) await writeFile(manifestPath, next);
    else await writeFile(manifestPath, next, {flag: 'wx'});
  }
  return {ide, project: real, target: IDE_DIRS[ide], dryRun, update, planned: files.length, written, skipped, updated, edited, editedNames, files: dryRun ? files : undefined, hostActivation: 'not_tested'};
}

export async function uninstallSkills(project, ide) {
  assert(Object.hasOwn(IDE_DIRS, ide), 'Supported IDE: ' + Object.keys(IDE_DIRS).join(', '));
  const real = await projectRoot(project);
  const relDir = IDE_DIRS[ide].split('/');
  const manifestPath = path.join(real, ...relDir, MANIFEST);
  const manifest = await readManifest(manifestPath);
  assert(manifest, 'No LocalSutra skill manifest in that project');
  let removed = 0, kept = 0;
  const keptNames = [];
  for (const file of manifest.files) {
    const dest = path.join(real, ...relDir, file.name, 'SKILL.md');
    let current = null;
    try { current = await readFile(dest, 'utf8'); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    if (!file.managed || hash(current) !== file.sha256) { kept++; keptNames.push(file.name); continue; }
    await rm(dest, {force: true});
    await rm(path.dirname(dest), {recursive: false}).catch(() => {});
    removed++;
  }
  if (kept === 0) await rm(manifestPath, {force: true});
  return {ide, project: real, removed, kept, keptNames};
}
