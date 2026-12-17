# Changelog

## 0.8.0 - 2026-12-17
- **Reusable scan.** `.github/workflows/reusable-localsutra.yml` takes a path and a fail level and returns a finding count. Third-party actions stay pinned. The workflow reads the checkout and does not install packages.
- **Weekly example.** `examples/ci/weekly.yml` is a Monday cron that stays idle until `LOCALSUTRA_WEEKLY` is true or you start it by hand. It keeps one tracking issue.
- **Baseline.** `baseline create` writes scan fingerprints. `baseline compare` exits 1 only when a new finding is at or above the fail level. The same tree keeps the same fingerprints.
- **Bench.** `bench --runtime ollama|llama|mlx` measures tokens per second only when the runtime reports a count and a duration, and records time-to-first-token from the first chunk. `--simulate ram=32GB,vram=16GB` changes the memory estimate and does not invent a speed. Loopback only. This Windows CI does not run an MLX server.

## 0.7.0 - 2026-12-17
- **Pull request comment.** `comment: true` posts one plain-language scan summary and edits that same comment on the next run. The default is off, so the scan makes no network call. A fork pull request, a missing token, or a missing pull request number keeps the job summary. The comment is size-capped, secret text is redacted, and the full report link must be an `https://github.com` URL. Example: `examples/ci/github-pr.yml`. This repository's CI runs `node scripts/pr-comment.mjs --dry-run` and does not post.

## 0.6.2 - 2026-12-17
- **Five-person test:** out of scope. No tester count is recorded.
- **Checksums:** `packaging/SHA256SUMS` now lists the `v0.6.1` tag archives (SHA-256 computed 2026-12-16) and is signed with the existing minisign public key `31CE738463D899B5`. In-repo Homebrew, Scoop, winget, and apt files point at those archives. winget-pkgs and Ubuntu were not given a submission.
- **Error ids:** `packages/core/errors.mjs` exports `ERROR_CATALOG` with `LS-E001` through `LS-E017` for the 17 codes already in `docs/error-catalogue.json`. No new failure condition was added.
- **Still not claimed:** native-speaker review, an independent security review, and community GPU rows. `data/results/published.json` still has 0 entries. The GPU table script rejects a synthetic row.

## 0.6.1 - 2026-12-16
- **Recorded script results.** Lighthouse 12.8.2 desktop on the local built docs home (`docs/lighthouse-desktop.json`, 2026-12-16T05:07:15.455Z): performance 56, accessibility 93, best-practices 96, SEO 100. That URL is `http://127.0.0.1:4173/`, not the public Pages site. `npm test`, `npm run audit` (44 checks), `npm run coverage` (floors lines 90 / branches 82 / functions 90), `npm run docs`, and `npm run proof` stay the checks those claims use.
- **CI:** `macos-latest` is removed from the test matrix and from the weekly evidence matrix. The maintainer ships from Windows. Linux and Windows Node 22 and 24 stay the required checks. `ubuntu-24.04-arm` Node 22 stays and is not required.

