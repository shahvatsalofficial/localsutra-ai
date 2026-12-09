# SPDX-License-Identifier: Apache-2.0
# Copyright (c) 2026 Vatsal Shah
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
$major = [int](& node -p "Number(process.versions.node.split('.')[0])")
if ($major -lt 22) { Write-Error "Node.js 22 or newer is required"; exit 1 }
& node packages/cli/index.mjs @args
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
