/** What must hold whatever the source says: errors that can be repaired, stops that stop, data that stays put, and calls that are not repeated. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { ProgramRuntime } from '../core/runtime.js';
import { compilePartial, compileTelos } from '../core/telos.js';
import { validateProgram } from '../core/validate.js';
import { describeData, parseTable } from '../src/data.ts';
import { catalog } from './helpers.ts';

const build = (source: string) => {
  const compiled = compileTelos(source);
  assert.ok(compiled.ok, compiled.ok ? '' : compiled.errors.join('\n'));
  const checked = validateProgram(compiled.program, catalog);
  assert.ok(checked.ok, checked.ok ? '' : checked.errors.join('\n'));
  return checked.program;
};
const errorsOf = (source: string) => {
  const r = compileTelos(source);
  return r.ok ? '' : r.errors.join('\n');
};
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A runtime that draws nothing, with model calls the test answers itself. */
function start(source?: string) {
  const calls: Array<{ prompt: string; answer: (value: unknown) => Promise<void>; fail: (message: string) => Promise<void> }> = [];
  const llm = ({ prompt }: { prompt: string }) =>
    new Promise((resolve, reject) => {
      calls.push({
        prompt,
        answer: (value) => (resolve({ value }), settle()),
        fail: (message) => (reject(new Error(message)), settle()),
      });
    });
  const runtime: any = new ProgramRuntime({ catalog, root: { replaceChildren() {} } as any, services: { llm, http: async () => ({}) } });
  runtime.mount = () => (runtime.view = { draw() {}, close() {} });
  if (source) runtime.load(build(source));
  return { runtime, calls };
}

// ── errors a model can repair ─────────────────────────────────────────────

test('an unknown function inside text is an error with a line, like anywhere else', () => {
  assert.match(errorsOf('n = 1\n## "Total: {money(n)}"'), /line 2:\d+: there is no function "money"/);
  assert.equal(compilePartial('n = 1\n## "Total: {money(n)}"\n'), undefined);
});

test('nothing inside text shows as nothing', () => void build('## "a {nothing}"'));

test('source the parser cannot follow is an error, never a crash', () => {
  assert.match(errorsOf('x = no\n! go { x <~ "a" as yes/'), /line 2/);
  assert.match(errorsOf('('.repeat(20_000)), /nested too deeply/);
});

// ── a stop stops ──────────────────────────────────────────────────────────

test('a stop in a called action stops the action that called it', async () => {
  const { runtime } = start('n = 1\n! check { n > 3 or stop "Too few" }\n! send {\n  check\n  n = 100\n}\n## n\n!! "Send" send');
  await runtime.run('send', {});
  assert.deepEqual([runtime.state.n, runtime.state.error], [1, 'Too few']);
});

test('a failed wait in a branch stops the steps after it', async () => {
  const { runtime, calls } = start('a = yes\nx = ""\nsaid = ""\n! go {\n  a -> x <~ "ask"\n  said = "saved"\n}\n## said\n!! "Go" go');
  const done = runtime.run('go', {});
  await calls[0].fail('down');
  await done;
  assert.deepEqual([runtime.state.said, runtime.state.error], ['', 'down']);
});

// ── the page's own objects ────────────────────────────────────────────────

test('source cannot name __proto__', () => {
  for (const source of ['a = { b: 1 }\n! "Go" { a.__proto__.p = 1 }', 'a = { b: "" }\n? a.__proto__.b', '__proto__ = 1\n## 1', 'a = { "__proto__": 1 }\n## 1'])
    assert.match(errorsOf(source), /"__proto__" cannot be used as a name/, source);
});

test('a program cannot write to Object.prototype, or read from it', async () => {
  const { runtime } = start();
  const steps = [{ op: 'set', path: '/a/__proto__/polluted', value: 'yes' }];
  runtime.load({ state: { a: {} }, tools: [{ name: 'go', kind: 'state', steps }], ui: {} });
  await runtime.run('go', {});
  try {
    assert.equal(({} as any).polluted, undefined);
  } finally {
    delete (Object.prototype as any).polluted;
  }
  runtime.load({ state: { a: {} }, tools: [{ name: 'go', kind: 'state', steps: [{ op: 'set', path: '/a/constructor/prototype/polluted', value: 'yes' }] }], ui: {} });
  await runtime.run('go', {});
  try {
    assert.equal(({} as any).polluted, undefined);
  } finally {
    delete (Object.prototype as any).polluted;
  }
});

// ── opening ───────────────────────────────────────────────────────────────

test('only a plain "! name" before any section runs when the app opens', () => {
  const wipe = 'l = ["a"]\n! wipe { l = [] }\n';
  assert.equal(build(`${wipe}! wipe\n## 1`).init.length, 1);
  for (const [line, text] of [['!!! wipe', 'Wipe'], ['!- wipe', 'Wipe'], ['!-? wipe', 'Wipe'], ['=== soft\n! wipe', 'Wipe']]) {
    const program = build(`${wipe}## 1\n${line}`);
    assert.equal(program.init.length, 0, line);
    assert.ok(JSON.stringify(program.ui).includes(`"text":"${text}"`), line);
  }
});

