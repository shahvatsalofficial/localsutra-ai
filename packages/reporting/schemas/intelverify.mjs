// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.intelverify.v1',
  title: 'Intel bundle verify',
  blocks(r) {
    return [
      {t: 'verdict', v: r.ok ? 'VERIFIED' : 'FAILED', note: 'Integrity seal plus trusted Ed25519 identity (when signature present).'},
      {t: 'meta', rows: [
        ['Overall', r.ok ? 'pass' : 'fail'],
        ['Seal', r.sealOk ? 'pass' : 'fail'],
        ['Identity signature', r.identityOk ? 'pass' : `fail (${r.identityReason ?? 'n/a'})`],
        ['SHA256SUMS', r.sumsOk ? 'pass' : `fail (${r.sumsReason ?? 'n/a'})`],
        ['Signing key', r.signingKeyId ?? 'n/a'],
        ['Bundle version', r.bundleVersion ?? 'n/a'],
        ['Generated at', r.generatedAt ?? 'n/a'],
      ]},
      {t: 'h', x: 'Limitations'},
      {t: 'list', items: r.limitations ?? []},
    ];
  },
};