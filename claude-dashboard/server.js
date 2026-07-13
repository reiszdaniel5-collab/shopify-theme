#!/usr/bin/env node
/*
 * Claude Code Dashboard — zero-dependency local server.
 *
 * Reads the Claude Code data directory (~/.claude) directly:
 *   - projects/<dir>/*.jsonl   → session transcripts (daily report + session log)
 *   - skills/, commands/       → one-click runnables (plus per-project ones)
 *   - settings*.json hooks     → automations
 * Runs skills by spawning the `claude` CLI in print mode and streaming
 * its output to the browser over SSE.
 *
 * No npm dependencies. Node 18+. Binds to 127.0.0.1 only.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const readline = require('readline');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const [major] = process.versions.node.split('.').map(Number);
if (major < 18) {
  console.error(`This dashboard needs Node 18 or newer (you have ${process.versions.node}).`);
  process.exit(1);
}

const CLAUDE_HOME = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const PROJECTS_DIR = path.join(CLAUDE_HOME, 'projects');
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const HOST = '127.0.0.1';
const BASE_PORT = parseInt(process.env.PORT || '4141', 10);
const PUBLIC_DIR = path.join(__dirname, 'public');
const OPEN_BROWSER = process.argv.includes('--open') || process.env.DASH_OPEN === '1';

/* ------------------------------------------------------------------ */
/* Small utilities                                                     */
/* ------------------------------------------------------------------ */

function localDayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function truncate(str, n) {
  if (typeof str !== 'string') return str;
  return str.length > n ? str.slice(0, n) + '…' : str;
}

function safeJsonParse(line) {
  try { return JSON.parse(line); } catch { return null; }
}

async function readJsonFile(file) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return null; }
}

function exists(p) {
  try { fs.accessSync(p); return true; } catch { return false; }
}

/* Extract plain text from a message content field (string or block array). */
function contentText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n\n');
}

/* A short human label for a tool call, from its input. */
function toolLabel(name, input) {
  input = input || {};
  const rel = (p) => (typeof p === 'string' ? p : '');
  switch (name) {
    case 'Bash':
      return input.description || truncate(String(input.command || '').split('\n')[0], 90);
    case 'Read': return rel(input.file_path);
    case 'Edit': case 'Write': case 'MultiEdit': return rel(input.file_path);
    case 'NotebookEdit': return rel(input.notebook_path);
    case 'Glob': case 'Grep': return String(input.pattern || '');
    case 'Task': case 'Agent': return String(input.description || '');
    case 'Skill': return '/' + String(input.skill || '') + (input.args ? ' ' + input.args : '');
    case 'WebFetch': return String(input.url || '');
    case 'WebSearch': return String(input.query || '');
    case 'TodoWrite': case 'TaskCreate': case 'TaskUpdate': return 'updated the task list';
    default: {
      if (name && name.startsWith('mcp__')) {
        const parts = name.split('__');
        return `${parts[1] || ''} · ${parts.slice(2).join('__')}`;
      }
      const s = JSON.stringify(input);
      return truncate(s === '{}' ? '' : s, 90);
    }
  }
}

