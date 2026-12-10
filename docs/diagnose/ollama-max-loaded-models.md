# Several models are kept loaded at once

Cause id: `ollama-max-loaded-models` · Severity: medium · [All causes](README.md)

## What it means

OLLAMA_MAX_LOADED_MODELS lets more than one model stay in memory, so models compete for the same GPU memory.

## How to confirm

- `ollama ps` lists every model currently loaded.
- Check `OLLAMA_MAX_LOADED_MODELS` in the environment of the Ollama service.

## Why it happens

More than one model is resident, so each one gets less GPU memory and may spill to the CPU.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
setx OLLAMA_MAX_LOADED_MODELS 1
# then quit Ollama from the system tray and start it again
```

### Linux

```
sudo systemctl edit ollama.service
# add under [Service]:  Environment="OLLAMA_MAX_LOADED_MODELS=1"
sudo systemctl daemon-reload
sudo systemctl restart ollama
# without systemd:  OLLAMA_MAX_LOADED_MODELS=1 ollama serve
```

### macOS

```
launchctl setenv OLLAMA_MAX_LOADED_MODELS 1
# then quit the Ollama menu bar app and open it again
```

## What result to expect

Only one model stays loaded; it gets all the free GPU memory and `ollama ps` shows it fully on the GPU.

## Error messages that point here

- `CUDA out of memory`

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
