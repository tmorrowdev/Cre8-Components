/** Telos: what each mark becomes, how scale, touch, place and use change it, and the errors it explains. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { compileTelos } from '../core/telos.js';
import { closeOpen } from '../core/telos-parse.js';
import { evaluate } from '../core/expr.js';
import { applyDerived, runTool } from '../core/tools.js';
import { expand, parseHandler } from '../core/template.js';
import { validateProgram } from '../core/validate.js';
import { catalog, clone, telos } from './helpers.ts';

function build(source: string) {
  const compiled = compileTelos(source);
  assert.ok(compiled.ok, compiled.ok ? '' : compiled.errors.join('\n'));
  const checked = validateProgram(compiled.program, catalog);
  assert.ok(checked.ok, checked.ok ? '' : checked.errors.join('\n'));
  return compiled.program;
}
const errorsOf = (source: string) => {
  const r = compileTelos(source);
  return r.ok ? '' : r.errors.join('\n');
};
/** The first thing inside the page container. */
const ui = (source: string) => build(source).ui.children[0];

function run(source: string) {
  const program = build(source);
  const state = clone(program.state);
  applyDerived(program, state);
  const ctx = { program, state, services: { llm: async () => ({}), http: async () => ({}) }, commit: () => applyDerived(program, state) };
  return { state, tool: (name: string, scope = {}) => runTool(ctx, name, scope) };
}

for (const name of ['todo-list', 'tip-calculator', 'weather', 'study-buddy']) {
  test(`example "${name}" compiles to a valid program`, () => void build(telos(name)));
}

test('scale: more of a mark is more of the thing', () => {
  const act = (marks: string) => ui(`n = 0\n${marks} "Go" { n += 1 }`).props.variant;
  assert.deepEqual(['!', '!!', '!!!'].map(act), ['tertiary', 'secondary', 'primary']);
  const wall = (marks: string) => ui(`xs = [{ a: "x" }]\n${marks} xs\n  ## a`).props.variant;
  assert.deepEqual(['**', '***', '****'].map(wall), ['2up', '3up', '4up']);
  assert.equal(ui('# "x"').props.size, 'small');
  assert.equal(ui('### "x"').component, 'cre8-heading');
});

test('touch: a question takes its form from what it asks about', () => {
  const asked = (value: string, extra = '') => ui(`x = ${value}\n? x${extra}`);
  assert.equal(asked('""').component, 'cre8-field');
  assert.equal(asked('3').props.type, 'number');
  assert.equal(asked('no').component, 'cre8-checkbox-field');
  assert.equal(asked('"2026-12-30"').component, 'cre8-date-picker');
  assert.equal(asked('"a"', ' in ["a", "b"]').component, 'cre8-select');
  assert.equal(ui('x = "a"\n?? x in ["a", "b"]').component, 'cre8-radio-field');
});

test('touch: a shown value takes its form from what it is', () => {
  assert.equal(ui('xs = ["a", "b"]\n## xs').component, 'cre8-list');
  assert.deepEqual(ui('xs = [{ name: "a", n: 1, ok: yes }]\n## xs').props.columns.map((c: { key: string }) => c.key), ['name', 'n']);
  const chart = ui('a = [1, 2]\nb = ["x", "y"]\n## a by b');
  assert.deepEqual([chart.then[0].component, chart.else[0].component, chart.else[0].props.text], ['cre8-chart', 'telos-empty', 'No a yet']);
  assert.equal(ui('a = 1\n## a of 4').component, 'cre8-progress-meter');
});

test('place: a thumbnail holds its words, fine print follows its words, rows under a * stay columns', () => {
  const line = (source: string) => ui(source);
  assert.deepEqual(line('@ "a mug"   ## "Mug"').props, { by: 'picture' });
  assert.equal(line('@@ "a mug"   ## "Mug"').component, 'cre8-grid');
  const inside = (row: string) => line(`[\n  ${row}\n]`).slots.default[0];
  assert.deepEqual(inside('## "Clay"   # "2 votes"').props, { by: 'words' });
  assert.equal(inside('# "Tip"   # "$4"').component, 'cre8-grid');
  assert.equal(line('xs = [{ a: "x", b: "y" }]\n* xs\n  ## a   # b').node.then[0].component, 'cre8-grid');
});

