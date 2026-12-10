# The model needs more memory than this machine has

Cause id: `model-will-not-load` · Severity: critical · [All causes](README.md)

## What it means

Even with the GPU and system memory combined, the weights plus working memory exceed what is free, so the runtime cannot load the model.

## How to confirm

- `ollama show <model>` prints the size.
- Compare it with free RAM and free VRAM from `localsutra doctor`.

## Why it happens

The model is too large for the free memory, with the context and runtime overhead included.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
ollama show <model>
# choose a smaller model or a smaller quantisation:  ollama pull <smaller-model-or-tag>
# close other programs to free memory, then retry
```

### Linux

```
ollama show <model>
# choose a smaller model or a smaller quantisation:  ollama pull <smaller-model-or-tag>
# close other programs to free memory, then retry
```

### macOS

```
ollama show <model>
# choose a smaller model or a smaller quantisation:  ollama pull <smaller-model-or-tag>
# close other programs to free memory, then retry
```

## What result to expect

A smaller model or quantisation loads. Check `localsutra fit` for the memory range before pulling.

## Error messages that point here

- `cudaMalloc failed`
- `model requires more system memory`
- `llama runner process has terminated`
- `failed to load model`

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
