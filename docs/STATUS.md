# Status: verified, partial, planned (v0.8.0, 2026-12-17)

Source of truth for verification: `npm test`, `npm run proof`, `npm run audit`, `npm run intel:cve-verify` and the GitHub Actions matrix. Numbers come from `docs/proof/` (regenerated, not hand-edited).

## Implemented and tested
| Capability | Test evidence | Notes |
|---|---|---|
| Host profile (OS, CPU, RAM, free disk, WSL flag) | unit tests, fixtures | Measured via Node |
| Multi-vendor GPU/NPU parsers (NVIDIA, AMD, Intel, Apple, Vulkan, Windows) | parser tests + format fixtures | Real multi-vendor hardware in CI: **not run** |
| Model-fit heuristic + exact GGUF/safetensors header fit | unit, fuzz | Header path is measured-from-file; catalog path is heuristic |
| Speed / cost / what-if estimates | unit | Estimated with stated assumptions |
| Loopback probe: Ollama `/api/tags`, llama.cpp `/health` | mock loopback servers | Not tested against a real runtime |
| Opt-in Ollama timing / sanity | mock `fetch`, privacy assertions | Live inference: **not run** |
| Synthetic CPU benchmark and compare | unit | Not AI inference |
| Report seal, `verify`, JSON/MD/HTML, evidence labels, `why` | unit, contract tests | Integrity, not signature |
| Skill installer for 6 IDE layouts (20 skills) | idempotence / symlink tests | File placement only; native IDE activation **not verified** |
| Read-only report server | auth, method, bind, tamper tests | Not production |
| `audit` command (44 checks, HTML/MD/JSON) | CLI end-to-end | See `docs/AUDIT_REPORTS.md` |
| Intel bundle (`intel --status\|--verify\|--import\|--sync`) | unit + sealed fixtures | Only `--sync` may use allow-listed HTTPS |
| Inventory + CycloneDX/SPDX sidecars | unit + fixtures | Offline |
| Advisories (KEV/EPSS/sourced CVE match) | unit + sourced fixtures | “No known issue in bundle dated X”; never “safe” |
| Exposure (bind/LAN/compose/K8s/proxy) | unit + fixtures | Optional local `--probe-address` only |
| scan-model (GGUF/pickle/template/digest) | unit + fixtures | Verdict `no_known_bad_pattern` only |
| Secrets + publish-check | unit + allowlisted fixtures | Values never printed |
| Cloud/WSL/K8s + IaC patterns | unit + fixtures | Optional link-local metadata |
| Data-layer store config checks | unit + planted-fault fixtures | No live DB auth |
| Supply-chain skills/rules/MCP patterns | unit + fixtures | Pattern detection, not proof of safety |
| Brief / watch / ask + MCP intel server | unit | Watch does not auto-install OS schedules |
| Intel trust pack (sources doc, corpus eval, CVE verify, VEX) | unit + CI step | Production Sigstore signing: **not claimed** |
| README light/dark `<picture>` lockup | `tests/readme-brand.test.mjs` | Assets from `brand/svg/` |
| Pages theme, help, brand, path guide | `npm run docs`, `tests/docs.test.mjs` | Lighthouse 12.8.2 desktop, local docs home: performance 56, accessibility 93, best-practices 96, SEO 100 (`docs/lighthouse-desktop.json`) |
| HTML report share-safe view | `tests/report-look.test.mjs` | Redacts paths, addresses, model filenames |
| CLI TTY banner | `tests/cli-banner.test.mjs` | Off for pipes, `NO_COLOR`, and `--json` |
| FAQ source (15 questions) | `tests/faq-source.test.mjs` | Grade-8 short and long answers |
| `offline-check`, `verify-install` | trust tests | Process sockets only; not a proof the machine is offline |
| `airgap`, SEA prep, Dockerfile | air-gap tests | Prep blob is not a fused binary; image not pulled |
| Ed25519 `keys` beside the SHA-256 seal | signature tests | Not Sigstore; unknown key does not fail the seal |
| Local `ui` on 127.0.0.1 | `tests` for the dashboard | VS Code view not launched in the editor |
| `localsutra-ai/api` plus `schemas/v1` | API contract tests | Report version stays in `schema` |
| Results DB | results tests | Published entries: 0. Synthetic rows rejected |
| Command contracts | contract tests | CLI does not record a kernel trace |
| Privacy levels and salted prompt hash | privacy tests | Salt is not in the report and not a durable file |
| `security-info`, security.txt, empty VEX | security-program tests | No CVE invented; no PGP key |
| `issue`, `support-bundle` | support tests | Nothing is uploaded |
| Sticky pull request comment | `tests/pr-comment.test.mjs` | Opt-in only. Fork jobs keep the job summary. No live GitHub post from this repo's CI |
| Reusable scan workflow | `tests/weekly-issue.test.mjs` | `workflow_call` inputs and outputs. Weekly issue stays opt-in |
| Scan baseline | `tests/baseline.test.mjs` | Compare fails only on a new fingerprint |
| Loopback bench | `tests/bench-runtime.test.mjs` | Tokens per second only from runtime counters. 32 GB RAM / 16 GB GPU is a memory simulation |
| Signed `v0.6.1` tag-archive checksums | packaging tests | winget-pkgs and Ubuntu apt not submitted |

## Not implemented / not verified
- Live inference against a real Ollama or llama.cpp model (live inference: not run).
- Real-hardware proof for every non-NVIDIA GPU/NPU path.
- Native skill discovery and invocation in Claude Code, Cursor, Codex, Gemini CLI, Copilot, OpenCode.
- External-runtime network egress measurement; full air-gap proof beyond default offline + allow-listed sync.
- Power, energy, thermal metrics from sensors.
- Model downloads, installers, third-party license scanning of model weights.
- Independent third-party security review; accessibility audit with assistive technology.
- Dashboard UI, authenticated multi-user service.
- Production Sigstore signing of intel bundles.
- Native-speaker review of machine-draft quick starts (not done). Independent security review (not commissioned). A five-person test is out of scope.
- Ten seeds from three GPU families (0 community rows accepted).
- winget-pkgs and Ubuntu apt listings (not submitted). POSIX report mode 0600 was not observed on Windows.
- GitHub repository social preview upload in Settings (PNG is in `brand/png/github-social-preview-1280x640.png`; the Settings control is owner UI).

## Known limitations
Fit headroom and overhead are assumptions. Free RAM is a point-in-time reading. The disk figure is for the working-directory volume. Under WSL the Linux guest is reported, not the Windows host. Intel answers are only as fresh as the sealed bundle date; stale bundles must not claim “no known issue”.
