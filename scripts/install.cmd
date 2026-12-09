@echo off
REM SPDX-License-Identifier: Apache-2.0
REM Copyright (c) 2026 Vatsal Shah
cd /d "%~dp0\.."
node -e "if(Number(process.versions.node.split('.')[0])<22)process.exit(1)"
if errorlevel 1 (
  echo Node.js 22 or newer is required 1>&2
  exit /b 1
)
node packages\cli\index.mjs %*
exit /b %ERRORLEVEL%
