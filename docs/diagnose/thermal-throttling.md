# The GPU is slowing down because of heat

Cause id: `thermal-throttling` · Severity: high · [All causes](README.md)

## What it means

The GPU reduced its clock speed to stay below a temperature limit. Speed drops during long generations even though the model fits.

## How to confirm

- `nvidia-smi -q -d PERFORMANCE` and look for "Active" under thermal slowdown reasons.
- Watch `nvidia-smi --query-gpu=temperature.gpu,clocks.sm --format=csv -l 2` while generating.

## Why it happens

Poor airflow, dust, a hot room or a laptop chassis forced the GPU to lower its clocks.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
nvidia-smi -q -d PERFORMANCE
nvidia-smi --query-gpu=temperature.gpu,clocks.sm --format=csv -l 2
# clean vents, raise the fan curve in your vendor tool, use a cooling stand
```

### Linux

```
nvidia-smi -q -d PERFORMANCE
nvidia-smi --query-gpu=temperature.gpu,clocks.sm --format=csv -l 2
# clean vents, check case airflow and fan curves
```

### macOS

```
sudo powermetrics --samplers thermal -n 1
# improve airflow; avoid running on soft surfaces
```

## What result to expect

Temperature stays lower and the SM clock stays steady during generation, so tokens per second stops falling over time.

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