/* Friendly display name for a tool. */
function toolDisplayName(name) {
  if (name && name.startsWith('mcp__')) return name.split('__')[1] || name;
  return name;
}

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/* Pull commit messages out of a bash command string (handles -m "..." and heredocs). */
function extractCommitMessage(command) {
  if (!/git\s+[^\n]*commit/.test(command)) return null;
  const heredoc = command.match(/<<\s*'?EOF'?\s*\n([\s\S]*?)\nEOF/);
  if (heredoc) {
    const first = heredoc[1].split('\n').find((l) => l.trim());
    if (first) return first.trim();
  }
  const m = command.match(/-m\s+(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/);
  if (m) {
    const msg = (m[1] || m[2] || '').split('\n')[0].trim();
    if (msg) return msg;
  }
  return null;
}

/* Render a toolUseResult / tool_result block into short display text. */
function resultText(structured, block) {
  if (typeof structured === 'string') return structured;
  if (structured && typeof structured === 'object' && !Array.isArray(structured)) {
    const parts = [];
    if (typeof structured.stdout === 'string' && structured.stdout.trim()) parts.push(structured.stdout);
    if (typeof structured.stderr === 'string' && structured.stderr.trim()) parts.push(structured.stderr);
    if (parts.length) return parts.join('\n');
    if (structured.file && typeof structured.file.content === 'string') return structured.file.content;
    if (typeof structured.content === 'string') return structured.content;
    if (Array.isArray(structured.content)) return contentText(structured.content);
  }
  if (block) {
    if (typeof block.content === 'string') return block.content;
    if (Array.isArray(block.content)) return contentText(block.content);
  }
  if (structured !== undefined && structured !== null) {
    try { return truncate(JSON.stringify(structured, null, 1), 2000); } catch { /* ignore */ }
  }
  return '';
}

/* Is this user line a real human prompt (vs tool result / injected meta)? */
function humanPromptText(entry) {
  if (entry.isMeta || entry.isCompactSummary) return null;
  const msg = entry.message || {};
  if (msg.role !== 'user') return null;
  const content = msg.content;
  if (Array.isArray(content) && content.some((b) => b && b.type === 'tool_result')) return null;
  let text = contentText(content);
  if (!text || !text.trim()) return null;
  if (text.startsWith('This session is being continued from a previous conversation')) return null;
  // Slash-command invocations arrive wrapped in <command-name> tags.
  const cmd = text.match(/<command-name>([^<]*)<\/command-name>/);
  if (cmd) {
    const args = text.match(/<command-args>([^<]*)<\/command-args>/);
    text = (cmd[1] + ' ' + (args ? args[1] : '')).trim();
  }
  if (/^<(local-command-stdout|command-message|system-reminder)/.test(text.trim())) return null;
  return text;
}

/* ------------------------------------------------------------------ */
/* Session scanning (with an mtime-keyed cache)                        */
/* ------------------------------------------------------------------ */

const metaCache = new Map(); // file path -> { mtimeMs, size, meta }

async function parseSessionFile(file, projectDir) {
  const stat = await fsp.stat(file);
  const cached = metaCache.get(file);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached.meta;

  const meta = {
    id: path.basename(file, '.jsonl'),
    project: projectDir,
    file,
    sizeBytes: stat.size,
    cwd: null,
    gitBranch: null,
    version: null,
    model: null,
    firstTs: null,
    lastTs: null,
    title: null,
    firstPrompt: null,
    prompts: 0,
    replies: 0,
    toolCalls: 0,
    errors: 0,
    subagentSteps: 0,
    toolCounts: {},
    files: new Set(),
    commits: [],
    days: {},
    sidechainOnly: true,
  };

  const dayBucket = (ts) => {
    const d = new Date(ts);
    const key = localDayKey(d);
    if (!meta.days[key]) meta.days[key] = { prompts: 0, replies: 0, toolCalls: 0, errors: 0, actions: 0, hours: {}, files: new Set() };
    return { bucket: meta.days[key], hour: d.getHours() };
  };
  const bump = (ts, field, extra) => {
    if (!ts) return;
    const { bucket, hour } = dayBucket(ts);
    bucket[field] += 1;
    bucket.actions += 1;
    bucket.hours[hour] = (bucket.hours[hour] || 0) + 1;
    if (extra && extra.file) bucket.files.add(extra.file);
  };

  const stream = fs.createReadStream(file, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const d = safeJsonParse(line);
    if (!d) continue;

    if (d.type === 'summary' && typeof d.summary === 'string' && !meta.title) meta.title = d.summary;

    if (d.timestamp) {
      if (!meta.firstTs || d.timestamp < meta.firstTs) meta.firstTs = d.timestamp;
      if (!meta.lastTs || d.timestamp > meta.lastTs) meta.lastTs = d.timestamp;
    }
    // First cwd wins: sessions start at the project root; later lines can
    // drift into subfolders as the shell moves around.
    if (d.cwd && !meta.cwd) meta.cwd = d.cwd;
    if (d.gitBranch) meta.gitBranch = d.gitBranch;
    if (d.version) meta.version = d.version;

    if (d.type !== 'user' && d.type !== 'assistant') continue;

    if (d.isSidechain) {
      meta.subagentSteps += 1;
      continue;
    }
    meta.sidechainOnly = false;

    if (d.type === 'user') {
      const text = humanPromptText(d);
      if (text) {
        meta.prompts += 1;
        if (!meta.firstPrompt) meta.firstPrompt = truncate(text.replace(/\s+/g, ' ').trim(), 160);
        bump(d.timestamp, 'prompts');
      } else if (Array.isArray((d.message || {}).content)) {
        for (const b of d.message.content) {
          if (b && b.type === 'tool_result' && b.is_error) {
            meta.errors += 1;
            const { bucket } = d.timestamp ? dayBucket(d.timestamp) : { bucket: null };
            if (bucket) bucket.errors += 1;
          }
        }
      }
      continue;
    }

    // assistant
    const msg = d.message || {};
    if (msg.model) meta.model = msg.model;
    const blocks = Array.isArray(msg.content) ? msg.content : [];
    let hasText = false;
    for (const b of blocks) {
      if (!b) continue;
      if (b.type === 'text' && b.text && b.text.trim()) hasText = true;
      if (b.type === 'tool_use') {
        meta.toolCalls += 1;
        const dn = toolDisplayName(b.name);
        meta.toolCounts[dn] = (meta.toolCounts[dn] || 0) + 1;
        const input = b.input || {};
        if (EDIT_TOOLS.has(b.name)) {
          const f = input.file_path || input.notebook_path;
          if (f) {
            meta.files.add(f);
            bump(d.timestamp, 'toolCalls', { file: f });
          } else bump(d.timestamp, 'toolCalls');
        } else {
          bump(d.timestamp, 'toolCalls');
        }
        if (b.name === 'Bash' && typeof input.command === 'string') {
          const commit = extractCommitMessage(input.command);
          if (commit) meta.commits.push({ message: truncate(commit, 140), ts: d.timestamp || null });
        }
      }
    }
    if (hasText) {
      meta.replies += 1;
      bump(d.timestamp, 'replies');
    }
  }

  // Make it JSON-serializable.
  meta.files = [...meta.files];
  for (const k of Object.keys(meta.days)) meta.days[k].files = [...meta.days[k].files];

  metaCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, meta });
  return meta;
}

