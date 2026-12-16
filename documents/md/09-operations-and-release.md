# Operations and Release

## Distribution
- npm package `localsutra-ai` (binaries `localsutra`, `localsutra-ai`), Apache-2.0.
- Source: https://github.com/shahvatsalofficial/localsutra-ai
- `npm pack` contents are limited by the `files` allow-list (packages, skills, agents, schemas, rules, policies, workflows, fixtures, docs, examples, notices).

## Continuous integration

@@diagram:ci@@

| Job | What it does |
|---|---|
| `test` matrix | Linux Node 22/24, Windows Node 22/24, and `ubuntu-24.04-arm` Node 22: tests, `doctor`, `demo`, `audit`. Linux and Windows are required on `main`. ARM is not a required check. macOS is not a runner |
| `package` | `npm pack`, install the tarball in an empty project, run the CLI through the npm shim, check audit files and skill install |
| `secrets-scan` | greps history for token patterns |
| Artifact | audit report uploaded from Linux Node 22 |

A workflow file is not proof that it ran. Check the Actions tab for the real results.

## Security and quality workflows
| Workflow | Checks |
|---|---|
| CodeQL | JavaScript and workflow files, weekly and on every pull request |
| Security | dependency review on pull requests, zizmor workflow analysis |
| Quality | actionlint, SPDX headers, CVE source check, coverage floors, regenerated tests, fuzz, audit and docs, npm package contents |
| Gitleaks | secret scan; fixtures under `fixtures/intel/secrets/` are allowlisted |
| Pages | rebuild `documents/html` and deploy GitHub Pages |
| Evidence | weekly plus manual `scripts/evidence-run.mjs` |
| Release | tag on `main` only; npm publish with provenance |
| OpenSSF Scorecard | repository supply-chain practices. Gold is out of scope |

Every action is pinned to a commit SHA, and tests fail if that changes.

## Release process
The full steps live in `docs/RELEASE_CHECKLIST.md` and are the same for Claude Code, Cursor, Antigravity and people. One ClickUp epic ships in one version. Do not split it across releases.

| Step | Action | Who |
|---|---|---|
| 1 | Write the changelog section, then `npm run release:prep -- X.Y.Z` | anyone |
| 2 | Review diff, tests, audit verdict and pack contents | anyone |
| 3 | Branch, pull request, CI green | anyone |
| 4 | Merge, tag `vX.Y.Z`, GitHub release | owner approval |
| 5 | Release workflow publishes to npm with provenance (trusted publishing) | automatic |
| 6 | Verify npm and the site, update `CONTEXT.md` | anyone |

## Working with several AI tools
Claude Code, Cursor and Antigravity share one rule file (`AGENTS.md`) and one state file (`CONTEXT.md`). Each tool has a short pointer file only. Rules: one writer per working folder, one branch per task (`claude/`, `cursor/`, `antigravity/`), no discarding work another tool left, and a log line before stopping. A test fails if the pointer files grow their own rules or the version in `CONTEXT.md` drifts.

## Rollback
Publish a new patch version; `npm deprecate` the bad one. Never unpublish after others may depend on it.

## Operations FAQ
| Question | Answer |
|---|---|
| Does it phone home? | No. |
| Does it need a daemon? | No. `serve` is manual and optional. |
| Where do reports go? | Where you point `--out`. Never overwritten without `--force`. |
| Upgrade? | `npm install -g localsutra-ai@latest` |
| Uninstall? | `npm uninstall -g localsutra-ai`; delete any skills you copied into projects. |

## Support
GitHub issues. Security issues via private advisory. No SLA.
