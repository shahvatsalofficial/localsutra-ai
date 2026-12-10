#!/bin/sh
llama-server -m model.gguf --host 127.0.0.1 --port 8080
# Intentional, documented demo bind (reason is mandatory):
python -m http.server --bind 0.0.0.0 9000 # localsutra-ignore: LS-EXP-001 throw-away demo server inside a sandbox VM
