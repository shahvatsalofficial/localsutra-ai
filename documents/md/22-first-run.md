# First run

A short local start: three commands, no network call, and no colour when `NO_COLOR` is set. The acceptance target for a useful first answer is under 30 seconds. This page records one help timing measured while the page was written. It is not a typical-laptop study, and it is not a timed `doctor` or `fit` run.

## What the first screen says

`firstRunLines(profile)` in `packages/cli/first-run.mjs` returns lines of plain words. `profile` is a hardware profile, a `localsutra.hardware.v1` report, or null. Captured with no profile and `{plain: true}`:

```text
LocalSutra can look at this computer without calling the network.
No hardware profile was passed in.
Start with command 1.
1. localsutra doctor --out hardware
2. localsutra fit --catalog CATALOG.json --profile hardware.json
3. localsutra probe --runtime ollama
```

`CATALOG.json` is a stand-in for a catalog file you already have. The screen does not print a user name, a home directory, or a tool path from the profile. It can show the OS, architecture, logical CPU count, RAM in decimal GB from `ramBytes`, and a GPU status of `detected` or `unknown`.

Colour is bold command text. It is omitted when `NO_COLOR` is set (including an empty value) or when the caller passes `{plain: true}`.

The dispatcher in `packages/cli/index.mjs` is not wired to this screen yet. With no arguments it still prints help. A later change can print these lines on a no-argument run.

## next, explain, completions

`localsutra next` chooses one of those three commands from a small local decision. With no `--profile` file, the choice is `doctor`. Captured from `node packages/cli/index.mjs next`:

```text
Next: localsutra doctor --out hardware
No usable RAM figure was passed in. doctor reads this computer and writes a profile. It does not call the network.
```

With a local `localsutra.hardware.v1` file, RAM plus a detected GPU and ollama on PATH chooses `probe`. RAM without that pair chooses `fit`. Nothing is downloaded and no host name is resolved. `--json` prints `localsutra.next.v1` with `"network": false`. The command does not take `--out`.

`localsutra explain --code NAME` prints a short meaning. The current parser only accepts flags, so the code is `--code`, not a bare word. `node packages/cli/index.mjs explain doctor` printed `LocalSutra: Invalid argument: doctor`. `node packages/cli/index.mjs explain --code doctor` printed the built-in doctor note (hardware profile, no model run, no network call) and `Source: built-in map for doctor, fit, probe, and offline-check.` When `docs/command-contracts.json` exists it is read from the install root (object map or a `commands` array, fields `summary` and `example`). When that file is missing, or has no row, these names still resolve: `doctor`, `fit`, `probe`, `offline-check`. `offline-check` is not a command in this build. It means the local path above. `intel --sync` is a separate opt-in and is outside that note.

`localsutra completions --shell bash|zsh|fish|powershell` writes a completion script to stdout. The script lists `doctor` and the other command names. It does not take `--json` or `--out`.

## Windows

Node.js 22 or newer is required. In PowerShell, print the completion script in the current directory:

```powershell
node packages/cli/index.mjs completions --shell powershell > localsutra.ps1
```

Set `$env:NO_COLOR=1` before a run when you want plain text. Do not paste a user-folder path into a ticket or a report. `next` and the first screen do not print the profile path you passed.

## WSL

WSL2 is not a GitHub-hosted runner. GitHub-hosted runners are separate virtual machines (`ubuntu-latest`, `windows-latest`, `macos-latest`), not a WSL2 guest on your PC. A profile taken inside WSL2 can show different RAM, disk, and GPU status than the Windows host. When the profile says `wsl: true`, the first screen says it may not match the Windows host. Treat those figures as the guest.

## Timing sample

One cold start of `node packages/cli/index.mjs help` was measured in `tests/first-run.test.mjs` with `node:perf_hooks` (`PerformanceObserver` and `performance.measure`). That run printed:

`measured help cold start: 1293.3 ms on win32 v24.15.0`

That is one sample on this Windows host (Node.js v24.15.0), taken on 15 December 2026. It is not a typical-laptop study. The same test prints a new sample on each run and fails only when that sample exceeds 5 seconds. Help printing is not the useful first answer (a profile, a fit, or a probe). The acceptance target for a useful first answer is under 30 seconds. That full path was not timed here.
