#!/bin/sh
# Format sample for the LocalSutra scanner. Not a real deployment script.
llama-server -m model.gguf --host 0.0.0.0 --port 8080
