/**
 * A2UI Express through Google's SDK, and the conversion to cre8: the
 * catalog files are current, the prompt's example passes every check and
 * streams statement by statement, mistakes come back as plain errors, and an
 * accepted app survives the trip back to Express for an edit.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { ExpressReader, assemble, catalogMap, decompileSurface } from '../src/express.ts';
import { EXAMPLE_RESPONSE } from '../src/prompt.ts';
import { applyMessages, createSurface, surfaceToProgram } from '../core/a2ui-v1.js';
import { PKG } from './helpers.ts';

function read(text: string, chunk = 19) {
  const batches: unknown[][] = [];
  let narration = '';
  const reader = new ExpressReader({ messages: (m) => batches.push(m), narration: (t) => (narration += t) });
  for (let i = 0; i < text.length; i += chunk) reader.feed(text.slice(i, i + chunk));
  reader.close();
  return { reader, batches, narration };
}

/** A surface from bare component definitions, for converter tests. */
function surfaceOf(components: Array<Record<string, unknown>>, dataModel: Record<string, unknown> = {}) {
  return applyMessages(createSurface(), [{ version: '1.0', createSurface: { surfaceId: 'app', catalogId: catalogMap.catalogId, components, dataModel } }]);
}

test('the generated catalog files match their source', () => {
  execFileSync(process.execPath, [path.join(PKG, 'scripts/build-catalog.mjs'), '--check'], { stdio: 'pipe' });
});

test('the prompt example streams statement by statement and passes every check', () => {
  const { reader, batches, narration } = read(EXAMPLE_RESPONSE);
  assert.ok(batches.length >= 10, `expected many batches, got ${batches.length}`);
  assert.equal(reader.blockErrors.length, 0);
  assert.equal(narration.includes('<a2ui>'), false);
  const out = assemble(reader);
  assert.ok(out.ok, out.ok ? '' : out.errors.join('\n'));
  assert.equal(out.program.title, 'To-do list');
  assert.equal(reader.summary(), "A to-do list with a running count of what's left and a button to clear finished tasks.");
});

test('the converter: templates, item bindings, when, two-way binding and slots', () => {
  const { reader } = read(EXAMPLE_RESPONSE);
  const { ui, state } = surfaceToProgram(reader.surface, catalogMap);
  assert.equal(ui.component, 'cre8-layout-container');
  const card = ui.children[0];
  assert.equal(card.component, 'cre8-card');
  assert.deepEqual(Object.keys(card.slots).sort(), ['default', 'footer', 'header']);
  assert.deepEqual(card.slots.header[0].children, ['To-do list']);

  const [entry, alert, tasks, empty] = card.slots.default;
  const field = entry.children[0].children[0];
  assert.deepEqual(field.props.value, { $bind: '/draft' });
  assert.deepEqual(field.events, { input: 'set:/draft' });
  assert.deepEqual(alert.$if, { $ref: '/error' });
  assert.deepEqual(alert.then.children, ['{{/error}}']);

  const each = tasks.then.children[0];
  assert.equal(each.$each, '/todos');
  assert.deepEqual(each.node.props, { label: { $bind: '$item/title' }, checked: { $bind: '$item/done' } });
  assert.deepEqual(each.node.events, { change: 'set:$item/done' });
  assert.deepEqual(empty.$if, { $ref: '/noTodos' });
  assert.equal(state.todos.length, 2);
});

test('the converter: a bound value with its own action writes first, then runs the tool', () => {
  const s = surfaceOf([
    { id: 'root', component: 'Cre8Field', label: 'Search', value: { '@path': '/q' }, on_input: { event: { name: 'search' } } },
  ]);
  const { ui, errors } = surfaceToProgram(s, catalogMap);
  assert.deepEqual(errors, []);
  assert.deepEqual(ui.events, { input: 'set:/q+search' });
});

