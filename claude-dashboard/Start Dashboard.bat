@echo off
rem Double-click me on Windows to start the Claude Code Dashboard.
pushd "%~dp0"
where node >/dev/null 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get it from https://nodejs.org ^(LTS is fine^), then double-click this file again.
  pause
  exit /b 1
)
node server.js --open
pause
