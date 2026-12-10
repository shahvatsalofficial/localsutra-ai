# Context

Shared memory between Claude Code, Cursor, Antigravity and people. Rules are in [`AGENTS.md`](AGENTS.md). Keep this file short: current facts, open items and a log. Check facts before relying on them. This file is public, so no secrets or personal data.

## State on 2026-12-10

| Thing | State | How to check |
|---|---|---|
| Version on `main` | 0.3.0 | `package.json` |
| npm `latest` | 0.2.3 until the `v0.2.4` tag publish succeeds; confirm before relying | `npm view localsutra-ai version` |
| GitHub Release | one per published tag | `gh release list` |
| CI on `main` | 0.2.3 passed, macOS included, on pull request 3. 0.2.4 is not merged yet | `gh run list -w CI` |
| Pages | workflow rebuilds `documents/html` from the CLI, then uploads it | `gh run list -w Pages` |
| Branch protection on `main` | force-push and deletion blocked as of 2026-12-05; required pull request and status checks not set yet | GitHub settings |
| Secret scanning, push protection, Dependabot alerts and security updates | enabled on 2026-12-03; 0 open Dependabot and secret alerts when checked | repository Settings, Code security |
| Security and quality workflows | on `main` through pull request 1; see `docs/QUALITY_GATES.md` | `gh run list` |
| Docs site | https://shahvatsalofficial.github.io/localsutra-ai/ | open it |

## Open items

1. Owner: required pull request and status checks on `main` are not set. Do not require one approving review while there is a single maintainer.
2. Not proven: live inference on a real Ollama or llama.cpp model; GPU detection on real NVIDIA hardware; macOS MemAvailable path on a Mac (parsers are fixture-tested); skill activation inside each AI IDE; independent security review; trademark clearance; OpenSSF Gold (Scorecard and bus factor are not met).
3. `install-skills` has `--update` and `uninstall-skills`. It does not have separate `--list` or `--diff` flags.
4. Next feature candidates: see `ROADMAP.md` v0.3 (real-runtime integration tests, more GPU vendors).
5. Owner: review GitHub access tokens and revoke any that are no longer needed.

## Log

Newest first. One line per work session: date, tool, what changed, what was not verified.

- 2026-12-10, Cursor: prepared 0.2.4 (trust fixes A1–A12, brand lockup, gitleaks, SBOM, release tag guard). Local tests 159 passed, 1 skipped (symlink EPERM on this Windows host), 0 failed. Coverage all-files lines 94.30, branches 85.43, functions 94.21. Local docs checked at 1440 px dark and 390 px: no horizontal overflow, theme toggle works, user guide loads. Not merged, npm still 0.2.3, macOS CI not run in this session.
- 2026-12-04, Claude Code: prepared release 0.2.3 (owner approved).
- 2026-12-03, Claude Code: fixed three high CodeQL alerts (bounded file reads through one handle; docs slug). Not released to npm.
- 2026-12-03, Claude Code: owner approved merging pull request 1.
- 2026-12-03, Claude Code: owner approved; repository security settings turned on; dependency review now passes. Branch protection unchanged.
- 2026-12-02, Claude Code: CodeQL, Security, Quality and Scorecard workflows; actions pinned by SHA; coverage floors. Pull request open; owner decides merge and repository security settings.
- 2026-12-01, Claude Code: shared `AGENTS.md`, this file, tool pointer files, `release:prep` script, release checklist rewritten. Cursor and Antigravity loading the pointers is not verified.
- 2026-11-26, Claude Code: 0.2.2 released (npm, GitHub). macOS job not run.
- 2026-11-25, Claude Code: documentation site rebuilt with figures and scenarios; Pages workflow split into build and deploy jobs.
- 2026-11-17, Claude Code: 0.2.1, Node 22+, current GitHub Actions majors.
