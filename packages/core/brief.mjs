// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import path from 'node:path';
import {writeFile, mkdir} from 'node:fs/promises';
import {assert, seal, cleanText, number} from './util.mjs';

export const BRIEF_SCHEMA = 'localsutra.brief.v1';
export const ASK_SCHEMA = 'localsutra.ask.v1';
export const STACK_SCHEMA = 'localsutra.intel-stack.v1';
const HEX64 = /^[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?$/;
const isPlain = x => x !== null && typeof x === 'object' && !Array.isArray(x);

function parseWhen(v, name) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string' || !ISO.test(v)) throw new Error(`${name} must be an ISO date string`);
  const ms = Date.parse(v.includes('T') ? v : `${v}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`${name} is not a real date`);
  return ms;
}

function findingKey(f) {
  const id = typeof f?.id === 'string' ? cleanText(f.id, 120) : '';
  if (id) return id;
  const component = typeof f?.component === 'string' ? cleanText(f.component, 80) : 'unknown';
  const title = typeof f?.title === 'string' ? cleanText(f.title, 120) : 'finding';
  return `${component}::${title}`;
}

function normalizeFindings(report) {
  if (!isPlain(report)) return [];
  if (report.schema === 'localsutra.advisories.v1' && Array.isArray(report.findings)) return report.findings.filter(isPlain).slice(0, 5000);
  if (report.schema === STACK_SCHEMA && isPlain(report.advisories) && Array.isArray(report.advisories.findings)) {
    return report.advisories.findings.filter(isPlain).slice(0, 5000);
  }
  if (Array.isArray(report.findings)) return report.findings.filter(isPlain).slice(0, 5000);
  return [];
}

function normalizeModels(report) {
  if (!isPlain(report)) return [];
  const inv = report.schema === 'localsutra.inventory.v1' ? report : (report.schema === STACK_SCHEMA && isPlain(report.inventory) ? report.inventory : report);
  const models = Array.isArray(inv?.models) ? inv.models : [];
  return models.filter(isPlain).slice(0, 5000).map(m => ({
    id: cleanText(m.id ?? m.path ?? m.name ?? 'model', 200),
    path: cleanText(m.path ?? m.id ?? '', 300),
    sha256: typeof m.sha256 === 'string' && HEX64.test(m.sha256) ? m.sha256 : null,
    label: typeof m.label === 'string' ? cleanText(m.label, 40) : 'unknown'
  }));
}

function normalizeComponents(report) {
  if (!isPlain(report)) return [];
  const inv = report.schema === 'localsutra.inventory.v1' ? report : (report.schema === STACK_SCHEMA && isPlain(report.inventory) ? report.inventory : report);
  const comps = Array.isArray(inv?.components) ? inv.components : [];
  return comps.filter(isPlain).slice(0, 5000).map(c => ({
    id: cleanText(c.id ?? c.name ?? 'component', 120),
    name: cleanText(c.name ?? c.id ?? 'component', 120),
    version: cleanText(c.version ?? 'unknown', 80),
    eolDate: typeof c.eolDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.eolDate) ? c.eolDate : null,
    label: typeof c.label === 'string' ? cleanText(c.label, 40) : 'unknown'
  }));
}

export function stackMeta(report) {
  if (!isPlain(report)) return {bundleDate: null, bundleSource: null, recordedAt: null};
  const bundleDate = cleanText(report.bundleDate ?? report.bundle?.generatedAt ?? report.generatedAt ?? 'unknown', 40);
  const bundleSource = cleanText(report.bundleSource ?? report.bundle?.source ?? report.source ?? 'local bundle', 200);
  const recordedAt = typeof report.recordedAt === 'string' ? report.recordedAt : null;
  return {bundleDate: bundleDate || 'unknown', bundleSource, recordedAt};
}

export function normalizeStack(report) {
  assert(isPlain(report), 'Stack report must be an object');
  const allowed = new Set([STACK_SCHEMA, 'localsutra.advisories.v1', 'localsutra.inventory.v1']);
  if (typeof report.schema === 'string' && !allowed.has(report.schema)) {
    throw new Error(`Unsupported report schema for brief: ${cleanText(report.schema, 60)}`);
  }
  return {
    meta: stackMeta(report),
    findings: normalizeFindings(report),
    models: normalizeModels(report),
    components: normalizeComponents(report)
  };
}

export function brief(previousReport, currentReport, {now = () => new Date()} = {}) {
  if (!isPlain(previousReport)) throw new Error('Previous stack report must be an object');
  if (!isPlain(currentReport)) throw new Error('Current stack report must be an object');
  const prev = normalizeStack(previousReport);
  const curr = normalizeStack(currentReport);
  const prevAt = parseWhen(prev.meta.recordedAt, 'previous.recordedAt') ?? 0;
  const currAt = parseWhen(curr.meta.recordedAt, 'current.recordedAt') ?? now().getTime();

  const prevFindings = new Map(prev.findings.map(f => [findingKey(f), f]));
  const newAdvisories = [];
  const newlyKev = [];
  for (const f of curr.findings) {
    const key = findingKey(f);
    const before = prevFindings.get(key);
    if (!before) newAdvisories.push({
      id: cleanText(f.id ?? key, 120),
      component: cleanText(f.component ?? 'unknown', 80),
      kev: f.kev === true,
      source: cleanText(f.source ?? 'unknown', 300),
      bundleDate: curr.meta.bundleDate,
      label: typeof f.label === 'string' ? cleanText(f.label, 40) : 'structural'
    });
    const kevNow = f.kev === true;
    const kevBefore = before?.kev === true;
    if (kevNow && !kevBefore) {
      newlyKev.push({
        id: cleanText(f.id ?? key, 120),
        component: cleanText(f.component ?? 'unknown', 80),
        source: cleanText(f.source ?? 'unknown', 300),
        bundleDate: curr.meta.bundleDate,
        label: typeof f.label === 'string' ? cleanText(f.label, 40) : 'structural'
      });
    }
  }

  const prevModels = new Map(prev.models.map(m => [m.id || m.path, m]));
  const modelHashChanges = [];
  for (const m of curr.models) {
    const key = m.id || m.path;
    const old = prevModels.get(key);
    if (old && old.sha256 && m.sha256 && old.sha256 !== m.sha256) {
      modelHashChanges.push({
        id: key,
        path: m.path,
        oldSha256: old.sha256,
        newSha256: m.sha256,
        bundleDate: curr.meta.bundleDate,
        label: 'measured'
      });
    }
  }

  const prevComp = new Map(prev.components.map(c => [c.id, c]));
  const eolReached = [];
  for (const c of curr.components) {
    if (!c.eolDate) continue;
    const eolMs = parseWhen(c.eolDate, 'eolDate');
    if (eolMs === null || eolMs > currAt) continue;
    const before = prevComp.get(c.id);
    const wasReached = before?.eolDate ? (parseWhen(before.eolDate, 'eolDate') ?? Infinity) <= prevAt : false;
  /* component newly past EOL when EOL date is on/before current snapshot and was not already past at previous snapshot */
    if (!wasReached) {
      eolReached.push({
        id: c.id,
        name: c.name,
        version: c.version,
        eolDate: c.eolDate,
        bundleDate: curr.meta.bundleDate,
        label: c.label
      });
    }
  }

  const changeCount = newAdvisories.length + newlyKev.length + eolReached.length + modelHashChanges.length;
  return seal({
    schema: BRIEF_SCHEMA,
    inputs: {
      previousRecordedAt: prev.meta.recordedAt,
      currentRecordedAt: curr.meta.recordedAt,
      bundleDate: curr.meta.bundleDate,
      bundleSource: curr.meta.bundleSource
    },
    summary: {changeCount, newAdvisories: newAdvisories.length, newlyKev: newlyKev.length, eolReached: eolReached.length, modelHashChanges: modelHashChanges.length},
    newAdvisories,
    newlyKev,
    eolReached,
    modelHashChanges,
    notice: changeCount ? 'Changes since the previous stack snapshot.' : 'No changes since the previous stack snapshot in the compared fields.',
    limitations: [
      'Brief compares advisory ids, KEV flags, model SHA-256 values and end-of-life dates present in the two input reports. It does not re-scan the host.',
      'Missing version data stays unknown; this tool does not write "safe" or "secure".',
      'Advisory coverage is only as fresh as the bundle dated in the current report.'
    ]
  });
}

const PLATFORMS = new Set(['linux', 'darwin', 'windows']);

function cronLine(command, outFile) {
  const cmd = command.replace(/\n/g, ' ').trim();
  const log = outFile ? ` >> ${JSON.stringify(outFile)} 2>&1` : '';
  return `# LocalSutra intel watch — review before installing\n# Runs weekly Sunday 03:15 local time; adjust the schedule.\n15 3 * * 0 ${cmd}${log}\n`;
}

function systemdUnits(command, outFile) {
  const cmd = command.replace(/\n/g, ' ').trim();
  const redirect = outFile ? ` >> ${outFile} 2>&1` : '';
  return [
    '# LocalSutra intel watch — review before enabling (systemctl enable --now localsutra-intel-watch.timer)',
    '[Unit]',
    'Description=LocalSutra intel stack re-check',
    '',
    '[Service]',
    'Type=oneshot',
    `ExecStart=/bin/sh -c ${JSON.stringify(`${cmd}${redirect}`)}`,
    '',
    '--- localsutra-intel-watch.timer ---',
    '[Unit]',
    'Description=Weekly LocalSutra intel watch',
    '',
    '[Timer]',
    'OnCalendar=Sun *-*-* 03:15:00',
    'Persistent=true',
    '',
    '[Install]',
    'WantedBy=timers.target'
  ].join('\n');
}

function launchdPlist(command, outFile) {
  const cmd = command.replace(/\n/g, ' ').trim();
  const parts = cmd.split(/\s+/);
  const program = parts[0] ?? 'node';
  const args = parts.slice(1);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0"><dict>',
    '  <key>Label</key><string>ai.localsutra.intel.watch</string>',
    '  <key>ProgramArguments</key><array>',
    `    <string>${program}</string>`,
    ...args.map(a => `    <string>${String(a).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`),
    '  </array>',
    '  <key>StartCalendarInterval</key><dict><key>Weekday</key><integer>0</integer><key>Hour</key><integer>3</integer><key>Minute</key><integer>15</integer></dict>',
    '  <key>StandardOutPath</key><string>' + cleanText(outFile ?? '/tmp/localsutra-intel-watch.log', 300) + '</string>',
    '  <key>StandardErrorPath</key><string>' + cleanText(outFile ?? '/tmp/localsutra-intel-watch.log', 300) + '</string>',
    '</dict></plist>'
  ];
  return lines.join('\n');
}