test('place: header, footer, row and tone', () => {
  const card = ui('n = 0\n[\n  ### "T"\n  ## "body"\n  ! "No" { n = 0 }  !!! "Yes" { n = 1 }\n]');
  assert.equal(card.slots.header[0].children[0], 'T');
  assert.equal(card.slots.footer[0].component, 'cre8-button-group');
  assert.equal(ui('## "a"   ## "b"   ## "c"').props.variant, '3up');
  assert.equal(ui('#+ "ok"').component, 'cre8-badge');
  assert.equal(ui('##- "bad"').props.status, 'error');
  assert.equal(ui('n = 0\n!- "Delete" { n = 0 }').component, 'cre8-danger-button');
});

test('use: a name nothing changes is a formula, whatever order it is written in', () => {
  const { state } = run('total = price * count2\nprice = 4\ncount2 = 3\n## total\n? price');
  assert.equal(state.total, 12);
  assert.match(errorsOf('a = b + 1\nb = a + 1\n## a'), /worked out from itself/);
});

test('use: += and -= follow what they change', async () => {
  const { state, tool } = run(`xs = [{ n: 1, ok: no }, { n: 5, ok: yes }]
total = 0
note = "a"
! go {
  xs += { n: 9, ok: no }
  xs -= ok
  xs -= n == 1
  total += 5
  total -= 2
  note += "b"
}
## total`);
  await tool('go');
  assert.deepEqual(state.xs, [{ n: 9, ok: false }]);
  assert.equal(state.total, 3);
  assert.equal(state.note, 'ab');
});

test('actions: branches, stops and removing the item itself', async () => {
  const { state, tool } = run(`xs = [{ n: 1 }, { n: 2 }]
mood = ""
! judge { count(xs) > 1 -> mood = "many"
  else -> mood = "few" }
* xs
  ## n   ! "Remove" { xs -= item }
! "Check" { count(xs) == 0 or stop "Not empty: {count(xs)} left" }`);
  await tool('judge');
  assert.equal(state.mood, 'many');
  await tool('remove', { item: state.xs[0], itemPath: '/xs/0', index: 0 });
  assert.deepEqual(state.xs, [{ n: 2 }]);
  await tool('judge');
  assert.equal(state.mood, 'few');
  await tool('check');
  assert.equal(state.error, 'Not empty: 1 left');
});

test('expressions: per-item functions and field picks', () => {
  const { state } = run(`xs = [{ who: "a", n: 2, ok: yes }, { who: "b", n: 3, ok: no }]
sum1 = sum(xs, n * 2)
sum2 = sum(xs.n)
open = count(xs, not ok)
names = join(map(filter(xs, n > 2), who))
done = count(xs.ok)
best = first(sort(xs, n, desc)).who
label = open or "none"
## label`);
  assert.deepEqual([state.sum1, state.sum2, state.open, state.names, state.done, state.best, state.label], [10, 5, 1, 'b', 1, 'b', 1]);
});

