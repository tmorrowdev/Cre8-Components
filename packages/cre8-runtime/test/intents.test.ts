/** The intents beyond show, ask and act: trust, consent, time, conversation; and drawing them with another library. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { plainLibrary, ROLES } from '../core/library.js';
import { fileText, ProgramRuntime } from '../core/runtime.js';
import { compileTelos } from '../core/telos.js';
import { expand } from '../core/template.js';
import { validateProgram } from '../core/validate.js';
import { catalog, PKG, telos, WC } from './helpers.ts';

const build = (source: string) => {
  const compiled = compileTelos(source);
  assert.ok(compiled.ok, compiled.ok ? '' : compiled.errors.join('\n'));
  const checked = validateProgram(compiled.program, catalog);
  assert.ok(checked.ok, checked.ok ? '' : checked.errors.join('\n'));
  return checked.program;
};
const drawn = (source: string) => {
  const program = build(source);
  const runtime = headless();
  runtime.load(program);
  return JSON.stringify(runtime.frame());
};
/** The runtime without a page: state, tools and the expanded ui. */
function headless(services: any = { llm: async () => ({}), http: async () => ({}) }) {
  const saved: string[][] = [];
  const runtime = new ProgramRuntime({ catalog, root: {} as HTMLElement, services, download: (...file: string[]) => saved.push(file) });
  runtime.mount = () => {};
  runtime.commit = () => {};
  return Object.assign(runtime, { saved });
}

const PIECES: Array<[string, string, string]> = [
  ['a reason', '^ "It fits"', 'telos-why'],
  ['confidence', 'sure = 0.62\n^ sure', 'Medium confidence, 62%'],
  ['a source', '^ "NHS" "https://www.nhs.uk"', 'telos-source'],
  ['folded sources', 's = [{ title: "NHS", url: "https://www.nhs.uk" }]\n^^ s', 'telos-fold'],
  ['a trend', 'a = 120\nb = 100\n#### a from b', '▲ 20%'],
  ['a diff', 'a = "new"\nb = "old"\n## a from b', 'telos-diff'],
  ['steps', 'p = [{ title: "A", status: "running" }]\n*steps p\n  ## title', '"stage":"now"'],
  ['a talk', 't = [{ who: "me", text: "Hi" }]\n*talk t\n  ## text', '"mine":true'],
  ['slides', 's = ["a", "b"]\n*slides s\n  ## item', 'telos-slide'],
  ['tabs', 'v = "A"\n?tabs v in ["A", "B"]', 'telos-views'],
  ['a slider', 'n = 5\n? n in 0..10 "N"', 'telos-range'],
  ['a rating', 'n = 3\n? n of 5 "N"', 'telos-rating'],
  ['several choices', 'l = []\n? l "L" in ["a", "b"]', 'telos-choices'],
  ['long text', 't = ""\n?? t "T"', 'telos-writing'],
  ['a fold', '+ "More"\n  "inside"', 'telos-fold'],
  ['a window', '++ "More"\n  "inside"', 'telos-dialog'],
  ['code', '#code "npm i"', 'telos-code'],
];
for (const [what, source, expected] of PIECES) test(`draws ${what}`, () => assert.ok(drawn(source).includes(expected), drawn(source)));

test('a joined word is a manner, a spaced one is still a name', () => {
  assert.ok(!drawn('steps = ["a"]\n* steps\n  ## item').includes('telos-steps'));
});

test('mistakes are reported by line', () => {
  for (const [source, message] of [
    ['a = 1\n!? "Go" "Sure?"', /line 2.*asks first/],
    ['t = [{ text: "Hi" }]\n*talk t\n  ## text', /line 2.*who field/],
    ['n = 1\nn > 0 -> # "x"\nevery n { n += 1 }', /line 3.*every/],
  ] as const) {
    const result = compileTelos(source);
    assert.ok(!result.ok && result.errors.some((e: string) => message.test(e)), JSON.stringify(result));
  }
});

test('an action that asks first runs only after yes, and undo brings it back', async () => {
  const runtime = headless();
  const program = build('l = ["a", "b"]\n!-? "Clear" "Removes {count(l)} items." { l = [] }\nundoable -> ! "Undo" undo');
  runtime.load(program);
  const press = (text: string) => {
    const find = (n: any): any => {
      if (!n || typeof n !== 'object') return;
      if (n.props?.text === text) return n;
      for (const child of Object.values(n)) {
        const hit = find(child);
        if (hit) return hit;
      }
    };
    const node = find(runtime.frame());
    assert.ok(node, `no "${text}" in ${JSON.stringify(runtime.frame())}`);
    return runtime.run(/^[a-z_0-9]+/.exec(JSON.stringify(node.events.click).replace(/^[^a-z]*/, ''))![0], {});
  };
  await press('Clear');
  assert.equal((runtime.state.l as unknown[]).length, 2);
  assert.ok(JSON.stringify(runtime.frame()).includes('Removes 2 items.'));
  await press('Cancel');
  await press('Clear');
  assert.equal(runtime.state.undoable, false);
  const yes = program.tools.filter((t: any) => t.name.startsWith('clear'));
  await runtime.run(yes.at(-1)!.name, {});
  assert.equal((runtime.state.l as unknown[]).length, 0);
  assert.equal(runtime.state.undoable, true);
  await press('Undo');
  assert.equal((runtime.state.l as unknown[]).length, 2);
  assert.equal(runtime.state.undoable, false);
});

test('every repeats on the clock and stops with the app', async () => {
  const runtime = headless();
  runtime.load(build('left = 9\n#### left\nevery 0.2 { left -= 1 }'));
  await new Promise((r) => setTimeout(r, 500));
  runtime.stop();
  const left = runtime.state.left;
  assert.ok(Number(left) < 9);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(runtime.state.left, left);
});

test('save writes csv that a spreadsheet will not run', async () => {
  const runtime = headless();
  const program = build('l = [{ title: "=1+1", n: -2 }]\n! "Save" { save l "l.csv" }\n* l\n  ## title');
  runtime.load(program);
  await runtime.run('save', {});
  assert.equal(runtime.saved[0][0], 'l.csv');
  assert.match(runtime.saved[0][1], /"'=1\+1","-2"/);
  assert.equal(fileText('hi', 'a.txt'), 'hi');
});

test('every cre8 role the compiler can emit is drawn by the plain library, for every example', () => {
  const source = fs.readFileSync(path.join(PKG, 'core/telos.js'), 'utf8');
  const emitted = new Set(source.match(/'cre8-[a-z-]+'/g)!.map((s) => s.slice(1, -1)));
  assert.deepEqual([...emitted].filter((role) => !ROLES.includes(role)), []);
  const plain = plainLibrary(JSON.parse(fs.readFileSync(path.join(WC, 'a2ui/catalog.json'), 'utf8')));
  for (const file of fs.readdirSync(path.join(PKG, 'examples')).filter((f) => f.endsWith('.telos'))) {
    const program = build(telos(file.replace('.telos', '')));
    const frame = plain.draw!(expand(program.ui, { state: headlessState(program) }));
    assert.ok(!JSON.stringify(frame).includes('"component":"cre8-'), file);
  }
});
function headlessState(program: any) {
  const runtime = headless();
  runtime.load({ ...program, init: [], every: [] });
  return runtime.state;
}
