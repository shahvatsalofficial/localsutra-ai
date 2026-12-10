# OLLAMA_NUM_PARALLEL multiplies KV cache memory

Cause id: `ollama-num-parallel` · Severity: medium · [All causes](README.md)

## What it means

Each parallel request slot gets its own context, so the KV cache is multiplied by OLLAMA_NUM_PARALLEL.

## How to confirm

- Windows: `echo %OLLAMA_NUM_PARALLEL%`. Linux and macOS: `echo $OLLAMA_NUM_PARALLEL`.
- `ollama ps` after loading shows the loaded size, including that cache.

## Why it happens

A value above 1 reserves memory for several simultaneous chats, which can push the model off the GPU.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
setx OLLAMA_NUM_PARALLEL 1
# then quit Ollama from the system tray and start it again
```

### Linux

```
sudo systemctl edit ollama.service
# add under [Service]:  Environment="OLLAMA_NUM_PARALLEL=1"
sudo systemctl daemon-reload
sudo systemctl restart ollama
# without systemd:  OLLAMA_NUM_PARALLEL=1 ollama serve
```

### macOS

```
launchctl setenv OLLAMA_NUM_PARALLEL 1
# then quit the Ollama menu bar app and open it again
```

## What result to expect

The loaded size in `ollama ps` shrinks and the model fits on the GPU again. Only one request is then served at a time.

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
