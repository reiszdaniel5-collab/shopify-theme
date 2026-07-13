#!/bin/bash
# Double-click me on macOS to start the Claude Code Dashboard.
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Get it from https://nodejs.org (LTS is fine), then double-click this file again."
  read -r -p "Press Enter to close…"
  exit 1
fi
exec node server.js --open
