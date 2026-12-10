# The system is swapping memory to disk

Cause id: `swap-in-use` · Severity: high · [All causes](README.md)

## What it means

The operating system moved memory pages to the swap file or partition. Disk is orders of magnitude slower than RAM, so token generation stalls.

## How to confirm

- Linux: `free -h` and `swapon --show`.
- macOS: `sysctl vm.swapusage`.
- Windows does not expose the same figure here; check Task Manager, Performance, Memory, "Committed".

## Why it happens

Running programs together need more memory than the machine has, or the model loaded with mmap pages that no longer fit.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
Get-Process | Sort-Object WS -Descending | Select-Object -First 10 Name,@{n="WS_MB";e={[int]($_.WS/1MB)}}
# close the large programs you do not need, then reload the model
```

### Linux

```
free -h
swapon --show
ps aux --sort=-rss | head -n 10
# close large programs, or choose a smaller model or quantisation
```

### macOS

```
sysctl vm.swapusage
vm_stat
top -o mem -l 1 -n 10
# close large programs, or choose a smaller model or quantisation
```

## What result to expect

Swap used falls towards zero after the large programs are closed, and generation speed recovers.

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