async function listProjectDirs() {
  let entries = [];
  try { entries = await fsp.readdir(PROJECTS_DIR, { withFileTypes: true }); } catch { return []; }
  return entries.filter((e) => e.isDirectory()).map((e) => e.name);
}

async function allSessionMetas() {
  const dirs = await listProjectDirs();
  const metas = [];
  for (const dir of dirs) {
    let files = [];
    try { files = await fsp.readdir(path.join(PROJECTS_DIR, dir)); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.jsonl')) continue;
      const full = path.join(PROJECTS_DIR, dir, f);
      try {
        const stat = await fsp.stat(full);
        if (stat.size > 300 * 1024 * 1024) continue; // skip pathological files
        metas.push(await parseSessionFile(full, dir));
      } catch { /* unreadable file — skip */ }
    }
  }
  metas.sort((a, b) => String(b.lastTs || '').localeCompare(String(a.lastTs || '')));
  return metas;
}

/* Friendly project name from its real cwd (fall back to the encoded dir name). */
function projectName(meta) {
  if (meta.cwd) return path.basename(meta.cwd);
  return meta.project.replace(/^-+/, '').split('-').slice(-1)[0] || meta.project;
}

async function projectIndex() {
  const metas = await allSessionMetas();
  const map = new Map();
  for (const m of metas) {
    const key = m.project;
    const cur = map.get(key) || { dir: key, cwd: null, name: null, sessions: 0, lastActivity: null };
    cur.sessions += 1;
    if (m.cwd) cur.cwd = m.cwd;
    if (!cur.lastActivity || (m.lastTs && m.lastTs > cur.lastActivity)) cur.lastActivity = m.lastTs;
    map.set(key, cur);
  }
  for (const p of map.values()) p.name = p.cwd ? path.basename(p.cwd) : p.dir;
  return [...map.values()].sort((a, b) => String(b.lastActivity || '').localeCompare(String(a.lastActivity || '')));
}

/* ------------------------------------------------------------------ */
/* Daily report                                                        */
/* ------------------------------------------------------------------ */

function shiftDay(dayKey, delta) {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return localDayKey(dt);
}

function dayRange(endDay, days) {
  const keys = [];
  for (let i = days - 1; i >= 0; i--) keys.push(shiftDay(endDay, -i));
  return keys;
}

async function buildReport(endDay, days) {
  const metas = await allSessionMetas();
  const keys = dayRange(endDay, days);
  const keySet = new Set(keys);
  const prevKeys = new Set(dayRange(shiftDay(keys[0], -1), days));

  const totals = { sessions: 0, prompts: 0, replies: 0, toolCalls: 0, errors: 0, commits: 0, filesChanged: 0 };
  const prev = { sessions: 0, prompts: 0, toolCalls: 0, filesChanged: 0 };
  const files = new Set();
  const prevFiles = new Set();
  const toolTotals = {};
  const commits = [];
  const sessions = [];
  const byHour = new Array(24).fill(0);
  const byDay = Object.fromEntries(keys.map((k) => [k, 0]));

  for (const m of metas) {
    if (m.sidechainOnly) continue;
    let inRange = false, inPrev = false;
    for (const [day, b] of Object.entries(m.days)) {
      if (keySet.has(day)) {
        inRange = true;
        totals.prompts += b.prompts;
        totals.replies += b.replies;
        totals.toolCalls += b.toolCalls;
        totals.errors += b.errors;
        b.files.forEach((f) => files.add(f));
        byDay[day] += b.actions;
        for (const [h, n] of Object.entries(b.hours)) byHour[Number(h)] += n;
      } else if (prevKeys.has(day)) {
        inPrev = true;
        prev.prompts += b.prompts;
        prev.toolCalls += b.toolCalls;
        b.files.forEach((f) => prevFiles.add(f));
      }
    }
    if (inRange) {
      totals.sessions += 1;
      for (const [tool, n] of Object.entries(m.toolCounts)) toolTotals[tool] = (toolTotals[tool] || 0) + n;
      for (const c of m.commits) {
        if (c.ts && keySet.has(localDayKey(new Date(c.ts)))) {
          commits.push({ message: c.message, ts: c.ts, project: m.project, projectName: projectName(m) });
        }
      }
      sessions.push({
        id: m.id,
        project: m.project,
        projectName: projectName(m),
        title: m.title || m.firstPrompt || '(no prompt)',
        firstTs: m.firstTs,
        lastTs: m.lastTs,
        prompts: m.prompts,
        toolCalls: m.toolCalls,
        filesChanged: m.files.length,
        branch: m.gitBranch,
      });
    }
    if (inPrev) prev.sessions += 1;
  }

  totals.filesChanged = files.size;
  totals.commits = commits.length;
  prev.filesChanged = prevFiles.size;
  commits.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  sessions.sort((a, b) => String(b.lastTs || '').localeCompare(String(a.lastTs || '')));

  const topTools = Object.entries(toolTotals)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, n]) => ({ name, n }));

  return {
    endDay,
    days,
    range: keys,
    totals,
    deltas: days === 1 ? {
      sessions: totals.sessions - prev.sessions,
      prompts: totals.prompts - prev.prompts,
      toolCalls: totals.toolCalls - prev.toolCalls,
      filesChanged: totals.filesChanged - prev.filesChanged,
    } : null,
    byHour,
    byDay: keys.map((k) => ({ day: k, actions: byDay[k] })),
    topTools,
    commits,
    sessions,
    files: [...files].slice(0, 100),
  };
}

