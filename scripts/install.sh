#!/bin/sh
# SPDX-License-Identifier: Apache-2.0
# Copyright (c) 2026 Vatsal Shah
# Offline install from this clone. Copies packages/ to a prefix and writes bin/localsutra.
# Does not download, call npm, or update an existing install.
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
prefix=""
version_check=0

while [ $# -gt 0 ]; do
  case "$1" in
    --prefix)
      shift
      if [ $# -eq 0 ] || [ -z "$1" ]; then
        printf '%s\n' 'missing value for --prefix' >&2
        exit 2
      fi
      prefix=$1
      ;;
    --prefix=*)
      prefix=${1#--prefix=}
      if [ -z "$prefix" ]; then
        printf '%s\n' 'missing value for --prefix' >&2
        exit 2
      fi
      ;;
    --version-check)
      version_check=1
      ;;
    *)
      printf '%s\n' "unknown argument: $1" >&2
      exit 2
      ;;
  esac
  shift
done

if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' 'Node.js 22 or newer is required' >&2
  exit 1
fi
major=$(node -p "Number(process.versions.node.split('.')[0])")
if [ "$major" -lt 22 ]; then
  printf '%s\n' 'Node.js 22 or newer is required' >&2
  exit 1
fi

cd "$root"
ver=$(node --input-type=module -e 'import {VERSION} from "./packages/core/version.mjs"; process.stdout.write(VERSION)')
nodever=$(node -p "process.version")

if [ "$version_check" -eq 1 ]; then
  printf 'localsutra %s\n' "$ver"
  printf 'node %s\n' "$nodever"
  exit 0
fi

if [ -z "$prefix" ]; then
  if [ -z "${HOME:-}" ]; then
    printf '%s\n' 'HOME is not set; pass --prefix' >&2
    exit 2
  fi
  prefix="$HOME/.localsutra"
fi

set +e
resolved=$(node --input-type=module -e 'import path from "node:path"; import fs from "node:fs"; const prefix = path.resolve(process.argv[1]); const root = fs.realpathSync(process.argv[2]); if (prefix.length === 0 || prefix.length > 240) process.exit(2); const rel = path.relative(root, prefix); if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) process.exit(3); process.stdout.write(prefix);' "$prefix" "$root")
status=$?
set -e
if [ "$status" -eq 3 ]; then
  printf '%s\n' 'prefix must be outside the repository' >&2
  exit 3
fi
if [ "$status" -ne 0 ]; then
  printf '%s\n' 'prefix is not usable' >&2
  exit 2
fi

mkdir -p "$resolved/bin"
rm -rf "$resolved/packages"
cp -R "$root/packages" "$resolved/packages"

cli=$(node -e 'process.stdout.write(require("node:fs").realpathSync.native(process.argv[1]))' "$resolved/packages/cli/index.mjs")
case "$cli" in
  *\'*|*\"*)
    printf '%s\n' 'prefix is not usable' >&2
    exit 2
    ;;
esac
{
  printf '%s\n' '#!/bin/sh'
  printf '%s\n' '# SPDX-License-Identifier: Apache-2.0'
  printf '%s\n' '# Copyright (c) 2026 Vatsal Shah'
  printf '%s\n' 'set -eu'
  printf "exec node '%s' \"\$@\"\n" "$cli"
} > "$resolved/bin/localsutra"
chmod 755 "$resolved/bin/localsutra"

printf 'localsutra %s\n' "$ver"
printf 'prefix: %s\n' "$resolved"
printf 'bin: %s\n' "$resolved/bin/localsutra"
