# Install

Copy a clone of the repository onto the machine, then run the install script for that operating system. The script copies `packages/` to a prefix and writes a `localsutra` shim. It does not download files, does not call `npm pack`, and does not update an install later.

Node.js 22 or newer must already be on the machine. The script does not install Node.js.

The shim runs `node` on `packages/cli/index.mjs` in the prefix. It stores that file's full path so the program starts. This copy includes `packages/` only. `skills/`, `fixtures/`, `schemas/`, and the docs stay in the clone. `install-skills` looks for `skills/` beside `packages/`, so run that command from the clone.

## Linux and macOS

```bash
git clone https://github.com/shahvatsalofficial/localsutra-ai.git
cd localsutra-ai
sh scripts/install.sh --prefix "$HOME/.localsutra"
export PATH="$HOME/.localsutra/bin:$PATH"
localsutra --version
```

Omit `--prefix` to use `$HOME/.localsutra`. Check Node.js and the package version without copying:

```bash
sh scripts/install.sh --version-check
```

## Windows PowerShell

```powershell
git clone https://github.com/shahvatsalofficial/localsutra-ai.git
Set-Location localsutra-ai
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 --prefix "$env:LOCALAPPDATA\localsutra"
$env:PATH = "$env:LOCALAPPDATA\localsutra\bin;" + $env:PATH
localsutra --version
```

Omit `--prefix` to use `%LOCALAPPDATA%\localsutra`. The runnable file is `bin\localsutra.cmd`. Windows finds it when you type `localsutra`. A shell shim named `localsutra` is written beside it.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1 --version-check
```

Captured from that command on this Windows machine (Node on the machine was 24):

```text
localsutra 0.5.0
node v24.15.0
```

## Windows Command Prompt

```bat
git clone https://github.com/shahvatsalofficial/localsutra-ai.git
cd localsutra-ai
scripts\install.cmd --prefix "%LOCALAPPDATA%\localsutra"
set "PATH=%LOCALAPPDATA%\localsutra\bin;%PATH%"
localsutra --version
```

```bat
scripts\install.cmd --version-check
```

The script does not edit the shell profile. Add the `bin` directory to `PATH` yourself. `--prefix` must be a directory outside the clone. A prefix inside the clone is refused.

## Store packages

Digests below are SHA-256 of the GitHub tag archives for `v0.5.0`, computed 2026-12-15. The release page itself has no uploaded zip. `packaging/SHA256SUMS` lists both hashes. `packaging/SHA256SUMS.minisig` is an Ed25519 signature in minisign's file format. Public key id `31CE738463D899B5` is in `packaging/minisign.pub`. The secret key is not in this repository.

| Channel | File | Digest state | Upstream listing |
|---|---|---|---|
| Homebrew | `packaging/homebrew/localsutra.rb` | tag `v0.5.0.tar.gz` | Tap: https://github.com/shahvatsalofficial/homebrew-localsutra |
| winget | `packaging/winget/VatsalShah.LocalSutra.yaml` | tag `v0.5.0.zip` | Not submitted to winget-pkgs |
| Scoop | `packaging/scoop/localsutra.json` | tag `v0.5.0.zip` | Bucket: https://github.com/shahvatsalofficial/scoop-localsutra |
| apt | `packaging/debian/DEBIAN/control` | tag `v0.5.0.tar.gz` | Not an Ubuntu component |

`brew tap shahvatsalofficial/localsutra` then `brew install localsutra` uses the tap. `scoop bucket add localsutra https://github.com/shahvatsalofficial/scoop-localsutra` then `scoop install localsutra` uses the bucket. `winget install` and `apt install` do not see this package. winget-pkgs and Ubuntu were not given a submission. The winget zip is a Git tag archive, not a portable installer, so a winget-pkgs review would still need a separate installer zip.

## Checksums

The release workflow publishes the npm package with provenance (`npm publish --provenance`, and `publishConfig.provenance` in `package.json`). That attestation covers the npm tarball. It is separate from `packaging/SHA256SUMS`.

Check the tag-archive sums with the public key:

```bash
node --input-type=module -e "import {readFileSync} from 'node:fs'; import {verifyFile} from './packages/trust/minisign.mjs'; verifyFile(readFileSync('packaging/SHA256SUMS'), readFileSync('packaging/SHA256SUMS.minisig','utf8'), readFileSync('packaging/minisign.pub','utf8')); console.log('ok')"
```
