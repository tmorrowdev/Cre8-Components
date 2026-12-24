/**
 * The runtime in a DOM: cre8-wc's real CDN bundle under jsdom, each example
 * mounted through ProgramRuntime, and the person's clicks and typing simulated
 * on the cre8 elements themselves.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { WC, catalog, clone, example } from './helpers.ts';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost/' });
const win = dom.window as unknown as Record<string, unknown>;
const g = globalThis as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(win)) {
  if (key === 'undefined' || key in g) continue;
  try {
    g[key] = win[key];
  } catch {}
}
for (const key of ['Event', 'CustomEvent', 'EventTarget', 'MessageEvent', 'MutationObserver']) {
  try {
    g[key] = win[key];
  } catch {}
}
g.window = win;
g.document = (win as { document: Document }).document;
// jsdom has no form-associated custom elements; cre8 form controls call these.
(win.HTMLElement as { prototype: Record<string, unknown> }).prototype.attachInternals = function () {
  return {
    setFormValue() {},
    setValidity() {},
    checkValidity: () => true,
    reportValidity: () => true,
    form: null,
    labels: [],
    validity: { valid: true },
    validationMessage: '',
    willValidate: true,
    states: new Set(),
  };
};
await import(path.join(WC, 'cdn/cre8-wc.esm.js'));
const { ProgramRuntime } = await import('../core/runtime.js');

const tick = () => new Promise((r) => setTimeout(r, 0));

function mount(name: string, services = { llm: async () => ({}), http: async () => ({}) }) {
  const root = document.createElement('div');
  document.body.append(root);
  const errors: string[] = [];
  const runtime = new ProgramRuntime({ catalog, root, services, onError: (m: string) => errors.push(m) });
  runtime.load(clone(example(name).program));
  return { root, runtime, errors };
}

function fire(el: Element, type: string, init: { value?: string; detail?: unknown } = {}) {
  if (init.value !== undefined) (el as unknown as { value: string }).value = init.value;
  const evt = init.detail !== undefined
    ? new CustomEvent(type, { bubbles: true, composed: true, detail: init.detail })
    : new Event(type, { bubbles: true, composed: true });
  el.dispatchEvent(evt);
}

test('to-do list: type, add, tick, clear', async () => {
  const { root, runtime, errors } = mount('todo-list');
  const items = () => root.querySelectorAll('cre8-checkbox-field-item');
  assert.equal(items().length, 2);
  assert.equal(root.querySelector('cre8-checkbox-field')?.getAttribute('label'), '1 task left');

  const field = root.querySelector('cre8-field')!;
  const addButton = root.querySelector('cre8-button')!;
  fire(addButton, 'click');
  await tick();
  assert.match(root.querySelector('cre8-inline-alert')?.textContent ?? '', /Type a task first/);

  fire(field, 'input', { value: 'Water the plants' });
  assert.equal(runtime.state.draft, 'Water the plants');
  const sameField = root.querySelector('cre8-field');
  assert.equal(sameField, field, 'the field keeps its element (and so its focus) while state changes');

  fire(addButton, 'click');
  await tick();
  assert.equal(items().length, 3);
  assert.equal((items()[2] as unknown as { label: string }).getAttribute('label'), 'Water the plants');
  assert.equal(root.querySelector('cre8-inline-alert'), null, 'the guard message clears');
  assert.equal(runtime.state.draft, '');

  fire(items()[0], 'change', { detail: { name: '', value: 't1' } });
  await tick();
  assert.equal(runtime.state.todos[0].done, true);

  const clear = [...root.querySelectorAll('cre8-button')].find((b) => b.getAttribute('text') === 'Clear finished')!;
  fire(clear, 'click');
  await tick();
  assert.equal(items().length, 1);
  assert.equal(root.querySelector('cre8-checkbox-field')?.getAttribute('label'), '1 task left');
  assert.deepEqual(errors, []);
});

test('tip splitter: typing recomputes the derived summary', async () => {
  const { root, runtime, errors } = mount('tip-calculator');
  const heading = () => root.querySelectorAll('cre8-heading')[1]?.textContent?.trim();
  assert.match(heading() ?? '', /Each person pays \$33\.98/);
  const people = root.querySelectorAll('cre8-field')[1];
  fire(people, 'input', { value: '1' });
  assert.match(heading() ?? '', /You pay \$101\.95/);
  fire(root.querySelector('cre8-select')!, 'change', { detail: { name: '', value: '20' } });
  await tick();
  assert.equal(runtime.state.tipPct, '20');
  assert.match(heading() ?? '', /You pay \$103\.68/);
  assert.deepEqual(errors, []);
});

test('weather: init runs the http tools and the chart gets data', async () => {
  const http = async (url: string) =>
    url.includes('geocoding')
      ? { results: [{ name: 'Fort Lauderdale', country: 'United States', latitude: 26.12, longitude: -80.14 }] }
      : { current: { temperature_2m: 25.2 }, daily: { time: ['2026-12-22'], temperature_2m_max: [27], temperature_2m_min: [19] } };
  const { root, errors } = mount('weather', { llm: async () => ({}), http });
  for (let i = 0; i < 5; i++) await tick();
  assert.match(root.textContent ?? '', /Fort Lauderdale, United States: 25°C now/);
  const chart = root.querySelector('cre8-chart') as unknown as { data: { datasets: unknown[] } };
  assert.equal(chart.data.datasets.length, 2);
  assert.deepEqual(errors, []);
});

test('study buddy: llm result renders as cards, reveal works per question', async () => {
  const llm = async () => ({
    questions: [
      { q: 'What drives evaporation?', choices: ['The sun', 'The moon'], answer: 'The sun', why: 'Heat turns water to vapour.' },
      { q: 'What forms clouds?', choices: ['Condensation', 'Erosion'], answer: 'Condensation', why: 'Vapour cools into droplets.' },
    ],
  });
  const { root, runtime, errors } = mount('study-buddy', { llm, http: async () => ({}) });
  assert.match(root.textContent ?? '', /Pick a topic/);
  const make = [...root.querySelectorAll('cre8-button')].find((b) => b.getAttribute('text') === 'Make a quiz')!;
  fire(make, 'click');
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(root.querySelectorAll('cre8-card').length, 3);
  const show = [...root.querySelectorAll('cre8-button')].filter((b) => b.getAttribute('text') === 'Show answer');
  assert.equal(show.length, 2);
  fire(show[1], 'click');
  await tick();
  assert.equal(runtime.state.quiz.questions[1].revealed, true);
  assert.equal(runtime.state.quiz.questions[0].revealed, undefined);
  assert.match(root.textContent ?? '', /Condensation: Vapour cools into droplets\./);
  assert.match(root.textContent ?? '', /1 of 2 answers checked/);
  assert.deepEqual(errors, []);
});

test('express: the to-do app draws while it streams, then works once checked', async () => {
  const { ExpressReader, assemble, catalogMap } = await import('../src/express.ts');
  const { EXAMPLE_RESPONSE } = await import('../src/prompt.ts');
  const { applyMessages, createSurface, surfaceToProgram } = await import('../core/a2ui-v1.js');

  const root = document.createElement('div');
  document.body.append(root);
  const errors: string[] = [];
  const runtime = new ProgramRuntime({ catalog, root, services: { llm: async () => ({}), http: async () => ({}) }, onError: (m: string) => errors.push(m) });

  // What the page does with each streamed batch (public/app.js drawStream).
  const surface = createSurface();
  const counts: number[] = [];
  let drawn = false;
  const reader = new ExpressReader({
    messages: (batch) => {
      applyMessages(surface, batch);
      const { ui, state } = surfaceToProgram(surface, catalogMap, { partial: true });
      if (!ui) return;
      const program = { title: 'Your app', state, derived: {}, tools: [], init: [], ui };
      if (!drawn) {
        runtime.load(program);
        drawn = true;
      } else runtime.update(program);
      counts.push(root.querySelectorAll('*').length);
    },
  });
  const layout = { first: null as Element | null };
  for (let i = 0; i < EXAMPLE_RESPONSE.length; i += 31) {
    reader.feed(EXAMPLE_RESPONSE.slice(i, i + 31));
    layout.first ??= root.querySelector('cre8-layout-container');
  }
  reader.close();
  assert.ok(counts.length >= 10);
  assert.ok(counts[0] < counts.at(-1)!, 'the page grows as statements arrive');
  assert.ok(layout.first, 'the root was on the page before the stream ended');

  const out = assemble(reader);
  assert.ok(out.ok);
  runtime.update(out.program, { runInit: true });
  assert.equal(root.querySelector('cre8-layout-container'), layout.first, 'the checked program updates the streamed page in place');

  const items = () => root.querySelectorAll('cre8-checkbox-field-item');
  assert.equal(items().length, 2);
  assert.equal(root.querySelector('cre8-checkbox-field')?.getAttribute('label'), '1 task left');
  assert.equal(root.querySelector('cre8-inline-alert'), null);

  const field = root.querySelector('cre8-field')!;
  const add = [...root.querySelectorAll('cre8-button')].find((b) => b.getAttribute('text') === 'Add')!;
  fire(add, 'click');
  await tick();
  assert.match(root.querySelector('cre8-inline-alert')?.textContent ?? '', /Type a task first/);

  fire(field, 'input', { value: 'Water the plants' });
  assert.equal(runtime.state.draft, 'Water the plants', 'a bound value writes back by itself');
  fire(add, 'click');
  await tick();
  assert.equal(items().length, 3);
  assert.equal(runtime.state.draft, '');

  // cre8-checkbox-field-item flips its own checked property, then fires change.
  (items()[0] as unknown as { checked: boolean }).checked = true;
  fire(items()[0], 'change', { detail: { name: '', value: 't1' } });
  await tick();
  assert.equal(runtime.state.todos[0].done, true, 'a bound checkbox writes back by itself');

  const clear = [...root.querySelectorAll('cre8-button')].find((b) => b.getAttribute('text') === 'Clear finished')!;
  fire(clear, 'click');
  await tick();
  assert.equal(items().length, 1);
  assert.equal(root.querySelector('cre8-checkbox-field')?.getAttribute('label'), '1 task left');
  assert.deepEqual(errors, []);
});
