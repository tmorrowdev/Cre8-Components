// The site shell: asks the AG-UI endpoint for a program, narrates the run, and
// hands the finished program to ProgramRuntime, which renders it with cre8-wc.

import '/cre8-wc/cdn/cre8-wc.esm.js';
import { ProgramRuntime } from '/core/runtime.js';
import { compilePartial, compileTelos } from '/core/telos.js';
import { validateProgram } from '/core/validate.js';
import { catalog, loadLibrary } from '/libraries.js';
import { setPictureSource } from '/site.js';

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
  fullscreen: $('fullscreen'),
  files: $('files'),
  supplied: $('supplied'),
  toolsTable: $('tools-table'),
  toolCount: $('tool-count'),
  toolLog: $('tool-log'),
  stateView: $('state-view'),
  source: $('source-view'),
  sourceErrors: $('source-errors'),
  modelBadge: $('model-badge'),
};

const info = await (await fetch('/api/info')).json();

let token = sessionStorage.getItem('cre8-runtime-token') ?? '';
const threadId = crypto.randomUUID();
/** AG-UI message history for this thread. */
const messages = [];
let busy = false;
/** True while a new app is drawing itself from unfinished source. */
let drawing = false;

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
  download: (name, text) => saveFile(name, text),
  onState: (state) => {
    els.stateView.textContent = JSON.stringify(state, null, 2);
  },
  onLog: (entry) => logTool(entry),
  onError: (message) => showNotice(`The app hit a problem: ${message}`, 'error'),
});

// ── pictures ──────────────────────────────────────────────────────────────

// A described picture is made once its description is final, not while it is being written.
setPictureSource(async ({ about, shape, signal }) => {
  while (drawing && !signal.aborted) await new Promise((resolve) => setTimeout(resolve, 200));
  if (signal.aborted) return undefined;
  return (await postJson('/api/tools/picture', { about, shape })).url;
});

/** Pictures and logo the person added, sent along with each request. */
let supplied = [];

function showSupplied() {
  els.supplied.hidden = !supplied.length;
  els.supplied.replaceChildren(
    ...supplied.map((file) => {
      const li = document.createElement('li');
      const img = document.createElement(file.kind === 'data' ? 'span' : 'img');
      if (file.kind !== 'data') Object.assign(img, { src: file.url, alt: '' });
      const remove = document.createElement('cre8-button');
      remove.text = `Remove ${file.name}`;
      remove.variant = 'tertiary';
      remove.size = 'sm';
      remove.addEventListener('click', () => {
        supplied = supplied.filter((f) => f !== file);
        showSupplied();
      });
      li.append(img, file.note ?? file.kind, remove);
      return li;
    })
  );
}

