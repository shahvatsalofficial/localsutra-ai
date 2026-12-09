# LocalSutra AI — Hardware Profile

**Schema:** localsutra.hardware.v1  
**Integrity:** SHA-256 seal verified (b89c695d5e8c65cb…)  
**Trust boundary:** Loopback only. No cloud calls, no telemetry. Unknown and not-run values are not successes.  

**OS / architecture:** win32/x64  
**CPU:** Intel(R) Core(TM) Ultra 7 155U (14 logical)  
**RAM total / free:** 33.77 GB / 5.42 GB  
**Free disk (working volume):** 155.62 GB  
**GPU:** unknown: No supported GPU probe found (only nvidia-smi is implemented).  
**NPU:** unknown: No portable NPU probe is implemented  

## Tools on PATH (found, not verified working)

| Tool | Found |
|---|---|
| ollama | no |
| llamaServer | no |
| nvidiaSmi | no |
| node | yes |

## Limitations

- Node reports host properties, not the capability of a different target device
- GPU detection covers NVIDIA via nvidia-smi only; AMD, Intel, Apple and NPUs are reported unknown, not absent
- No virtualisation restriction detected
- Available memory prefers MemAvailable, vm_stat or Windows free physical memory, then falls back to os.freemem. Swap is not counted. A 0.5 GB reserve is applied only in fit.
- A tool found on PATH is not proof it is installed correctly or can run a model
- No model has been executed by this command

---
LocalSutra AI 0.2.4 · created by Vatsal Shah · Apache-2.0
