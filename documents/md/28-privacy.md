# Privacy levels

The default privacy level is **standard**. The trust page links here.

`redact` prints a copy of a report with `privacyLevel` set. It does not write a new seal. If the input had an `evidence` seal, that seal is copied through and will not match the redacted body. Check it with `verify` if you need to know the bytes changed.

## Levels

| Level | What changes |
|---|---|
| `minimal` | Removes the current username and hostname, usernames taken from home-directory prefixes, absolute paths, IPv4, IPv6, and model file base names (`.gguf`, `.safetensors`, `.ggml`, `.onnx`, `.pt`, `.pth`, `.ckpt`, `.bin`). Also runs the existing secret redactor. |
| `standard` | Default. Rewrites home-directory prefixes (`/home/<name>`, `/Users/<name>`, `X:\Users\<name>`) and those usernames. Keeps hardware model numbers such as `7840HS` and `RTX 4090`. Also runs the existing secret redactor. |
| `full` | Keeps the report values and sets `privacyLevel` to `full`. Does not run the secret redactor. |

The current username, hostname, and home directory come from this process (`os.userInfo` and `os.hostname`) when `redact` runs. A hostname that is not this machine's hostname is left in place. `minimal` does not guess every possible host word.

Placeholders in the usual case are `[user]`, `[host]`, `[home]`, `[path]`, `[address]`, and `[model-file]`. When the whole string is an absolute path, `minimal` replaces that string with `[path]`, so the file name inside it is gone too.

## Command

```text
localsutra redact --report FILE [--level minimal|standard|full]
```

`--level` may be omitted. The default is `standard`. `minimal` is the stricter level.

This stdout is from `node packages/cli/index.mjs redact --report report.json` on a synthetic hardware report (no `--level`):

```json
{
  "schema": "localsutra.hardware.v1",
  "profile": {
    "cpuModel": "AMD Ryzen 7 7840HS",
    "gpuName": "NVIDIA GeForce RTX 4090",
    "note": "user [user] on workstation",
    "modelPath": "[home]/models/demo-model.Q4_K_M.gguf",
    "ipv4": "10.1.2.3"
  },
  "privacyLevel": "standard"
}
```

The same file with `--level minimal`:

```json
{
  "schema": "localsutra.hardware.v1",
  "profile": {
    "cpuModel": "AMD Ryzen 7 7840HS",
    "gpuName": "NVIDIA GeForce RTX 4090",
    "note": "user [user] on workstation",
    "modelPath": "[path]",
    "ipv4": "[address]"
  },
  "privacyLevel": "minimal"
}
```

`workstation` is still there because it was not this machine's hostname. The IPv4 address became `[address]`. IPv6 is rewritten to that same placeholder; the sample file had no IPv6 value. The same file with `--level full` kept `ada`, the model path, and `10.1.2.3`, and set `privacyLevel` to `full`.

## Prompt hash salt

`saltedPromptHash(prompt, salt)` is SHA-256 of the salt bytes (hex, at least 16 bytes) followed by the UTF-8 prompt. There is no separator. An empty salt is refused. A salt that is not hex, or that encodes fewer than 16 bytes, is refused.

`infer` and `measure` store `promptHash` from `reportPromptHash`. The salt is random for this process, or `LOCALSUTRA_PROMPT_SALT` when that value is hex for at least 16 bytes. The salt is not written into the report and not written to disk. A short prompt cannot be checked from the report alone. The same process produces the same hash for the same prompt. A new process without `LOCALSUTRA_PROMPT_SALT` produces a different hash. There is no durable local map yet.

## Synced paths

`warnSyncedPath` is a pure path check. It does not open a socket and it does not call Dropbox, OneDrive, or iCloud. It returns true when a path segment is `Dropbox`, `OneDrive` (including `OneDrive - …`), `iCloud`, or `iCloud Drive`, or when a `.git` directory is an ancestor segment of the path (`repo/.git/config`). A path that does not already contain those segments is not flagged. A file inside a git working tree is not flagged unless `.git` itself appears in the path. The path that is exactly a `.git` directory is not treated as having a `.git` ancestor.
