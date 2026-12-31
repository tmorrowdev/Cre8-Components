// One Telos app, drawn by one library, filling its window. compare.js puts two
// of these side by side and passes what happens in one to the other.

import '/cre8-wc/cdn/cre8-wc.esm.js';
import { ProgramRuntime } from '/core/runtime.js';
import { compileTelos } from '/core/telos.js';
import { validateProgram } from '/core/validate.js';
import { catalog, loadLibrary } from '/libraries.js';
import { setPictureSource } from '/site.js';

const name = new URLSearchParams(location.search).get('library') ?? 'cre8';
const root = document.getElementById('surface');
root.dataset.library = name;
/** True while repeating what the other view did, so it is not passed back. */
let repeating = false;
const tell = (type, detail) => window.dispatchEvent(new CustomEvent(type, { detail }));

async function post(url, body) {
  const token = sessionStorage.getItem('cre8-runtime-token');
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data.result;
}
/** Both views ask the same question at once; one answer serves both. */
const ask = (url, body) => window.parent.sharedAsk?.(url, body, post) ?? post(url, body);
setPictureSource(async ({ about, shape }) => (await ask('/api/tools/picture', { about, shape })).url);

const runtime = new ProgramRuntime({
  catalog,
  root,
  library: await loadLibrary(name),
  services: { llm: ({ prompt, output }) => ask('/api/tools/llm', { prompt, output }), http: (url) => ask('/api/tools/http', { url }) },
  download: (file, text) => {
    if (runtime.follower) return;
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: file });
    a.click();
    URL.revokeObjectURL(a.href);
  },
  onHandle: (handler, value) => {
    runtime.follower = repeating;
    if (!repeating) tell('telos-handle', { handler, value });
  },
  onState: (state) => tell('telos-state', state),
  onError: (message) => tell('telos-error', message),
});

window.telos = {
  runtime,
  load(source) {
    const compiled = compileTelos(source);
    const checked = compiled.ok ? validateProgram(compiled.program, catalog) : compiled;
    if (!checked.ok) return checked.errors;
    runtime.load(checked.program);
    return [];
  },
  repeat(handler, value) {
    repeating = true;
    try {
      runtime.handle(handler, value);
    } finally {
      repeating = false;
    }
  },
};
tell('telos-ready');