test('the converter: nested templates read the inner item, @index reads the row', () => {
  const s = surfaceOf([
    { id: 'root', component: 'Cre8List', children: { componentId: 'group', path: '/groups' } },
    { id: 'group', component: 'Cre8ListItem', children: ['label', 'inner'] },
    { id: 'label', component: 'Text', text: { '@path': 'name' } },
    { id: 'inner', component: 'Cre8List', children: { componentId: 'leaf', path: 'items' } },
    { id: 'leaf', component: 'Cre8ListItem', children: ['n'] },
    { id: 'n', component: 'Text', text: { '@call': '@index' } },
  ]);
  const { ui, errors } = surfaceToProgram(s, catalogMap);
  assert.deepEqual(errors, []);
  const group = ui.children[0];
  assert.equal(group.$each, '/groups');
  assert.equal(group.node.children[0], '{{$item/name}}');
  assert.equal(group.node.children[1].children[0].$each, '$item/items');
  assert.equal(group.node.children[1].children[0].node.children[0], '{{$index}}');
});

test('the converter: missing pieces are skipped while streaming and reported at the end', () => {
  const s = surfaceOf([{ id: 'root', component: 'Cre8LayoutContainer', children: ['later'] }]);
  assert.deepEqual(surfaceToProgram(s, catalogMap, { partial: true }).errors, []);
  assert.match(surfaceToProgram(s, catalogMap).errors.join(), /no component has the id "later"/);
});

test('the converter: functions other than @index come back as a plain error', () => {
  const s = surfaceOf([{ id: 'root', component: 'Cre8Badge', text: { '@call': 'formatCurrency', args: { value: 3 } } }]);
  assert.match(surfaceToProgram(s, catalogMap).errors.join(), /formatCurrency isn't supported; compute the value with "derived"/);
});

test('updateDataModel and updateComponents change the surface in place', () => {
  const s = surfaceOf([{ id: 'root', component: 'Cre8Badge', text: 'a' }], { n: 1 });
  applyMessages(s, [
    { version: '1.0', updateDataModel: { surfaceId: 'app', path: '/n', value: 2 } },
    { version: '1.0', updateComponents: { surfaceId: 'app', components: [{ id: 'root', component: 'Cre8Badge', text: 'b' }] } },
    { version: '1.0', updateDataModel: { surfaceId: 'other', path: '/n', value: 9 } },
  ]);
  assert.equal(s.dataModel.n, 2);
  assert.equal(s.components.get('root')!.text, 'b');
});

test('a catalog mistake is rejected by the SDK with the allowed values', () => {
  const { reader } = read(EXAMPLE_RESPONSE.replace('type="title-large"', 'type="h2"'));
  const out = assemble(reader);
  assert.equal(out.ok, false);
  assert.match((out as { errors: string[] }).errors.join(), /'h2' is not a valid enum choice.*title-large/);
});

test('a missing or broken tools block is reported', () => {
  const noTools = read(EXAMPLE_RESPONSE.replace(/<tools>[\s\S]*<\/tools>/, ''));
  assert.match((assemble(noTools.reader) as { errors: string[] }).errors.join(), /<tools>…<\/tools> JSON block is missing/);
  const broken = read(EXAMPLE_RESPONSE.replace('<tools>{', '<tools>{,'));
  assert.match((assemble(broken.reader) as { errors: string[] }).errors.join(), /<tools> is not valid JSON/);
});

test('an accepted app goes back to Express and compiles to the same program', () => {
  const first = read(EXAMPLE_RESPONSE);
  const out = assemble(first.reader);
  assert.ok(out.ok);
  const express = decompileSurface(out.a2ui);
  const tools = /<tools>[\s\S]*<\/tools>/.exec(EXAMPLE_RESPONSE)![0];
  const again = read(`<a2ui>\n${express}\n</a2ui>\n${tools}`);
  const out2 = assemble(again.reader);
  assert.ok(out2.ok, out2.ok ? '' : out2.errors.join('\n'));
  assert.deepEqual(out2.program.ui, out.program.ui);
  assert.deepEqual(out2.program.state, out.program.state);
});