## 0.6.0 - 2026-12-16
- **Offline trust and everyday experience (epic 14yh2xk1ujm, E1–E16, one release).** Not split across versions.
- **Trust:** `offline-check` watches this process for new sockets. `verify-install` hashes a manifest and exits 1 when a listed file changes. A CI job drops new outbound traffic after checkout, then runs doctor, help, offline-check, and verify. Checkout and Node setup still use the network.
- **Air-gap:** `airgap` prints the carry flow. `packaging/Dockerfile` has no `npm install` and documents `docker run --network none`. `scripts/build-sea.mjs` can write a Node SEA prep blob for the current OS. That blob is not a fused executable, and the image was not pulled here.
- **Threat model:** rows T16–T23. `writeReportFile` requests mode `0600` on POSIX. Windows ACLs are not that mode. No external review was commissioned.
- **First run:** no arguments print a local summary and three next commands. `explain NAME`, `next`, and shell completions for bash, zsh, fish, and PowerShell.
- **UI:** `ui` serves one HTML page on `127.0.0.1` with a 24+ character token. A VS Code view reads a local report file. It was not launched in the editor.
- **API:** `localsutra-ai/api` exports `profileHost`, `fitCatalog`, `privacyAudit`, and `verifySeal`. Schemas live in `schemas/v1/`. Report version stays in `schema`.
- **Results database:** validator rejects synthetic rows and personal fields. Published entries: 0. Ten seeds from three GPU families were not measured.
- **Signatures:** Ed25519 sits beside the SHA-256 seal. `keys` manages a local key. `verify` still checks the seal, and rejects a signed report whose signature does not match. An unknown key is reported. The secret is not a Sigstore signer. Intel bundles still use the fixture key.
- **Contracts:** `docs/command-contracts.json` lists reads, writes, programs, and network per command. `checkTrace` fails a planted extra socket or file read. The CLI does not record a kernel trace.
- **Privacy:** levels minimal, standard, and full. `infer` and `measure` store a salted prompt hash. The salt stays in the process, or in `LOCALSUTRA_PROMPT_SALT`. It is not in the report. There is no durable salt file.
- **Security program:** private advisory URL, volunteer targets of 3 days to acknowledge and 14 days for a fix plan, `docs/security.txt`, and an empty VEX file. No CVE was invented. No PGP key is published.
- **Quality:** CI also runs `macos-latest` Node 22 and `ubuntu-24.04-arm` Node 22. Those rows are not required checks. Help on one Windows sample was 1440 ms, over a 300 ms goal and under the 3 s fail line. WSL2 is not a hosted job.
- **Install channels:** tag `v0.5.0` archive digests are real and signed (`packaging/SHA256SUMS`, minisign public key `31CE738463D899B5`). Homebrew tap `shahvatsalofficial/homebrew-localsutra` and Scoop bucket `shahvatsalofficial/scoop-localsutra` are public. winget-pkgs and Ubuntu apt were not submitted. The minisign secret is not in git.
- **Access:** `docs` search and a man page. Five quick starts are machine drafts. Native-speaker review was not done. axe was not run.
- **Project:** CONTRIBUTING, conduct, issue forms, roadmap, and 20 proposed good-first tasks. Two volunteers did not merge a pull request.
- **Support:** `issue` prints redacted Markdown. `--github` prints a title-only URL. `support-bundle` writes an uncompressed zip. Nothing is uploaded.
- **Not claimed:** OpenSSF Gold, a Lighthouse score, a five-person test, an independent security review, or ten real GPU-family measurements.

## 0.5.0 - 2026-12-13
- **New look and feel (epic 14yh2xk1ujk, one release):** README, GitHub Pages, HTML reports, and brand surfaces. Not split across versions.
- **README:** light and dark logo via `<picture>`, promise line, Personal / Team / Air-gap path cards, links to the what-if calculator, `docs/brand.md` and `docs/faq-source.md`. Clone commands use `packages/cli/index.mjs` (there is no `bin/localsutra.mjs`).
- **Pages:** Auto / Light / Dark / Mix theme, `/brand` and `/help`, three-path guide, mobile bottom nav, web manifest, Open Graph image, `SoftwareApplication` JSON-LD on the home page only. Role guides, troubleshooting and error codes are in the docs nav.
- **Reports:** verdict hero, print CSS, brand colors, fluid layout near 390px. HTML share view redacts home paths, user directories, IP addresses, host-like names, model filenames and loopback endpoints. `renderHtml(report, {shareSafe: false})` keeps local detail. JSON shape unchanged.
- **CLI:** two-line ASCII mark (`L` / `o`) only when stdout is a TTY, `NO_COLOR` is unset, and the output is not `--json`.
- **Words:** canonical 15-question FAQ (`docs/faq-source.md`), help center with offline search and FAQPage JSON-LD, role guides, troubleshooting, and `docs/error-catalogue.json` (17 codes from probe/measure and diagnose). `packages/core/errors.mjs` is not in this repo, so there are no `LS-E` rows.
- **Brand:** asset index, real CLI recordings, `docs/brand.md`. Action branding color is the named color `purple` because Actions reject a hex; Indigo `#2B3A9E` stays the brand token. Issue and pull request templates use the light/dark lockup.
- **Not claimed:** OpenSSF Gold, a Lighthouse score, a five-person outside test, or a GitHub Settings social-preview upload (the 1280×640 PNG is in the repo; the Settings screen is an owner step). `audit --help` is not a flag; the command exits 2 with `Unknown option --help.`
- Live bandwidth tests skip when free memory is below the 256 MiB reserve plus the buffer. The command still refuses that run with `Not enough free memory for this bandwidth test. Lower --megabytes.` GitHub macOS runners hit that limit.

