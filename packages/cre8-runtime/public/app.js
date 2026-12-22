// The site shell: asks the AG-UI endpoint for a program, narrates the run, and
// hands the finished program to ProgramRuntime, which renders it with cre8-wc.

import '/cre8-wc/cdn/cre8-wc.esm.js';
import { registerCatalog } from '/core/cre8.js';
import { ProgramRuntime } from '/core/runtime.js';

const $ = (id) => document.getElementById(id);
const els = {
  prompt: $('prompt'),
  build: $('build'),
  reset: $('reset'),
  notice: $('notice'),
  examples: $('examples'),
  activity: $('activity'),
  thinking: $('thinking'),
  title: $('app-title'),
  surface: $('surface'),
  download: $('download'),
  toolsTable: $('tools-table'),
  toolCount: $('tool-count'),
  toolLog: $('tool-log'),
  stateView: $('state-view'),
  brand: $('brand'),
  modelBadge: $('model-badge'),
};

const catalog = registerCatalog(await (await fetch('/cre8-wc/a2ui/catalog.json')).json());
const info = await (await fetch('/api/info')).json();

let token = sessionStorage.getItem('cre8-runtime-token') ?? '';
const threadId = crypto.randomUUID();
/** AG-UI message history for this thread. */
const messages = [];
let busy = false;

// ── the app runtime ───────────────────────────────────────────────────────

async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data.result;
}

const runtime = new ProgramRuntime({
  catalog,
  root: els.surface,
  services: {
    llm: ({ prompt, output }) => postJson('/api/tools/llm', { prompt, output }),
    http: (url) => postJson('/api/tools/http', { url }),
  },
  onState: (state) => {
    els.stateView.textContent = JSON.stringify(state, null, 2);
  },
  onLog: (entry) => logTool(entry),
  onError: (message) => showNotice(`The app hit a problem: ${message}`, 'error'),
});

function loadProgram(program) {
  runtime.load(program);
  els.title.textContent = program.title ?? 'Your app';
  els.reset.hidden = false;
  els.download.hidden = false;
  els.prompt.label = 'Change this app';
  els.prompt.placeholder = 'Add a due date to each task';
  els.build.text = 'Change it';
  renderTools(program);
}

function renderTools(program) {
  const kinds = { state: 'Instant', llm: 'Asks Claude', http: 'Live data' };
  const tools = program.tools ?? [];
  els.toolCount.textContent = `(${tools.length})`;
  els.toolsTable.columns = [
    { label: 'Tool', key: 'name' },
    { label: 'Kind', key: 'kind' },
    { label: 'What it does', key: 'description' },
  ];
  els.toolsTable.rows = tools.map((t) => ({ name: t.name, kind: kinds[t.kind] ?? t.kind, description: t.description ?? '' }));
  els.toolLog.replaceChildren();
}

function logTool({ tool, kind, ok, message, ms }) {
  const li = document.createElement('li');
  li.dataset.ok = String(ok);
  li.append(`${tool}${ok ? '' : ` failed: ${message}`}`);
  const meta = document.createElement('span');
  meta.className = 'meta';
  meta.textContent = `${kind} · ${ms ?? 0} ms`;
  li.append(meta);
  els.toolLog.prepend(li);
  while (els.toolLog.children.length > 30) els.toolLog.lastChild.remove();
}

// ── asking for a program over AG-UI ───────────────────────────────────────

function headers() {
  const h = { 'content-type': 'application/json', accept: 'text/event-stream' };
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

async function build() {
  const request = String(els.prompt.value ?? '').trim();
  if (!request || busy) return;
  if (info.needsToken && !token) {
    token = prompt('This server needs its access token') ?? '';
    sessionStorage.setItem('cre8-runtime-token', token);
  }
  setBusy(true);
  hideNotice();
  els.activity.replaceChildren();
  const userMessage = { id: crypto.randomUUID(), role: 'user', content: request };
  messages.push(userMessage);

  const body = {
    threadId,
    runId: crypto.randomUUID(),
    state: runtime.program ? { program: runtime.program } : {},
    messages,
    tools: [],
    context: [],
    forwardedProps: {},
  };

  try {
    const res = await fetch('/agui', { method: 'POST', headers: headers(), body: JSON.stringify(body) });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? `The server answered ${res.status}`);
    }
    await readEvents(res.body, onAgentEvent);
  } catch (error) {
    step(error.message, 'error');
    showNotice(error.message, 'error');
  } finally {
    setBusy(false);
  }
}

/** Parse an SSE body into AG-UI events. */
async function readEvents(body, onEvent) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let cut;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const data = frame
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (data) onEvent(JSON.parse(data));
    }
  }
}

// What the person sees of the run: one line per meaningful thing.
const calls = new Map();
let summary = '';
let reasoning = '';

