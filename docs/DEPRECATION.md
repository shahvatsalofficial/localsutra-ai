# Deprecation and support

Policy for the `localsutra-ai` package. The version string is `packages/core/version.mjs`. This file does not bump it.

## Semantic versioning

Releases follow [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

| Part | When it changes |
|---|---|
| Major | A breaking change to the functions re-exported from `packages/api/index.mjs`, to a required field in `schemas/v1/`, or to the exit codes below. |
| Minor | A backward-compatible addition. |
| Patch | A fix that leaves those contracts in place. |

SemVer treats `0.y.z` as initial development, where a minor version may include breaking changes. The removal rule below still applies during `0.y.z`.

## Notice before removal

A public behaviour is announced as deprecated in a release, and it stays in that release. Removal waits until at least one later minor version has shipped with the notice still in effect. The release that announces the deprecation is not the release that removes it.

Example: a behaviour marked deprecated in `0.6.0` can be removed in `0.7.0` and not in `0.6.x`.

Exit codes in the table below are not renumbered as part of a deprecation.

## Node.js and operating systems

Supported runtimes: Node.js 22 and Node.js 24. `package.json` `engines` says `>=22`. The versions the CI workflow runs are 22 and 24.

`.github/workflows/ci.yml` runs the test job on:

| OS | Node.js |
|---|---|
| Linux (`ubuntu-latest`) | 22 and 24 |
| Windows (`windows-latest`) | 22 and 24 |
| Linux ARM (`ubuntu-24.04-arm`) | 22 |

`documents/md/09-operations-and-release.md` says Linux and Windows are required checks on `main`. macOS is not a CI runner. The CLI still has macOS fixture parsers. This file does not read GitHub branch-protection settings.

ARM and WSL2 are best-effort and are not GitHub-required checks. ARM is in the workflow. WSL2 is not a hosted job. A hardware profile may set `profile.wsl` when it detects WSL; that flag is not a CI platform.

## Exit codes

These process exit codes stay:

| Exit | Meaning |
|---|---|
| 0 | ok |
| 1 | failed |
| 2 | usage |
| 3 | unsafe |
| 4 | seal mismatch |

`0` means the command finished normally. `1` means it failed (including an audit verdict of `BLOCKED_UNSAFE`). `2` means a usage mistake. `3` means unsafe input was refused. `4` means a seal does not match (`verify`, and the same code when a command reports a seal failure). The longer “what to do” table is in `documents/md/18-error-codes.md`.
