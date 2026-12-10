# Other programs are holding the GPU memory

Cause id: `vram-taken-by-other-apps` · Severity: high · [All causes](README.md)

## What it means

Most of the GPU memory is already in use by something other than the model, so the model cannot be placed on the GPU.

## How to confirm

- `nvidia-smi` and read "Memory-Usage" with no model loaded.
- `nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv`.

## Why it happens

Browsers, games, video tools, a second model server or a remote desktop session hold GPU memory.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
nvidia-smi
nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv
Get-Process -Id <pid>
# close the program you do not need, or:  Stop-Process -Id <pid>
```

### Linux

```
nvidia-smi
nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv
ps -p <pid> -o pid,comm
# close the program you do not need, or:  kill <pid>
```

### macOS

```
sudo powermetrics --samplers gpu_power -n 1
# close graphics-heavy programs; Apple GPUs share system memory
```

## What result to expect

Free VRAM rises close to the total and the model can be offloaded to the GPU on the next load.

## Error messages that point here

- `CUDA out of memory`
- `cudaMalloc failed`
- `llama runner process has terminated`

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