function onAgentEvent(e) {
  switch (e.type) {
    case 'RUN_STARTED':
      summary = '';
      reasoning = '';
      step(runtime.program ? 'Reading your app and the change you asked for' : 'Planning the app and the tools it needs', 'working');
      break;
    case 'REASONING_MESSAGE_CONTENT':
      reasoning += e.delta;
      els.thinking.hidden = false;
      els.thinking.textContent = reasoning.slice(-600);
      break;
    case 'TOOL_CALL_START': {
      const line = step(e.toolCallName === 'submit_program' ? 'Writing the program' : 'Looking things up', 'working');
      calls.set(e.toolCallId, { name: e.toolCallName, args: '', line });
      break;
    }
    case 'TOOL_CALL_ARGS': {
      const call = calls.get(e.toolCallId);
      if (!call) break;
      call.args += e.delta;
      if (call.name === 'submit_program') setStep(call.line, `Writing the program (${(call.args.length / 1024).toFixed(1)} KB)`, 'working');
      break;
    }
    case 'TOOL_CALL_END': {
      const call = calls.get(e.toolCallId);
      if (!call) break;
      let args = {};
      try {
        args = JSON.parse(call.args || '{}');
      } catch {}
      if (call.name === 'get_component') setStep(call.line, `Looked up ${(args.names ?? []).join(', ')}`, 'done');
      if (call.name === 'get_example') setStep(call.line, `Read the ${args.name} example`, 'done');
      if (call.name === 'submit_program') setStep(call.line, 'Checking it against the cre8 catalog', 'working');
      break;
    }
    case 'TOOL_CALL_RESULT': {
      const call = calls.get(e.toolCallId);
      if (!call || call.name !== 'submit_program') break;
      if (e.content === 'accepted') setStep(call.line, 'Passed validation', 'done');
      else {
        const n = (e.content.match(/\n- /g) ?? []).length;
        setStep(call.line, `Validator found ${n} ${n === 1 ? 'problem' : 'problems'}, fixing`, 'error');
      }
      break;
    }
    case 'STATE_SNAPSHOT':
      if (e.snapshot?.program) {
        loadProgram(e.snapshot.program);
        step(`Built "${e.snapshot.program.title}" with ${(e.snapshot.program.tools ?? []).length} tools`, 'done');
      }
      break;
    case 'TEXT_MESSAGE_CONTENT':
      summary += e.delta;
      break;
    case 'RUN_FINISHED': {
      els.thinking.hidden = true;
      const u = e.result?.usage;
      if (summary.trim()) {
        step(summary.trim(), 'done');
        messages.push({ id: crypto.randomUUID(), role: 'assistant', content: summary.trim() });
      }
      if (u) step(`${u.turns} turns · ${fmt(u.inputTokens)} in (${fmt(u.cacheReadTokens)} cached) · ${fmt(u.outputTokens)} out`, 'meta');
      for (const li of els.activity.querySelectorAll('[data-state="working"]')) li.dataset.state = 'done';
      break;
    }
    case 'RUN_ERROR':
      els.thinking.hidden = true;
      for (const li of els.activity.querySelectorAll('[data-state="working"]')) li.dataset.state = 'error';
      step(e.message, 'error');
      showNotice(e.message, 'error');
      break;
  }
}

const fmt = (n) => new Intl.NumberFormat(undefined, { notation: 'compact' }).format(n ?? 0);

function step(text, state) {
  const li = document.createElement('li');
  setStep(li, text, state);
  els.activity.append(li);
  return li;
}
function setStep(li, text, state) {
  li.dataset.state = state;
  li.textContent = text;
  if (state === 'meta') li.classList.add('meta');
}

// ── shell wiring ──────────────────────────────────────────────────────────

function setBusy(on) {
  busy = on;
  els.build.loading = on;
  els.build.disabled = on;
  if (on) els.surface.dataset.busy = '';
  else delete els.surface.dataset.busy;
}
function showNotice(text, status = 'warning') {
  els.notice.status = status;
  els.notice.textContent = text;
  els.notice.hidden = false;
}
function hideNotice() {
  els.notice.hidden = true;
}

els.build.addEventListener('click', build);
els.prompt.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') build();
});
els.reset.addEventListener('click', () => {
  runtime.program = null;
  els.surface.replaceChildren();
  els.title.textContent = 'Your app appears here';
  els.prompt.label = 'Ask for an app';
  els.prompt.value = '';
  els.build.text = 'Build it';
  els.reset.hidden = true;
  els.download.hidden = true;
  els.activity.replaceChildren();
  els.toolsTable.rows = [];
  els.toolCount.textContent = '';
  els.stateView.textContent = '';
  messages.length = 0;
});
els.download.addEventListener('click', () => {
  if (!runtime.program) return;
  const blob = new Blob([JSON.stringify(runtime.program, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(runtime.program.title ?? 'app').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.cre8.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

for (const ex of info.examples) {
  const b = document.createElement('cre8-button');
  b.text = ex.title;
  b.variant = 'secondary';
  b.size = 'sm';
  b.addEventListener('click', async () => {
    const data = await (await fetch(`/examples/${ex.file}`)).json();
    els.activity.replaceChildren();
    step(`Opened the "${data.program.title}" example (built ahead of time, no Claude call)`, 'done');
    hideNotice();
    messages.length = 0;
    messages.push({ id: crypto.randomUUID(), role: 'user', content: data.request });
    loadProgram(data.program);
  });
  els.examples.append(b);
}

els.modelBadge.text = info.model;
els.brand.items = info.brands.map((b) => ({ label: b, value: b }));
els.brand.value = info.brands.includes('cre8-a2ui') ? 'cre8-a2ui' : info.brands[0];
els.brand.addEventListener('change', (e) => {
  const b = e.detail?.value ?? els.brand.value;
  $('brand-css').href = `/cre8-wc/brands/${b}/css/tokens_${b}.css`;
});

if (!info.credentials) {
  showNotice('No Claude credentials on this server yet, so building new apps will fail. The examples still work. Set ANTHROPIC_API_KEY (or run the Anthropic CLI\'s `ant auth login`) and restart.', 'info');
}
