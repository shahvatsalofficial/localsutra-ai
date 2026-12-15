# Threat model (v0.2)

Assets: the user's machine, private hardware/model inventory, prompts, and trust in report claims. Trust boundary: everything read from files, runtimes, model cards and catalogs is untrusted data.

v2 adds rows T16–T23. Rows T1–T15 are unchanged. A test cell names a file under `tests/` that exists in this tree, or it says `planned` when that check does not exist. `planned` is not a passing result.

| # | Threat | Control | Test |
|---|---|---|---|
| T1 | SSRF / non-loopback endpoint | `safeUrl`: http, `127.0.0.1` or `[::1]`, no credentials/path/query/hash | audit A01, many unit cases |
| T2 | Redirect to a public URL | `redirect: "error"` | audit A03 (real 302 server) |
| T3 | Oversized or endless response | 256 KB cap on declared and received bytes | audit A04 |
| T4 | Hung runtime | `AbortSignal.timeout`, bounded 100 ms to 120 s | audit A05 |
| T5 | Malformed JSON posing as healthy | strict parse and payload shape check | audit A06, fuzz |
| T6 | IP-spelling tricks (`0x7f.1`, IPv4-mapped IPv6, `0.0.0.0`) | WHATWG canonicalisation, then exact host allow-list | unit |
| T7 | Prompt or secret leak into reports | hash-only prompts, no output text, `redact()` | audit B02, E03 |
| T8 | Fake hardware via hostile `nvidia-smi` text | strict regex parser, otherwise `unknown` | audit D02, fuzz (3,000) |
| T9 | Model card or catalog injection | descriptors validated and sanitised; text never executed | unit, fuzz |
| T10 | Report tampering | SHA-256 seal, `verify` | audit E01 |
| T11 | Report HTML/Markdown injection | escaping, control and bidi character stripping | audit E04, E05 |
| T12 | Installer symlink escape or overwrite | per-segment `lstat`, `wx` writes | audit H01, H03, H04 |
| T13 | Unauthenticated report API | 24+ char token, timing-safe compare, GET only, 127.0.0.1 | audit I01, I02 |
| T14 | Resource exhaustion | run, iteration, catalog and file limits | audit F01, J02, J03 |
| T15 | Command injection | no shell; fixed argv only | code review, tests |
| T16 | hostile model files | `scan-model` treats model bytes as data. Planted pickle opcodes, a truncated GGUF, and chat-template injection are findings. The scanner does not execute the file. | `tests/scan-model.test.mjs` |
| T17 | hostile repositories | Supply-chain scan rejects a hostile root and flags hidden Unicode, exfiltration phrasing, and instruction-file tampering. It does not clone or run the repository. | `tests/supplychain.test.mjs` |
| T18 | poisoned bundle | `verifyBundle` rejects hostile JSON keys, a tampered seal, and a bad signature before callers use the bundle. | `tests/intel-bundle.test.mjs` |
| T19 | report sharing leaks | The HTML share view redacts home paths, endpoints, and model filenames. `shareSafeReportCheck` flags secrets and home paths in a report object. | `tests/report-look.test.mjs`, `tests/secrets-intel.test.mjs` |
| T20 | local malware reading reports | `writeReportFile` uses mode `0o600` on POSIX (owner read and write). On Windows that call is not a Windows ACL: POSIX 0600 is not the Windows ACL. A process running as the same user can still read the file. Optional AES-256-GCM needs a caller-supplied 32-byte key and does not stop same-user malware that can read the key. | `tests/threat-model.test.mjs` |
| T21 | MCP misuse | The intel MCP server refuses write and network methods. Supply-chain scan flags auto-approve, unpinned, and remote MCP server config. | `tests/brief.test.mjs`, `tests/supplychain.test.mjs` |
| T22 | stolen signing key | `verifyIdentitySignature` accepts a signature that matches the pinned public key. It rejects a bad signature and an unknown public key. It cannot tell that the matching private key was stolen. No revocation list is shipped. | `tests/intel-bundle.test.mjs` (bad signature and unknown public key). Stolen matching key: `planned` |
| T23 | replay of an old signed report | Intel bundle age is checked by `isStale` (warn at 7 days; a no-known-issue claim is refused after 30 days). A SHA-256 report seal has no expiry: `verifySeal` accepts an old unmodified report. Freshness rejection for sealed reports: `planned` | `tests/intel-bundle.test.mjs` (bundle age), `tests/threat-model.test.mjs` (seal still verifies). Freshness rejection: `planned` |

## Residual risks (not mitigated here)
Ollama or llama.cpp may contact the internet (not monitored). A malicious local runtime can lie in its own counters (labelled `runtime_reported`). A hostile process running as the same user can read reports. The seal is not a signature. No independent security review yet. No timing-attack testing beyond a constant-time token compare.

v2 residuals, still open: same-user malware (T20), a stolen key that matches the pinned public key (T22, `planned`), and replay of an old sealed report (T23, `planned`). Report files are not expired by a network call. The owner deletes them.

## Independent review
No external review has been commissioned and none is published. This section is an invitation, not a completed review. This repository does not name an external reviewer. Send findings through the private vulnerability process in `SECURITY.md`. Do not include prompts, hardware inventories, or secrets.
