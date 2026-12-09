// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah
// CycloneDX component list. This package has zero runtime dependencies, so components is empty.
import {readFileSync, writeFileSync} from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const bom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.6',
  serialNumber: `urn:uuid:00000000-0000-4000-8000-${pkg.version.replaceAll('.', '').padStart(12, '0').slice(-12)}`,
  version: 1,
  metadata: {
    timestamp: '1970-01-01T00:00:00Z',
    component: {
      type: 'application',
      name: pkg.name,
      version: pkg.version,
      licenses: [{license: {id: 'Apache-2.0'}}],
      purl: `pkg:npm/${pkg.name}@${pkg.version}`
    }
  },
  components: []
};
const out = new URL('../sbom.cdx.json', import.meta.url);
writeFileSync(out, JSON.stringify(bom, null, 2) + '\n');
console.log(`wrote ${pkg.name}@${pkg.version} with ${bom.components.length} components`);
