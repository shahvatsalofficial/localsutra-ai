# Error codes

Stable codes help scripts and humans pick a fix without guessing. The machine-readable list lives in [`docs/error-catalogue.json`](https://github.com/shahvatsalofficial/localsutra-ai/blob/main/docs/error-catalogue.json) (fields: `code`, `plain`, `action`).

`packages/core/errors.mjs` exports `ERROR_CATALOG`. Each row copies one existing catalogue code and its `LS-E` id (`LS-E001` through `LS-E017`). The codes are still the loopback failure codes from `probe` / `measure` and the runtime text codes from `diagnose`. No new failure condition was added.

## Exit codes (process)

| Exit | Meaning | What to do |
|---|---|---|
| 0 | Command finished normally. | None. |
| 1 | Command failed, audit `BLOCKED_UNSAFE`, or another error without a usage/policy code. | Read the message on stderr. |
| 2 | Usage mistake (unknown command, bad flag, missing value). | Fix the command line; run `localsutra help`. |
| 3 | Unsafe input refused (loopback policy, JSON limits, unsealed profile, weak serve token, …). | Read the message; see rows below and [Troubleshooting](17-troubleshooting.html). |
| 4 | `verify` only: seal does not match. | Treat the report as edited; re-export or restore the original. |

With `--json`, stderr still carries the message; stdout stays clean for piping.

## Code catalogue

| Code | Plain meaning | What to do |
|---|---|---|
| `unreachable` | Nothing answered on the loopback URL before the timeout. | Start the runtime (Ollama or llama-server). Check the port. Try `localsutra probe --runtime ollama`. |
| `timeout` | The runtime did not finish in time. | Retry with a higher `--timeout` within limits. Check CPU or GPU load. |
| `redirect_refused` | The server tried to redirect the request. | Loopback policy blocks redirects. Fix the server config to answer on `127.0.0.1` directly. |
| `response_too_large` | The response body was bigger than the cap. | Inspect the runtime; a huge model list can trip the 256 KB probe limit. |
| `invalid_payload` | The body was not JSON in the shape this tool expects. | Upgrade or fix the runtime; compare with `localsutra probe` on a known-good install. |
| `http_error` | HTTP status was not success. | Read the status in the report. Often means the wrong path or a proxy in front. |
| `not_ready` | The service answered but is not ready (for example llama `/health` not ok). | Wait for the model to load or check runtime logs. |
| `error` | Another loopback error that does not match a named case. | Read the detail line. Try `probe` with `--json` for fields. |
| `runtime_error` | The runtime returned an error string during `measure` or `infer`. | Copy the detail into `localsutra diagnose` with `--errors` and the quoted text. |
| `cuda-oom` | Runtime log matched an out-of-memory CUDA message. | Run `localsutra diagnose` with that text; see `docs/diagnose/` (often VRAM or context). |
| `cuda-malloc` | Runtime log matched `cudaMalloc failed`. | Same as `cuda-oom`; close other GPU apps or use a smaller model. |
| `system-memory` | Runtime log matched “requires more system memory”. | Use a smaller quantisation or more free RAM; see `model-will-not-load` in `docs/diagnose/`. |
| `addr-in-use` | Runtime log matched “address already in use”. | Another process owns the port; see `port-conflict` in `docs/diagnose/`. |
| `runner-terminated` | llama runner process ended unexpectedly. | Check model file, drivers, and VRAM; see `docs/diagnose/`. |
| `no-cuda-device` | No usable CUDA device or driver too old. | Install or update GPU drivers; match the CUDA build of your runtime. |
| `conn-refused` | Connection refused on the port. | Start the server or fix the port in your app config. |
| `load-failed` | Runtime could not load the model file. | Verify path, quantisation, and free memory. |

## Common CLI messages without a table row

These usually map to exit code **2** or **3** before `errors.mjs` prints an `LS-E` id:

- `Non-loopback runtime endpoint blocked` — use `http://127.0.0.1:PORT/` or `http://[::1]:PORT/` only.
- `Edited or unsealed hardware profile refused` — re-run `localsutra doctor --out FILE` or pass `--trust-unsealed` only when you accept unverified input.
- `Intel bundle refused: …` — run `localsutra intel --verify` and import a bundle with a matching seal.
- `Placeholder token refused` — create a token with `localsutra serve --init-token FILE` or set `LOCALSUTRA_SERVER_TOKEN` to 24+ random characters.

Search this page or `docs/error-catalogue.json` for the `code` string shown in JSON output.