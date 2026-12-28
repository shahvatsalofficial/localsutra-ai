# Context

Shared memory between Claude Code, Cursor, Antigravity and people. Rules are in [`AGENTS.md`](AGENTS.md). Keep this file short: current facts, open items and a log. Check facts before relying on them. This file is public, so no secrets or personal data.

Track work in JIRA project `OSC` on `https://vatsalshahofficial.atlassian.net` only. Do not use ClickUp. Old ClickUp IDs below are history.

## State on 2026-12-18

| Thing | State | How to check |
|---|---|---|
| Version on `main` | 0.8.0 | `node -e "console.log(require('./package.json').version)"` |
| npm `latest` | 0.8.0 published; provenance logIndex `4452217191` | `npm view localsutra-ai version` |
| GitHub Release | `v0.8.0` published | `gh release list` |
| CI on `main` | 0.8.0 (macOS is not a CI runner) | `gh run list -w CI` |
| Pages | rebuilds `documents/html` then uploads | `gh run list -w Pages` |
| Branch protection on `main` | PR required, status checks required, admins enforced, no force-push/delete; 0 reviews (solo maintainer) | GitHub settings |
| Secret scanning, push protection, Dependabot | enabled | repository Settings, Code security |
| Docs site | https://shahvatsalofficial.github.io/localsutra-ai/ | open it |
| Intel epic | ClickUp `14yh2xk1ujh` (B1–B11) merged in 0.4.0 | local steering |

## Open items

1. Not proven: live inference; real multi-vendor GPUs beyond fixtures; IDE skill activation; production Sigstore intel signing. macOS CI is not used.
2. Intel honesty: never “safe/secure”; use “no known issue in bundle dated X”. No unsourced CVE-2026-* in shipping fixtures (`npm run intel:cve-verify`).
3. macOS is not a CI runner. The maintainer ships from Windows. The CLI still has macOS fixture parsers.
4. Trust epic `14yh2xk1ujm` merged in 0.6.0 (E1–E16, one version). Homebrew tap `d57d921` and Scoop bucket `a3ac7a6` hash the `v0.8.0` tag archives. `packaging/SHA256SUMS` still lists the signed `v0.6.1` archives. winget-pkgs and Ubuntu apt were not submitted. Published GPU rows: 0. A five-person test is out of scope. Native-speaker review and an independent security review are not claimed. Lighthouse desktop on the local docs home is in `docs/lighthouse-desktop.json` (performance 56, accessibility 93, best-practices 96, SEO 100). `packages/core/errors.mjs` exports `LS-E001` through `LS-E017`. Sticky PR comments (0.7.0), reusable scan + baseline + loopback bench (0.8.0, PR #23 `c78c8c0`) are on main. Weekly issue stays opt-in. ClickUp `14yh2xk2193`, `14yh2xk219h`, `14yh2xk219w` merged. GitHub Settings social-preview upload is an owner step. shahvatsal.com was not edited.

## Log

Newest first. One line per work session: date, tool, what changed, what was not verified.

- 2026-12-27, Cursor: Antigravity pointer now says track work in JIRA OSC only. Do not use ClickUp. No product code change. npm stays 0.8.0.
- 2026-12-18, Cursor: 0.8.0 reusable scan, baseline, loopback bench — PR #23 merged (`c78c8c0`), tag `v0.8.0`, Release run `50136860182`, npm provenance logIndex 4452217191, GitHub attestation logIndex 4452216628. Pages run `50136699432`. ClickUp `14yh2xk2193`, `14yh2xk219h`, `14yh2xk219w` merged. Homebrew tap `d57d921`, Scoop bucket `a3ac7a6`. Signed checksums still list `v0.6.1`.
- 2026-12-17, Cursor: 0.7.0 sticky pull request comment — PR #20 merged (`3c63517`), tag `v0.7.0`, Release run `49891387302`, npm provenance logIndex 4441491160, GitHub attestation logIndex 4441490439. Pages run `49891289750`. Comment is opt-in; forks keep the job summary. Homebrew tap `a32e0c6` and Scoop bucket `bc556d1` hash the `v0.7.0` tag archives. Signed checksums still list `v0.6.1`. winget-pkgs and Ubuntu apt were not submitted.
- 2026-12-17, Cursor: 0.6.2 checksums and LS-E ids — PR #18 merged (`440fc72`), tag `v0.6.2`, Release run `49883579620`, npm provenance logIndex 4440897121. Five-person test out of scope. Native-speaker review, independent security review, and community GPU rows stay unclaimed. winget-pkgs and Ubuntu apt not submitted. Homebrew tap `ee9bf79`, Scoop bucket `8494653`.
- 2026-12-16, Cursor: 0.6.1 claims patch — PR #16 merged (`1d617fc`), tag `v0.6.1`, npm `localsutra-ai@0.6.1` provenance logIndex 4431694699. Release run `49728251787`. macOS removed from CI. Lighthouse 12.8.2 desktop on the local docs home: performance 56, accessibility 93, best-practices 96, SEO 100. OpenSSF Gold stays out of scope. Homebrew tap `888d61e`, Scoop bucket `55b1138`.
- 2026-12-16, Cursor: 0.6.0 trust epic shipped — PR #14 merged (`753a694`), tag `v0.6.0`, npm `localsutra-ai@0.6.0` provenance logIndex 4424743242. Epic 14yh2xk1ujm merged. OpenSSF Gold not claimed. Community GPU measurements: 0. winget-pkgs and Ubuntu apt not submitted. Homebrew tap `e7cf5df` and Scoop bucket `96aa59f` point at the v0.6.0 tag archives.
- 2026-12-13, Cursor: 0.5.0 look-and-feel shipped — PR #9 merged (`cef29dd`), tag `v0.5.0`, npm `localsutra-ai@0.5.0` provenance logIndex 4381011059. Epic 14yh2xk1ujk merged. macOS CI passed after bandwidth skip. OpenSSF Gold not claimed. Lighthouse not measured.
- 2026-12-12, Cursor: 0.4.0 Intel shipped — PR #7 merged (`615aa55`), tag `v0.4.0`, npm `localsutra-ai@0.4.0` with provenance (logIndex 4371973721), Pages/Quality green. Epic 14yh2xk1ujh one release. OpenSSF Gold not claimed.
- 2026-12-12, Cursor: Intel packs + docs/brand/CVE CI on `cursor/intel-0.4.0`.
- 2026-12-10, Cursor: 0.3.0 unique features (C1–C14) shipped — PR #6, tag `v0.3.0`, npm with provenance, ClickUp 14yh2xk1ujj merged.
- 2026-12-10, Cursor: 0.2.4 trust fixes shipped earlier the same day.
- 2026-12-04, Claude Code: prepared release 0.2.3 (owner approved).
- 2026-12-03, Claude Code: CodeQL/security/quality workflows; shared AGENTS/CONTEXT.
- 2026-11-26, Claude Code: 0.2.2 released (npm, GitHub).