/* ------------------------------------------------------------------ */
/* Transcript view                                                     */
/* ------------------------------------------------------------------ */

const MAX_EVENTS = 4000;

async function buildTranscript(projectDir, id) {
  const file = path.join(PROJECTS_DIR, projectDir, id + '.jsonl');
  if (!exists(file)) return null;

  const events = [];
  const toolIndex = new Map(); // tool_use_id -> event
  let subagentRun = null;
  let truncated = false;
  const pushEvent = (ev) => {
    if (events.length >= MAX_EVENTS) { truncated = true; return; }
    events.push(ev);
  };
  const flushSubagent = () => {
    if (subagentRun && subagentRun.steps > 0) pushEvent(subagentRun);
    subagentRun = null;
  };

  const header = { title: null, model: null, branch: null, cwd: null, version: null };

  const stream = fs.createReadStream(file, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const d = safeJsonParse(line);
    if (!d) continue;

    if (d.type === 'summary' && typeof d.summary === 'string' && !header.title) header.title = d.summary;
    if (d.cwd && !header.cwd) header.cwd = d.cwd;
    if (d.gitBranch) header.branch = d.gitBranch;
    if (d.version) header.version = d.version;
    if (d.type === 'system' && d.subtype === 'compact_boundary') {
      flushSubagent();
      pushEvent({ t: 'divider', label: 'Conversation compacted here', ts: d.timestamp });
      continue;
    }
    if (d.type !== 'user' && d.type !== 'assistant') continue;

    if (d.isSidechain) {
      if (!subagentRun) subagentRun = { t: 'subagent', steps: 0, ts: d.timestamp };
      subagentRun.steps += 1;
      continue;
    }

    if (d.type === 'user') {
      const msg = d.message || {};
      const blocks = Array.isArray(msg.content) ? msg.content : null;
      const isCompact = d.isCompactSummary ||
        (typeof msg.content === 'string' && msg.content.startsWith('This session is being continued from a previous conversation'));
      if (isCompact) {
        flushSubagent();
        pushEvent({ t: 'divider', label: 'Continued from an earlier session', ts: d.timestamp });
        continue;
      }
      if (blocks && blocks.some((b) => b && b.type === 'tool_result')) {
        // Attach results to their tool events (do not break the subagent grouping).
        const single = blocks.filter((b) => b && b.type === 'tool_result');
        for (const b of single) {
          const ev = toolIndex.get(b.tool_use_id);
          if (!ev) continue;
          const structured = single.length === 1 ? d.toolUseResult : undefined;
          let text = resultText(structured, b);
          text = truncate(String(text || '').trim(), 4000);
          ev.result = { ok: !b.is_error, text };
        }
        continue;
      }
      const text = humanPromptText(d);
      if (text) {
        flushSubagent();
        pushEvent({ t: 'user', text: truncate(text, 20000), ts: d.timestamp });
      }
      continue;
    }

    // assistant
    flushSubagent();
    const msg = d.message || {};
    if (msg.model) header.model = msg.model;
    const blocks = Array.isArray(msg.content) ? msg.content : [];
    for (const b of blocks) {
      if (!b) continue;
      if (b.type === 'text' && b.text && b.text.trim()) {
        pushEvent({ t: 'assistant', text: truncate(b.text, 20000), ts: d.timestamp });
      } else if (b.type === 'tool_use') {
        const ev = {
          t: 'tool',
          name: toolDisplayName(b.name),
          rawName: b.name,
          label: toolLabel(b.name, b.input),
          detail: truncate(JSON.stringify(b.input || {}, null, 2), 2500),
          ts: d.timestamp,
          result: null,
        };
        toolIndex.set(b.id, ev);
        pushEvent(ev);
      }
    }
  }
  flushSubagent();

  return { id, project: projectDir, header, events, truncated };
}

