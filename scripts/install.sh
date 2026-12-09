#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Copyright (c) 2026 Vatsal Shah
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
major=$(node -p "Number(process.versions.node.split('.')[0])")
if [ "$major" -lt 22 ]; then
  printf '%s\n' 'Node.js 22 or newer is required' >&2
  exit 1
fi
exec node packages/cli/index.mjs "$@"
