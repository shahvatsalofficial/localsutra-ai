// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

import {CARRY_STEPS, CARRY_TEXT, ChecksumError, parseFileList, writeSha256Lines} from '../../trust/airgap.mjs';

export {CARRY_STEPS, CARRY_TEXT};

export default {
  name: 'airgap',
  bool: [],
  value: ['files', 'checksum-out'],
  help: [
    '  airgap  [--files a,b --checksum-out FILE]',
    '          print the air-gap carry flow. Checksums are sha256 lines for that file list.',
    '          Intel import stays on: intel --import FILE (also --status, --verify, --sync).',
  ].join('\n'),
  async run(o, h) {
    const report = {
      schema: 'localsutra.airgap.v1',
      carry: CARRY_TEXT,
      steps: CARRY_STEPS,
      offlineDoctor: 'node packages/cli/index.mjs doctor',
      offlineContainer: 'docker run --rm --network none <image>',
      intelCommand: 'intel',
      intelActions: ['--import FILE', '--status', '--verify', '--sync --url HTTPS_URL'],
      note: 'airgap does not download, and it does not reimplement intel import or sync.',
    };
    const wantFiles = o.files !== undefined;
    const wantOut = o['checksum-out'] !== undefined;
    if (wantFiles !== wantOut) {
      throw new h.UsageError('Pass --files and --checksum-out together');
    }
    if (!wantFiles) return report;
    let files;
    try {
      files = parseFileList(o.files);
    } catch (e) {
      if (e instanceof ChecksumError) throw new h.UsageError(e.message);
      throw e;
    }
    try {
      const lines = await writeSha256Lines(files, o['checksum-out']);
      return {...report, checksums: {file: o['checksum-out'], text: lines}};
    } catch (e) {
      if (e instanceof ChecksumError) throw new h.UsageError(e.message);
      throw e;
    }
  },
};