const OPENS = (title: string, prompt = 'Say hi') => `x = ""\nn = 0\n! { x <~ "${prompt}" }\n### "${title}"\n## x\n!! "More" { n += 1 }`;

test('editing the look of an app repeats no opening call and keeps its state', async () => {
  const { runtime, calls } = start(OPENS('A'));
  await calls[0].answer('hi');
  await runtime.run('more', {});
  for (const title of ['Ab', 'Abc', 'Abcd']) runtime.edit(build(OPENS(title)), 20);
  await settle(60);
  assert.equal(calls.length, 1);
  assert.deepEqual([runtime.state.x, runtime.state.n], ['hi', 1]);
});

test('an answer on its way when the look is edited still arrives', async () => {
  const { runtime, calls } = start(OPENS('A'));
  runtime.edit(build(OPENS('Ab')), 20);
  await calls[0].answer('hi');
  assert.equal(runtime.state.x, 'hi');
});

test('editing what happens on opening runs it once, after a pause', async () => {
  const { runtime, calls } = start(OPENS('A'));
  await calls[0].answer('hi');
  for (const prompt of ['Say h', 'Say he', 'Say hello']) runtime.edit(build(OPENS('A', prompt)), 20);
  await settle(60);
  assert.deepEqual(calls.map((c) => c.prompt), ['Say hi', 'Say hello']);
  await calls[1].answer('hello');
  assert.equal(runtime.state.x, 'hello');
});

test('a value the opening steps read counts as editing them; an unrelated one does not', async () => {
  const source = (city: string, n: number) => `city = "${city}"\nx = ""\nn = ${n}\n! { x <~ "About {city}" }\n? city\n! "More" { n += 1 }`;
  const { runtime, calls } = start(source('Paris', 1));
  runtime.edit(build(source('Paris', 2)), 20);
  await settle(60);
  assert.equal(calls.length, 1);
  assert.equal(runtime.state.n, 2);
  runtime.edit(build(source('Rome', 2)), 20);
  await settle(60);
  assert.deepEqual(calls.map((c) => c.prompt), ['About Paris', 'About Rome']);
});

test('an edit that stops compiling cancels the opening call that was waiting', async () => {
  const { runtime, calls } = start(OPENS('A'));
  runtime.edit(build(OPENS('A', 'Say h')), 20);
  runtime.hold();
  await settle(60);
  assert.equal(calls.length, 1);
});

test('typing into an empty page also waits for the pause', async () => {
  const { runtime, calls } = start();
  runtime.edit(build(OPENS('A', 'S')), 20);
  runtime.edit(build(OPENS('A', 'Sa')), 20);
  await settle(60);
  assert.deepEqual(calls.map((c) => c.prompt), ['Sa']);
});

// ── answers that arrive late ──────────────────────────────────────────────

const LIST = 'xs = [{ t: "A", s: "" }, { t: "B", s: "" }, { t: "C", s: "" }]\n* xs\n  ## t\n  ## s\n  ! "Ask" { item.s <~ "about {t}" }\n  ! "Drop" { xs -= item }';
const at = (runtime: any, i: number) => ({ item: runtime.state.xs[i], itemPath: `/xs/${i}`, index: i });

test('an answer lands on the item it was asked for, though the list has moved', async () => {
  const { runtime, calls } = start(LIST);
  const done = runtime.run('ask', at(runtime, 1));
  await runtime.run('drop', at(runtime, 0));
  await calls[0].answer('about B');
  await done;
  assert.deepEqual(runtime.state.xs, [{ t: 'B', s: 'about B' }, { t: 'C', s: '' }]);
});

test('an answer for an item that is gone is dropped', async () => {
  const { runtime, calls } = start(LIST);
  const done = runtime.run('ask', at(runtime, 2));
  await runtime.run('drop', at(runtime, 2));
  await calls[0].answer('about C');
  await done;
  assert.deepEqual(runtime.state.xs.map((x: any) => x.t), ['A', 'B']);
  assert.equal(runtime.state.error, '');
});

test('an item copied by a sort is still found', async () => {
  const { runtime, calls } = start(`${LIST}\n! "Flip" { xs = sort(xs, t, "desc") }`);
  const done = runtime.run('ask', at(runtime, 0));
  await runtime.run('flip', {});
  await calls[0].answer('about A');
  await done;
  assert.deepEqual(runtime.state.xs.map((x: any) => x.s), ['', '', 'about A']);
});

test('steps after a wait in a branch still write to the right item', async () => {
  const { runtime, calls } = start('ok = yes\nxs = [{ t: "A", s: "", n: 0 }, { t: "B", s: "", n: 0 }]\n* xs\n  ## t\n  ## s\n  ! "Ask" {\n    ok -> item.s <~ "about {t}"\n    item.n = 5\n  }\n  ! "Drop" { xs -= item }');
  const done = runtime.run('ask', at(runtime, 1));
  await runtime.run('drop', at(runtime, 0));
  await calls[0].answer('b');
  await done;
  assert.deepEqual(runtime.state.xs, [{ t: 'B', s: 'b', n: 5 }]);
});

