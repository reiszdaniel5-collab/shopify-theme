/* Claude Code Dashboard — frontend. No frameworks, no build step. */
'use strict';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const $ = (sel, root) => (root || document).querySelector(sel);

async function api(path, opts) {
  const r = await fetch(path, opts);
  let j = {};
  try { j = await r.json(); } catch { /* non-JSON error */ }
  if (!r.ok) throw new Error(j.error || `${r.status} ${r.statusText}`);
  return j;
}

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    n.append(kid.nodeType ? kid : document.createTextNode(kid));
  }
  return n;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* Tiny, safe markdown: escape everything FIRST, then add a few tags back. */
function mdLite(text) {
  let s = esc(text);
  s = s.replace(/```[^\n`]*\n([\s\S]*?)```/g, (m, code) => `<pre><code>${code.replace(/\n$/, '')}</code></pre>`);
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/^#{1,4}\s+(.+)$/gm, '<h3>$1</h3>');
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  s = s.replace(/\n?(<pre>)/g, '$1').replace(/(<\/pre>)\n?/g, '$1')
       .replace(/\n?(<h3>)/g, '$1').replace(/(<\/h3>)\n?/g, '$1');
  const div = el('div', { class: 'md' });
  div.style.whiteSpace = 'pre-wrap';
  div.innerHTML = s;
  return div;
}

const nf = new Intl.NumberFormat();
const fmtInt = (n) => nf.format(n || 0);

function fmtDuration(ms) {
  if (ms == null || !isFinite(ms) || ms < 0) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function fmtTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function fmtDay(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

function timeAgo(ts) {
  if (!ts) return '';
  const diff = Date.now() - new Date(ts).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return fmtDay(ts);
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function shiftDayKey(key, delta) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}
function dayKeyLabel(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

const TOOL_ICONS = {
  Bash: '⌨️', Read: '📄', Edit: '✏️', Write: '✏️', MultiEdit: '✏️', NotebookEdit: '✏️',
  Grep: '🔍', Glob: '🔍', Task: '🤝', Agent: '🤝', Skill: '⚡', WebFetch: '🌐', WebSearch: '🌐',
};
const toolIcon = (name) => TOOL_ICONS[name] || '🔧';

/* ------------------------------------------------------------------ */
/* Tooltip                                                             */
/* ------------------------------------------------------------------ */

const tooltip = $('#tooltip');
function showTip(x, y, valueText, labelText) {
  tooltip.replaceChildren(
    el('div', { class: 'tt-value', text: valueText }),
    el('div', { class: 'tt-label', text: labelText })
  );
  tooltip.hidden = false;
  const pad = 12;
  const r = tooltip.getBoundingClientRect();
  let left = x + pad, top = y + pad;
  if (left + r.width > innerWidth - 8) left = x - r.width - pad;
  if (top + r.height > innerHeight - 8) top = y - r.height - pad;
  tooltip.style.left = `${Math.max(8, left)}px`;
  tooltip.style.top = `${Math.max(8, top)}px`;
}
function hideTip() { tooltip.hidden = true; }

/* ------------------------------------------------------------------ */
/* Column chart (single series — no legend; hover + table twin)        */
/* ------------------------------------------------------------------ */

/* Four equal bands with a clean integer step (1/2/5 × 10ⁿ). */
function niceTicks(rawMax) {
  const target = Math.max(1, rawMax);
  for (let pow = 1; ; pow *= 10) {
    for (const m of [1, 2, 5]) {
      const step = m * pow;
      if (step * 4 >= target) return { max: step * 4, step };
    }
  }
}

function columnChart(data, { unit = 'actions', ariaLabel = 'Activity chart' } = {}) {
  const NS = 'http://www.w3.org/2000/svg';
  const W = 960, H = 230, L = 44, R = 8, T = 12, B = 26;
  const plotW = W - L - R, plotH = H - T - B;
  const { max, step } = niceTicks(Math.max(1, ...data.map((d) => d.value)));
  const ticks = [0, step, step * 2, step * 3, step * 4];

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', ariaLabel);

  const S = (name, attrs) => {
    const n = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };

  for (const t of ticks) {
    const y = T + plotH - (t / max) * plotH;
    svg.append(S('line', {
      x1: L, x2: W - R, y1: y, y2: y,
      stroke: t === 0 ? 'var(--baseline)' : 'var(--grid)', 'stroke-width': 1,
    }));
    const lbl = S('text', { x: L - 7, y: y + 3.5, 'text-anchor': 'end', class: 'tick-label' });
    lbl.textContent = fmtInt(t);
    svg.append(lbl);
  }

  const band = plotW / data.length;
  const barW = Math.min(24, Math.max(3, band * 0.62));
  const labelEvery = Math.ceil(data.length / 13);

  data.forEach((d, i) => {
    const cx = L + band * i + band / 2;
    const h = (d.value / max) * plotH;
    const y = T + plotH - h;

    // Hit target first (CSS sibling selector lights up the column after it).
    const hit = S('rect', {
      x: L + band * i, y: T, width: band, height: plotH,
      class: 'chart-hit', tabindex: '0',
      'aria-label': `${d.tip}: ${fmtInt(d.value)} ${unit}`,
    });
    const show = (x, yy) => showTip(x, yy, `${fmtInt(d.value)} ${unit}`, d.tip);
    hit.addEventListener('pointermove', (e) => show(e.clientX, e.clientY));
    hit.addEventListener('pointerleave', hideTip);
    hit.addEventListener('focus', () => {
      const r = hit.getBoundingClientRect();
      show(r.left + r.width / 2, r.top + 30);
    });
    hit.addEventListener('blur', hideTip);
    svg.append(hit);

    if (d.value > 0) {
      const r = Math.min(4, barW / 2, h);
      const x0 = cx - barW / 2;
      // Rounded at the data end (top), square at the baseline.
      const path = `M ${x0} ${y + h} V ${y + r} Q ${x0} ${y} ${x0 + r} ${y} H ${x0 + barW - r} Q ${x0 + barW} ${y} ${x0 + barW} ${y + r} V ${y + h} Z`;
      svg.append(S('path', { d: path, fill: 'var(--accent)', class: 'chart-col' }));
    } else {
      svg.append(S('rect', { x: cx, y: T, width: 0, height: 0, class: 'chart-col' }));
    }

    if (i % labelEvery === 0) {
      const xl = S('text', { x: cx, y: H - 8, 'text-anchor': 'middle', class: 'axis-label' });
      xl.textContent = d.label;
      svg.append(xl);
    }
  });

  const wrap = el('div', { class: 'chart-wrap' });
  wrap.append(svg);
  return wrap;
}

function chartTable(data, unitHeader) {
  const table = el('table', { class: 'data-table' },
    el('thead', {}, el('tr', {}, el('th', { text: 'When' }), el('th', { text: unitHeader }))),
    el('tbody', {}, data.map((d) => el('tr', {},
      el('td', { text: d.tip }),
      el('td', { text: fmtInt(d.value) })
    )))
  );
  return table;
}

/* ------------------------------------------------------------------ */
/* App state & routing                                                 */
/* ------------------------------------------------------------------ */

const state = {
  overview: null,
  today: { endDay: todayKey(), days: 1 },
  sessions: { q: '', project: '', agents: false },
};

const views = {
  today: $('#view-today'),
  skills: $('#view-skills'),
  sessions: $('#view-sessions'),
};

function setActiveTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === name));
  for (const [k, v] of Object.entries(views)) v.hidden = k !== name;
}

function route() {
  const hash = location.hash.replace(/^#/, '') || 'today';
  const sessionMatch = hash.match(/^session=([\w.-]+)\/([\w.-]+)$/);
  if (sessionMatch) {
    setActiveTab('sessions');
    renderSessionDetail(sessionMatch[1], sessionMatch[2]);
    return;
  }
  const name = ['today', 'skills', 'sessions'].includes(hash) ? hash : 'today';
  setActiveTab(name);
  if (name === 'today') renderToday();
  if (name === 'skills') renderSkills();
  if (name === 'sessions') renderSessionList();
}

document.querySelectorAll('.tab').forEach((t) => {
  t.addEventListener('click', () => { location.hash = t.dataset.view; });
});
addEventListener('hashchange', route);

/* Theme toggle */
const savedTheme = localStorage.getItem('dash-theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
$('#theme-toggle').addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme ||
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('dash-theme', next);
});

/* ------------------------------------------------------------------ */
/* Today view                                                          */
/* ------------------------------------------------------------------ */

function tile(label, value, delta) {
  const t = el('div', { class: 'tile' },
    el('div', { class: 'label', text: label }),
    el('div', { class: 'value', text: fmtInt(value) }));
  if (delta !== null && delta !== undefined) {
    const sign = delta > 0 ? '▲' : delta < 0 ? '▼' : '·';
    t.append(el('div', { class: 'delta', text: `${sign} ${fmtInt(Math.abs(delta))} vs day before` }));
  }
  return t;
}

async function renderToday() {
  const v = views.today;
  v.replaceChildren(el('div', { class: 'loading', text: 'Loading your report…' }));
  let rep;
  try {
    rep = await api(`/api/report?date=${state.today.endDay}&days=${state.today.days}`);
  } catch (err) {
    v.replaceChildren(el('div', { class: 'card empty', text: `Could not load the report: ${err.message}` }));
    return;
  }

  const isToday = state.today.endDay === todayKey();
  const presets = [
    { label: 'Today', endDay: todayKey(), days: 1 },
    { label: 'Yesterday', endDay: shiftDayKey(todayKey(), -1), days: 1 },
    { label: 'Last 7 days', endDay: todayKey(), days: 7 },
  ];
  const seg = el('div', { class: 'seg' }, presets.map((p) =>
    el('button', {
      class: p.endDay === state.today.endDay && p.days === state.today.days ? 'active' : '',
      text: p.label,
      onclick: () => { state.today = { endDay: p.endDay, days: p.days }; renderToday(); },
    })));
  const dateInput = el('input', {
    type: 'date', value: state.today.endDay, max: todayKey(),
    onchange: (e) => {
      if (!e.target.value) return;
      state.today = { endDay: e.target.value, days: 1 };
      renderToday();
    },
  });
  const filterRow = el('div', { class: 'filter-row' },
    seg, dateInput,
    el('div', { class: 'spacer' }),
    el('button', { class: 'btn', text: '↻ Refresh', onclick: renderToday }));

  const d = rep.deltas || {};
  const kpis = el('div', { class: 'kpi-row' },
    tile('Sessions', rep.totals.sessions, rep.deltas ? d.sessions : null),
    tile('Prompts sent', rep.totals.prompts, rep.deltas ? d.prompts : null),
    tile('Tool actions', rep.totals.toolCalls, rep.deltas ? d.toolCalls : null),
    tile('Files changed', rep.totals.filesChanged, rep.deltas ? d.filesChanged : null));

  // Activity chart (hourly for one day, daily for a range) + table twin.
  const chartData = rep.days === 1
    ? rep.byHour.map((n, h) => ({
        label: String(h).padStart(2, '0'),
        value: n,
        tip: `${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59`,
      }))
    : rep.byDay.map((r) => ({ label: dayKeyLabel(r.day), value: r.actions, tip: dayKeyLabel(r.day) }));

  const rangeLabel = rep.days === 1
    ? (isToday ? 'today' : `on ${dayKeyLabel(rep.endDay)}`)
    : `over the last ${rep.days} days`;

  const chartBody = el('div');
  let showingTable = false;
  const drawChartOrTable = () => {
    chartBody.replaceChildren(showingTable
      ? chartTable(chartData, 'Actions')
      : columnChart(chartData, { unit: 'actions', ariaLabel: `Activity ${rangeLabel}` }));
  };
  const tableToggle = el('button', {
    class: 'btn', text: 'View as table',
    onclick: () => {
      showingTable = !showingTable;
      tableToggle.textContent = showingTable ? 'View as chart' : 'View as table';
      drawChartOrTable();
    },
  });
  drawChartOrTable();
  const activityCard = el('div', { class: 'card' },
    el('div', { class: 'card-head' },
      el('div', {},
        el('h3', { class: 'card-title', text: 'Activity' }),
        el('p', { class: 'card-sub', text: `Prompts, replies and tool actions ${rangeLabel}` })),
      tableToggle),
    chartBody);

  // Commits + top tools.
  const commitsCard = el('div', { class: 'card' },
    el('h3', { class: 'card-title', text: 'Commits' }),
    el('p', { class: 'card-sub', text: 'Git commits Claude made in your sessions' }),
    rep.commits.length
      ? el('div', { class: 'rowlist' }, rep.commits.slice().reverse().map((c) =>
          el('div', { class: 'rowitem', style: 'cursor:default' },
            el('div', { class: 'grow' },
              el('div', { class: 'title', text: c.message }),
              el('div', { class: 'sub', text: c.projectName })),
            el('div', { class: 'meta', text: `${fmtDay(c.ts)} ${fmtTime(c.ts)}` }))))
      : el('div', { class: 'empty', text: `No commits ${rangeLabel}.` }));

  const maxTool = Math.max(1, ...rep.topTools.map((t) => t.n));
  const toolsCard = el('div', { class: 'card' },
    el('h3', { class: 'card-title', text: 'Most-used tools' }),
    el('p', { class: 'card-sub', text: 'What Claude reached for' }),
    rep.topTools.length
      ? el('div', {}, rep.topTools.map((t) =>
          el('div', { class: 'hbar-row' },
            el('div', { class: 'hbar-name', text: t.name }),
            el('div', { class: 'hbar-track' },
              el('div', { class: 'hbar-fill', style: `width:${Math.max(2, (t.n / maxTool) * 100)}%` })),
            el('div', { class: 'hbar-val', text: fmtInt(t.n) }))))
      : el('div', { class: 'empty', text: `No tool activity ${rangeLabel}.` }));

  const sessionsCard = el('div', { class: 'card' },
    el('h3', { class: 'card-title', text: rep.days === 1 ? 'Sessions this day' : 'Sessions in this range' }),
    el('p', { class: 'card-sub', text: 'Click one to read the full conversation' }),
    rep.sessions.length
      ? el('div', { class: 'rowlist' }, rep.sessions.map((s) => sessionRow(s)))
      : el('div', { class: 'empty', text: `No sessions ${rangeLabel}. Time for a coffee — or a prompt.` }));

  v.replaceChildren(filterRow, kpis, activityCard,
    el('div', { class: 'grid-2' }, commitsCard, toolsCard),
    sessionsCard);
}

function sessionRow(s) {
  const meta = [];
  if (s.prompts != null) meta.push(`${fmtInt(s.prompts)} prompts`);
  if (s.toolCalls != null) meta.push(`${fmtInt(s.toolCalls)} actions`);
  if (s.filesChanged) meta.push(`${fmtInt(s.filesChanged)} files`);
  const dur = s.firstTs && s.lastTs ? fmtDuration(new Date(s.lastTs) - new Date(s.firstTs)) : '';
  return el('button', {
    class: 'rowitem',
    onclick: () => { location.hash = `session=${s.project}/${s.id}`; },
  },
    el('div', { class: 'grow' },
      el('div', { class: 'title', text: s.title }),
      el('div', { class: 'sub' },
        el('span', { class: 'chip', text: s.projectName }), ' ',
        s.branch ? el('span', { class: 'chip', text: s.branch }) : '',
        ` ${meta.join(' · ')}`)),
    el('div', { class: 'meta' }, `${timeAgo(s.lastTs)}${dur ? ` · ${dur}` : ''}`));
}

/* ------------------------------------------------------------------ */
/* Sessions view                                                       */
/* ------------------------------------------------------------------ */

async function renderSessionList() {
  const v = views.sessions;
  v.replaceChildren(el('div', { class: 'loading', text: 'Loading sessions…' }));
  let data;
  try {
    data = await api(`/api/sessions${state.sessions.agents ? '?agents=1' : ''}`);
  } catch (err) {
    v.replaceChildren(el('div', { class: 'card empty', text: `Could not load sessions: ${err.message}` }));
    return;
  }
  const all = data.sessions;
  const projects = [...new Map(all.map((s) => [s.project, s.projectName])).entries()];

  const search = el('input', {
    type: 'search', placeholder: 'Search sessions…', value: state.sessions.q,
    oninput: (e) => { state.sessions.q = e.target.value; drawList(); },
  });
  const projSelect = el('select', {
    onchange: (e) => { state.sessions.project = e.target.value; drawList(); },
  },
    el('option', { value: '', text: 'All projects' }),
    projects.map(([dir, name]) => {
      const o = el('option', { value: dir, text: name });
      if (dir === state.sessions.project) o.selected = true;
      return o;
    }));
  const filterRow = el('div', { class: 'filter-row' }, search, projSelect,
    el('div', { class: 'spacer' }),
    el('button', { class: 'btn', text: '↻ Refresh', onclick: renderSessionList }));

  const listCard = el('div', { class: 'card' });
  const drawList = () => {
    const q = state.sessions.q.trim().toLowerCase();
    const rows = all
      .filter((s) => !state.sessions.project || s.project === state.sessions.project)
      .filter((s) => !q || `${s.title} ${s.projectName} ${s.branch || ''}`.toLowerCase().includes(q));
    listCard.replaceChildren(
      el('p', { class: 'card-sub', text: `${fmtInt(rows.length)} session${rows.length === 1 ? '' : 's'} — newest first` }),
      rows.length
        ? el('div', { class: 'rowlist' }, rows.map((s) => sessionRow(s)))
        : el('div', { class: 'empty', text: 'Nothing matches. Try clearing the search.' }));
  };
  drawList();
  v.replaceChildren(filterRow, listCard);
}

async function renderSessionDetail(project, id) {
  const v = views.sessions;
  v.replaceChildren(el('div', { class: 'loading', text: 'Loading conversation…' }));
  let t;
  try {
    t = await api(`/api/session?project=${encodeURIComponent(project)}&id=${encodeURIComponent(id)}`);
  } catch (err) {
    v.replaceChildren(
      el('button', { class: 'btn back-btn', text: '← All sessions', onclick: () => { location.hash = 'sessions'; } }),
      el('div', { class: 'card empty', text: `Could not open this session: ${err.message}` }));
    return;
  }

  const firstUser = t.events.find((e) => e.t === 'user');
  const title = t.header.title || (firstUser ? firstUser.text.slice(0, 90) : 'Session');
  const first = t.events[0], last = t.events[t.events.length - 1];
  const chips = el('div', { class: 'chips' });
  const projectLabel = t.header.cwd ? t.header.cwd.split('/').pop() : project;
  chips.append(el('span', { class: 'chip accent', text: projectLabel }));
  if (t.header.branch) chips.append(el('span', { class: 'chip', text: t.header.branch }));
  if (t.header.model) chips.append(el('span', { class: 'chip', text: t.header.model }));
  if (first && first.ts) chips.append(el('span', { class: 'chip', text: `${fmtDay(first.ts)} ${fmtTime(first.ts)}` }));
  if (first && last && first.ts && last.ts) {
    chips.append(el('span', { class: 'chip', text: fmtDuration(new Date(last.ts) - new Date(first.ts)) }));
  }

  const head = el('div', { class: 'card session-head' },
    el('button', { class: 'btn back-btn', text: '← All sessions', onclick: () => { location.hash = 'sessions'; } }),
    el('h2', { text: title }),
    chips);

  const timeline = el('div', { class: 'card timeline' });
  for (const ev of t.events) {
    if (ev.t === 'user') {
      timeline.append(el('div', { class: 'turn user' },
        el('div', { class: 'who' }, 'You ', el('span', { class: 'ts', text: fmtTime(ev.ts) })),
        el('div', { class: 'bubble' }, mdLite(ev.text))));
    } else if (ev.t === 'assistant') {
      timeline.append(el('div', { class: 'turn assistant' },
        el('div', { class: 'who' }, 'Claude ', el('span', { class: 'ts', text: fmtTime(ev.ts) })),
        el('div', { class: 'bubble' }, mdLite(ev.text))));
    } else if (ev.t === 'tool') {
      const status = ev.result
        ? el('span', { class: ev.result.ok ? 'tool-ok' : 'tool-fail', text: ev.result.ok ? '✓' : '✗ failed' })
        : el('span', { class: 'ts', text: '' });
      const body = el('div', { class: 'tbody' });
      if (ev.detail && ev.detail !== '{}') body.append(el('pre', { text: ev.detail }));
      if (ev.result && ev.result.text) {
        body.append(el('div', { class: 'note', text: 'Result' }), el('pre', { text: ev.result.text }));
      }
      timeline.append(el('details', { class: 'tool-ev' },
        el('summary', {},
          el('span', {}, toolIcon(ev.name)),
          el('span', { class: 'tname', text: ev.name }),
          el('span', { class: 'tlabel', text: ev.label || '' }),
          status),
        body));
    } else if (ev.t === 'subagent') {
      timeline.append(el('div', { class: 'subagent-ev', text: `🤝 A helper agent worked in the background (${fmtInt(ev.steps)} steps)` }));
    } else if (ev.t === 'divider') {
      timeline.append(el('div', { class: 'divider-ev', text: ev.label }));
    }
  }
  if (!t.events.length) timeline.append(el('div', { class: 'empty', text: 'This session has no visible messages.' }));
  if (t.truncated) timeline.append(el('div', { class: 'divider-ev', text: 'Long session — older items above were trimmed' }));

  v.replaceChildren(head, timeline);
  v.scrollIntoView();
}

/* ------------------------------------------------------------------ */
/* Skills & automations view                                           */
/* ------------------------------------------------------------------ */

async function renderSkills() {
  const v = views.skills;
  v.replaceChildren(el('div', { class: 'loading', text: 'Loading your skills…' }));
  let skills, autos, runsData;
  try {
    [skills, autos, runsData] = await Promise.all([
      api('/api/skills'), api('/api/automations'), api('/api/runs'),
    ]);
  } catch (err) {
    v.replaceChildren(el('div', { class: 'card empty', text: `Could not load skills: ${err.message}` }));
    return;
  }

  const projects = (skills.projects || []).filter((p) => p.cwd);

  /* --- "Run something" box --- */
  const promptInput = el('input', {
    type: 'text',
    placeholder: 'Ask Claude to do something, in plain English — e.g. “summarize what changed this week”',
  });
  const projSelect = projectSelect(projects);
  const runBox = el('div', { class: 'card' },
    el('h3', { class: 'card-title', text: 'Run something' }),
    el('p', { class: 'card-sub', text: 'Type a request, pick a project, press Run. No terminal needed.' }),
    el('div', { class: 'runbox' },
      promptInput, projSelect,
      el('button', {
        class: 'btn primary', text: 'Run',
        onclick: () => {
          const text = promptInput.value.trim();
          if (!text) { promptInput.focus(); return; }
          openRunModal({ name: 'Custom request', prompt: text, projectCwd: projSelect.value });
        },
      })));
  promptInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('.btn.primary', runBox).click();
  });

  /* --- Skill / command cards --- */
  const skillItems = skills.items.filter((i) => i.kind === 'skill');
  const commandItems = skills.items.filter((i) => i.kind === 'command');
  const cardFor = (item) => el('div', { class: 'skill-card' },
    el('div', { class: 'name', text: item.name }),
    el('div', { class: 'desc', text: item.description || 'No description provided.' }),
    el('div', { class: 'foot' },
      el('span', { class: 'chip', text: item.source }),
      el('button', { class: 'btn primary', text: '▶ Run', onclick: () => openRunModal(item) })));

  const skillSection = [
    el('h2', { class: 'section-title', text: 'Skills' }),
    skillItems.length
      ? el('div', { class: 'skill-grid' }, skillItems.map(cardFor))
      : el('div', { class: 'card empty', text: 'No skills found yet. Skills live in ~/.claude/skills or a project’s .claude/skills folder.' }),
  ];
  const commandSection = commandItems.length ? [
    el('h2', { class: 'section-title', text: 'Slash commands' }),
    el('div', { class: 'skill-grid' }, commandItems.map(cardFor)),
  ] : [];

  /* --- Automations --- */
  const hookRows = autos.hooks.map((h) => el('tr', {},
    el('td', { text: h.eventLabel + (h.matcher ? ` (${h.matcher})` : '') }),
    el('td', {}, el('code', { text: h.command })),
    el('td', {}, el('span', { class: 'chip', text: h.scope }))));
  const schedRows = (autos.scheduled || []).map((s) => el('tr', {},
    el('td', { text: `On a schedule (${s.schedule || 'unknown'})` }),
    el('td', {}, el('code', { text: s.prompt || s.name })),
    el('td', {}, el('span', { class: 'chip', text: s.source }))));
  const autoSection = [
    el('h2', { class: 'section-title', text: 'Automations' }),
    el('div', { class: 'card' },
      el('p', { class: 'card-sub', text: 'These run on their own when their moment comes — nothing to click, just good to know about.' }),
      (hookRows.length || schedRows.length)
        ? el('table', { class: 'hooks-table' },
            el('thead', {}, el('tr', {},
              el('th', { text: 'When' }), el('th', { text: 'What runs' }), el('th', { text: 'Where' }))),
            el('tbody', {}, hookRows, schedRows))
        : el('div', { class: 'empty', text: 'No automations set up. Hooks in settings.json and scheduled jobs would show up here.' })),
  ];

  /* --- Recent runs --- */
  const runsCard = el('div', { class: 'card' });
  const drawRuns = (list) => {
    runsCard.replaceChildren(
      el('h3', { class: 'card-title', text: 'Runs from this dashboard' }),
      el('p', { class: 'card-sub', text: 'Everything started with the Run buttons since the dashboard was opened' }),
      list.length
        ? el('div', { class: 'rowlist' }, list.map((r) => el('button', {
            class: 'rowitem', onclick: () => openRunModal(null, r.id),
          },
            el('div', { class: 'grow' },
              el('div', { class: 'title' },
                el('span', { class: `status-dot ${r.status}` }), r.title),
              el('div', { class: 'sub', text: r.cwd })),
            el('div', { class: 'meta', text: `${timeAgo(r.startedAt)}${r.durationMs ? ` · ${fmtDuration(r.durationMs)}` : ''}` }))))
        : el('div', { class: 'empty', text: 'Nothing has been run from here yet. Try a skill above.' }));
  };
  drawRuns(runsData.runs);

  v.replaceChildren(runBox, ...skillSection, ...commandSection, ...autoSection,
    el('h2', { class: 'section-title', text: 'History' }), runsCard);
}

function projectSelect(projects, preferredCwd) {
  const remembered = localStorage.getItem('dash-run-cwd');
  const sel = el('select', { title: 'Which project to run in' });
  if (!projects.length) sel.append(el('option', { value: '', text: 'Home folder' }));
  for (const p of projects) {
    const o = el('option', { value: p.cwd, text: p.name });
    if (p.cwd === (preferredCwd || remembered)) o.selected = true;
    sel.append(o);
  }
  sel.addEventListener('change', () => localStorage.setItem('dash-run-cwd', sel.value));
  return sel;
}

/* ------------------------------------------------------------------ */
/* Run modal                                                           */
/* ------------------------------------------------------------------ */

let activeStream = null;

function closeModal() {
  if (activeStream) { activeStream.close(); activeStream = null; }
  $('#modal-root').replaceChildren();
}

/* Open for a new run (item) OR to re-attach to an existing run (runId). */
async function openRunModal(item, runId) {
  const root = $('#modal-root');
  const body = el('div', { class: 'modal-body' });
  const foot = el('div', { class: 'modal-foot' });
  const titleEl = el('div', { class: 't', text: item ? (item.invocation || item.name) : 'Run' });
  const modal = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
    el('div', { class: 'modal-head' }, titleEl,
      el('button', { class: 'icon-btn', text: '✕', title: 'Close', onclick: closeModal })),
    body, foot);
  const backdrop = el('div', { class: 'modal-backdrop', onclick: (e) => { if (e.target === backdrop) closeModal(); } }, modal);
  root.replaceChildren(backdrop);

  if (runId) {
    attachRunLog(runId, body, foot, titleEl);
    return;
  }

  // --- form phase ---
  let projects = [];
  try { projects = ((await api('/api/skills')).projects || []).filter((p) => p.cwd); } catch { /* keep empty */ }
  const isCustom = !item.invocation;
  const argsInput = el('input', { type: 'text', placeholder: item.argumentHint || 'Optional extra instructions' });
  const promptArea = el('textarea', { rows: '3' });
  promptArea.value = item.prompt || '';
  const projSel = projectSelect(projects, item.projectCwd);
  const allowEdits = el('input', { type: 'checkbox' });
  allowEdits.checked = true;

  body.append(
    isCustom
      ? el('div', { class: 'field' }, el('label', { text: 'What should Claude do?' }), promptArea)
      : el('div', { class: 'field' },
          el('label', { text: 'This will run' }),
          el('div', {}, el('code', { text: item.invocation }), ' ', el('span', { class: 'note', text: item.description ? `— ${item.description}` : '' }))),
    !isCustom ? el('div', { class: 'field' }, el('label', { text: 'Arguments (optional)' }), argsInput) : null,
    el('div', { class: 'field' }, el('label', { text: 'Run in project' }), projSel),
    el('label', { class: 'check' }, allowEdits,
      el('span', {}, 'Let Claude edit files while it works',
        el('div', { class: 'note', text: 'Recommended for most skills. Riskier commands still follow your normal Claude Code permission rules.' }))));

  const startBtn = el('button', {
    class: 'btn primary', text: '▶ Run now',
    onclick: async () => {
      const prompt = isCustom
        ? promptArea.value.trim()
        : `${item.invocation}${argsInput.value.trim() ? ' ' + argsInput.value.trim() : ''}`;
      if (!prompt) return;
      startBtn.disabled = true;
      try {
        const run = await api('/api/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt,
            cwd: projSel.value,
            allowEdits: allowEdits.checked,
            title: item.invocation || prompt.slice(0, 80),
          }),
        });
        attachRunLog(run.id, body, foot, titleEl);
      } catch (err) {
        startBtn.disabled = false;
        foot.prepend(el('span', { class: 'tool-fail', text: err.message }));
      }
    },
  });
  foot.append(el('div', { class: 'spacer' }),
    el('button', { class: 'btn', text: 'Cancel', onclick: closeModal }), startBtn);
}

function attachRunLog(runId, body, foot, titleEl) {
  body.replaceChildren();
  foot.replaceChildren();

  const statusChip = el('span', { class: 'chip' }, el('span', { class: 'status-dot running' }), 'Working…');
  const log = el('div', { class: 'runlog' },
    el('div', { class: 'ev info' }, el('span', { class: 'ico', text: '⏳' }), 'Starting Claude Code…'));
  body.append(log);

  const stopBtn = el('button', {
    class: 'btn danger', text: '■ Stop',
    onclick: () => api(`/api/run/${runId}/stop`, { method: 'POST' }).catch(() => {}),
  });
  foot.append(statusChip, el('div', { class: 'spacer' }), stopBtn,
    el('button', { class: 'btn', text: 'Close', onclick: closeModal }));

  const setStatus = (status) => {
    const labels = { running: 'Working…', done: 'Done', error: 'Failed', stopped: 'Stopped' };
    statusChip.replaceChildren(el('span', { class: `status-dot ${status}` }), labels[status] || status);
    if (status !== 'running') stopBtn.remove();
  };

  const scrollDown = () => {
    const m = body.closest('.modal-body') || body;
    if (m.scrollHeight - m.scrollTop - m.clientHeight < 160) m.scrollTop = m.scrollHeight;
  };

  if (activeStream) activeStream.close();
  const es = new EventSource(`/api/run/${runId}/stream`);
  activeStream = es;
  let cleared = false;
  es.onmessage = (msg) => {
    let ev;
    try { ev = JSON.parse(msg.data); } catch { return; }
    if (!cleared) { log.replaceChildren(); cleared = true; }
    if (ev.kind === 'info') {
      log.append(el('div', { class: 'ev info' }, el('span', { class: 'ico', text: 'ℹ️' }), ev.text));
    } else if (ev.kind === 'tool') {
      log.append(el('div', { class: 'ev tool' }, el('span', { class: 'ico', text: toolIcon(ev.name) }),
        el('span', {}, el('strong', { text: ev.name }), ' ', el('span', { class: 'lbl', text: ev.label || '' }))));
    } else if (ev.kind === 'tool-error') {
      log.append(el('div', { class: 'ev tool-error' }, el('span', { class: 'ico', text: '⚠️' }), ev.text));
    } else if (ev.kind === 'assistant') {
      log.append(el('div', { class: 'ev assistant' }, el('span', { class: 'ico', text: '💬' }), mdLite(ev.text)));
    } else if (ev.kind === 'error') {
      log.append(el('div', { class: 'ev error' }, el('span', { class: 'ico', text: '✗' }), ev.text));
    } else if (ev.kind === 'result') {
      const bits = [];
      if (ev.durationMs != null) bits.push(`finished in ${fmtDuration(ev.durationMs)}`);
      if (ev.turns != null) bits.push(`${ev.turns} steps`);
      if (ev.costUsd != null) bits.push(`$${ev.costUsd.toFixed(ev.costUsd < 0.1 ? 3 : 2)}`);
      log.append(el('div', { class: 'result-foot', text: `${ev.ok ? '✓' : '✗'} ${bits.join(' · ')}` }));
    } else if (ev.kind === 'status') {
      setStatus(ev.status);
    }
    scrollDown();
  };
  es.onerror = () => {
    // Stream closed by the server when the run ends; fetch the final state once.
    es.close();
    if (activeStream === es) activeStream = null;
    api(`/api/run/${runId}`).then((r) => setStatus(r.status)).catch(() => {});
  };
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

(async function boot() {
  try {
    state.overview = await api('/api/overview');
    const chip = $('#env-chip');
    chip.textContent = state.overview.claudeVersion
      ? `Claude Code ${state.overview.claudeVersion.split(' ')[0]}`
      : 'Claude Code CLI not detected';
    chip.title = `Reading from ${state.overview.claudeHome}`;
    if (!state.overview.claudeVersion) chip.classList.add('bad');
  } catch { /* header chip is optional */ }
  route();
})();
