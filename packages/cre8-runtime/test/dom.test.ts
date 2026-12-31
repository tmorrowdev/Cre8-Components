/**
 * The runtime in a DOM: cre8-wc's real CDN bundle under jsdom, each example
 * mounted through ProgramRuntime, and the person's clicks and typing simulated
 * on the cre8 elements themselves.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { compilePartial, compileTelos } from '../core/telos.js';
import { PKG, WC, catalog, clone, example, telos } from './helpers.ts';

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
// Nor observers of size and visibility, which shadcn's slider, carousel and charts use.
g.ResizeObserver = g.IntersectionObserver = win.ResizeObserver = win.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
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
const { diffWords, prose } = await import('../public/site.js' as string);
const { plainLibrary } = await import('../core/library.js');
const { ROLES, shadcnLibrary } = await import('../public/shadcn/library.js' as string);

const tick = () => new Promise((r) => setTimeout(r, 0));

const compiled = (source: string) => {
  const result = compileTelos(source);
  assert.ok(result.ok, result.ok ? '' : result.errors.join('\n'));
  return result.program;
};

function mount(name: string | object, services = { llm: async () => ({}), http: async () => ({}) }) {
  const root = document.createElement('div');
  document.body.append(root);
  const errors: string[] = [];
  const runtime = new ProgramRuntime({ catalog, root, services, onError: (m: string) => errors.push(m) });
  runtime.load(typeof name === 'string' ? clone(example(name).program) : name);
  return { root, runtime, errors };
}

function fire(el: Element, type: string, init: { value?: string; detail?: unknown } = {}) {
  if (init.value !== undefined) (el as unknown as { value: string }).value = init.value;
  const evt = init.detail !== undefined
    ? new CustomEvent(type, { bubbles: true, composed: true, detail: init.detail })
    : new Event(type, { bubbles: true, composed: true });
  el.dispatchEvent(evt);
}

for (const form of ['json', 'telos']) test(`to-do list (${form}): type, add, tick, clear`, async () => {
  const { root, runtime, errors } = mount(form === 'json' ? 'todo-list' : compiled(telos('todo-list')));
  const items = () => root.querySelectorAll('cre8-checkbox-field-item');
  assert.equal(items().length, 2);
  assert.equal(root.querySelector('cre8-checkbox-field')?.getAttribute('label')?.replace(' task', ''), '1 left');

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
  assert.equal(root.querySelector('cre8-checkbox-field')?.getAttribute('label')?.replace(' task', ''), '1 left');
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

test('tip splitter (telos): typing and picking recompute the formulas', () => {
  const { root, errors } = mount(compiled(telos('tip-calculator')));
  assert.match(root.textContent ?? '', /Each person pays \$33\.98/);
  fire(root.querySelectorAll('cre8-field')[1], 'input', { value: '1' });
  fire(root.querySelector('cre8-select')!, 'change', { detail: { name: '', value: '0.2' } });
  assert.match(root.textContent ?? '', /You pay \$103\.68/);
  assert.deepEqual(errors, []);
});

test('weather (telos): a wait after a wait, and stopping between them', async () => {
  const urls: string[] = [];
  let places: unknown[] = [{ name: 'Lima', country: 'Peru', latitude: -12, longitude: -77 }];
  const http = async (url: string) => {
    urls.push(url);
    return url.includes('geocoding')
      ? { results: places }
      : { current: { temperature_2m: 19.6 }, daily: { time: ['2026-12-22'], temperature_2m_max: [22], temperature_2m_min: [17] } };
  };
  const { root, runtime, errors } = mount(compiled(telos('weather')), { llm: async () => ({}), http });
  for (let i = 0; i < 8; i++) await tick();
  assert.match(root.textContent ?? '', /Lima, Peru: 20°C now/);
  assert.match(urls[1], /latitude=-12&longitude=-77/);
  assert.equal(runtime.state.busy.find, false);

  places = [];
  fire(root.querySelector('cre8-button')!, 'click');
  for (let i = 0; i < 8; i++) await tick();
  assert.match(root.querySelector('cre8-inline-alert')?.textContent ?? '', /couldn't find that place/);
  assert.equal(urls.length, 3, 'the forecast is not fetched after the stop');
  assert.deepEqual(errors, []);
});

test('study buddy (telos): a nested list writes to the item around it', async () => {
  let schema: any;
  const llm = async (request: any) => {
    schema = request.output;
    return { value: [
      { q: 'What drives evaporation?', choices: ['The sun', 'The moon'], answer: 'The sun', why: 'Heat.' },
      { q: 'What forms clouds?', choices: ['Erosion', 'Condensation'], answer: 'Condensation', why: 'Cooling.' },
    ] };
  };
  const { root, runtime, errors } = mount(compiled(telos('study-buddy')), { llm, http: async () => ({}) } as never);
  assert.match(root.textContent ?? '', /Pick a topic/);
  const press = async (text: string) => {
    fire([...root.querySelectorAll('cre8-button')].find((b) => b.getAttribute('text') === text)!, 'click');
    for (let i = 0; i < 4; i++) await tick();
  };
  await press('Make a quiz');
  assert.equal(schema.properties.value.items.properties.choices.type, 'array');
  assert.equal(root.querySelectorAll('cre8-card').length, 3);
  await press('Erosion');
  assert.equal(runtime.state.quiz[1].picked, 'Erosion');
  assert.equal(runtime.state.quiz[0].picked, undefined);
  assert.match(root.textContent ?? '', /It's Condensation\. Cooling\./);
  await press('The sun');
  assert.match(root.textContent ?? '', /Right\. Heat\./);
  assert.deepEqual(errors, []);
});

test('an app draws itself while it is being written, keeping its elements', () => {
  const source = telos('todo-list');
  const { root, runtime, errors } = mount(compiled('---'));
  let heading: Element | null = null;
  let frames = 0;
  let fields = 0;
  for (let end = 1; end <= source.length; end++) {
    if (source[end - 1] !== '\n') continue;
    const program = compilePartial(source.slice(0, end));
    if (!program) continue;
    runtime.preview(program);
    frames++;
    heading ??= root.querySelector('cre8-heading');
    if (root.querySelector('cre8-field') && !root.querySelector('cre8-checkbox-field')) fields++;
  }
  assert.ok(frames >= 8, `${frames} frames`);
  assert.ok(fields > 0, 'the field appears before the list does');
  assert.equal(root.querySelectorAll('cre8-checkbox-field-item').length, 2);
  assert.ok(heading && root.querySelector('cre8-heading') === heading, 'the title is the same element from first frame to last');
  assert.deepEqual(errors, []);
});

test('diff and prose draw text, never markup', () => {
  assert.deepEqual(diffWords('the cat sat', 'the dog sat'), [['same', 'the '], ['del', 'cat'], ['ins', 'dog'], ['same', ' sat']]);
  const box = document.createElement('div');
  box.append(...prose('**Hi** <img src=x>\n- one\n- two\n[bad](javascript:alert(1)) [ok](https://a.example)'));
  assert.equal(box.querySelector('strong')?.textContent, 'Hi');
  assert.equal(box.querySelectorAll('li').length, 2);
  assert.equal(box.querySelector('img'), null);
  assert.deepEqual([...box.querySelectorAll('a')].map((a) => a.getAttribute('href')), ['https://a.example']);
});

test('the same running app moves to plain HTML and back, keeping its state', async () => {
  const { root, runtime, errors } = mount(compiled(telos('todo-list')));
  const plain = plainLibrary(JSON.parse(fs.readFileSync(path.join(WC, 'a2ui/catalog.json'), 'utf8')));
  runtime.use(plain);
  assert.equal(root.querySelectorAll('[class^="cre8-"], cre8-button').length, 0);
  const field = root.querySelector('input[type=text]') as HTMLInputElement;
  fire(field, 'input', { value: 'Buy milk' });
  ([...root.querySelectorAll('button')].find((b) => b.textContent === 'Add') as HTMLElement).click();
  await tick();
  assert.equal(root.querySelectorAll('input[type=checkbox]').length, 3);
  assert.equal(field.value, '');
  runtime.use(undefined);
  assert.equal(root.querySelectorAll('cre8-checkbox-field-item').length, 3);
  assert.deepEqual(errors, []);
});

/** Let React finish: it draws outside this test's own events. */
const settle = () => new Promise((r) => setTimeout(r, 30));

