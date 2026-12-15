# Threat model

This chapter is the v2 threat note for LocalSutra AI. The full table, including older rows T1–T15, lives in [`docs/THREAT_MODEL.md`](https://github.com/shahvatsalofficial/localsutra-ai/blob/main/docs/THREAT_MODEL.md). A test cell names a file under `tests/` that exists in this tree, or it says `planned`. `planned` means the check is not in the suite. It is not a passing result.

Trust boundary: bytes from model files, repositories, intel bundles, MCP configs, and report files are untrusted data. The tool does not execute them.

## v2 rows

| # | Threat | Control | Test |
|---|---|---|---|
| T16 | hostile model files | `scan-model` treats model bytes as data. Planted pickle opcodes, a truncated GGUF, and chat-template injection are findings. The scanner does not execute the file. | `tests/scan-model.test.mjs` |
| T17 | hostile repositories | Supply-chain scan rejects a hostile root and flags hidden Unicode, exfiltration phrasing, and instruction-file tampering. It does not clone or run the repository. | `tests/supplychain.test.mjs` |
| T18 | poisoned bundle | `verifyBundle` rejects hostile JSON keys, a tampered seal, and a bad signature before callers use the bundle. | `tests/intel-bundle.test.mjs` |
| T19 | report sharing leaks | The HTML share view redacts home paths, endpoints, and model filenames. `shareSafeReportCheck` flags secrets and home paths in a report object. | `tests/report-look.test.mjs`, `tests/secrets-intel.test.mjs` |
| T20 | local malware reading reports | `writeReportFile` uses mode `0o600` on POSIX (owner read and write). On Windows that call is not a Windows ACL: POSIX 0600 is not the Windows ACL. A process running as the same user can still read the file. | `tests/threat-model.test.mjs` |
| T21 | MCP misuse | The intel MCP server refuses write and network methods. Supply-chain scan flags auto-approve, unpinned, and remote MCP server config. | `tests/brief.test.mjs`, `tests/supplychain.test.mjs` |
| T22 | stolen signing key | `verifyIdentitySignature` accepts a signature that matches the pinned public key. It rejects a bad signature and an unknown public key. It cannot tell that the matching private key was stolen. No revocation list is shipped. | `tests/intel-bundle.test.mjs` (bad signature and unknown public key). Stolen matching key: `planned` |
| T23 | replay of an old signed report | Intel bundle age is checked by `isStale` (warn at 7 days; a no-known-issue claim is refused after 30 days). A SHA-256 report seal has no expiry: `verifySeal` accepts an old unmodified report. Freshness rejection for sealed reports: `planned` | `tests/intel-bundle.test.mjs` (bundle age), `tests/threat-model.test.mjs` (seal still verifies). Freshness rejection: `planned` |

## Report files

`writeReportFile` in `packages/trust/report-files.mjs` creates a new file with mode `0o600`. On POSIX, the resulting permission bits satisfy `mode & 0o777 === 0o600` (owner read and write). On Windows, Node sets the mode bits it can. POSIX 0600 is not the Windows ACL. The helper refuses an existing path, including a symlink, and does not create the parent directory.

Same-user malware can still open the file. Mode bits do not stop that.

## Optional encryption

`encryptReport` and `decryptReport` use `aes-256-gcm` from `node:crypto`. The caller passes a 32-byte key. The helper does not prompt for a password and does not derive a key from a password. The blob layout is one version byte (`1`), a 12-byte IV, a 16-byte authentication tag, then the ciphertext. A wrong key or an edited blob fails authentication.

Encryption is optional. It is not applied unless the caller invokes it. A person who can read the key can read the report.

## Report retention

The owner deletes report files. LocalSutra does not phone home to expire them. There is no remote retention service and no automatic deletion clock.

## Independent review

No external review has been commissioned and none is published. This section is an invitation, not a completed review. This repository does not name an external reviewer. A person who reviews the tree should put their own name in their own report. Send findings through the private vulnerability process in `SECURITY.md`. Do not include prompts, hardware inventories, or secrets.

## Still open

- Stolen matching private key: `planned`. Signature checks do not see theft of the pinned key.
- Freshness rejection for an old sealed report: `planned`. `verifySeal` still returns true for an unmodified old report (`tests/threat-model.test.mjs`).
- The documentation site navigation list does not include this chapter yet. `documents/build.mjs` was left unchanged in this task.
