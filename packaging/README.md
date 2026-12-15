<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (c) 2026 Vatsal Shah -->

# Air-gap packaging

This folder is the container side of the air-gap kit. It does not download intel and it does not replace the `intel` command.

## Container image

On a connected machine, from the repository root:

```bash
docker build -f packaging/Dockerfile -t localsutra-ai:local .
```

`packaging/Dockerfile` uses `node:22-bookworm-slim`, copies the repository, and does not run `npm install`. The image process is the non-root `node` user from that base image. The tag is not pinned to a digest here, because this session did not pull the image.

Copy the image to the offline machine (`docker save` / `docker load`, or other media). After it is loaded:

```bash
docker run --rm --network none localsutra-ai:local
```

`docker run --network none` is the disconnected form. The default command is `node packages/cli/index.mjs doctor`.

Tests for this kit read the Dockerfile and this file. They do not run `docker pull` or `docker build`.

This change does not add a `.dockerignore`. The build context is whatever directory you pass to `docker build` (the repository root in the command above).

## SEA preparation blob

```bash
node scripts/build-sea.mjs --out DIR
```

That asks the Node binary on this machine for one `sea-prep.blob` via `--experimental-sea-config`. The generated main script is a single small entry for the current OS, not a fused copy of the whole CLI (Node embeds that main file; this repo does not vendor a bundler). If SEA config fails, the script exits 2 and prints `SEA config failed:`. It does not inject the blob into a `node` executable, and it does not build three OS binaries. Leave the blob out of git.

## Checksums

```bash
node packages/cli/index.mjs airgap --files path1,path2 --checksum-out SHA256SUMS.txt
```

`packages/trust/airgap.mjs` writes sha256 lines: a hex digest, two spaces, then the path. The same command with no flags prints the carry flow (download on a connected machine, copy the folder or image, run doctor on the offline machine) and points at `intel` for import.

## Carry flow

1. Download the folder, or build the image, on a connected machine.
2. Copy the folder or the image to the offline machine.
3. On the offline machine run `node packages/cli/index.mjs doctor`, or `docker run --rm --network none <image>` when the image is already loaded.

Intel import is `intel --import FILE`. Status, verify, and allow-listed sync are the same `intel` command.
