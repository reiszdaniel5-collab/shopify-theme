#!/bin/sh
# Start the Claude Code Dashboard (Linux / anything with a shell).
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Get it from https://nodejs.org (LTS is fine), then run this again."
  exit 1
fi
exec node server.js --open