function chooseFiles(kind) {
  els.files.multiple = kind === 'picture';
  els.files.onchange = async () => {
    for (const file of els.files.files) {
      try {
        const res = await fetch('/api/files', { method: 'POST', headers: { ...headers(), 'content-type': file.type }, body: file });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? 'That picture could not be added.');
        if (kind === 'logo') supplied = supplied.filter((f) => f.kind !== 'logo');
        supplied.push({ kind, name: file.name.replace(/["{}\n]/g, ''), url: data.result.url });
      } catch (error) {
        showNotice(error.message, 'error');
      }
    }
    els.files.value = '';
    showSupplied();
  };
  els.files.click();
}
$('data-files').addEventListener('change', async ({ target }) => {
  const [file] = target.files;
  target.value = '';
  if (!file) return;
  try {
    const res = await fetch(`/api/data?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { ...headers(), 'content-type': 'text/plain' }, body: file });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? 'That file could not be added.');
    const { url, kept, total } = data.result;
    supplied.push({ kind: 'data', name: file.name.replace(/["{}\n]/g, ''), url, note: kept < total ? `data, first ${kept} of ${total} rows` : `data, ${total} rows` });
    showSupplied();
  } catch (error) {
    showNotice(error.message, 'error');
  }
});
$('add-data').addEventListener('click', () => $('data-files').click());
$('add-logo').addEventListener('click', () => chooseFiles('logo'));
$('add-pictures').addEventListener('click', () => chooseFiles('picture'));

/** Telos source to a program the page may run, or the errors to show. */
function compile(source) {
  const compiled = compileTelos(source);
  return compiled.ok ? validateProgram(compiled.program, catalog) : compiled;
}

/** Draw as much of the app as the source so far describes. */
function draw(source) {
  els.source.value = source;
  els.source.scrollTop = els.source.scrollHeight;
  if (!drawing) return;
  const program = compilePartial(source);
  if (program && validateProgram(program, catalog).ok) runtime.preview(program);
}

/** The source written so far, out of a tool call's unfinished JSON arguments. */
function partialSource(args) {
  const start = /"source"\s*:\s*"/.exec(args);
  if (!start) return '';
  const body = args.slice(start.index + start[0].length);
  const text = /^(?:[^"\\]|\\u[0-9a-fA-F]{4}|\\[^u])*/.exec(body)[0];
  return JSON.parse(`"${text}"`);
}

function loadProgram(program) {
  runtime.load(program);
  showProgram(program);
}

function showProgram(program) {
  els.source.value = program.source ?? '';
  els.sourceErrors.textContent = '';
  els.title.textContent = program.title ?? 'Your app';
  els.reset.hidden = false;
  els.download.hidden = false;
  els.fullscreen.hidden = false;
  $('compare').hidden = false;
  els.prompt.label = 'Change this app';
  els.prompt.placeholder = 'Add a due date to each task';
  els.build.text = 'Change it';
  renderTools(program);
}

function renderTools(program) {
  const kinds = { state: 'Instant', llm: 'Asks AI', http: 'Live data' };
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
  drawing = !runtime.program;
  setBusy(true);
  hideNotice();
  els.activity.replaceChildren();
  const files = supplied.map((f) => `- ${f.kind}: "${f.url}" (${f.name})`).join('\n');
  const userMessage = { id: crypto.randomUUID(), role: 'user', content: files ? `${request}\n\nFiles the person supplied:\n${files}` : request };
  messages.push(userMessage);

  const body = {
    threadId,
    runId: crypto.randomUUID(),
    state: !drawing ? { program: runtime.program } : {},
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
    if (drawing) startOver();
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
      step(runtime.program ? 'Reading your app and the change you asked for' : 'Planning the app', 'working');
      break;
    case 'CUSTOM':
      if (e.name === 'direction') step(`Chose a form: ${Object.values(e.value).join(', ')}`, 'done');
      break;
    case 'REASONING_MESSAGE_CONTENT':
      reasoning += e.delta;
      els.thinking.hidden = false;
      els.thinking.textContent = reasoning.slice(-600);
      break;
    case 'TOOL_CALL_START': {
      const line = step('Writing the app', 'working');
      calls.set(e.toolCallId, { name: e.toolCallName, args: '', line, lines: 0 });
      break;
    }
    case 'TOOL_CALL_ARGS': {
      const call = calls.get(e.toolCallId);
      if (!call) break;
      call.args += e.delta;
      if (e.delta.includes('\\n')) {
        const source = partialSource(call.args);
        const lines = source.split('\n').length;
        if (lines > call.lines) {
          call.lines = lines;
          setStep(call.line, `Writing the app (${lines} lines)`, 'working');
          draw(source);
        }
      }
      break;
    }
    case 'TOOL_CALL_END': {
      const call = calls.get(e.toolCallId);
      if (!call) break;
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
        drawing = false;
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
  if (on && !drawing) els.surface.dataset.busy = '';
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
  startOver();
  els.prompt.value = '';
  els.activity.replaceChildren();
  messages.length = 0;
});

function startOver() {
  drawing = false;
  runtime.stop();
  runtime.program = null;
  els.source.value = '';
  els.sourceErrors.textContent = '';
  els.surface.replaceChildren();
  els.title.textContent = 'Your app appears here';
  els.prompt.label = 'Ask for an app';
  els.build.text = 'Build it';
  els.reset.hidden = true;
  els.download.hidden = true;
  els.fullscreen.hidden = true;
  $('compare').hidden = true;
  els.toolsTable.rows = [];
  els.toolCount.textContent = '';
  els.stateView.textContent = '';
}

els.source.addEventListener('input', () => {
  const result = compile(els.source.value);
  if (result.ok) {
    const caret = els.source.selectionStart;
    runtime.edit(result.program);
    showProgram(result.program);
    els.source.setSelectionRange(caret, caret);
  } else {
    runtime.hold();
    els.sourceErrors.textContent = result.errors.join('\n');
  }
});
$('compare').addEventListener('click', () => {
  localStorage.setItem('telos-compare', els.source.value);
  window.open('/compare.html');
});
els.fullscreen.addEventListener('click', () => els.surface.requestFullscreen());
els.download.addEventListener('click', () => {
  if (!runtime.program) return;
  saveFile(`${(runtime.program.title ?? 'app').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.telos`, runtime.program.source ?? '');
});
function saveFile(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

for (const ex of info.examples) {
  const b = document.createElement('cre8-button');
  b.text = ex.title;
  b.variant = 'secondary';
  b.size = 'sm';
  b.addEventListener('click', async () => {
    const result = compile(await (await fetch(`/examples/${ex.file}`)).text());
    if (!result.ok) return showNotice(result.errors.join(' '), 'error');
    els.activity.replaceChildren();
    step(`Opened the "${ex.title}" example (built ahead of time, no model call)`, 'done');
    hideNotice();
    messages.length = 0;
    messages.push({ id: crypto.randomUUID(), role: 'user', content: ex.request });
    loadProgram(result.program);
  });
  els.examples.append(b);
}

els.modelBadge.text = info.model;

/** cre8-select reads its options once, as it first draws, so it joins the page with them. */
function menu(id, label, items, value, onChange) {
  const select = Object.assign(document.createElement('cre8-select'), { id, label, items, value });
  select.addEventListener('change', (e) => onChange(e.detail?.value ?? select.value));
  $('controls').append(select);
}
menu('library', 'Drawn with', [{ label: 'cre8', value: 'cre8' }, { label: 'shadcn/ui', value: 'shadcn' }, { label: 'Plain HTML', value: 'plain' }], 'cre8', async (name) => {
  els.surface.dataset.wanted = name;
  try {
    const library = await loadLibrary(name);
    if (els.surface.dataset.wanted !== name) return;
    els.surface.dataset.library = name;
    runtime.use(library);
  } catch (error) {
    showNotice(`That library could not be loaded: ${error.message}. Run "npm run build" and try again.`, 'error');
  }
});
menu('brand', 'Theme', info.brands.map((b) => ({ label: b, value: b })), info.brands.includes('cre8-a2ui') ? 'cre8-a2ui' : info.brands[0], (b) => {
  $('brand-css').href = `/cre8-wc/brands/${b}/css/tokens_${b}.css`;
});

if (!info.credentials) {
  showNotice('No LiteLLM key on this server yet, so building new apps will fail. The examples still work. Set LITELLM_API_KEY in .env and restart.', 'info');
}
