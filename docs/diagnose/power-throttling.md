# The GPU is limited by its power cap

Cause id: `power-throttling` · Severity: medium · [All causes](README.md)

## What it means

The GPU hit its power limit and lowered its clocks to stay under it.

## How to confirm

- `nvidia-smi -q -d PERFORMANCE` and look for "SW Power Cap" or "HW Power Brake Slowdown" marked Active.

## Why it happens

The board power limit is low, the power supply or laptop adapter is too small, or a vendor profile caps power.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
nvidia-smi -q -d POWER
# show the allowed range, then (administrator, within the printed range):
nvidia-smi -pl <watts>
```

### Linux

```
nvidia-smi -q -d POWER
# show the allowed range, then (root, within the printed range):
sudo nvidia-smi -pl <watts>
```

### macOS

```
pmset -g custom
# use the power adapter that came with the machine
```

## What result to expect

The power-cap reason stops showing as Active under load and clocks rise. Heat and power draw rise too.

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
