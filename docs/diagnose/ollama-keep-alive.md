# The model is unloaded too quickly and reloaded each time

Cause id: `ollama-keep-alive` · Severity: low · [All causes](README.md)

## What it means

OLLAMA_KEEP_ALIVE controls how long an idle model stays in memory. A short value makes each new request pay the full load time.

## How to confirm

- Compare the first and later runs of `localsutra infer`: a much slower first run is the load time.
- `ollama ps` shows the "UNTIL" time of a loaded model.

## Why it happens

The keep-alive time is shorter than the gap between your requests.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
setx OLLAMA_KEEP_ALIVE 30m
# then quit Ollama from the system tray and start it again
```

### Linux

```
sudo systemctl edit ollama.service
# add under [Service]:  Environment="OLLAMA_KEEP_ALIVE=30m"
sudo systemctl daemon-reload
sudo systemctl restart ollama
# without systemd:  OLLAMA_KEEP_ALIVE=30m ollama serve
```

### macOS

```
launchctl setenv OLLAMA_KEEP_ALIVE 30m
# then quit the Ollama menu bar app and open it again
```

## What result to expect

The model stays loaded between requests, so the first reply after a pause is no longer slow.

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