test('shadcn/ui has a drawing for every role the compiler emits', () => {
  const source = fs.readFileSync(path.join(PKG, 'core/telos.js'), 'utf8');
  const emitted = [...new Set(source.match(/(?:cre8|telos)-[a-z]+(?:-[a-z]+)*(?=')/g))].filter((r) => r !== 'telos-parse');
  assert.ok(emitted.length > 40);
  assert.deepEqual(emitted.filter((role) => !ROLES[role]), []);
});

test('shadcn/ui draws every example, and the same running app moves to it and back', async () => {
  const shadcn = shadcnLibrary({ diffWords, prose });
  for (const file of fs.readdirSync(path.join(PKG, 'examples')).filter((f) => f.endsWith('.telos'))) {
    const { root, runtime, errors } = mount(compiled(telos(file.replace('.telos', ''))));
    runtime.use(shadcn);
    await settle();
    assert.ok(root.querySelector('.shadcn-root [data-slot]'), file);
    assert.equal([...root.querySelectorAll('*')].filter((e) => e.localName.startsWith('cre8-')).length, 0, file);
    assert.deepEqual(errors, [], file);
    runtime.stop();
  }
  const { root, runtime, errors } = mount(compiled(telos('todo-list')));
  runtime.use(shadcn);
  await settle();
  const input = root.querySelector('input[data-slot=input]') as HTMLInputElement;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, 'Buy milk');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  assert.equal(runtime.state.draft, 'Buy milk');
  ([...root.querySelectorAll('button')].find((b) => b.textContent === 'Add') as HTMLElement).click();
  await settle();
  assert.equal(root.querySelectorAll('[role=checkbox]').length, 3);
  assert.equal(input.value, '');
  (root.querySelectorAll('[role=checkbox]')[2] as HTMLElement).click();
  await settle();
  assert.equal((runtime.state.todos as Array<{ done: boolean }>)[2].done, true);
  runtime.use(undefined);
  assert.equal(root.querySelectorAll('cre8-checkbox-field-item').length, 3);
  assert.deepEqual(errors, []);
});

test('a frame shadcn/ui cannot draw is reported once, and the next one draws', async () => {
  const root = document.createElement('div');
  const errors: string[] = [];
  const view = shadcnLibrary({ diffWords, prose }).render(root, () => {}, (m: string) => errors.push(m));
  view.draw({ component: 'cre8-nothing' });
  await settle();
  assert.deepEqual(errors, ['the shadcn library has no "cre8-nothing"']);
  view.draw({ component: 'cre8-text-passage', children: ['Back'] });
  await settle();
  assert.equal(root.textContent, 'Back');
});

test('Maker Row, unchanged, works the same in cre8 and shadcn/ui: each action in one, repeated in the other', async () => {
  const source = telos('maker-row');
  const start = (library?: unknown) => {
    const root = document.createElement('div');
    document.body.append(root);
    const heard: Array<[string, unknown]> = [];
    const errors: string[] = [];
    const runtime = new ProgramRuntime({ catalog, root, library: library as never, services: { llm: async () => ({}), http: async () => ({}) }, onHandle: (...e: [string, unknown]) => heard.push(e), onError: (m: string) => errors.push(m) });
    runtime.load(compiled(source));
    return { root, runtime, heard, errors };
  };
  const cre8 = start();
  const shadcn = start(shadcnLibrary({ diffWords, prose }));
  await settle();
  const press = (side: typeof cre8, text: string, i = 0) => {
    const found = [...side.root.querySelectorAll('button, cre8-button')].filter((b) => ((b as unknown as { text?: string }).text ?? b.textContent) === text);
    (found[i] as HTMLElement).click();
  };
  const state = (side: typeof cre8) => JSON.parse(JSON.stringify(side.runtime.state, (_, v) => (typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v) ? 'id' : v)));
  const steps: Array<[typeof cre8, typeof cre8, string, number?]> = [
    [cre8, shadcn, 'Add to bag'],
    [shadcn, cre8, 'Add to bag', 1],
    [cre8, shadcn, 'Vote for Thread Studio'],
    [shadcn, cre8, 'Vote for Paper Grove'],
    [cre8, shadcn, 'Publish listing'],
    [shadcn, cre8, 'Remove'],
  ];
  for (const [from, to, text, i] of steps) {
    const before = from.heard.length;
    press(from, text, i);
    assert.equal(from.heard.length, before + 1, text);
    to.runtime.handle(...from.heard.at(-1)!);
    await settle();
    assert.deepEqual(state(from), state(to), text);
  }
  const end = state(cre8);
  assert.deepEqual([end.cart.length, end.vote, end.error], [1, 'paper', 'Enter a vendor name.']);
  assert.deepEqual([...cre8.errors, ...shadcn.errors], []);
  cre8.runtime.stop();
  shadcn.runtime.stop();
});