function taskSchedulerXml(command, outFile) {
  const cmd = command.replace(/\n/g, ' ').trim();
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo><Description>LocalSutra intel watch (review before importing)</Description></RegistrationInfo>',
    '  <Triggers><CalendarTrigger><StartBoundary>2026-01-01T03:15:00</StartBoundary><ScheduleByWeek><WeeksInterval>1</WeeksInterval><DaysOfWeek><Sunday /></DaysOfWeek></ScheduleByWeek></CalendarTrigger></Triggers>',
    '  <Actions><Exec><Command>cmd.exe</Command><Arguments>/c ' + cleanText(cmd, 400) + (outFile ? ` &gt;&gt; ${cleanText(outFile, 260)} 2&gt;&amp;1` : '') + '</Arguments></Exec></Actions>',
    '</Task>'
  ].join('\n');
}

export async function watchSchedule({platform, command, outFile, write = false, fsDeps} = {}) {
  assert(typeof command === 'string' && command.trim().length >= 3, 'command is required');
  const plat = cleanText(platform ?? process.platform, 24).toLowerCase();
  const normalized = plat === 'win32' ? 'windows' : plat;
  if (!PLATFORMS.has(normalized)) throw new Error('platform must be linux, darwin or windows');
  const out = typeof outFile === 'string' && outFile.length ? path.resolve(outFile) : null;
  let unitText;
  if (normalized === 'linux') unitText = cronLine(command.trim(), out) + '\n\n' + systemdUnits(command.trim(), out);
  else if (normalized === 'darwin') unitText = launchdPlist(command.trim(), out);
  else unitText = taskSchedulerXml(command.trim(), out);
  const reviewPath = out ? `${out}.schedule.txt` : null;
  if (write) {
    if (!reviewPath) throw new Error('--write requires --out-file so the schedule text has a destination');
    const mkdirFn = fsDeps?.mkdir ?? mkdir;
    const writeFn = fsDeps?.writeFile ?? writeFile;
    await mkdirFn(path.dirname(reviewPath), {recursive: true});
    await writeFn(reviewPath, unitText + '\n', {flag: 'wx'});
  }
  return seal({
    schema: 'localsutra.watch-schedule.v1',
    platform: normalized,
    command: cleanText(command, 500),
    outFile: out,
    writeApplied: write === true,
    scheduleFile: write ? reviewPath : null,
    unitText,
    notice: write ? 'Schedule text written for review. It was not registered with cron, systemd, launchd or Task Scheduler.' : 'Schedule text only. Pass --write to save the unit file locally for review (does not install).',
    limitations: [
      'This command does not register a system schedule unless you install the printed unit yourself.',
      'Webhook delivery is not configured here; only local file output is described.',
      'Review paths and privileges before enabling any scheduler entry.'
    ]
  });
}

