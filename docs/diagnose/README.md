# LocalSutra diagnose: causes

Why is my local AI slow or failing? `localsutra diagnose` checks the facts it has against these causes and ranks them. It prints fix commands for review. It never runs them and never changes your system.

| Cause | Severity | What it covers |
|---|---|---|
| [model-spilled-to-cpu](model-spilled-to-cpu.md) | high | Model is partly or fully running on the CPU |
| [swap-in-use](swap-in-use.md) | high | The system is swapping memory to disk |
| [thermal-throttling](thermal-throttling.md) | high | The GPU is slowing down because of heat |
| [power-throttling](power-throttling.md) | medium | The GPU is limited by its power cap |
| [battery-or-power-saver](battery-or-power-saver.md) | medium | The laptop is on battery or in a power-saver mode |
| [vram-taken-by-other-apps](vram-taken-by-other-apps.md) | high | Other programs are holding the GPU memory |
| [context-too-large](context-too-large.md) | high | The context window is too large for the memory |
| [oversized-quantisation](oversized-quantisation.md) | medium | The quantisation is larger than this machine needs |
| [driver-mismatch](driver-mismatch.md) | critical | The GPU driver is too old for the CUDA runtime |
| [wrong-runtime-build](wrong-runtime-build.md) | high | The runtime build has no GPU support |
| [ollama-num-parallel](ollama-num-parallel.md) | medium | OLLAMA_NUM_PARALLEL multiplies KV cache memory |
| [ollama-max-loaded-models](ollama-max-loaded-models.md) | medium | Several models are kept loaded at once |
| [ollama-keep-alive](ollama-keep-alive.md) | low | The model is unloaded too quickly and reloaded each time |
| [flash-attention-off](flash-attention-off.md) | low | Flash attention is off while memory is tight |
| [port-conflict](port-conflict.md) | critical | Something else is using the runtime port, or nothing is listening |
| [model-will-not-load](model-will-not-load.md) | critical | The model needs more memory than this machine has |

## Error messages

| Runtime message | Likely causes (most likely first) |
|---|---|
| `CUDA out of memory` | [vram-taken-by-other-apps](vram-taken-by-other-apps.md), [context-too-large](context-too-large.md), [oversized-quantisation](oversized-quantisation.md), [ollama-max-loaded-models](ollama-max-loaded-models.md) |
| `cudaMalloc failed` | [vram-taken-by-other-apps](vram-taken-by-other-apps.md), [model-will-not-load](model-will-not-load.md), [context-too-large](context-too-large.md) |
| `model requires more system memory` | [model-will-not-load](model-will-not-load.md), [oversized-quantisation](oversized-quantisation.md) |
| `address already in use` | [port-conflict](port-conflict.md) |
| `llama runner process has terminated` | [model-will-not-load](model-will-not-load.md), [driver-mismatch](driver-mismatch.md), [vram-taken-by-other-apps](vram-taken-by-other-apps.md) |
| `no CUDA-capable device` | [driver-mismatch](driver-mismatch.md), [wrong-runtime-build](wrong-runtime-build.md) |
| `connection refused` | [port-conflict](port-conflict.md) |
| `failed to load model` | [model-will-not-load](model-will-not-load.md) |

Fixtures used to test the ranking are format samples written from documented behaviour, not captures from real machines.
