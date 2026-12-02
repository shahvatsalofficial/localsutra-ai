# Context

Shared memory between Claude Code, Cursor, Antigravity and people. Rules are in [`AGENTS.md`](AGENTS.md). Keep this file short: current facts, open items and a log. Check facts before relying on them. This file is public, so no secrets or personal data.

## State on 2026-12-02

| Thing | State | How to check |
|---|---|---|
| Version on `main` | 0.2.2 | `package.json` |
| npm `latest` | 0.2.2, published by the Release workflow with provenance | `npm view localsutra-ai version` |
| GitHub Release | v0.2.2 | `gh release list` |
| CI on `1b3ec98` | Ubuntu, Windows, pack and secret-scan jobs passed; the macOS job was cancelled (no hosted runner assigned), so the run shows failed | `gh run list -w CI` |
| Pages | deployed from `documents/html` | `gh run list -w Pages` |
| Branch protection on `main` | none | GitHub settings |
| Secret scanning, push protection, Dependabot alerts and security updates | disabled | repository Settings, Code security |
| Security and quality workflows | added on branch `claude/shared-setup-and-security`, not merged | `gh pr list` |
| Docs site | https://shahvatsalofficial.github.io/localsutra-ai/ | open it |

## Open items

1. Get one green macOS CI run for the current version. Until then macOS is not verified for 0.2.2.
2. Not proven: live inference on a real Ollama or llama.cpp model; GPU detection on real NVIDIA hardware; skill activation inside each AI IDE (including Cursor and Antigravity reading these rule files); independent security review; trademark clearance.
3. Docs: not every page has been checked by eye at phone width and in dark theme.
4. Next feature candidates: see `ROADMAP.md` v0.3 (real-runtime integration tests, more GPU vendors).
5. Owner: review GitHub access tokens and revoke any that are no longer needed.

## Log

Newest first. One line per work session: date, tool, what changed, what was not verified.

- 2026-12-02, Claude Code: CodeQL, Security, Quality and Scorecard workflows; actions pinned by SHA; coverage floors. Pull request open; owner decides merge and repository security settings.
- 2026-12-01, Claude Code: shared `AGENTS.md`, this file, tool pointer files, `release:prep` script, release checklist rewritten. Cursor and Antigravity loading the pointers is not verified.
- 2026-11-26, Claude Code: 0.2.2 released (npm, GitHub). macOS job not run.
- 2026-11-25, Claude Code: documentation site rebuilt with figures and scenarios; Pages workflow split into build and deploy jobs.
- 2026-11-17, Claude Code: 0.2.1, Node 22+, current GitHub Actions majors.