## 0.4.0 - 2026-12-12
- **LocalSutra Intel (epic 14yh2xk1ujh, B1–B11) — one release:** offline breach/CVE/exposure/model-file/key/cloud/database intelligence for local-AI stacks. Default remains offline; only `intel --sync` may use allow-listed HTTPS hosts.
- **B1 Bundle:** ADR `docs/ADR-001-intel-bundle.md`; sealed sample bundle + Ed25519 fixture signing; CLI `intel --status|--verify|--import|--sync`; freshness warn at 7d / refuse “no known issue” claims after 30d.
- **B2 Inventory:** `inventory` with CycloneDX 1.6 / SPDX sidecars (runtimes, libs, drivers, containers, model files).
- **B3 Advisories:** offline KEV → EPSS → severity matching; sourced CVEs only (e.g. CVE-2024-34359, CVE-2024-42479, CVE-2025-3248). Never hand-typed CVE-2026-* placeholders. Wording: “no known issue in bundle dated X”, never “safe”.
- **B4 Exposure:** `exposure` bind/LAN/compose/K8s/proxy heuristics for AI ports; optional local `--probe-address` only.
- **B5 scan-model:** bounded GGUF / chat-template / pickle opcode / Ollama digest / Modelfile / HF `trust_remote_code` scan; verdict `no_known_bad_pattern` only.
- **B6 Secrets:** `secrets` + `publish-check` + share-safe report check; values never printed; fixtures allowlisted for gitleaks.
- **B7 Cloud/GPU host:** offline cloud/WSL/K8s detection + IaC/Docker pattern scan; optional link-local metadata.
- **B8 Data-layer:** RAG/store pack (Chroma, Qdrant, Postgres, Redis, …) with planted-fault fixtures.
- **B9 Supply chain:** skills/rules/MCP/ComfyUI/WebUI pattern scan + skill checksum drift.
- **B10 Brief/watch/ask/MCP:** stack diff brief, schedule text (not auto-installed), offline `ask`, read-only MCP intel server.
- **B11 Trust pack:** `docs/INTEL_SOURCES.md`, labelled corpus + precision/recall script, `intel-cve-verify` CI guard, `toVex`.
- Quality workflow runs `node scripts/intel-cve-verify.mjs`. Brand kit refreshed under `docs/brand/`. This release does not claim OpenSSF Gold.

