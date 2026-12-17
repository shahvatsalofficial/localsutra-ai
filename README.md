<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/svg/logo-horizontal-dark.svg">
    <img src="brand/svg/logo-horizontal-light.svg" alt="LocalSutra AI" width="320">
  </picture>
</p>

<p align="center">
  Can your computer run local AI? Check fit, speed and exposure. Offline.
</p>

<p align="center">
  <a href="https://github.com/shahvatsalofficial/localsutra-ai/actions/workflows/ci.yml"><img src="https://github.com/shahvatsalofficial/localsutra-ai/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22-339933" alt="Node >=22">
</p>

**Website:** [shahvatsalofficial.github.io/localsutra-ai](https://shahvatsalofficial.github.io/localsutra-ai/) · **npm:** [localsutra-ai](https://www.npmjs.com/package/localsutra-ai) · **Version:** see [`package.json`](package.json)

**LocalSutra AI** is an offline-first CLI for people running LLMs on their own hardware. It answers whether a model likely fits your RAM/VRAM, how fast workloads might run (with honest labels), whether Ollama or llama.cpp is reachable on loopback, and what your stack exposes on the network—with **no API key, no account, and no network by default**. Optional `intel --sync` is the only built-in outbound path, and only to allow-listed hosts.

Every number is labeled *measured*, *estimated*, *reported by the runtime*, *not run* or *unknown*. Intel answers use **“no known issue in bundle dated X”**, not blanket security verdicts. Exposure is a **checklist** of bind addresses, LAN hints, compose/K8s patterns, and optional local probes—not proof of isolation.

---

## Pick your path

| Path | One line |
|------|----------|
| **Personal** | Run `doctor` and `fit` on your laptop, try the [What-If calculator](documents/html/whatif.html), and compare upgrades before you download weights. |
| **Team** | Inventory many machines with `fleet`, enforce policy with `check --policy`, and share sealed HTML/JSON reports from `audit`. |
| **Air-gap** | Import signed intel with `intel --import`, verify bundle status offline, and skip `--sync` until you choose an allow-listed mirror. |

Brand and voice: [`docs/brand.md`](docs/brand.md). Maintainer FAQ source: [`docs/faq-source.md`](docs/faq-source.md).

---

## 20-second start

Requires **Node.js 22+** (Node 20 reached end of life in April 2026).

```bash
npx localsutra-ai doctor
npx localsutra-ai audit --out my-audit
```

Install globally if you prefer:

```bash
npm i -g localsutra-ai
localsutra doctor
localsutra audit --out my-audit
```

From a git clone (no global install):

```bash
node packages/cli/index.mjs doctor
node packages/cli/index.mjs audit --out my-audit
```

Reports land as matching `.json`, `.md`, and `.html` unless you pass `--format` to print one format. Use `--force` to replace an existing output set.

---

## What it does

| Area | Commands | What you get |
|------|----------|--------------|
| **Hardware** | `doctor` | OS, CPU, RAM, disk, multi-vendor GPU/NPU parsers when tools exist on PATH |
| **Fit & speed** | `fit`, `speed`, `whatif`, `measure`, `infer` | Catalog/heuristic or header-based fit, estimated tok/s, opt-in loopback timing (prompt/output hashed, not stored) |
| **Runtime health** | `probe`, `diagnose`, `sanity` | Loopback Ollama/llama.cpp reachability, triage guides, opt-in smoke checks |
| **Intel (offline)** | `intel`, `inventory`, `advisories`, `exposure`, `scan-model`, `secrets`, `cloud`, `datalayer`, `supplychain`, `brief`, `watch`, `ask` | Sealed bundle status, SBOM, advisories, exposure indicators, static scans—wording stays bundle-dated |
| **Team & policy** | `fleet`, `check --policy`, `scan`, `history` | Fleet fit, declarative checks, repo SARIF/JUnit, local report diff |
| **Evidence** | `audit`, `verify`, `why`, `privacy`, `offline-check`, `keys` | 44-check adversarial self-audit, seal check, optional Ed25519 signature, endpoint inventory |
| **Agents** | `install-skills` | Copies 20 portable `SKILL.md` files into Claude, Cursor, Codex, Gemini, Copilot, or OpenCode layouts |

`benchmark` / `compare` run a **synthetic CPU loop**—explicitly not AI inference. `serve` exposes one sealed report on `127.0.0.1` with a bearer token (not a production service).

Full command reference and labels: **[documentation site](documents/html/index.html)** (rebuild with `npm run docs`).

---

## Intel in one line

`localsutra intel --status` shows whether the offline intel bundle is present and sealed; use `--import` / `--verify` in restricted networks and `--sync` only when you intentionally refresh from allow-listed hosts.

---

## Example: model fit

```bash
npx localsutra-ai fit --catalog fixtures/model-catalog.json --format md
```

Committed transcript: [`docs/proof/cli-fit.txt`](docs/proof/cli-fit.txt) (`npm run proof` regenerates it). Do not copy numbers by hand—free RAM is whatever that run measured. Missing KV cache figures stay `unknown`; labels never promise that a model will load.

---

## Trust boundaries

- **Loopback by default.** Probes target `127.0.0.1` / `::1` unless you widen exposure checks yourself. Intel sync is opt-in.
- **Bounded I/O.** Timeouts, response caps, and schema limits on reports; atomic writes for output sets.
- **Read-only posture.** No runtime installs, model downloads, or telemetry unless you run a command that needs it.
- **Exposure checklist.** `exposure` reports indicators (bind/LAN/compose/K8s/proxy patterns); it does not certify air-gap or zero egress for third-party runtimes.

Details: [`SECURITY.md`](SECURITY.md), [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md), [`docs/LEGAL_AND_TRUST.md`](docs/LEGAL_AND_TRUST.md).

---

## Agent skills

Twenty skills under `skills/` (orchestrator plus specialists). Preview or install:

```bash
localsutra install-skills --project . --ide cursor --dry-run
localsutra install-skills --project . --ide cursor
```

Skills are instructions for your coding agent; the CLI does not require an IDE. Native IDE activation is **not** claimed by this project.

---

## Proof and quality

| Evidence | Where |
|----------|--------|
| Test run (pass/fail/skip counts) | [`docs/proof/test-run.tap`](docs/proof/test-run.tap) |
| Fuzz hostile inputs | [`docs/proof/fuzz-results.json`](docs/proof/fuzz-results.json) |
| Sample audit outputs | [`docs/proof/audit-sample/`](docs/proof/audit-sample/) |
| CLI transcripts | [`docs/proof/`](docs/proof/) |
| File hashes | [`docs/proof/SHA256SUMS.txt`](docs/proof/SHA256SUMS.txt) |

Reproduce: `npm test`, `npm run proof`, `npm run audit`. CI runs on Linux and Windows. macOS is not a CI runner. See [Actions](https://github.com/shahvatsalofficial/localsutra-ai/actions).

---

## Documentation

| Resource | Link |
|----------|------|
| Full docs index (GitHub Pages build) | [`documents/html/index.html`](documents/html/index.html) · [live site](https://shahvatsalofficial.github.io/localsutra-ai/) |
| Implementation status | [`docs/STATUS.md`](docs/STATUS.md) |
| Security policy | [`SECURITY.md`](SECURITY.md) |
| Contributing | [`CONTRIBUTING.md`](CONTRIBUTING.md) |
| Changelog | [`CHANGELOG.md`](CHANGELOG.md) |
| Architecture & roadmap | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`ROADMAP.md`](ROADMAP.md) |

---

## Pull request comment

The scan does not call GitHub unless you opt in. Copy this workflow into the repository you want to scan: [`examples/ci/github-pr.yml`](examples/ci/github-pr.yml).

```yaml
- uses: shahvatsalofficial/localsutra-ai@TAG
  with:
    comment: ${{ github.event.pull_request.head.repo.full_name == github.repository && 'true' || 'false' }}
    token: ${{ github.token }}
    pr: ${{ github.event.pull_request.number }}
    fork: ${{ github.event.pull_request.head.repo.full_name != github.repository && 'true' || 'false' }}
    report-url: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
```

One comment is edited on the next push. A fork pull request keeps the job summary. The comment is size-capped and does not print secrets. Replace `@TAG` with a pinned commit before you rely on it.

## One workflow line

Call the reusable scan from the repository you want to check. The workflow reads files and does not install packages.

```yaml
jobs:
  scan:
    uses: shahvatsalofficial/localsutra-ai/.github/workflows/reusable-localsutra.yml@TAG
    with:
      fail-on: error
```

Replace `@TAG` with a pinned commit. A weekly run that opens one issue is in [`examples/ci/weekly.yml`](examples/ci/weekly.yml). It stays idle until you set `LOCALSUTRA_WEEKLY` to true or start it by hand.

## Accept current findings

`localsutra baseline create --out scan-baseline` writes fingerprints. `localsutra baseline compare --baseline scan-baseline.json` exits 1 only when a new finding is at or above the fail level. The same tree keeps the same fingerprints.

## Measure speed on this machine

`localsutra bench --runtime ollama --model NAME` times a loopback server when you opt in. Tokens per second are stored only when the runtime reports a count and a duration. `localsutra bench --simulate ram=32GB,vram=16GB` changes the memory estimate and leaves speed unknown.

## FAQ (short)

**Will a 7B model fit?** Run `fit`; without KV bytes the answer may be `unknown`. Load the model locally, then use `infer` for measured timing.

**Does it phone home?** No telemetry. Default commands stay offline; only `intel --sync` uses the network, and only to allow-listed hosts.

**Does it install Ollama or pull models?** No.

---

## License and support

Apache-2.0 — see [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). Support and community: [`CONTRIBUTING.md`](CONTRIBUTING.md), [`SUPPORT.md`](SUPPORT.md), [`GOVERNANCE.md`](GOVERNANCE.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).

Created by **Vatsal Shah**. Third-party names (Ollama, llama.cpp, NVIDIA, Claude, Cursor, and others) describe compatibility only. Research citation: [`CITATION.cff`](CITATION.cff).