/* ------------------------------------------------------------------ */
/* Skills, commands, automations                                       */
/* ------------------------------------------------------------------ */

function parseFrontmatter(raw) {
  const fm = {};
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return fm;
  let currentKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (kv) {
      currentKey = kv[1].toLowerCase();
      fm[currentKey] = kv[2].replace(/^['"]|['"]$/g, '').replace(/^[>|][+-]?$/, '').trim();
    } else if (currentKey && /^\s+\S/.test(line)) {
      fm[currentKey] = (fm[currentKey] ? fm[currentKey] + ' ' : '') + line.trim();
    }
  }
  return fm;
}

async function skillsFromDir(dir, source, projectCwd) {
  const out = [];
  let entries = [];
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const skillFile = path.join(dir, e.name, 'SKILL.md');
    if (!exists(skillFile)) continue;
    try {
      const raw = await fsp.readFile(skillFile, 'utf8');
      const fm = parseFrontmatter(raw);
      out.push({
        kind: 'skill',
        name: fm.name || e.name,
        description: truncate(fm.description || '', 280),
        // Skills are invoked by their folder name, not the frontmatter name.
        invocation: '/' + e.name,
        argumentHint: fm['argument-hint'] || '',
        source,
        projectCwd: projectCwd || null,
        path: skillFile,
      });
    } catch { /* skip unreadable */ }
  }
  return out;
}

async function commandsFromDir(dir, source, projectCwd, prefix = '', depth = 0) {
  const out = [];
  if (depth > 2) return out;
  let entries = [];
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      out.push(...await commandsFromDir(full, source, projectCwd, prefix + e.name + ':', depth + 1));
      continue;
    }
    if (!e.name.endsWith('.md')) continue;
    try {
      const raw = await fsp.readFile(full, 'utf8');
      const fm = parseFrontmatter(raw);
      const name = prefix + e.name.replace(/\.md$/, '');
      out.push({
        kind: 'command',
        name,
        description: truncate(fm.description || raw.replace(/^---[\s\S]*?---/, '').trim().split('\n')[0] || '', 280),
        invocation: '/' + name,
        argumentHint: fm['argument-hint'] || '',
        source,
        projectCwd: projectCwd || null,
        path: full,
      });
    } catch { /* skip */ }
  }
  return out;
}

/* Bounded walk for SKILL.md files inside installed plugins. */
async function pluginSkills() {
  const root = path.join(CLAUDE_HOME, 'plugins');
  const out = [];
  let visited = 0;
  async function walk(dir, depth) {
    if (depth > 5 || visited > 3000) return;
    let entries = [];
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      visited += 1;
      if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (exists(path.join(full, 'SKILL.md'))) {
        const rel = path.relative(root, full).split(path.sep);
        const pluginName = rel[0] === 'repos' || rel[0] === 'cache' ? (rel[1] || rel[0]) : rel[0];
        out.push(...await skillsFromDir(path.dirname(full), `Plugin · ${pluginName}`, null));
        return; // skillsFromDir already picked up siblings
      }
      await walk(full, depth + 1);
    }
  }
  await walk(root, 0);
  // Dedupe by path.
  const seen = new Set();
  return out.filter((s) => (seen.has(s.path) ? false : (seen.add(s.path), true)));
}

async function listSkills() {
  const projects = await projectIndex();
  const items = [];
  items.push(...await skillsFromDir(path.join(CLAUDE_HOME, 'skills'), 'Your library', null));
  items.push(...await commandsFromDir(path.join(CLAUDE_HOME, 'commands'), 'Your library', null));
  for (const p of projects) {
    if (!p.cwd || !exists(p.cwd)) continue;
    items.push(...await skillsFromDir(path.join(p.cwd, '.claude', 'skills'), `Project · ${p.name}`, p.cwd));
    items.push(...await commandsFromDir(path.join(p.cwd, '.claude', 'commands'), `Project · ${p.name}`, p.cwd));
  }
  items.push(...await pluginSkills());
  return { items, projects };
}

const HOOK_EVENT_LABELS = {
  SessionStart: 'When a session starts',
  SessionEnd: 'When a session ends',
  UserPromptSubmit: 'When a prompt is sent',
  PreToolUse: 'Before Claude uses a tool',
  PostToolUse: 'After Claude uses a tool',
  Notification: 'When Claude sends a notification',
  Stop: 'When Claude finishes replying',
  SubagentStop: 'When a helper agent finishes',
  PreCompact: 'Before the conversation is compacted',
};

