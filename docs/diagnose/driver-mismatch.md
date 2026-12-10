# The GPU driver is too old for the CUDA runtime

Cause id: `driver-mismatch` · Severity: critical · [All causes](README.md)

## What it means

The runtime was built for a CUDA version that needs a newer NVIDIA driver, so it cannot start the GPU and falls back to the CPU or fails.

## How to confirm

- `nvidia-smi` prints the driver version and the highest CUDA version it supports.

## Why it happens

The installed NVIDIA driver is older than the minimum driver for the CUDA runtime the build uses.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
nvidia-smi
# install a newer driver from https://www.nvidia.com/Download/index.aspx , then restart the runtime
```

### Linux

```
nvidia-smi
sudo ubuntu-drivers devices
sudo ubuntu-drivers autoinstall
# other distributions: install the driver package of your distribution, then reboot
```

### macOS

```
# CUDA is not available on macOS. Apple Silicon uses Metal and needs no driver.
```

## What result to expect

`nvidia-smi` shows a driver at or above the minimum, and the runtime lists the GPU as a compute device.

## Error messages that point here

- `llama runner process has terminated`
- `no CUDA-capable device`

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