## 0.3.0 - 2026-12-10
- **C1 Speed prediction before download (`speed`):** Estimates tokens/s ranges (low/likely/high) from memory bandwidth (measured with an opt-in multi-threaded worker or looked up from a spec table) and model bytes-per-token, with assumptions printed. No reference-machine accuracy claim is made until measured on real hardware.
- **C2 Exact fit from the model file (`fit --model FILE`, `fit --ollama NAME`, `modelinfo`):** Reads GGUF v2/v3 and safetensors headers directly (zero dependencies, bounded reads) to compute exact tensor bytes and KV cache bytes for a requested context length and KV type (`f16`, `q8_0`, `q4_0`, `--flash-attention`). Not yet compared against live `llama.cpp` RSS.
- **C3 More hardware (`doctor`):** Adds parsers for AMD (`rocm-smi`), Intel (`xpu-smi`, `sycl-ls`), Apple (`system_profiler`), Vulkan (`vulkaninfo`), Windows (`Get-CimInstance`), NPUs, and multi-GPU inventories with a driver compatibility table. Non-NVIDIA parsers are verified against format fixtures; real-hardware verification is pending.
- **C4 Runtime measurement v2 (`measure`):** Opt-in timing of cold vs warm runs, TTFT, prompt eval and decode tokens/s against loopback Ollama or llama.cpp, keeping prompt hashes only. Tested against local mock servers; not yet run against a live runtime.
- **C5 Diagnose (`diagnose`):** Root-cause triage for local-AI failures (OOM, CUDA/ROCm driver mismatch, port conflict, quantization/context overflow, loopback refusal) with 16 cause docs in `docs/diagnose/`.
- **C6 Recommend (`recommend`, `whatsnew`):** Offline model recommendations ranked by task and hardware fit from a sealed, SHA-256-listed catalog (`fixtures/intel/models-catalog.json`, 38 rows across 22 families). Catalog specs were compiled from memory and are marked for review against upstream model cards; the catalog is sealed and hash-listed, not cryptographically signed.
- **C7 Cost and energy (`cost`):** Estimates electricity cost, kWh, CO2e and break-even vs cloud API pricing from measured or user-supplied wattage and throughput, with a worked example in `docs/examples/cost-worked-example.md`.
- **C8 Fleet and policy (`fleet`, `check --policy`):** Evaluates a team hardware inventory against a model catalog and checks hosts/models against declarative JSON policies.
- **C9 PR workflow (`scan`, `action.yml`, `.pre-commit-hooks.yaml`):** Scans repos for unpinned actions, unsafe local-AI endpoints, and model/runtime config issues; outputs SARIF 2.1.0 and JUnit XML. Includes a composite GitHub Action, pre-commit hooks, and CI examples in `examples/ci/`.
- **C10 Agent skills quality:** Trimmed from 25 to 20 focused skills (`skills/`, `.claude/agents/`, `agents/manifest.json`), added a 100-question lexical routing eval (`fixtures/skills/routing-eval.json`, 92.0% pass, floor 90%) and injection tests (`fixtures/skills/injection/`). Native IDE activation remains unverified (`docs/skills-activation.md`).
- **C11 History and trend (`history`):** Stores sealed reports locally, diffs two runs, and flags regressions by rule.
- **C12 Evidence labels & `why` (`why --report FILE --field PATH|--list`):** Every numeric field in every sampled report carries an evidence label (`measured`, `runtime-reported`, `estimated`, `user-supplied`, `unknown`, `structural`) enforced by `tests/evidence.test.mjs`, and reports include a "Where the numbers come from" table.
- **C13 Model sanity check (`sanity`):** Opt-in deterministic smoke checks (loopback Ollama) for empty/garbled/repetitive output without storing prompt or output text. Tested against mock servers.
- **C14 What-if & buying guide (`whatif`, `fit --what-if`, Pages calculator):** Models RAM/VRAM/GPU/quant/context upgrades with shareable links, plus a self-contained offline calculator at `documents/html/whatif.html` backed by `fixtures/intel/gpu-table.json`.
- **Evidence workflow:** Added `.github/workflows/evidence.yml` (weekly + manual dispatch) running `scripts/evidence-run.mjs`. macOS CI remains non-required (no owner macOS runner).

## 0.2.4 - 2026-12-10
- Trust fixes from the 0.2.2 review, shipped together: seal checks accept only 64 hex characters and return false instead of throwing; `canonical()` rejects NaN, Infinity and BigInt; hardware profiles from a file must match schema `localsutra.hardware.v1` and a valid seal unless `--trust-unsealed`; redaction covers Hugging Face, Google, Slack, Stripe, GitLab, JWT, database URLs and Azure account keys on every free-text field; the report server rejects the placeholder token, a foreign Host and repeated failures; report writes are atomic; runtime probes use an allow-list of ports and never copy response bytes into errors; `install-skills --update` and `uninstall-skills` follow a manifest and keep edited files; unknown flags fail with a suggestion; JSON imports reject prototype keys and extreme depth.
- Fit states are `fits_comfortably`, `tight`, `does_not_fit` and `unknown`. A missing KV cache is `unknown`. VRAM uses free memory from `nvidia-smi` when that field is present. Usable RAM subtracts a 0.5 GB reserve and does not count swap.
- Documentation facts (audit check count, fit labels, Node 22) are checked by `tests/docs-facts.test.mjs`. The 0.2.0 note below named `documents/LocalSutra-AI/`; the documentation sources live in `documents/md/`.
- Brand lockup from the project brand kit is on the README and the docs site.
- Supply chain: gitleaks workflow, CycloneDX SBOM with an empty component list, release refused unless the ref is a tag whose commit is on `main`, Pages rebuilds the site before upload. This release does not claim an OpenSSF Gold badge.

