# Flash attention is off while memory is tight

Cause id: `flash-attention-off` · Severity: low · [All causes](README.md)

## What it means

Flash attention reduces the memory used by attention and allows a quantised KV cache. Without it a long context costs more memory.

## How to confirm

- Check `OLLAMA_FLASH_ATTENTION` in the environment of the Ollama service.
- llama.cpp: check for the `-fa` option in the start command.

## Why it happens

Flash attention is not enabled and the context is large enough that memory is under pressure.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
setx OLLAMA_FLASH_ATTENTION 1
# then quit Ollama from the system tray and start it again
```

### Linux

```
sudo systemctl edit ollama.service
# add under [Service]:  Environment="OLLAMA_FLASH_ATTENTION=1"
sudo systemctl daemon-reload
sudo systemctl restart ollama
# without systemd:  OLLAMA_FLASH_ATTENTION=1 ollama serve
```

### macOS

```
launchctl setenv OLLAMA_FLASH_ATTENTION 1
# then quit the Ollama menu bar app and open it again
```

## What result to expect

Memory used by the KV cache falls (more so with OLLAMA_KV_CACHE_TYPE=q8_0), so a longer context or the whole model fits the GPU. Not every model or GPU supports it.

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
