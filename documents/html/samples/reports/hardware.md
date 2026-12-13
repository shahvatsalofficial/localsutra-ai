# LocalSutra AI — Hardware Profile

**Schema:** localsutra.hardware.v1  
**Integrity:** SHA-256 seal verified (a82e7bbcfb61a92f…)  
**Trust boundary:** Loopback only. No cloud calls, no telemetry. Unknown and not-run values are not successes.  

**OS / architecture:** win32/x64  
**CPU:** Intel(R) Core(TM) Ultra 7 155U (14 logical)  
**RAM total / free:** 33.77 GB / 3.86 GB  
**Free disk (working volume):** 155.39 GB  
**GPU:** Intel(R) Graphics 2.15 GB (driver 32.0.101.6874)  
**NPU:** unknown: No NPU was detected by the available probes (Windows PnP, sycl-ls, Apple Silicon inference). Absence is not proven; capacity is never claimed.  

## Tools on PATH (found, not verified working)

| Tool | Found |
|---|---|
| ollama | no |
| llamaServer | no |
| nvidiaSmi | no |
| node | yes |

## Limitations

- Node reports host properties, not the capability of a different target device
- GPU detection tries nvidia-smi, rocm-smi, amd-smi, xpu-smi, sycl-ls, vulkaninfo, Apple sysctl/system_profiler and Windows CIM. The extended NVIDIA query and the AMD, Intel, Apple, Vulkan, Windows CIM and NPU parsers are written from vendor documentation and tested on fixtures only; the maintainers have not verified them on real hardware
- A GPU or NPU that cannot be read is reported unknown, not absent. NPUs are detection only; no capacity is claimed
- Apple Silicon uses unified memory: its GPU memory figure is an estimate unless iogpu.wired_limit_mb is set. Windows AdapterRAM is a 32-bit field and is unreliable for cards of 4 GiB or more; Vulkan and sycl-ls report no VRAM size
- No virtualisation restriction detected
- Available memory prefers MemAvailable, vm_stat or Windows free physical memory, then falls back to os.freemem. Swap is not counted. A 0.5 GB reserve is applied only in fit.
- A tool found on PATH is not proof it is installed correctly or can run a model
- No model has been executed by this command

## Where the numbers come from

| Field | Source | Method | Meaning |
|---|---|---|---|
| profile.cpuLogical | measured | hardware.cpu.count | os.cpus().length |
| profile.ramBytes | measured | hardware.ram.total | os.totalmem() |
| profile.freeRamBytes | measured | hardware.ram.available | MemAvailable (Linux), vm_stat (macOS), Windows free physical memory, else os.freemem(); the one used is in profile.memorySource. Swap is not counted |
| profile.systemMemoryBytesEstimate | estimated | hardware.ram.used.v1 | ramBytes - freeRamBytes (memory the system says is not available to programs) |
| profile.gpu.devices.*.vramBytes | runtime-reported | hardware.gpu.vram.v1 | VRAM from the vendor tool that found the device; the label beside it says which kind (Apple unified memory is an estimate unless iogpu.wired_limit_mb is set) |
| profile.gpu.vramBytes | runtime-reported | hardware.gpu.vram.v1 | VRAM of the largest device (see profile.gpu.devices); label taken from profile.gpu.totals.label |
| profile.gpu.totals.deviceCount | structural | structural.bookkeeping.v1 | number of devices in profile.gpu.devices |
| profile.gpu.totals.* | runtime-reported | hardware.gpu.totals.v1 | sum over devices that report the figure; unknown VRAM is excluded, never counted as zero |
| profile.storage.freeBytes | measured | hardware.disk.free | fs.statfsSync of the working directory volume (free blocks x block size) |
| **.canonicalVersion | structural | structural.bookkeeping.v1 | version number of the canonical JSON form used for the SHA-256 seal |
| (no rule) | unlabelled | - | No evidence rule covers this number |

_measured = read on this machine; runtime-reported = given by the runtime; estimated = computed with a stated formula and assumptions; user-supplied = you or the catalog gave it; structural = bookkeeping, not a measurement. Run localsutra why for any field._

---
LocalSutra AI 0.5.0 · created by Vatsal Shah · Apache-2.0