test('an answer for the app before this one is ignored', async () => {
  const { runtime, calls } = start('x = "old"\n! "Ask" { x <~ "first"  x <~ "second" }\n## x\nundoable -> ! "Undo" undo');
  const done = runtime.run('ask', {});
  runtime.load(build('y = "new"\n? y\n! "Go" { y = "went" }\nundoable -> ! "Undo" undo'));
  await calls[0].answer('late');
  await done;
  assert.equal(calls.length, 1);
  assert.equal(runtime.state.undoable, false);
  assert.equal('x' in runtime.state, false);
});

// ── undo ──────────────────────────────────────────────────────────────────

const UNDO = '\nundoable -> ! "Undo" undo';

test('what the app loaded as it opened is not something to undo', async () => {
  const { runtime, calls } = start(`rows = ""\n! { rows <~ "load" }\n## rows${UNDO}`);
  await calls[0].answer('loaded');
  assert.equal(runtime.state.undoable, false);
});

test('undo takes back what the action changed, and nothing else', async () => {
  const { runtime, calls } = start(`rows = ""\nl = ["a"]\nnote = ""\n! { rows <~ "load" }\n## rows\n? note\n! "Clear" { l = [] }\n* l\n  ## item${UNDO}`);
  await runtime.run('clear', {});
  await calls[0].answer('loaded');
  runtime.handle('set:/note', 'typed since');
  await runtime.run('undo', {});
  assert.deepEqual([runtime.state.l, runtime.state.rows, runtime.state.note], [['a'], 'loaded', 'typed since']);
  assert.equal(runtime.state.undoable, false);
});

// ── the person's data ─────────────────────────────────────────────────────

test('numbers too long to hold exactly stay text', () => {
  const ids = ['12345678901234567', '12345678901234568'];
  assert.deepEqual(parseTable(`id,n\n${ids[0]},1\n${ids[1]},2`, 'a.csv'), [{ id: ids[0], n: 1 }, { id: ids[1], n: 2 }]);
  assert.deepEqual(parseTable(`[{"id":${ids[0]},"n":1.5},{"id":${ids[1]},"n":2}]`, 'a.json'), [{ id: ids[0], n: 1.5 }, { id: ids[1], n: 2 }]);
});

test('this repository is described only when the request is about it', () => {
  for (const request of ['Plan the budget for our kitchen project', 'a checklist for this project', 'track my data usage', 'a form for my customer data']) assert.equal(describeData(request), request);
  for (const request of ['show relationships in my data', 'a map of this repo', 'who changes our repository', 'this git repo as a graph']) assert.match(describeData(request), /repo-changes\.json/, request);
});

test('an item replaced in a branch is still the item afterwards', async () => {
  const { runtime } = start('ok = yes\nxs = ["a", "b"]\n* xs\n  ## item\n  ! "Go" {\n    ok -> item = "x"\n    item = "y"\n  }');
  await runtime.run('go', { item: 'b', itemPath: '/xs/1', index: 1 });
  assert.deepEqual(runtime.state.xs, ['a', 'y']);
});

// ── names ─────────────────────────────────────────────────────────────────

const pressed = (program: any, text: string) => {
  const find = (n: any): any => (!n || typeof n !== 'object' ? undefined : n.props?.text === text ? n : Object.values(n).map(find).find(Boolean));
  return find(program.ui).events.click;
};

test('actions whose names look alike each run their own steps', async () => {
  const { runtime } = start('a = 0\nb = 0\n! addItem { a += 1 }\n! add_item { b += 1 }\n! both {\n  add_item\n  add_item\n}\n## a\n## b\n!! "One" addItem\n! "Two" add_item\n! "Both" both');
  await runtime.run(pressed(runtime.program, 'Two'), {});
  assert.deepEqual([runtime.state.a, runtime.state.b], [0, 1]);
  await runtime.run(pressed(runtime.program, 'One'), {});
  await runtime.run(pressed(runtime.program, 'Both'), {});
  assert.deepEqual([runtime.state.a, runtime.state.b], [1, 3]);
});

test('an action may share a name with a tool the compiler makes', async () => {
  const { runtime, calls } = start('ok = yes\nx = ""\nn = 0\n! first { ok -> x <~ "ask" }\n! step { n += 1 }\n! on_open { n += 10 }\n! { n += 100 }\n## n\n## x\n! "First" first\n! "Step" step');
  assert.equal(runtime.state.n, 100);
  await runtime.run(pressed(runtime.program, 'Step'), {});
  assert.deepEqual([runtime.state.n, calls.length], [101, 0]);
});

test('defining an action twice is an error', () => {
  assert.match(errorsOf('n = 0\n! go { n += 1 }\n! go { n += 2 }\n## n\n! "Go" go'), /line 3:1: the action "go" is already defined/);
});
