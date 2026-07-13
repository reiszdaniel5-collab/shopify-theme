# Claude Code Dashboard

A small local web app that sits on top of [Claude Code](https://claude.com/claude-code) and makes it usable
without a terminal:

- **Today** — a daily report: sessions, prompts, tool actions, files changed, commits, an
  activity-by-hour chart, and a digest of every session that day (with Yesterday / Last 7 days views).
- **Skills & automations** — every skill and slash command on the machine as a **one-click Run
  button** (with live output streaming in), a plain-English "run something" box, and a read-only
  list of the hooks/automations that fire on their own.
- **Sessions** — a browsable log of every Claude Code session on the machine: the full
  conversation, with tool calls collapsed into expandable rows.

Everything is read directly from Claude Code's own data folder (`~/.claude`). There is no database,
no build step, and **no npm install** — the server has zero dependencies.

## Start it

**The easy way (no terminal):**

- **macOS** — double-click `Start Dashboard.command`
  *(first time: right-click → Open, because it isn't code-signed)*
- **Windows** — double-click `Start Dashboard.bat`
- **Linux** — run `./start.sh`

Your browser opens at **http://127.0.0.1:4141** (or the next free port — the window that appears
shows the exact address).

**The terminal way:**

```bash
node server.js          # or: npm start
```

## Requirements

- **Node.js 18+** — https://nodejs.org (the LTS build is fine)
- **Claude Code** installed and logged in on this machine — the Run buttons launch the `claude`
  CLI behind the scenes. The report and session log work even without it.

## How Run buttons work

Clicking **Run** starts `claude -p "/your-skill"` in the project you pick and streams what Claude
is doing into the dashboard. Runs use Claude Code's non-interactive mode:

- With **"Let Claude edit files"** checked (the default), runs use `--permission-mode acceptEdits`
  — file edits are allowed, everything else still follows your normal permission rules.
- Anything not permitted is simply refused and reported in the run log; nothing ever asks for
  confirmation mid-run.
- You can stop a run at any time with the **Stop** button.

## Good to know

- **Local only.** The server binds to `127.0.0.1` and refuses requests addressed to any other
  hostname. Nothing leaves the machine; the dashboard is only reachable from the computer it
  runs on.
- **Read-only by default.** The dashboard itself never modifies `~/.claude` — it only reads.
  The only thing that writes anything is a run you start yourself.
- **Configuration** (environment variables, all optional):
  - `PORT` — preferred port (default `4141`; if taken, it tries the next ten).
  - `CLAUDE_BIN` — full path to the `claude` binary if it isn't on `PATH`.
  - `CLAUDE_CONFIG_DIR` — Claude Code data folder if it isn't `~/.claude`.

## For teammates who never touch a terminal

Send them this folder (or check it out for them), make sure Node.js and Claude Code are installed
once, and tell them to double-click the launcher for their system. Everything after that —
reading reports, browsing sessions, running skills — happens in the browser.