test('errors name the line and the way out', () => {
  assert.match(errorsOf('[\n  ### "A"\n  ? drft\n]'), /line 3:5: "drft" is not defined.*define it at the top/);
  assert.match(errorsOf('[\n  ## "A"'), /line 1:1: this "\[" never closes/);
  assert.match(errorsOf('## shout("a")'), /no function "shout"/);
  assert.match(errorsOf('! "Go" nowhere'), /no action "nowhere"/);
  assert.match(errorsOf('! "Go" "javascript:alert(1)"'), /https:\/\//);
  assert.match(errorsOf('xs = [{ n: 1 }]\n* sort(xs, n)\n  ? n'), /copies/);
  assert.match(errorsOf('x = 1'), /nothing to show/);
  const two = errorsOf('## a\n## b');
  assert.ok(two.includes('"a"') && two.includes('"b"'), 'reports every unknown name at once');
});

test('$up reads the item around a nested list and nothing else', () => {
  const state = { days: [{ name: 'Mon', tasks: ['x'] }] };
  assert.equal(evaluate({ $ref: '$up/name' }, { state, item: 'x', itemPath: '/days/0/tasks/0' }), 'Mon');
  assert.throws(() => evaluate({ $ref: '$up/name' }, { state }), /outside a nested list/);
});

test('closeOpen finishes a half-written program', () => {
  assert.equal(closeOpen('[\n  ### "A"\n  ! "B" {\n    n = '), '[\n  ### "A"\n  ! "B" {\n}\n]');
});

test('scope: a list worked out inside another list still sees the item around it', () => {
  const result = compileTelos(`name = "global"
people = [{ name: "Ana" }, { name: "Bo" }]
costs = [{ by: "Ana", n: 3 }, { by: "Bo", n: 4 }, { by: "Ana", n: 5 }]
? name
** people
  ## sum(costs, if(by == name, n, 0))
  # count(costs, by == outer.name)`);
  assert.ok(result.ok, JSON.stringify(result));
  const checked = validateProgram(result.program, catalog);
  assert.ok(checked.ok, JSON.stringify(checked));
  const page = JSON.stringify(expand(checked.program.ui, { state: checked.program.state }));
  const passages = [...page.matchAll(/"cre8-text-passage".*?"children":\["(.*?)"\]/g)].map((m) => m[1]);
  assert.deepEqual(passages, ['8', '2', '4', '1']);
});

test('ask: the label may come before or after the choices', () => {
  assert.equal(ui('x = "a"\n? x "Pick" in ["a", "b"]').props.label, 'Pick');
  assert.equal(ui('x = "a"\n? x in ["a", "b"] "Pick"').props.label, 'Pick');
});

test('nesting: a board is a list of lanes, each listing the cards that belong to it', async () => {
  const source = `lanes = [{ name: "To do" }, { name: "Done" }]
cards = [{ title: "A", lane: "To do" }, { title: "B", lane: "Done" }]
last = ""
** lanes
  [
    ### name
    * cards where lane == name
      [
        ## title
        ! "Claim" { last = "{title} in {name}" }   !- "Drop" { cards -= item }
      ]
    else "Empty"
  ]
# last`;
  const program = build(source);
  const state = clone(program.state);
  const page = JSON.stringify(expand(program.ui, { state }));
  assert.ok(page.indexOf('"A"') < page.indexOf('"Done"') && page.indexOf('"Done"') < page.indexOf('"B"'));
  const handler = /claim\|[^"]*\/cards\/1[^"]*/.exec(page)![0];
  const { name, ...at } = parseHandler(handler);
  const { state: live, tool } = run(source);
  await tool(name, { ...at, item: live.cards[1] });
  assert.equal(live.last, 'B in Done');
});

test('use: outer.list -= item takes the item out of the list around it', async () => {
  const { state, tool } = run(`days = [{ sets: [{ n: 1 }, { n: 2 }] }]
* days
  [
    ### "Day"
    * sets
      ## "Set {n}"   !- "Drop" { outer.sets -= item }
  ]`);
  await tool('drop', { item: state.days[0].sets[0], itemPath: '/days/0/sets/0', outerPath: '/days/0', index: 0 });
  assert.deepEqual(state.days[0].sets, [{ n: 2 }]);
});

test('else: a chain takes the first branch that holds, on the page and in actions', async () => {
  const source = (a: number) => `a = ${a}
size = ""
? a
a > 1 -> # "over"
else a == 1 -> # "at"
else # "under"
! "Go" {
  a > 1 -> size = "over"
  else a == 1 -> size = "at"
  else size = "under"
}
# size`;
  for (const [a, word] of [[2, 'over'], [1, 'at'], [0, 'under']] as const) {
    const program = build(source(a));
    const page = JSON.stringify(expand(program.ui, { state: clone(program.state) }));
    assert.deepEqual(['over', 'at', 'under'].filter((w) => page.includes(`"${w}"`)), [word]);
    const { state, tool } = run(source(a));
    await tool('go');
    assert.equal(state.size, word);
  }
  assert.match(errorsOf('a = 1\n? a\na > 1 -> # "x"\nelse # "y"\nelse # "z"'), /line 5.*"else" follows/);
});

test('place: surfaces side by side, and an empty one is an error', () => {
  const row = ui('a = 2\n[\n  ? a "A"\n]   [\n  # "Double"\n  #### a * 2\n]');
  assert.equal(row.component, 'cre8-grid');
  assert.deepEqual(row.children.map((c: { children: Array<{ component: string }> }) => c.children[0].component), ['cre8-card', 'cre8-card']);
  assert.match(errorsOf('a = 1\n( )   [ ]\n  ## a'), /line 2:1.*is empty/);
});

test('functions: reject mirrors filter, and pow raises', () => {
  const { state } = run('xs = [{ n: 1 }, { n: 2 }, { n: 3 }]\nrest = reject(xs, n == 2)\nbig = pow(2, 10)\n## rest\n## big');
  assert.deepEqual(state.rest, [{ n: 1 }, { n: 3 }]);
  assert.equal(state.big, 1024);
});

test('text: single quotes work too, and apostrophes stay text', () => {
  const { state } = run(`n = 2\nsays = "It's {n} {plural(n, 'cat', "cats")}"\n## says`);
  assert.equal(state.says, "It's 2 cats");
});
