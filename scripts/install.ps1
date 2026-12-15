# SPDX-License-Identifier: Apache-2.0
# Copyright (c) 2026 Vatsal Shah
# Offline install from this clone. Copies packages/ to a prefix and writes a localsutra shim.
# Does not download, call npm, or update an existing install.
$ErrorActionPreference = "Stop"
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
  $PSNativeCommandUseErrorActionPreference = $false
}

$root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$prefix = ""
$versionCheck = $false

$i = 0
while ($i -lt $args.Count) {
  $a = [string]$args[$i]
  if ($a -eq "--version-check") {
    $versionCheck = $true
    $i++
    continue
  }
  if ($a -eq "--prefix" -or $a.StartsWith("--prefix=")) {
    if ($a -eq "--prefix") {
      $i++
      if ($i -ge $args.Count -or [string]::IsNullOrWhiteSpace([string]$args[$i])) {
        [Console]::Error.WriteLine("missing value for --prefix")
        exit 2
      }
      $prefix = [string]$args[$i]
    } else {
      $prefix = $a.Substring(9)
      if ([string]::IsNullOrWhiteSpace($prefix)) {
        [Console]::Error.WriteLine("missing value for --prefix")
        exit 2
      }
    }
    $i++
    continue
  }
  [Console]::Error.WriteLine("unknown argument: $a")
  exit 2
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  [Console]::Error.WriteLine("Node.js 22 or newer is required")
  exit 1
}
$major = [int](& node -p "Number(process.versions.node.split('.')[0])")
if ($LASTEXITCODE -ne 0 -or $major -lt 22) {
  [Console]::Error.WriteLine("Node.js 22 or newer is required")
  exit 1
}

Push-Location $root
try {
  $ver = (& node --input-type=module -e "import {VERSION} from './packages/core/version.mjs'; process.stdout.write(VERSION)")
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  $nodever = (& node -p "process.version").Trim()
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
  Pop-Location
}

if ($versionCheck) {
  Write-Output "localsutra $ver"
  Write-Output "node $nodever"
  exit 0
}

if ([string]::IsNullOrWhiteSpace($prefix)) {
  if ([string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
    [Console]::Error.WriteLine("LOCALAPPDATA is not set; pass --prefix")
    exit 2
  }
  $prefix = Join-Path $env:LOCALAPPDATA "localsutra"
}

$js = "import path from 'node:path'; import fs from 'node:fs'; const prefix = path.resolve(process.argv[1]); const root = fs.realpathSync(process.argv[2]); if (prefix.length === 0 || prefix.length > 240) process.exit(2); const rel = path.relative(root, prefix); if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) process.exit(3); process.stdout.write(prefix);"
$resolved = (& node --input-type=module -e $js $prefix $root | Out-String).Trim()
$code = $LASTEXITCODE
if ($code -eq 3) {
  [Console]::Error.WriteLine("prefix must be outside the repository")
  exit 3
}
if ($code -ne 0 -or [string]::IsNullOrWhiteSpace($resolved)) {
  [Console]::Error.WriteLine("prefix is not usable")
  exit 2
}

$destBin = Join-Path $resolved "bin"
$destPackages = Join-Path $resolved "packages"
New-Item -ItemType Directory -Force -Path $destBin | Out-Null
if (Test-Path -LiteralPath $destPackages) {
  Remove-Item -LiteralPath $destPackages -Recurse -Force
}
Copy-Item -LiteralPath (Join-Path $root "packages") -Destination $destPackages -Recurse

$utf8 = New-Object System.Text.UTF8Encoding $false
$cli = (& node -e "process.stdout.write(require('node:fs').realpathSync.native(process.argv[1]))" (Join-Path $destPackages "cli\index.mjs")).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($cli)) {
  [Console]::Error.WriteLine("could not resolve packages/cli/index.mjs")
  exit 1
}
$cmd = @(
  '@echo off',
  'REM SPDX-License-Identifier: Apache-2.0',
  'REM Copyright (c) 2026 Vatsal Shah',
  "node `"$cli`" %*",
  'exit /b %ERRORLEVEL%',
  ''
) -join "`r`n"
if ($cli.IndexOf("'") -ge 0 -or $cli.IndexOf('"') -ge 0) {
  [Console]::Error.WriteLine("prefix is not usable")
  exit 2
}
$sh = @(
  '#!/bin/sh',
  '# SPDX-License-Identifier: Apache-2.0',
  '# Copyright (c) 2026 Vatsal Shah',
  'set -eu',
  ("exec node '" + $cli + "' " + '"' + '$@' + '"'),
  ''
) -join "`n"
[System.IO.File]::WriteAllText((Join-Path $destBin "localsutra.cmd"), $cmd, $utf8)
[System.IO.File]::WriteAllText((Join-Path $destBin "localsutra"), $sh, $utf8)

Write-Output "localsutra $ver"
Write-Output "prefix: $resolved"
Write-Output "bin: $(Join-Path $destBin 'localsutra.cmd')"
