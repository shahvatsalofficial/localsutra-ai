# Model is partly or fully running on the CPU

Cause id: `model-spilled-to-cpu` · Severity: high · [All causes](README.md)

## What it means

The runtime placed some or all model layers in system memory instead of GPU memory. Generation then runs at the speed of system RAM, which is far slower than VRAM.

## How to confirm

- Run `ollama ps` and read the PROCESSOR column (for example "100% GPU", or a CPU/GPU split).
- For llama.cpp, read the "offloaded N/M layers to GPU" line in the start-up log.

## Why it happens

The weights plus the KV cache do not fit in free GPU memory, so the runtime offloaded only part of the model (or none).

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
ollama ps
# lower the context so the KV cache shrinks:  ollama run <model>  then  /set parameter num_ctx 4096
# or choose a smaller quantisation:  ollama pull <model>:<smaller-quant-tag>
# llama.cpp: llama-server -m <model.gguf> -ngl 99 -c 4096
```

### Linux

```
ollama ps
# lower the context so the KV cache shrinks:  ollama run <model>  then  /set parameter num_ctx 4096
# or choose a smaller quantisation:  ollama pull <model>:<smaller-quant-tag>
# llama.cpp: llama-server -m <model.gguf> -ngl 99 -c 4096
```

### macOS

```
ollama ps
# lower the context so the KV cache shrinks:  ollama run <model>  then  /set parameter num_ctx 4096
# or choose a smaller quantisation:  ollama pull <model>:<smaller-quant-tag>
# llama.cpp: llama-server -m <model.gguf> -ngl 99 -c 4096
```

## What result to expect

`ollama ps` shows the model at 100% GPU and generation speed rises. If it still splits, the model needs a smaller quantisation or a shorter context.

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