async function listAutomations() {
  const hooks = [];
  const sources = [
    { file: path.join(CLAUDE_HOME, 'settings.json'), scope: 'All projects' },
    { file: path.join(CLAUDE_HOME, 'settings.local.json'), scope: 'All projects (local)' },
  ];
  const projects = await projectIndex();
  for (const p of projects) {
    if (!p.cwd) continue;
    sources.push({ file: path.join(p.cwd, '.claude', 'settings.json'), scope: `Project · ${p.name}` });
    sources.push({ file: path.join(p.cwd, '.claude', 'settings.local.json'), scope: `Project · ${p.name} (local)` });
  }
  for (const s of sources) {
    const json = await readJsonFile(s.file);
    if (!json || !json.hooks) continue;
    for (const [event, defs] of Object.entries(json.hooks)) {
      if (!Array.isArray(defs)) continue;
      for (const def of defs) {
        for (const h of def.hooks || []) {
          hooks.push({
            event,
            eventLabel: HOOK_EVENT_LABELS[event] || event,
            matcher: def.matcher || '',
            command: truncate(String(h.command || h.type || ''), 200),
            scope: s.scope,
          });
        }
      }
    }
  }

  // Best-effort: scheduled jobs, wherever a recognizable file exists.
  const scheduled = [];
  for (const name of ['crons.json', 'schedules.json', 'routines.json', 'triggers.json']) {
    const json = await readJsonFile(path.join(CLAUDE_HOME, name));
    if (!json) continue;
    const arr = Array.isArray(json) ? json : Array.isArray(json.jobs) ? json.jobs : Object.values(json);
    for (const j of arr) {
      if (!j || typeof j !== 'object') continue;
      scheduled.push({
        name: j.name || j.title || j.id || 'Scheduled job',
        schedule: j.cron || j.cron_expression || j.schedule || j.interval || '',
        prompt: truncate(String(j.prompt || j.command || ''), 200),
        source: name,
      });
    }
  }
  return { hooks, scheduled };
}

/* ------------------------------------------------------------------ */
/* Run engine — spawn `claude -p` and stream results                   */
/* ------------------------------------------------------------------ */

const runs = new Map(); // id -> run
const RUN_EVENT_CAP = 2000;

function pushRunEvent(run, ev) {
  ev.i = run.nextIndex++;
  if (run.events.length < RUN_EVENT_CAP) run.events.push(ev);
  const payload = `id: ${ev.i}\ndata: ${JSON.stringify(ev)}\n\n`;
  for (const res of run.subscribers) {
    try { res.write(payload); } catch { /* dropped */ }
  }
}

function endRun(run, status) {
  run.status = status;
  run.endedAt = new Date().toISOString();
  pushRunEvent(run, { kind: 'status', status });
  for (const res of run.subscribers) {
    try { res.end(); } catch { /* ignore */ }
  }
  run.subscribers.clear();
}

function startRun({ prompt, cwd, allowEdits, title }) {
  const id = crypto.randomUUID();
  const run = {
    id,
    title: title || truncate(prompt, 80),
    prompt,
    cwd,
    allowEdits: !!allowEdits,
    status: 'running',
    startedAt: new Date().toISOString(),
    endedAt: null,
    costUsd: null,
    durationMs: null,
    events: [],
    nextIndex: 0,
    subscribers: new Set(),
    proc: null,
  };
  runs.set(id, run);

  const args = ['-p', prompt, '--output-format', 'stream-json', '--verbose'];
  if (allowEdits) args.push('--permission-mode', 'acceptEdits');

  // If the dashboard itself was started from inside a Claude Code session,
  // spawned runs would inherit that session's identity and append to its
  // transcript. Strip the session-binding vars so every run is its own session.
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (k === 'CLAUDECODE' || k === 'CLAUDE_CODE_SESSION_ID' || k === 'CLAUDE_CODE_CHILD_SESSION' ||
        k === 'CLAUDE_CODE_TEE_SDK_STDOUT' || k.startsWith('CLAUDE_CODE_POST_FOR_SESSION') ||
        k.startsWith('CLAUDE_CODE_REMOTE')) {
      delete env[k];
    }
  }

  let proc;
  try {
    proc = spawn(CLAUDE_BIN, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    pushRunEvent(run, { kind: 'error', text: `Could not start Claude Code: ${err.message}` });
    endRun(run, 'error');
    return run;
  }
  run.proc = proc;
  pushRunEvent(run, { kind: 'info', text: `Running in ${cwd}` });

  let stderrTail = '';
  proc.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-4000);
  });

  let sawResult = false;
  const rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const d = safeJsonParse(line);
    if (!d) return;
    if (d.type === 'system' && d.subtype === 'init') {
      pushRunEvent(run, { kind: 'info', text: `Claude started (model: ${d.model || 'default'})` });
    } else if (d.type === 'assistant') {
      const blocks = Array.isArray((d.message || {}).content) ? d.message.content : [];
      for (const b of blocks) {
        if (b.type === 'text' && b.text && b.text.trim()) {
          pushRunEvent(run, { kind: 'assistant', text: b.text });
        } else if (b.type === 'tool_use') {
          pushRunEvent(run, { kind: 'tool', name: toolDisplayName(b.name), label: toolLabel(b.name, b.input) });
        }
      }
    } else if (d.type === 'user') {
      const blocks = Array.isArray((d.message || {}).content) ? d.message.content : [];
      for (const b of blocks) {
        if (b.type === 'tool_result' && b.is_error) {
          pushRunEvent(run, { kind: 'tool-error', text: truncate(String(resultText(undefined, b) || 'Tool call failed'), 400) });
        }
      }
    } else if (d.type === 'result') {
      sawResult = true;
      run.costUsd = d.total_cost_usd != null ? d.total_cost_usd : null;
      run.durationMs = d.duration_ms != null ? d.duration_ms : null;
      pushRunEvent(run, {
        kind: 'result',
        ok: d.subtype === 'success',
        text: typeof d.result === 'string' ? d.result : (d.errorMessage || d.error || ''),
        costUsd: run.costUsd,
        durationMs: run.durationMs,
        turns: d.num_turns != null ? d.num_turns : null,
      });
    }
  });

  proc.on('error', (err) => {
    const hint = err.code === 'ENOENT'
      ? `The \`${CLAUDE_BIN}\` command was not found. Install Claude Code, or set CLAUDE_BIN to its full path and restart the dashboard.`
      : err.message;
    pushRunEvent(run, { kind: 'error', text: hint });
    endRun(run, 'error');
  });

  proc.on('close', (code) => {
    if (run.status !== 'running') return;
    if (code === 0 && sawResult) {
      endRun(run, 'done');
    } else if (run.stopRequested) {
      endRun(run, 'stopped');
    } else {
      if (!sawResult) {
        pushRunEvent(run, {
          kind: 'error',
          text: stderrTail.trim() || `Claude Code exited with code ${code}.`,
        });
      }
      endRun(run, code === 0 ? 'done' : 'error');
    }
  });

  return run;
}

