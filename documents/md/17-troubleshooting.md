# Troubleshooting

Plain fixes for problems people hit with local Ollama, llama.cpp, and LocalSutra itself. Commands below match [README](https://github.com/shahvatsalofficial/localsutra-ai) and `AGENTS.md`.

## Audit feels very slow

`localsutra audit` runs dozens of checks on this machine. The first run can take a few minutes because it starts small servers and exercises timeouts.

```bash
npm run audit
# or
localsutra audit --out my-audit --quiet
```

- Close other heavy jobs while it runs.
- CI runs the same command; compare your host to the Linux Node 22 job in GitHub Actions if times differ wildly.
- If the verdict is `REVIEW_REQUIRED`, read which checks were **skipped** on your OS (for example symlink tests).

## Model runs on CPU only (no GPU use)

LocalSutra reports placement when the runtime exposes it; it does not flip GPU settings for you.

```bash
localsutra doctor --format md
localsutra measure --runtime ollama --model YOUR-MODEL --expect-gpu
localsutra diagnose --errors "CUDA out of memory"
```

Checklist:

- `doctor`: GPU `unknown` means not detected here—not “no GPU”. Install vendor tools (for example `nvidia-smi` on Linux) if you need NVIDIA facts.
- Smaller quantisation or shorter context often helps; your runtime docs describe how.
- On Windows, a GPU in Task Manager but `unknown` in doctor may mean drivers or WSL limits—WSL is flagged in the profile when detected.

See cause pages under `docs/diagnose/` (for example `model-spilled-to-cpu.md`) and the [User guide](05-user-guide.html) measure section.

## GPU shows unknown in doctor

```bash
localsutra doctor
```

`unknown` = “not determined on this host”, not “no graphics card”. Non-NVIDIA parsers exist; live proof on every vendor is listed as not tested in the audit.

Try:

- Run from the same environment you use for the runtime (native Windows vs WSL vs Linux).
- Ensure `nvidia-smi` is on PATH if you expect NVIDIA lines in the report.

## Intel bundle looks stale or advisories look empty

Intel answers are only as fresh as the bundle you imported.

```bash
localsutra intel --status
localsutra intel --verify
localsutra advisories --format md
```

- On a connected machine you may run `localsutra intel --sync` (allow-listed HTTPS only).
- Air-gapped: copy a new bundle on USB and `localsutra intel --import PATH`, then `--verify` again.
- Status reports age; stale warnings use bundle dates in the file—refresh on a schedule you trust.

If import fails with “seal does not match”, do not pass `--trust-unsealed` unless you accept tampered input.

## Sealed report or profile will not load

```bash
localsutra verify --report my-report.json
localsutra fit --catalog catalog.json --profile laptop.json
```

- `verify` exit code **4** means content changed after sealing. Re-export from the tool or restore from backup.
- Hardware profiles refused as “unsealed” were edited after `doctor` wrote them. Re-run `doctor --out FILE` or add `--trust-unsealed` only when you accept unverified input.
- Compare and fleet commands need sealed JSON with a valid `evidence.sha256`.

## Permission errors (EACCES, EPERM, “refused”)

LocalSutra reads files you point at; it does not elevate privileges.

```bash
localsutra scan --root .
localsutra intel --import bundle.zip
localsutra install-skills --project . --ide cursor
```

Try:

- Run the terminal as a user who can read the project folder (not a protected system directory).
- On Windows, prefer a normal folder over `C:\Program Files\`.
- If antivirus blocks the CLI, allow `node.exe` for your clone.
- Report writes use atomic rename; `EEXIST` means the output exists—use another `--out` or `--force`.

For “Intel bundle refused” or JSON too large, see [Error codes](18-error-codes.html).

## Loopback probe failures

```bash
localsutra probe --runtime ollama
localsutra probe --runtime ollama --endpoint http://127.0.0.1:11434/
localsutra probe --runtime llama --endpoint http://127.0.0.1:8080/ --allow-port
```

| `failureCode` | Usual meaning |
|---|---|
| `unreachable` | Nothing listening on that port |
| `timeout` | Server too slow; raise `--timeout` within limits |
| `not_ready` | HTTP answered but service not ready |
| `invalid_payload` | Body was not the JSON shape expected |

`Non-loopback runtime endpoint blocked` is policy: only `http://127.0.0.1` or `http://[::1]` with no path, query, or credentials.

## Still stuck

- Match CLI messages to [Error codes](18-error-codes.html).
- Bugs: GitHub issues with **redacted** `doctor` JSON.
- Security: private advisory per `SECURITY.md`—no full hardware dumps in public threads.