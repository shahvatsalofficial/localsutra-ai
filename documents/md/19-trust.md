# Trust

Supply-chain facts that are in this repository, and the limits of those facts. A workflow file is not a record that the job has run.

## What is in the tree

| Item | Where it is |
|---|---|
| CycloneDX SBOM | `sbom.cdx.json`. `scripts/sbom.mjs` writes it. The release workflow runs that script before `npm pack`. The component list is empty because this package declares no npm dependencies. An empty list is not a scan of every file on disk. |
| npm provenance | `.github/workflows/release.yml` publishes with `npm publish --provenance`. The same workflow also attests the packed tarball. Provenance is produced by that release job when it publishes. This page does not add a publish. |
| Audit | The `audit` command exists (`npm run audit`, and `node packages/cli/index.mjs audit`). The release workflow runs that audit before publish. This page does not quote a pass count. |
| Report seal | SHA-256 over the canonical report body. `verify` checks that seal. |

## Measured

- Lighthouse 12.8.2, desktop, screen emulation off, local Chrome headless, `http://127.0.0.1:4173/` (the built docs home, not the public Pages URL), fetched 2026-12-16T05:07:15.455Z: performance 56, accessibility 93, best-practices 96, SEO 100. The saved record is `docs/lighthouse-desktop.json`.

## What is not claimed

- The seal is an integrity check. It shows whether the report bytes changed. It is not a signature and it does not name a signer. Signer identity is the `keys` command.
- This page does not say the product is safe or secure.

## offline-check

`localsutra offline-check` explains the offline claim and then watches **this** Node process.

While the check runs, an async hook records new `TCPWRAP`, `UDPWRAP`, `DNSCHANNEL`, `GETADDRINFOREQWRAP` and `GETNAMEINFOREQWRAP` handles. The command itself does not open a socket, resolve a name, or call `intel --sync`. A pass means no new handle of those types appeared during that window.

It can see those new handles, and it can list the type names of libuv handles still active at the end (`process.getActiveResourcesInfo`), without remote addresses.

It cannot see other processes, sockets opened before the hook starts (including CLI module load), child processes, native code, whether the machine has a route to the internet, or code that this process does not run. Handles already open, such as an inspector, may appear in `activeHandleTypes` and are not a failure. A pass is not a network-less machine.

## verify-install

`localsutra verify-install --manifest FILE [--root DIR]` hashes files named in the manifest with SHA-256 and compares them to the listed digests. The manifest is JSON: `files` maps a relative path to 64 lowercase hex characters. A changed file, a missing file, or a refused file (symlink, non-file, path outside the root, file over 32 MiB) makes the result `ok: false` and throws. The CLI turns that error into exit 1.

Only listed paths are read. A file that is not in the manifest is not hashed.

## Network-denied job

`.github/workflows/offline-denied.yml` runs on `ubuntu-latest` with `contents: read` and a 15 minute limit. Checkout uses the same pinned checkout action as `.github/workflows/ci.yml`. The pinned setup-node action installs Node 22 while the network is still available, because that action fetches Node.

After those steps, the job appends iptables and ip6tables rules. Loopback is accepted. Connections that are already established stay accepted so the runner can report the result. Other new outbound traffic is rejected. The job then runs `doctor`, `help`, `offline-check` and `verify` against the sealed sample `examples/audit/audit-report.json`. It does not run `intel --sync`.

The network-denied job blocks new outbound sockets after checkout. It does not prove every future dependency. A later dependency, a process outside this job, or a connection opened before the rules are installed is outside what that job shows.
