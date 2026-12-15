@echo off
setlocal EnableExtensions
REM SPDX-License-Identifier: Apache-2.0
REM Copyright (c) 2026 Vatsal Shah
REM Offline install from this clone. Copies packages\ to a prefix and writes a localsutra shim.
REM Does not download, call npm, or update an existing install.

set "ROOT=%~dp0.."
for %%I in ("%ROOT%") do set "ROOT=%%~fI"
set "PREFIX="
set "VERSION_CHECK=0"

:parse
if "%~1"=="" goto parsed
if "%~1"=="--version-check" (
  set "VERSION_CHECK=1"
  shift
  goto parse
)
set "ARG=%~1"
if "%ARG%"=="--prefix" (
  if "%~2"=="" (
    echo missing value for --prefix 1>&2
    exit /b 2
  )
  set "PREFIX=%~2"
  shift
  shift
  goto parse
)
if "%ARG%"=="--prefix=" (
  echo missing value for --prefix 1>&2
  exit /b 2
)
if "%ARG:~0,9%"=="--prefix=" (
  set "PREFIX=%ARG:~9%"
  shift
  goto parse
)
echo unknown argument: %~1 1>&2
exit /b 2

:parsed
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 or newer is required 1>&2
  exit /b 1
)
node -e "if(Number(process.versions.node.split('.')[0])<22)process.exit(1)"
if errorlevel 1 (
  echo Node.js 22 or newer is required 1>&2
  exit /b 1
)

set "VERFILE=%TEMP%\localsutra-ver-%RANDOM%.txt"
set "NVFILE=%TEMP%\localsutra-node-%RANDOM%.txt"
pushd "%ROOT%"
node --input-type=module -e "import {VERSION} from './packages/core/version.mjs'; process.stdout.write(VERSION + '\n')" > "%VERFILE%"
if errorlevel 1 (
  popd
  echo could not read the localsutra version 1>&2
  exit /b 1
)
node -p "process.version" > "%NVFILE%"
if errorlevel 1 (
  popd
  echo could not read the Node.js version 1>&2
  exit /b 1
)
popd
set /p VER=<"%VERFILE%"
set /p NODEVER=<"%NVFILE%"
del "%VERFILE%" "%NVFILE%"

if "%VERSION_CHECK%"=="1" (
  echo localsutra %VER%
  echo node %NODEVER%
  exit /b 0
)

if "%PREFIX%"=="" (
  if "%LOCALAPPDATA%"=="" (
    echo LOCALAPPDATA is not set; pass --prefix 1>&2
    exit /b 2
  )
  set "PREFIX=%LOCALAPPDATA%\localsutra"
)

set "PFILE=%TEMP%\localsutra-prefix-%RANDOM%.txt"
node --input-type=module -e "import path from 'node:path'; import fs from 'node:fs'; const prefix = path.resolve(process.argv[1]); const root = fs.realpathSync(process.argv[2]); if (prefix.length === 0 || prefix.length > 240) process.exit(2); const rel = path.relative(root, prefix); if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) process.exit(3); process.stdout.write(prefix + '\n');" "%PREFIX%" "%ROOT%" > "%PFILE%"
set "RC=%ERRORLEVEL%"
if "%RC%"=="3" (
  echo prefix must be outside the repository 1>&2
  del "%PFILE%" 2>nul
  exit /b 3
)
if not "%RC%"=="0" (
  echo prefix is not usable 1>&2
  del "%PFILE%" 2>nul
  exit /b 2
)
set /p PREFIX=<"%PFILE%"
del "%PFILE%"

if exist "%PREFIX%\packages" rmdir /s /q "%PREFIX%\packages"
if not exist "%PREFIX%\bin" mkdir "%PREFIX%\bin"
xcopy "%ROOT%\packages" "%PREFIX%\packages\" /E /I /Q /Y >nul
if errorlevel 1 (
  echo copy failed 1>&2
  exit /b 1
)

node --input-type=module -e "import {writeFileSync, realpathSync} from 'node:fs'; import path from 'node:path'; const p = String.fromCharCode(37); const q = String.fromCharCode(34); const sq = String.fromCharCode(39); const bin = process.argv[1]; const packages = process.argv[2]; const cli = realpathSync(path.join(packages, 'cli', 'index.mjs')); if (cli.includes(q) || cli.includes(sq)) process.exit(2); const cmd = ['@echo off','REM SPDX-License-Identifier: Apache-2.0','REM Copyright (c) 2026 Vatsal Shah','node ' + q + cli + q + ' ' + p + '*','exit /b ' + p + 'ERRORLEVEL' + p,''].join('\r\n'); const sh = ['#!/bin/sh','# SPDX-License-Identifier: Apache-2.0','# Copyright (c) 2026 Vatsal Shah','set -eu','exec node ' + sq + cli + sq + ' ' + q + '$@' + q,''].join('\n'); writeFileSync(path.join(bin, 'localsutra.cmd'), cmd); writeFileSync(path.join(bin, 'localsutra'), sh);" "%PREFIX%\bin" "%PREFIX%\packages"
if errorlevel 1 (
  echo could not write the localsutra shim 1>&2
  exit /b 1
)

echo localsutra %VER%
echo prefix: %PREFIX%
echo bin: %PREFIX%\bin\localsutra.cmd
exit /b 0
