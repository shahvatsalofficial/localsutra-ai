# The laptop is on battery or in a power-saver mode

Cause id: `battery-or-power-saver` · Severity: medium · [All causes](README.md)

## What it means

The operating system limits CPU and GPU clocks to save battery. Local models slow down noticeably.

## How to confirm

- Windows: `powercfg /getactivescheme`.
- macOS: `pmset -g batt`.
- Linux: `powerprofilesctl get` and `cat /sys/class/power_supply/BAT*/status`.

## Why it happens

The machine runs on battery power, or the active power plan favours battery life.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
powercfg /getactivescheme
powercfg /list
powercfg /setactive SCHEME_MIN
# SCHEME_MIN is the High performance plan. Plug in the charger.
```

### Linux

```
powerprofilesctl get
powerprofilesctl set performance
# plug in the charger
```

### macOS

```
pmset -g batt
sudo pmset -b lowpowermode 0
# plug in the charger
```

## What result to expect

On power and a performance plan, clock speeds are no longer capped and generation speed rises.

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
