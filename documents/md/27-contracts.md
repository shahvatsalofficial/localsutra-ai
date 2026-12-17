# Command contracts

Every localsutra command has a row below: files it may read, files it may write, programs it may start, and its network class. The rows are generated from [`docs/command-contracts.json`](https://github.com/shahvatsalofficial/localsutra-ai/blob/main/docs/command-contracts.json).

The checker is an explicit trace. Calling code uses `createTrace()` and then `record()` for a file, a spawned program, or a socket. `checkTrace(contract, trace)` fails when that trace contains a network host or a file read that the contract does not list. A listed directory prefix ends with `/`. Nothing here attaches to the kernel. It is not a kernel ptrace, and it is not a syscall sandbox. A call that nobody recorded is invisible to `checkTrace`.

Network is `none`, `loopback`, or `named-hosts`. The default is `none`. `doctor` may run `nvidia-smi` and the other local tools named in its row; it does not open a socket. `probe` and `infer` use loopback HTTP to `127.0.0.1` or `::1`. `intel` stays `none` unless `--sync`, and `--sync` may contact only the named hosts in its row.

A static scan of `packages/cli` and `packages/core` looks for the text `http.request`, `https.request`, `fetch(` and `net.connect`. `codeFiles` lists each file that contains one of those calls. The test fails if a hit is missing, and it fails if a listed file has none of them. Several real network paths do not match that text: `probe`, `infer`, `measure`, and `sanity` pass `fetch` through a parameter; `intel --sync` calls `globalThis.fetch` the same way; `exposure` uses `net.createConnection`; `serve` and `ui` use `http.createServer` outside this scan (`packages/server` and `packages/ui`).

## Commands

| Command | Reads | Writes | Programs | Network |
|---|---|---|---|---|
| doctor | node:os host facts; /proc/meminfo; working-directory volume via statfs; PATH stat for ollama, llama-server, and nvidia-smi (not executed) | --out report stem as .json, .md, and .html when the command returns a report | nvidia-smi; rocm-smi; amd-smi; xpu-smi; sycl-ls; vulkaninfo; sysctl; system_profiler; powershell; powershell.exe; vm_stat | none |
| fit | --catalog JSON; --profile JSON; model file header when --model is a file (tensor bytes are not read); --config JSON; node:os host facts; /proc/meminfo | --out report stem as .json, .md, and .html when the command returns a report | nvidia-smi; rocm-smi; amd-smi; xpu-smi; sycl-ls; vulkaninfo; sysctl; system_profiler; powershell; powershell.exe; vm_stat. These programs run only when this command profiles the host. A --profile file is read instead. | none |
| probe | (none) | --out report stem as .json, .md, and .html when the command returns a report | (none) | loopback; The endpoint check allows only http://127.0.0.1 and http://[::1]. |
| infer | (none) | --out report stem as .json, .md, and .html when the command returns a report | (none) | loopback |
| benchmark | (none) | --out report stem as .json, .md, and .html when the command returns a report | (none) | none |
| compare | --a JSON; --b JSON | --out report stem as .json, .md, and .html when the command returns a report | (none) | none |
| privacy | (none) | --out report stem as .json, .md, and .html when the command returns a report | (none) | none; --endpoint is validated and not requested. |
| audit | fixture inputs inside the self-check | audit-report stem under --out; artifacts/<name> stems under --out | (none) | loopback; Self-check uses fetch and http.request to 127.0.0.1. |
| verify | --report JSON | (none) | (none) | none |
| install-skills | skills/*/SKILL.md in this package; existing skill files and manifest in the project | skill files under the project IDE directory; skills manifest in that directory | (none) | none |
| uninstall-skills | skills manifest; skill files named by that manifest | deletes skill files that still match the manifest | (none) | none |
| serve | --report JSON; LOCALSUTRA_SERVER_TOKEN from the environment (not printed) | --init-token file (mode 0600); the token is not printed | (none) | loopback |
| demo | fixture inputs inside the audit self-check | hardware, fit, runtime, benchmark, and privacy stems under --out | (none) | loopback |
| advisories | advisory bundle JSON (default fixtures/intel/advisories/advisories-bundle.json); --inventory JSON; --profile JSON | --out report stem as .json, .md, and .html when the command returns a report | (none) | none |
| airgap | files named by --files | --checksum-out sha256 lines | (none) | none; The docker --network none line is printed text. This command does not start docker. |
| ask | --bundle JSON; --inventory JSON | --out report stem as .json, .md, and .html when the command returns a report | (none) | none |
| baseline | --path directory tree; --baseline JSON on compare | --out report stem as .json, .md, and .html when the command returns a report | git. git runs only when the underlying scan uses --changed-since. This command does not pass that flag today. | none |
| bench | node:os host facts when --simulate is set; /proc/meminfo when --simulate is set | --out report stem as .json, .md, and .html when the command returns a report | (none) | none; loopback only with --runtime (127.0.0.1, ::1); No runtime means no socket. With --runtime the client POSTs only to http://127.0.0.1 or http://[::1]. |
| brief | --previous JSON; --current JSON | --out report stem as .json, .md, and .html when the command returns a report | (none) | none |
| check | --policy JSON; --profile JSON; --runtime JSON; --scan JSON; --exposure JSON; node:os host facts; /proc/meminfo | --out report stem as .json, .md, and .html when the command returns a report | nvidia-smi; rocm-smi; amd-smi; xpu-smi; sycl-ls; vulkaninfo; sysctl; system_profiler; powershell; powershell.exe; vm_stat. These programs run only when this command profiles the host. A --profile file is read instead. | none |
| cloud | --root directory tree; DMI and cgroup text when present | --out report stem as .json, .md, and .html when the command returns a report; --summary-md file | (none) | none; only with --metadata (169.254.169.254, fd00:ec2::254); --metadata may HTTP only to those link-local addresses. They are not loopback and not a DNS name. |
| completions | (none) | (none) | (none) | none |
| cost | --infer JSON; --speed JSON; node:os host facts; /proc/meminfo; /sys/class/powercap/ | --out report stem as .json, .md, and .html when the command returns a report | nvidia-smi; rocm-smi; amd-smi; xpu-smi; sycl-ls; vulkaninfo; sysctl; system_profiler; powershell; powershell.exe; vm_stat. nvidia-smi power.draw runs only with --measure-power. A live profile runs when --watts is omitted and power was not measured. powermetrics is not executed. | none |
| datalayer | --path directory tree | --out report stem as .json, .md, and .html when the command returns a report | ss; netstat. Listener tools are skipped with --skip-listen. | none |
| diagnose | --profile JSON; --measure JSON; --infer JSON; --runtime JSON; --model JSON; --exactfit JSON; --facts JSON; /proc/meminfo; /proc/swaps; /proc/net/tcp; /proc/net/tcp6; /sys/class/power_supply/ | --out report stem as .json, .md, and .html when the command returns a report | powercfg; netstat; sysctl; pmset. Those programs run only with --live. | none |
| docs | README.md; documents/md/ | (none) | (none) | none |
| explain | docs/command-contracts.json | (none) | (none) | none |
| exposure | --path directory tree; /proc/net/tcp; /proc/net/tcp6; /proc/version | --out report stem as .json, .md, and .html when the command returns a report | ss; netstat; lsof; powershell.exe | none; --probe-address is not a fixed host, so checkTrace rejects that socket until the address is listed. |
| fleet | JSON files in --dir or named by --reports | --out report stem as .json, .md, and .html when the command returns a report; --csv file; --json-export file | (none) | none |
| history | --history-dir files; --report JSON; --a JSON; --b JSON | --out report stem as .json, .md, and .html when the command returns a report; files under --history-dir | (none) | none |
| intel | intel bundle directory; --import file; --bundle path | --out report stem as .json, .md, and .html when the command returns a report; bundle files in the intel directory on import or successful --sync | (none) | none; named-hosts only with --sync (github.com, api.github.com, objects.githubusercontent.com, release-assets.githubusercontent.com, codeload.github.com, osv.dev, api.osv.dev) |
| inventory | --path directory tree; node:os host facts | --out report stem as .json, .md, and .html when the command returns a report; --out stem .cdx.json and .spdx.json when --sbom is set | ollama; llama-server; llama-cli; llama.cpp; vllm; sglang; lmstudio; lms; jan; local-ai; localai; koboldcpp; koboldcpp.exe; text-generation-webui; open-webui; comfyui; mlc_llm; mlc-chat; text-generation-launcher; python; pip; uv; conda; docker; nvidia-smi; rocm-smi; amd-smi; xpu-smi; sycl-ls; vulkaninfo; sysctl; system_profiler; powershell; powershell.exe; vm_stat | none |
| issue | documents/md/18-error-codes.md; os username, hostname, and homedir (redacted in the note) | (none) | (none) | none; No HTTP request is made. |
| keys | --file PEM; --trust JSON; --pub PEM; --key PEM; --report JSON | --out report stem as .json, .md, and .html when the command returns a report; --file private key on init; --trust file on trust or revoke | (none) | none |
| measure | node:os host facts; /proc/meminfo | --out report stem as .json, .md, and .html when the command returns a report | nvidia-smi; rocm-smi; amd-smi; xpu-smi; sycl-ls; vulkaninfo; sysctl; system_profiler; powershell; powershell.exe; vm_stat. Vendor tools run unless --expect-gpu is set. Generation is loopback HTTP to a runtime that is already up. | loopback |
| modelinfo | model file header; --config JSON; --profile JSON; node:os host facts; /proc/meminfo | --out report stem as .json, .md, and .html when the command returns a report | nvidia-smi; rocm-smi; amd-smi; xpu-smi; sycl-ls; vulkaninfo; sysctl; system_profiler; powershell; powershell.exe; vm_stat. These programs run only when this command profiles the host. A --profile file is read instead. | none |
| next | --profile JSON | (none) | (none) | none |
| offline-check | (none) | --out report stem as .json, .md, and .html when the command returns a report | (none) | none; The observer records async-hook type names in this process. It does not call DNS or connect. |
| publish-check | --path directory tree; --hf-token file; --ollama-key file | --out report stem as .json, .md, and .html when the command returns a report | git. git runs only with --git-history. | none |
| recommend | catalog JSON (default fixtures/intel/models-catalog.json); --profile JSON; --whatsnew catalog; --verify-file bytes | --out report stem as .json, .md, and .html when the command returns a report | nvidia-smi; rocm-smi; amd-smi; xpu-smi; sycl-ls; vulkaninfo; sysctl; system_profiler; powershell; powershell.exe; vm_stat. These programs run only when this command profiles the host. A --profile file is read instead. | none |
| redact | --report JSON | (none) | (none) | none |
| results | data/results/published.json | (none) | (none) | none |
| sanity | --model-file; --compare-file | --out report stem as .json, .md, and .html when the command returns a report | (none) | loopback; --template-only does not contact a runtime. |
| scan-model | --path file or directory; --ollama-dir | --out report stem as .json, .md, and .html when the command returns a report | (none) | none |
| scan | --path directory tree | --out report stem as .json, .md, and .html when the command returns a report; --sarif file; --junit file; --summary-md file | git. git runs only with --changed-since. | none |
| secrets | --path directory tree; --shell-history-path file; --hf-token file; --ollama-key file; --report JSON | --out report stem as .json, .md, and .html when the command returns a report | git. git runs only with --git-history. | none |
| security-info | advisories/localsutra.vex.json | (none) | (none) | none |
| speed | model file header; --profile JSON; --infer-report JSON; calibration.json under LOCALSUTRA_HOME or ~/.localsutra | --out report stem as .json, .md, and .html when the command returns a report; calibration.json when --calibrate is set | (none) | none |
| supplychain | --path directory tree; --skills-source directory | --out report stem as .json, .md, and .html when the command returns a report | (none) | none |
| support-bundle | documents/md/18-error-codes.md; --include file; os username, hostname, and homedir (redacted in the note) | --out zip (STORE method, no compression) | (none) | none |
| ui | --report JSON; LOCALSUTRA_SERVER_TOKEN from the environment (not printed) | (none) | (none) | loopback |
| verify-install | --manifest JSON; regular files under --root that the manifest names | --out report stem as .json, .md, and .html when the command returns a report | (none) | none |
| watch | (none) | --out report stem as .json, .md, and .html when the command returns a report; --out-file when --write is set | (none) | none |
| whatif | --catalog JSON; --profile JSON; --gpu-table JSON; node:os host facts; /proc/meminfo | --out report stem as .json, .md, and .html when the command returns a report | nvidia-smi; rocm-smi; amd-smi; xpu-smi; sycl-ls; vulkaninfo; sysctl; system_profiler; powershell; powershell.exe; vm_stat. These programs run only when this command profiles the host. A --profile file is read instead. | none |
| why | --report JSON | --out report stem as .json, .md, and .html when the command returns a report | (none) | none |

## Limits

`checkTrace` judges the events that were recorded. It does not watch the process. Writes and spawned programs are stored on the trace so you can read them; the failure rule is an unlisted network host or an unlisted file read. `exposure --probe-address` connects to a local or LAN address you pass, and that address is not a fixed list, so a trace of that socket fails until the address is listed. `cloud --metadata` may HTTP to the link-local addresses in its row. Those addresses are not loopback and not a DNS name.

A passing check means the recorded events were on the list. It does not mean the operating system was confined.