const PRODUCT_ALIASES = [
  {key: 'ollama', patterns: [/ollama/i]},
  {key: 'llama.cpp', patterns: [/llama\.?cpp/i, /llama-server/i, /llama\.cpp build/i]},
  {key: 'llama-cpp-python', patterns: [/llama-?cpp-?python/i]},
  {key: 'open-webui', patterns: [/open\s*webui/i]},
  {key: 'langflow', patterns: [/langflow/i]},
  {key: 'comfyui', patterns: [/comfyui/i]},
  {key: 'gradio', patterns: [/gradio/i]}
];

function productsInQuestion(question) {
  const q = String(question ?? '');
  const hits = PRODUCT_ALIASES.filter(p => p.patterns.some(rx => rx.test(q))).map(p => p.key);
  return [...new Set(hits)];
}

function bundleAdvisories(bundle) {
  if (!isPlain(bundle)) return [];
  const rows = Array.isArray(bundle.advisories) ? bundle.advisories : (Array.isArray(bundle.rows) ? bundle.rows : []);
  return rows.filter(isPlain).slice(0, 5000);
}

function versionHits(inventory, product) {
  const comps = normalizeComponents(inventory);
  return comps.filter(c => c.name.toLowerCase().includes(product) || c.id.toLowerCase().includes(product) || product.includes(c.name.toLowerCase()));
}

