# Air-gapped kit

This chapter records what was built for the air-gap kit on the developer machine that ran the commands below. A disconnected computer was not part of this session.

## What was run here

Recorded on 2026-12-15 with Node.js v24.15.0 (`win32` / `x64`, Windows NT 10.0.26300.0).

`node scripts/build-sea.mjs --out <temporary directory>` exited 0 and printed:

```text
SEA preparation blob written for win32/x64 only (343 bytes). Not three OS binaries. Not an injected executable.
```

The manifest `sea-build.json` next to that blob said `built: true`, `osesBuilt: ["win32"]`, `threeOsBinaries: false`, `injectedExecutable: false`, and `blobBytes: 343`. The blob is Node's single-executable preparation file (`sea-prep.blob`) for this OS only. Its main script is a small generated entry, not a fused copy of the whole CLI. It was not injected into a `node` executable. The blob was left in a temporary directory and is not part of the repository. Other operating systems were not built.

The container file `packaging/Dockerfile` is in the tree. This session did not pull a base image and did not run `docker build`. The offline command is documented as `docker run --rm --network none <image>` once an image is already loaded. The default process command is `node packages/cli/index.mjs doctor`, as user `node`.

## Carry flow

1. On a connected machine, download the repository folder or build the image from `packaging/Dockerfile`. The Dockerfile does not run `npm install`.
2. Copy the folder or the image to the offline machine.
3. On the offline machine run `node packages/cli/index.mjs doctor`. If the image is already loaded, `docker run --rm --network none <image>` runs that same default command.

`localsutra airgap` prints those steps. It does not download and it does not reimplement intel.

## Intel

Import and the other bundle actions stay on the existing `intel` command:

- `intel --import FILE`
- `intel --status`
- `intel --verify`
- `intel --sync --url HTTPS_URL` (allow-listed; this is the connected-machine path)

This tree has no `intel` export subcommand. Copy the bundle directory yourself. `airgap` only points at `intel`.

## Checksums

`packages/trust/airgap.mjs` writes sha256 lines for a file list (`hex`, two spaces, path), including a `# sha256  path` comment. The CLI form is:

```bash
node packages/cli/index.mjs airgap --files path1,path2 --checksum-out SHA256SUMS.txt
```

## Limits of this record

- No image was pulled or started here, so the non-root `node` user was not measured inside a container.
- The image tag `node:22-bookworm-slim` is not pinned to a digest in this change.
- No `.dockerignore` was added. A build uses the context you pass.
- SEA success on this Windows host is not a claim that the same config succeeds on every OS, and it is not three OS binaries.