function runSummary(run) {
  return {
    id: run.id,
    title: run.title,
    prompt: run.prompt,
    cwd: run.cwd,
    status: run.status,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    costUsd: run.costUsd,
    durationMs: run.durationMs,
  };
}

/* ------------------------------------------------------------------ */
/* HTTP server                                                         */
/* ------------------------------------------------------------------ */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, cap = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > cap) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

let cachedVersion = null;
function claudeVersion() {
  return new Promise((resolve) => {
    if (cachedVersion) return resolve(cachedVersion);
    execFile(CLAUDE_BIN, ['--version'], { timeout: 10000 }, (err, stdout) => {
      cachedVersion = err ? null : String(stdout).trim();
      resolve(cachedVersion);
    });
  });
}

function isLocalHostHeader(req) {
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin fetches / curl send no Origin
  try {
    const u = new URL(origin);
    return (u.hostname === '127.0.0.1' || u.hostname === 'localhost') ;
  } catch { return false; }
}

async function handleApi(req, res, u) {
  const p = u.pathname;

  if (req.method === 'GET' && p === '/api/overview') {
    const [projects, version] = await Promise.all([projectIndex(), claudeVersion()]);
    return sendJson(res, 200, {
      claudeHome: CLAUDE_HOME,
      claudeVersion: version,
      claudeBin: CLAUDE_BIN,
      projects,
      today: localDayKey(new Date()),
    });
  }

  if (req.method === 'GET' && p === '/api/report') {
    const endDay = /^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get('date') || '')
      ? u.searchParams.get('date')
      : localDayKey(new Date());
    let days = parseInt(u.searchParams.get('days') || '1', 10);
    if (!Number.isFinite(days) || days < 1) days = 1;
    if (days > 31) days = 31;
    return sendJson(res, 200, await buildReport(endDay, days));
  }

  if (req.method === 'GET' && p === '/api/sessions') {
    const metas = await allSessionMetas();
    const includeAgents = u.searchParams.get('agents') === '1';
    const rows = metas
      .filter((m) => includeAgents || !m.sidechainOnly)
      .filter((m) => m.prompts + m.replies + m.toolCalls + m.subagentSteps > 0)
      .map((m) => ({
        id: m.id,
        project: m.project,
        projectName: projectName(m),
        cwd: m.cwd,
        title: m.title || m.firstPrompt || '(no prompt)',
        firstTs: m.firstTs,
        lastTs: m.lastTs,
        prompts: m.prompts,
        replies: m.replies,
        toolCalls: m.toolCalls,
        filesChanged: m.files.length,
        commits: m.commits.length,
        branch: m.gitBranch,
        model: m.model,
        sidechainOnly: m.sidechainOnly,
        sizeBytes: m.sizeBytes,
      }));
    return sendJson(res, 200, { sessions: rows });
  }

  if (req.method === 'GET' && p === '/api/session') {
    const project = u.searchParams.get('project') || '';
    const id = u.searchParams.get('id') || '';
    if (!/^[\w.-]+$/.test(project) || !/^[\w.-]+$/.test(id)) return sendJson(res, 400, { error: 'Bad session reference' });
    const t = await buildTranscript(project, id);
    if (!t) return sendJson(res, 404, { error: 'Session not found' });
    return sendJson(res, 200, t);
  }

  if (req.method === 'GET' && p === '/api/skills') {
    return sendJson(res, 200, await listSkills());
  }

  if (req.method === 'GET' && p === '/api/automations') {
    return sendJson(res, 200, await listAutomations());
  }

  if (req.method === 'GET' && p === '/api/runs') {
    const list = [...runs.values()].map(runSummary)
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
    return sendJson(res, 200, { runs: list });
  }

  const runMatch = p.match(/^\/api\/run\/([\w-]+)(\/stream|\/stop)?$/);
  if (runMatch) {
    const run = runs.get(runMatch[1]);
    if (!run) return sendJson(res, 404, { error: 'Run not found' });

    if (req.method === 'GET' && !runMatch[2]) {
      return sendJson(res, 200, { ...runSummary(run), events: run.events });
    }
    if (req.method === 'GET' && runMatch[2] === '/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      const after = parseInt(u.searchParams.get('after') || '-1', 10);
      for (const ev of run.events) {
        if (ev.i > after) res.write(`id: ${ev.i}\ndata: ${JSON.stringify(ev)}\n\n`);
      }
      if (run.status !== 'running') { res.end(); return; }
      run.subscribers.add(res);
      const heartbeat = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { /* ignore */ }
      }, 15000);
      req.on('close', () => { clearInterval(heartbeat); run.subscribers.delete(res); });
      return;
    }
    if (req.method === 'POST' && runMatch[2] === '/stop') {
      if (run.proc && run.status === 'running') {
        run.stopRequested = true;
        try { run.proc.kill('SIGTERM'); } catch { /* ignore */ }
        setTimeout(() => {
          if (run.status === 'running' && run.proc) {
            try { run.proc.kill('SIGKILL'); } catch { /* ignore */ }
          }
        }, 3000);
      }
      return sendJson(res, 200, { ok: true });
    }
  }

  if (req.method === 'POST' && p === '/api/run') {
    if (!isSameOrigin(req)) return sendJson(res, 403, { error: 'Forbidden' });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return sendJson(res, 400, { error: 'Invalid JSON body' }); }
    const prompt = String(body.prompt || '').trim();
    if (!prompt) return sendJson(res, 400, { error: 'Nothing to run — the prompt is empty.' });
    if (prompt.length > 20000) return sendJson(res, 400, { error: 'Prompt is too long.' });
    let cwd = String(body.cwd || '').trim() || os.homedir();
    try {
      const st = fs.statSync(cwd);
      if (!st.isDirectory()) throw new Error('not a directory');
    } catch {
      return sendJson(res, 400, { error: `Folder not found: ${cwd}` });
    }
    if (runningCount() >= 3) return sendJson(res, 429, { error: 'Three runs are already in progress — wait for one to finish.' });
    const run = startRun({ prompt, cwd, allowEdits: body.allowEdits !== false, title: body.title });
    return sendJson(res, 200, runSummary(run));
  }

  return sendJson(res, 404, { error: 'Not found' });
}