## 0.2.3 - 2026-12-04
- Fixed three CodeQL findings: `verify`, `fit`, `compare` and `serve` now open a file once and check and read through that handle (no check-then-read race); documentation anchor slugs no longer use partial tag stripping.
- New workflows: CodeQL, Security (dependency review, zizmor), Quality (actionlint, coverage floors, evidence regeneration, package contents), OpenSSF Scorecard.
- All actions pinned to commit SHAs; checkouts drop credentials; release runs the audit before publishing and no longer asks for `contents: write`; the publishing job uses the bundled npm (no extra install, no cache) and Pages write scopes sit only on the deploy job.
- Shared `AGENTS.md` and `CONTEXT.md` for Claude Code, Cursor and Antigravity, with short tool pointer files.
- `npm run release:prep -- X.Y.Z`; release checklist rewritten; drift tests in `tests/agents.test.mjs`.

## 0.2.2 - 2026-11-25
### Changed
- Documentation site rebuilt: landing page, light theme by default with a dark toggle, phone and desktop layouts, sidebar and on-page contents, sitemap, robots.txt and structured data.
### Added
- Visuals: pipeline, decision flowcharts, trust-boundary diagram, memory-fit chart, cold/warm timing chart, evidence ladder, architecture layers.
- New pages: Real-World Scenarios (nine situations with output produced by the real CLI at build time) and How It Works.
- `npm run docs`; `tests/docs.test.mjs` checks links, placeholders, theme default and version on the built site.

## 0.2.1 - 2026-11-17
### Changed
- Requires Node.js 22+ (Node 20 is end of life). CI matrix: Node 22 and 24 on Linux and Windows, Node 24 on macOS.
- GitHub Actions moved to current majors (`checkout@v7`, `setup-node@v7`, `upload-artifact@v7`); Dependabot keeps them current.
### Added
- Documentation site on GitHub Pages: https://shahvatsalofficial.github.io/localsutra-ai/ (built from `documents/html`, deployed by `pages.yml`).
- Issue and pull-request templates, Dependabot config, `CODEOWNERS`.
- Tests that keep `package.json`, the plugin manifest, `CITATION.cff` and `version.mjs` on one version, and validate every report against the envelope schema.
### Fixed
- `.claude-plugin/plugin.json` still said 0.1.0 and linked to a placeholder `OWNER/localsutra` URL.
- Schema `$id` pointed at `example.invalid`; it now points at the real raw file URL.

## 0.2.0 — 2026-11-16
### Added
- `audit` command: 37 adversarial assurance checks, sample outputs, evidence tiers and a not-tested list, written as **HTML, Markdown and JSON** (`audit-report.*` plus per-artifact reports). Verdicts: `APPROVED_WITH_EVIDENCE`, `REVIEW_REQUIRED`, `BLOCKED_UNSAFE`.
- Every report command now writes JSON + Markdown + HTML (`--out`) or prints any of them (`--format`). Accessible, responsive, light/dark, print-friendly HTML.
- Hardware: NVIDIA GPU name/VRAM/driver via `nvidia-smi` (fixed argv, strict parser), free disk space, WSL detection, single-GPU VRAM fit.
- Runtime probe failure codes (`timeout`, `redirect_refused`, `response_too_large`, `invalid_payload`, `unreachable`, `http_error`, `not_ready`), cold vs warm labelling for inference samples, benchmark warm-up and stdev.
- `--version`, `--force`, `--quiet`, `--dry-run`, `--format`; `privacy` now includes a data inventory.
- `scripts/proof.mjs` regenerates test logs, fuzz results, CLI transcripts and a real audit under `docs/proof/`.
- Documentation set under `documents/LocalSutra-AI/` (MD + HTML), `llms.txt`, `CITATION.cff`, `NOTICE`, `THIRD_PARTY_NOTICES.md`, `SUPPORT.md`.
- 122 tests (was 84), including seeded fuzzing and CLI end-to-end tests.
### Fixed
- Installer rejected valid project directories on Windows when the path used 8.3 short names (false "symlinked project" error). It now canonicalises the root and checks every deeper path segment with `lstat`.
- Windows CI: symlink tests now use junctions; no more `EPERM` failures; test runner no longer depends on shell globbing.
- `canonical()` serialised `undefined` members inconsistently, which could break a seal after a JSON round-trip.
- Report server now answers non-GET requests with 405 and no longer sends a permissive CORS header.
- Markdown reports now escape pipes and control characters; duplicate model ids and empty catalogs are rejected.
### Changed
- Published as `localsutra-ai` on npm (binary names `localsutra`, `localsutra-ai`).

## 0.1.0 — 2026-11-16
Working offline-first core, explicit loopback probe, benchmark/report APIs, initial specialist skills and workflow definitions.
