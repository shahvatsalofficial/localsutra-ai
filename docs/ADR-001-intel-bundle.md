# ADR-001: LocalSutra Intel Bundle (offline-first)

Status: accepted (0.4.0 B1)  
Date: 2026-12-12

## Context

LocalSutra must answer breach, CVE, exposure, and model-intel questions **without** routine network use. Live data is delivered as a **versioned bundle** on disk. Only `localsutra intel --sync` may fetch from allow-listed hosts.

## Decision

### Layout (`localsutra.intel-bundle.v1`)

Single JSON document (max **50 MiB** on load/sync) with:

| Section | Purpose |
|--------|---------|
| `data.osv.records` | OSV-shaped advisory rows (ecosystem ranges + `sources[]` URLs) |
| `data.kev.entries` | CISA Known Exploited Vulnerabilities references |
| `data.epss.scores` | EPSS scores by CVE id |
| `data.eol.products` | End-of-life dates for runtimes and stacks |
| `data.rules.packs` | Local rule packs (maturity-labelled) |
| `data.modelHashes.hashes` | Known-good / known-bad model file hashes |

Metadata: `bundleVersion`, `generatedAt` (ISO instant), `sources[]` (licence attribution), `notice` (fixture disclaimer).

Companion files in the bundle directory:

- `bundle.json` — sealed payload (`evidence.sha256` integrity seal; **not** identity)
- `bundle.sig` — detached **Ed25519** over the seal digest (identity when keys are trusted)
- `SHA256SUMS.txt` — optional hash list (interim / air-gap workflows)

Production signing plan: **Sigstore** or **minisign** release keys in CI; runtime trusts a shipped SPKI set. Until then, fixtures use `fixture-ed25519-1` test keys.

### Freshness

| Age | Behaviour |
|-----|-----------|
| `< 7 days` | `fresh` |
| `7–29 days` | `stale_warn` — answers must show age; recommend sync |
| `≥ 30 days` | `stale_refuse` — **must not** claim “no known issue in bundle dated X” without refresh |

### Sync policy

- **Hosts**: `github.com`, `api.github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, `codeload.github.com`, `osv.dev`, `api.osv.dev`
- **HTTPS only**, no embedded credentials, `redirect: error`
- **Size cap**: same 50 MiB
- **Checks**: parse + integrity seal; Ed25519 when `bundle.sig` is present; SHA256SUMS when shipped together

Default install path: `~/.localsutra/intel/` or `LOCALSUTRA_INTEL_DIR`.

### CI / release plan

1. Reproducible build job aggregates feeds (OSV buckets, KEV JSON, EPSS dump, EOL table, rules) into `bundle.json`.
2. Seal + sign + `SHA256SUMS.txt`.
3. Attach to **daily** GitHub Release (`localsutra-intel-YYYY-MM-DD`).
4. `intel sync --url <release asset>` on online machines; `intel --import` for air-gap.

### Failure modes

| Failure | User-visible behaviour |
|---------|-------------------------|
| Missing bundle | `intelstatus` → `missing_or_invalid`; no “safe” wording |
| Seal mismatch | verify fails; import/sync refuse |
| Bad / missing signature | verify fails when sig required |
| Stale bundle | warn or refuse “no known issue” per table above |
| Offline | status/verify/import work; sync errors clearly |
| Host not allow-listed | sync refuses before fetch |

### Network audit

`listNetworkCallSites()` in `packages/core/intel-bundle.mjs` documents the only **external** intel fetch (`syncIntelBundle`). All other CLI commands remain offline.

## Consequences

- B3–B11 read the same bundle path API (`loadBundle`, `isStale`, `canClaimNoKnownIssue`).
- Wording: **“no known issue in bundle dated X”**, never “safe” or “secure”.
- CVE ids in shipping bundles must cite `sources[]`; CI (B11) fails hand-typed ids.