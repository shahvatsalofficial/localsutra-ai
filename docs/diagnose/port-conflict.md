# Something else is using the runtime port, or nothing is listening

Cause id: `port-conflict` · Severity: critical · [All causes](README.md)

## What it means

The runtime check could not reach the expected local port. Either another program owns the port, the runtime listens on a different address, or the runtime is not running.

## How to confirm

- Windows: `netstat -ano | findstr :11434`.
- Linux: `ss -ltnp | grep :11434`.
- macOS: `lsof -nP -iTCP:11434 -sTCP:LISTEN`.

## Why it happens

The port is held by another process (or the runtime bound a different address), or the runtime has not been started.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
netstat -ano | findstr :11434
Get-NetTCPConnection -LocalPort 11434 | Select-Object LocalAddress,State,OwningProcess
tasklist /FI "PID eq <pid>"
# stop the other program, or start the runtime on a free port:  setx OLLAMA_HOST 127.0.0.1:11435
```

### Linux

```
ss -ltnp | grep :11434
ps -p <pid> -o pid,comm
# stop the other program, or start the runtime on a free port:  OLLAMA_HOST=127.0.0.1:11435 ollama serve
```

### macOS

```
lsof -nP -iTCP:11434 -sTCP:LISTEN
ps -p <pid> -o pid,comm
# stop the other program, or start the runtime on a free port:  OLLAMA_HOST=127.0.0.1:11435 ollama serve
```

## What result to expect

The port shows the runtime as its only listener and `localsutra probe` reports the runtime as responding. A different port needs `--allow-port` in LocalSutra.

## Error messages that point here

- `address already in use`
- `connection refused`

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