function runningCount() {
  let n = 0;
  for (const r of runs.values()) if (r.status === 'running') n += 1;
  return n;
}

function serveStatic(req, res, u) {
  let rel = decodeURIComponent(u.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== PUBLIC_DIR) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  // Local-only hygiene: refuse requests addressed to anything but localhost
  // (blocks DNS-rebinding tricks), even though we only bind 127.0.0.1.
  if (!isLocalHostHeader(req)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('This dashboard only answers on localhost.');
    return;
  }
  const u = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  try {
    if (u.pathname.startsWith('/api/')) return await handleApi(req, res, u);
    return serveStatic(req, res, u);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Something went wrong on the server: ' + err.message });
  }
});

function openBrowser(urlStr) {
  const cmd = process.platform === 'darwin' ? 'open'
    : process.platform === 'win32' ? 'cmd'
    : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', urlStr] : [urlStr];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).unref(); } catch { /* fine */ }
}

function listen(port, attempt) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempt < 10) {
      listen(port + 1, attempt + 1);
    } else {
      console.error('Could not start the dashboard:', err.message);
      process.exit(1);
    }
  });
  server.listen(port, HOST, () => {
    const urlStr = `http://127.0.0.1:${port}`;
    console.log('');
    console.log('  Claude Code Dashboard is running.');
    console.log(`  Open ${urlStr} in your browser.`);
    console.log(`  Reading data from ${CLAUDE_HOME}`);
    console.log('  Press Ctrl+C to stop.');
    console.log('');
    if (OPEN_BROWSER) openBrowser(urlStr);
  });
}

if (!exists(CLAUDE_HOME)) {
  console.warn(`Note: ${CLAUDE_HOME} does not exist yet — the dashboard will be empty until Claude Code has been used on this machine.`);
}
listen(BASE_PORT, 0);
