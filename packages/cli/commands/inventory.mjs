// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {inventoryHost, toCycloneDx, toSpdx} from '../../core/inventory.mjs';

async function writeOut(file, body, force) {
  const dest = path.resolve(file);
  await mkdir(path.dirname(dest), {recursive: true});
  try { await writeFile(dest, body, {flag: force ? 'w' : 'wx'}); }
  catch (e) { if (e.code === 'EEXIST') throw new Error(`Refusing to overwrite ${dest}. Pass --force.`); throw e; }
}

export default {
  name: 'inventory',
  bool: [],
  value: ['path', 'sbom'],
  help: '  inventory [--path DIR] [--out FILE] [--format json|md|html] [--sbom cyclonedx|spdx|both]\n            offline local-AI stack inventory with optional CycloneDX 1.6 / SPDX SBOM sidecars',
  async run(o, h) {
    const roots = o.path ? [path.resolve(o.path)] : undefined;
    const inv = await inventoryHost({roots, env: process.env});
    const sbom = o.sbom;
    if (sbom && !['cyclonedx', 'spdx', 'both'].includes(sbom)) throw new h.UsageError('--sbom must be cyclonedx, spdx or both');
    const force = Boolean(o.force);
    if (o.out && sbom) {
      const stem = String(o.out).replace(/\.(json|md|html|cdx\.json|spdx\.json)$/i, '');
      if (sbom === 'cyclonedx' || sbom === 'both') {
        await writeOut(`${stem}.cdx.json`, JSON.stringify(toCycloneDx(inv), null, 2) + '\n', force);
      }
      if (sbom === 'spdx' || sbom === 'both') {
        await writeOut(`${stem}.spdx.json`, JSON.stringify(toSpdx(inv), null, 2) + '\n', force);
      }
    }
    if (o.quiet) {
      console.log(`localsutra inventory: ${inv.summary.componentCount} component(s), ${inv.summary.runtimesDetected} runtime(s), ${inv.summary.modelArtifacts} model artifact(s)`);
      return undefined;
    }
    return inv;
  }
};