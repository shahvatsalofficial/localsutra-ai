# Quality

Budgets for the CI matrix, help startup, dependency list, a one-character canonical demo, and a bounded JSON sample. Figures below are what this repository runs or what one local session measured. They are not a mutation score and not a coverage-floor change.

## CI matrix

`test` in `.github/workflows/ci.yml` uses `fail-fast: false`. Each row is a GitHub-hosted runner. Actions stay pinned by commit SHA. This chapter does not record a green run of the new rows; they are the workflow text only.

| Runner | Node |
|---|---|
| `ubuntu-latest` | 22 |
| `ubuntu-latest` | 24 |
| `windows-latest` | 22 |
| `windows-latest` | 24 |
| `macos-latest` | 22 |
| `macos-latest` | 24 |
| `ubuntu-24.04-arm` | 22 |

`ubuntu-24.04-arm` is a GitHub-hosted label. `macos-latest` is listed twice, once for Node 22 and once for Node 24.

Not rows in this workflow:

- Windows on ARM. No windows-arm label was added.
- `macos-13`. That label was not added. This chapter does not claim GitHub still offers it.
- WSL2. A GitHub-hosted job cannot be a WSL2 environment. WSL2 stays something you run on your own Windows machine.

The upload of `audit-out` still runs only for `ubuntu-latest` with Node 24. `package` and `secrets-scan` are unchanged and are not part of the matrix above.

## Help startup

`tests/budgets.test.mjs` spawns `node packages/cli/index.mjs help` and fails when the wall time is over 3000 ms. 300 ms is the goal for this chapter. This machine and CI can be slower than that goal, so the test's hard fail stays at 3 seconds.

One run of that test on this machine (Node v24.15.0, win32) printed `measured_help_ms=1440`. That is over the 300 ms goal and under the 3000 ms fail line. A single sample is not a hardware specification.

## Dependencies

Root `package.json` has no `dependencies` key. The same budget test fails if that key is present and names any package. No package was added for these checks. Stryker is not installed.

## Canonical mutation demo

`scripts/mutation-seal.mjs` imports `canonical` and `seal` from `packages/core/util.mjs`. It copies `canonical.toString()`, changes the first `.join(',')` comma to a semicolon (one character), and compiles that copy with `new Function`. For `[1, 2]` the original canonical text is `[1,2]` and the mutated function returns `[1;2]`. `seal` still runs on the real canonical form; the demo does not replace it.

This is a single planted edit so a test can see the output change. It is not a mutation framework. It does not score survivors. No 90% mutation score is claimed.

## Bounded JSON sample

`tests/fuzz-bounded.test.mjs` builds 50 JSON texts with a fixed seed (`0xE12`) and passes each through `parseBounded` from `packages/core/util.mjs`. That function is the guard. Its default limits live in the same file and are not exported (`maxDepth` 32, `maxArray` 10000, `maxString` 200000, `maxValues` 20000). The sample does not pass those numbers in; it uses the function defaults.

Of the 50 texts: 12 contain `__proto__`, `constructor`, or `prototype` and must throw `JSON key is not allowed`; 8 are nested past the default depth and must throw `JSON nesting is too deep`; 30 are shallow values with ordinary keys and must parse. The test run of this file passed those counts.

This sample is not a pass over every parser in the repository. Other modules call `parseBounded` with tighter limits, or read structured text that is not this JSON guard.

## What this chapter does not change

`quality.yml` coverage floors were not edited. The documentation site builder lists chapters in `documents/build.mjs`. This file is not in that list yet, so `npm run docs` will reject it until that list is updated. That builder file was outside this change.