export function ask(question, {bundle, inventory} = {}) {
  assert(isPlain(bundle), 'bundle is required');
  const bundleDate = cleanText(bundle.generatedAt ?? bundle.bundleDate ?? 'unknown', 40);
  const bundleSource = cleanText(bundle.source ?? bundle.bundleSource ?? 'offline bundle', 200);
  const products = productsInQuestion(question);
  const matches = [];
  const unknown = [];

  if (!products.length) {
    unknown.push('Could not infer which product the question names. Name Ollama, llama.cpp, llama-cpp-python or another listed stack component.');
  }

  const advisories = bundleAdvisories(bundle);
  for (const product of products) {
    const installed = versionHits(inventory ?? {}, product);
    const version = installed[0]?.version ?? 'unknown';
    if (version === 'unknown') unknown.push(`Installed version for ${product} is unknown in the supplied inventory.`);
    const related = advisories.filter(a => {
      const alias = Array.isArray(a.aliases) ? a.aliases : [];
      const prod = cleanText(a.product ?? a.component ?? '', 80).toLowerCase();
      return prod === product || alias.map(x => String(x).toLowerCase()).includes(product) || product.includes(prod);
    });
    if (!related.length) {
      matches.push({
        product,
        installedVersion: version,
        answer: `no known issue in bundle dated ${bundleDate} for the version range we could check`,
        matchedAdvisories: 0,
        source: bundleSource,
        bundleDate,
        label: 'structural'
      });
      continue;
    }
    const ids = related.map(a => cleanText(a.id ?? 'advisory', 80)).slice(0, 20);
    const kev = related.some(a => a.kev === true);
    matches.push({
      product,
      installedVersion: version,
      answer: kev
        ? `The offline bundle dated ${bundleDate} lists ${related.length} advisory record(s) for ${product}, including CISA KEV-listed item(s). This is not proof your build is exploited; compare your installed version to fixed-in guidance in the bundle.`
        : `The offline bundle dated ${bundleDate} lists ${related.length} advisory record(s) that may apply to ${product}. Installed version reported: ${version}. Compare ranges in the bundle; unknown version means cannot tell.`,
      matchedAdvisories: related.length,
      advisoryIds: ids,
      kevListed: kev,
      sources: related.flatMap(a => (Array.isArray(a.sources) ? a.sources : [])).slice(0, 10).map(s => ({
        url: cleanText(s.url ?? 'unknown', 300),
        retrieved: cleanText(s.retrieved ?? 'unknown', 40)
      })),
      source: bundleSource,
      bundleDate,
      label: 'structural'
    });
  }

  return seal({
    schema: ASK_SCHEMA,
    question: cleanText(question, 500),
    bundleDate,
    bundleSource,
    matches,
    unknown,
    limitations: [
      'Answers use only the supplied offline bundle and inventory snapshot. No live CVE feed and no network lookup.',
      'Unknown installed versions are reported as cannot tell, not safe.',
      'Wording reports bundle coverage dated ' + bundleDate + ', not a machine scan.'
    ]
  });
}