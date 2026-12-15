// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {TOOL, VERSION} from '../../core/version.mjs';

const VEX_REL = path.join('advisories', 'localsutra.vex.json');

export default {
  name: 'security-info',
  bool: [],
  value: [],
  help: '  security-info\n            print the package version and how many statements advisories/localsutra.vex.json contains',
  async run(_o, h) {
    const file = path.join(h.root, VEX_REL);
    let doc;
    try {
      doc = JSON.parse(await readFile(file, 'utf8'));
    } catch (e) {
      throw new h.UsageError(e instanceof SyntaxError ? `${VEX_REL} is not JSON` : `Cannot read ${VEX_REL}`);
    }
    if (!doc || typeof doc !== 'object' || !Array.isArray(doc.statements)) {
      throw new h.UsageError(`${VEX_REL} must contain a statements array`);
    }
    const n = doc.statements.length;
    console.log(`${TOOL} ${VERSION}`);
    console.log(`advisories file has ${n} statement${n === 1 ? '' : 's'}`);
  }
};
