# The quantisation is larger than this machine needs

Cause id: `oversized-quantisation` · Severity: medium · [All causes](README.md)

## What it means

A high-precision file (F16, F32, Q8) uses two to four times the memory of a 4-bit file. The model may no longer fit the GPU although a smaller quantisation would.

## How to confirm

- `ollama show <model>` prints the quantisation.
- `localsutra` model inspection prints the effective bits per weight.

## Why it happens

The installed file stores weights with many bits each, so it overflows free memory.

## The fix

LocalSutra prints these commands and never runs them. Read each one before you run it.

### Windows (PowerShell)

```
ollama show <model>
ollama pull <model>:<q4-or-q5-tag>
# list the tags on the model page of the Ollama library, then pick a 4-bit or 5-bit one
```

### Linux

```
ollama show <model>
ollama pull <model>:<q4-or-q5-tag>
# list the tags on the model page of the Ollama library, then pick a 4-bit or 5-bit one
```

### macOS

```
ollama show <model>
ollama pull <model>:<q4-or-q5-tag>
# list the tags on the model page of the Ollama library, then pick a 4-bit or 5-bit one
```

## What result to expect

The 4-bit file is roughly a third to a quarter of the F16 size and loads fully on the GPU. Quality can drop slightly; compare outputs.

## Error messages that point here

- `CUDA out of memory`
- `model requires more system memory`

Run `localsutra diagnose` to check this cause against your own facts. Confidence is a heuristic, not proof.
