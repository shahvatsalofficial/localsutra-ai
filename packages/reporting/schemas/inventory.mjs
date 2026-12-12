// SPDX-License-Identifier: Apache-2.0
// Copyright (c) 2026 Vatsal Shah

export default {
  schema: 'localsutra.inventory.v1',
  title: 'Local-AI stack inventory',
  blocks(r) {
    const s = r.summary ?? {};
    const b = [
      {
        t: 'verdict',
        v: 'INVENTORY',
        note: 'Offline read-only listing. No known issue claims are made here. Pair with intel advisories after bundle sync.'
      },
      {
        t: 'meta',
        rows: [
          ['Collected at', r.collectedAt ?? 'unknown'],
          ['Runtimes (detected)', String(s.runtimesDetected ?? 0)],
          ['Python AI packages', String(s.pythonAiPackages ?? 0)],
          ['Node AI packages (lockfile)', String(s.nodeAiPackages ?? 0)],
          ['Compose images', String(s.composeImages ?? 0)],
          ['Docker images (local)', String(s.dockerImages ?? 0)],
          ['Model artifacts', String(s.modelArtifacts ?? 0)],
          ['SBOM components (approx)', String(s.componentCount ?? 0)]
        ]
      }
    ];
    const runtimes = (r.runtimes ?? []).filter(x => x.status !== 'not_found');
    if (runtimes.length) {
      b.push({t: 'h', x: 'Runtimes'}, {t: 'table', head: ['Id', 'Status', 'Version', 'Label'], rows: runtimes.map(x => [x.id, x.status, x.version ?? 'unknown', x.versionLabel ?? x.label ?? 'unknown'])});
    }
    if (r.python?.packages?.length) {
      b.push({t: 'h', x: 'Python AI libraries'}, {t: 'table', head: ['Name', 'Version', 'Label'], rows: r.python.packages.map(p => [p.name, p.version, p.label ?? 'unknown'])});
    }
    if (r.node?.packages?.length) {
      b.push({t: 'h', x: 'Node AI-related lockfile entries'}, {t: 'table', head: ['Name', 'Version', 'Lockfile'], rows: r.node.packages.map(p => [p.name, p.version, p.lockfile ?? 'unknown'])});
    }
    if (r.containers?.composeImages?.length) {
      b.push({t: 'h', x: 'Compose images'}, {t: 'table', head: ['Reference', 'Source'], rows: r.containers.composeImages.map(c => [c.reference, `${c.source}:${c.line}`])});
    }
    if (r.gpuStack?.gpu) {
      const g = r.gpuStack.gpu;
      b.push({t: 'h', x: 'GPU stack'}, {t: 'meta', rows: [['GPU status', g.status ?? 'unknown'], ['CUDA (nvidia-smi header)', r.gpuStack.cuda ? `${r.gpuStack.cuda.driverVersion} / CUDA ${r.gpuStack.cuda.cudaVersion}` : 'not reported']]});
    }
    if (r.models?.artifacts?.length) {
      b.push({t: 'h', x: 'Model artifacts (sample)'}, {t: 'table', head: ['File', 'Format', 'Size bytes', 'SHA-256'], rows: r.models.artifacts.slice(0, 12).map(m => [m.fileName, m.format, String(m.sizeBytes ?? ''), m.sha256 ? `${m.sha256.slice(0, 16)}…` : 'unknown'])});
    }
    b.push({t: 'note', x: 'CycloneDX 1.6 and SPDX sidecars: use `localsutra inventory --sbom cyclonedx|spdx|both --out PATH`.'});
    b.push({t: 'h', x: 'Limitations'}, {t: 'list', items: r.limitations ?? []});
    return b;
  }
};