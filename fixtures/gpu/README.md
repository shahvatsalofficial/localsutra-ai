# GPU and NPU fixtures

These files are **format samples written from vendor documentation**. They were **not recorded on real machines**. Device names, sizes and versions are illustrative, and the maintainers have not verified the parsers against real AMD, Intel, Apple, Vulkan or Windows hardware.

They exist so every parser in `packages/core/gpus.mjs` has a repeatable test (`tests/gpus.test.mjs`). A parser passing on a fixture proves it reads that format, not that a given tool prints that format on every driver version.

| Fixture | Command it imitates |
|---|---|
| `nvidia-smi-legacy.txt` | `nvidia-smi --query-gpu=name,memory.total,memory.free,driver_version --format=csv,noheader,nounits` |
| `nvidia-smi-extended.txt` | the 10-field query in `NVIDIA_QUERY_FIELDS` (two GPUs, one with `[N/A]` cells) |
| `nvidia-smi-header.txt` | plain `nvidia-smi` (header with `CUDA Version`) |
| `nvidia-smi-L.txt`, `nvidia-smi-L-mig.txt` | `nvidia-smi -L` (without and with MIG instances) |
| `rocm-smi.json` | `rocm-smi --showproductname --showmeminfo vram --json` |
| `amd-smi-static.json`, `amd-smi-metric.json` | `amd-smi static --json`, `amd-smi metric --json` |
| `xpu-smi-discovery.json` | `xpu-smi discovery -j` |
| `sycl-ls.txt` | `sycl-ls` |
| `sysctl-memsize.txt`, `sysctl-brand.txt`, `sysctl-wired-limit.txt` | `sysctl -n hw.memsize`, `machdep.cpu.brand_string`, `iogpu.wired_limit_mb` |
| `system-profiler-displays.json` | `system_profiler SPDisplaysDataType -json` |
| `vulkaninfo-summary.txt` | `vulkaninfo --summary` |
| `win-video-controller.json` | `Get-CimInstance Win32_VideoController \| Select Name,AdapterRAM,DriverVersion \| ConvertTo-Json` |
| `win-pnp-npu.json` | `Get-PnpDevice` filtered to NPU classes, `ConvertTo-Json` |
| `*-malformed.*` | hostile or truncated output; every parser must return `unknown` |