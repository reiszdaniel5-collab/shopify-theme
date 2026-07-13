---
name: verify
description: How to build, launch, and drive the Claude Code Dashboard (claude-dashboard/) to verify changes end-to-end.
---

# Verifying the Claude Code Dashboard

Zero-dependency Node app — no build step, no install.

## Launch

```bash
cd claude-dashboard
node server.js > /tmp/dash.log 2>&1 & echo $! > /tmp/dash.pid
# serves http://127.0.0.1:4141 (falls back to next free port — check the log)
```

Stop with `kill $(cat /tmp/dash.pid)`. Do NOT `pkill -f "node server.js"` from an
agent shell — the pattern matches your own shell's command line and kills it.

## Drive

- API smoke: `curl -s :4141/api/overview | jq`, plus `/api/report`, `/api/sessions`,
  `/api/skills`, `/api/automations`, and
  `/api/session?project=<dir>&id=<uuid>` (dir/uuid from `/api/sessions`).
- UI: Playwright with the preinstalled Chromium
  (`NODE_PATH=$(npm root -g) node <script>`); wait for `.kpi-row .tile`,
  click tabs by role, `.chart-hit` rects carry the tooltip handlers.
- One-click run end-to-end: POST `/api/run`
  `{"prompt":"Reply with exactly: ok","cwd":"<repo>","allowEdits":false}` then
  stream `GET /api/run/<id>/stream` (SSE) until a `status` event.

## Gotchas

- Session data comes from `~/.claude/projects/**/*.jsonl` — in a fresh container
  only the current session exists, so counts are small but real.
- Spawned runs must create their OWN session file: after a run, `ls
  ~/.claude/projects/<dir>/` should show a new uuid.jsonl. If the run's prompt
  appears as a `type:"user"` line in the *calling* session's transcript, the
  env-stripping in `startRun` has regressed.
- Worth probing: foreign `Host:` header (403), `Origin` from another site on
  POST /api/run (403), path traversal on static files (404), bad
  project/id params (400).
