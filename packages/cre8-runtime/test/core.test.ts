import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate, FUNCTION_NAMES } from '../core/expr.js';
import { expand, parseHandler } from '../core/template.js';
import { applyDerived, runTool } from '../core/tools.js';
import { validateProgram } from '../core/validate.js';
import { catalog, clone, example } from './helpers.ts';

const EXAMPLES = ['tip-calculator', 'todo-list', 'weather', 'study-buddy'];

test('expressions: refs, templates and functions', () => {
  const state = { items: [{ price: 2, done: true }, { price: 3, done: false }], name: 'Ada' };
  assert.equal(evaluate('Hi {{/name}}', { state }), 'Hi Ada');
  assert.deepEqual(evaluate('{{/items/0}}', { state }), { price: 2, done: true });
  assert.equal(evaluate({ $fn: 'sum', args: [{ $ref: '/items' }, 'price'] }, { state }), 5);
  assert.equal(evaluate({ $fn: 'count', args: [{ $ref: '/items' }, 'done', false] }, { state }), 1);
  assert.equal(evaluate({ $ref: '$item/price' }, { state, item: { price: 9 } }), 9);
  assert.throws(() => evaluate({ $fn: 'eval', args: ['1'] }, { state }), /unknown function/);
  assert.ok(!FUNCTION_NAMES.includes('eval'));
});

test('templates: $each, $if, $bind and handler tagging', () => {
  const ui = {
    component: 'cre8-list',
    children: [
      { $each: '/todos', where: { $fn: 'not', args: [{ $ref: '$item/hidden' }] },
        node: { component: 'cre8-list-item', events: { click: 'pick' }, children: ['{{$item/title}}'] } },
      { $if: { $ref: '/none' }, then: { component: 'cre8-list-item', children: ['never'] } },
    ],
  };
  const spec = expand(ui, { state: { todos: [{ title: 'a' }, { title: 'b', hidden: true }, { title: 'c' }] } });
  assert.equal(spec.children?.length, 2);
  assert.deepEqual(spec.children?.[1], { component: 'cre8-list-item', events: { click: 'pick|/todos/2|2' }, children: ['c'] });
  assert.deepEqual(parseHandler('pick|/todos/2|2'), { name: 'pick', itemPath: '/todos/2', index: 2 });
});

for (const name of EXAMPLES) {
  test(`example "${name}" passes validation`, () => {
    const r = validateProgram(example(name).program, catalog);
    assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  });
}

test('validation explains what to fix', () => {
  const bad = {
    title: 'Bad',
    state: {},
    tools: [{ name: 'fetch_it', kind: 'http', url: 'https://example.com/x', resultPath: '/x' }],
    ui: {
      component: 'cre8-card',
      children: ['body text'],
      slots: { footer: [{ component: 'cre8-button', children: ['Go'], events: { click: 'go_now' } }] },
    },
  };
  const r = validateProgram(bad, catalog);
  assert.equal(r.ok, false);
  const all = r.ok ? '' : r.errors.join('\n');
  assert.match(all, /host must be written literally/);
  assert.match(all, /handler "go_now" is not a tool name/);
  assert.match(all, /does not accept/);
});

test('todo tools: add, guard, toggle, remove, clear', async () => {
  const program = clone(example('todo-list').program);
  const state = clone(program.state);
  const ctx = { program, state, services: { llm: async () => ({}), http: async () => ({}) }, commit: () => applyDerived(program, state) };

  await runTool(ctx, 'add_todo');
  assert.equal(state.error, 'Type a task first.');
  state.draft = '  Call the bank ';
  await runTool(ctx, 'add_todo');
  assert.equal(state.todos.length, 3);
  assert.equal(state.todos[2].title, 'Call the bank');
  assert.equal(state.draft, '');
  assert.equal(state.error, '');

  await runTool(ctx, 'toggle_todo', { itemPath: '/todos/0', item: state.todos[0], index: 0 });
  assert.equal(state.todos[0].done, true);
  await runTool(ctx, 'clear_done');
  assert.deepEqual(state.todos.map((t: { title: string }) => t.title), ['Call the bank']);
  await runTool(ctx, 'remove_todo', { itemPath: '/todos/0', item: state.todos[0], index: 0 });
  assert.equal(state.todos.length, 0);
  assert.equal(state.left, 0);
});

test('weather tools: http chain through fake services', async () => {
  const program = clone(example('weather').program);
  const state = clone(program.state);
  const urls: string[] = [];
  const http = async (url: string) => {
    urls.push(url);
    if (url.includes('geocoding')) return { results: [{ name: 'Miami', country: 'United States', latitude: 25.77, longitude: -80.19 }] };
    return { current: { temperature_2m: 27.4 }, daily: { time: ['2026-12-22', '2026-12-23'], temperature_2m_max: [28, 27], temperature_2m_min: [20, 19] } };
  };
  const ctx = { program, state, services: { llm: async () => ({}), http }, commit: () => applyDerived(program, state) };
  state.city = 'Miami';
  await runTool(ctx, 'find_place');
  assert.equal(urls.length, 2);
  assert.match(urls[1], /latitude=25.77&longitude=-80.19/);
  assert.equal(state.placeName, 'Miami, United States');
  assert.equal(state.nowText, '27°C now');
  assert.equal(state.loading, false);
  assert.deepEqual(state.chart.labels, ['2026-12-22', '2026-12-23']);

  const empty = { ...ctx, services: { ...ctx.services, http: async () => ({ results: [] }) } };
  state.forecast = null;
  await runTool(empty, 'find_place');
  assert.equal(state.error, "I couldn't find that place.");
});

test('llm tools: prompt interpolates state, result lands where asked', async () => {
  const program = clone(example('study-buddy').program);
  const state = clone(program.state);
  let seen: { prompt: string; output?: Record<string, unknown> } | undefined;
  const llm = async (req: { prompt: string; output?: Record<string, unknown> }) => {
    seen = req;
    return { questions: [{ q: 'What is 2+2?', choices: ['3', '4'], answer: '4', why: 'Arithmetic.' }] };
  };
  const ctx = { program, state, services: { llm, http: async () => ({}) }, commit: () => applyDerived(program, state) };
  await runTool(ctx, 'make_quiz');
  assert.ok(seen?.prompt.includes(state.topic));
  assert.equal(seen?.output?.type, 'object');
  assert.equal(state.quiz.questions.length, 1);
  assert.equal(state.thinking, false);
});
