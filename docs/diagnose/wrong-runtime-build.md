# The runtime build has no GPU support

Cause id: `wrong-runtime-build` · Severity: high · [All causes](README.md)

## What it means

The installed runtime is a CPU-only build, so it never uses the GPU even though one is present.

## How to confirm

- llama.cpp: `llama-server --list-devices` shows no GPU device.
- Ollama: `ollama ps` shows the model at 100% CPU and the server log lists no GPU.

## Why it happens

A CPU-only llama.cpp build or package was installed, or the GPU backend library failed to load.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
llama-server --list-devices
# download the CUDA (or Vulkan) release zip of llama.cpp, or reinstall Ollama from https://ollama.com/download
```

### Linux

```
llama-server --list-devices
cmake -B build -DGGML_CUDA=ON
cmake --build build --config Release
# or reinstall Ollama
```

### macOS

```
llama-server --list-devices
cmake -B build
cmake --build build --config Release
# Metal is enabled by default on Apple Silicon builds
```

## What result to expect

The device list shows the GPU, and the log reports layers offloaded to it.

## Error messages that point here

- `no CUDA-capable device`

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
