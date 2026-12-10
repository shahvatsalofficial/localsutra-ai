# The context window is too large for the memory

Cause id: `context-too-large` · Severity: high · [All causes](README.md)

## What it means

The KV cache grows with the context length. A very long context can push a model that fits out of GPU or system memory.

## How to confirm

- Check the `num_ctx` value you set (`ollama show <model>` lists parameters).
- Compare `localsutra` exact-fit output for several context sizes.

## Why it happens

The requested context needs more KV cache memory than is free once the weights are loaded.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
ollama run <model>
# inside: /set parameter num_ctx 8192
# or in a Modelfile:  PARAMETER num_ctx 8192
```

### Linux

```
ollama run <model>
# inside: /set parameter num_ctx 8192
# llama.cpp:  llama-server -m <model.gguf> -c 8192
# optional: halve the KV cache with flash attention + OLLAMA_KV_CACHE_TYPE=q8_0
```

### macOS

```
ollama run <model>
# inside: /set parameter num_ctx 8192
# llama.cpp:  llama-server -m <model.gguf> -c 8192
```

## What result to expect

The model stays fully on the GPU at the lower context. Pick the largest context that still fits.

## Error messages that point here

- `CUDA out of memory`
- `cudaMalloc failed`

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
