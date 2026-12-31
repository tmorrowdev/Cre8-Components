/** Connected things: the & mark, the D3 drawing under it, and the tables it reads. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { FUNCTIONS } from '../core/expr.js';
import { compileTelos } from '../core/telos.js';
import { validateProgram } from '../core/validate.js';
import { describeData, parseTable, readData } from '../src/data.ts';
import { inventedData } from '../src/generate.ts';
import { runHttpTool } from '../src/services.ts';
import { catalog, telos } from './helpers.ts';

const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
const g = globalThis as Record<string, unknown>;
g.document = dom.window.document;
g.window = dom.window;
g.ResizeObserver = class {
  observe() {}
  disconnect() {}
};
const { tidy, loops, layFlow, drawLinks } = await import('../public/links/links.js' as string);

const find = (node: any, name: string): any => (!node || typeof node !== 'object' ? undefined : node.component === name ? node : Object.values(node).map((v) => find(v, name)).find(Boolean));
const compiled = (source: string) => {
  const result = compileTelos(source);
  assert.ok(result.ok, result.ok ? '' : result.errors.join('\n'));
  const checked = validateProgram(result.program, catalog);
  assert.ok(checked.ok, checked.ok ? '' : checked.errors.join('\n'));
  return checked.program;
};
const errors = (source: string) => {
  const result = compileTelos(source);
  return result.ok ? '' : result.errors.join('\n');
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('& reads who is tied to whom, by how much, in any order', () => {
  const orders = 'orders = [{ customer: "Ann", product: "Tea", qty: 2, day: 1 }]\nnow = 1\n? now in 1..3\n';
  const { props } = find(compiled(`${orders}&&&flow orders where day <= now by qty * 2 from customer to product "Who buys what"`).ui, 'telos-links');
  assert.deepEqual([props.form, props.size, props.label], ['flow', 3, 'Who buys what']);
  assert.deepEqual(props.links.$expr.to.from, { $ref: '$item/customer' });
  assert.equal(props.links.$expr.to.amount.$fn, 'mul');
  assert.equal(find(compiled('l = [{ from: "a", to: "b", visits: 3 }]\n& l by visits').ui, 'telos-links').props.unit, 'visits');
  assert.match(errors(`${orders}&web orders`), /line 4:1: each row needs a "from"/);
  assert.match(errors(`${orders}&web orders from customer to product`), /how much each row counts: by qty or by day, or by 1/);
});

test('both examples compile, and data needs its fields named and a real address', () => {
  for (const name of ['repo-map', 'checkout-flow']) compiled(telos(name));
  assert.match(errors('l = []\n! { l <~ "/data/repo-changes.json" }\n* l\n  ## "x"'), /say what each row holds/);
  assert.deepEqual(inventedData('! { l <~ "/data/made-up.json" as [{ from }] }', 'the request'), ['/data/made-up.json']);
});

test('rows become a graph: pairs add up, a web has no direction, broken rows are left out', () => {
  const rows = [{ from: 'a', to: 'b', amount: 2 }, { from: 'b', to: 'a', amount: 3 }, { from: 'a', to: null }, { from: 'a', to: 'c', amount: 0 }, { from: 'a', to: 'c', amount: 'x' }];
  assert.deepEqual(tidy('web', rows).links.map((l: any) => [l.from, l.to, l.amount]), [['a', 'b', 5]]);
  assert.equal(tidy('flow', rows).links.length, 2);
  assert.deepEqual(tidy('web', [], [{ name: 'alone', kind: 'x' }]).nodes.map((n: any) => [n.id, n.kind]), [['alone', 'x']]);
});

test('loops run back along the lightest path, and nothing in a flow falls outside it', () => {
  const graph = tidy('flow', [{ from: 'a', to: 'b', amount: 9 }, { from: 'b', to: 'c', amount: 8 }, { from: 'c', to: 'a', amount: 1 }, { from: 'c', to: 'c', amount: 2 }]);
  assert.deepEqual([...loops(graph.links)].sort(), ['["c","a"]', '["c","c"]']);
  const laid = layFlow(graph, 800, 400);
  assert.equal(laid.links.filter((l: any) => l.back).length, 2);
  for (const n of laid.nodes) assert.ok(n.x0 >= 0 && n.x1 <= 800 && n.y0 >= 0 && n.y1 <= 400 && Number.isFinite(n.y0), n.id);
  for (const l of laid.links) assert.doesNotMatch(l.d, /NaN|undefined/);
  for (const n of layFlow(graph, 340, 600, true).nodes) assert.ok(n.x0 >= 0 && n.x1 <= 340 && n.y0 >= 0 && n.y1 <= 600, `${n.id} running down`);
  const only = layFlow(tidy('flow', [], [{ name: 'one' }]), 800, 400);
  assert.ok(Number.isFinite(only.nodes[0].y0 + only.nodes[0].x0));
  assert.doesNotMatch(layFlow(tidy('flow', [{ from: 'a', to: 'a' }]), 800, 400).links[0].d, /NaN/);
});

for (const form of ['web', 'flow']) {
  test(`${form}: a filter moves what stays, pins survive it, and empty and single both draw`, async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'open' });
    const view = drawLinks(root, { still: true });
    const all = [{ from: 'a', to: 'b', amount: 3 }, { from: 'b', to: 'c', amount: 2 }, { from: 'c', to: 'd', amount: 1 }];
    view.update({ form, links: all, things: [], unit: 'visits' });
    const nodes = () => [...root.querySelectorAll('.node:not(.leaving)')] as SVGElement[];
    const node = (name: string) => nodes().find((n) => n.getAttribute('aria-label')?.startsWith(name))!;
    assert.equal(nodes().length, 4);
    assert.equal(nodes().filter((n) => n.getAttribute('tabindex') === '0').length, 1);
    const a = node('a');
    a.dispatchEvent(new dom.window.Event('click', { bubbles: true }));
    assert.deepEqual(nodes().filter((n) => n.classList.contains('dim')).map((n) => n.getAttribute('aria-label')![0]), ['c', 'd']);
    view.update({ form, links: all.slice(0, 1), things: [], unit: 'visits' });
    assert.equal(node('a'), a, 'the same element carries on');
    assert.equal(a.getAttribute('aria-pressed'), 'true');
    view.update({ form, links: all, things: [], unit: 'visits' });
    await wait(80);
    assert.equal(root.querySelectorAll('.node').length, 4, 'what comes back before it has left is kept');
    view.update({ form, links: [], things: [] });
    assert.ok(root.querySelector('.none.on'));
    view.update({ form, links: [], things: [{ name: 'solo' }] });
    assert.equal(nodes().length, 1);
    assert.ok(!root.querySelector('.none.on'));
    view.close();
  });
}

test('a CSV becomes rows with field names and numbers, and codes stay text', () => {
  const rows = parseTable('Order ID,Ship to,Total £,Zip\n7,"Lyon, FR",12.5,01234\n8,Bonn,,53111\n', 'orders.csv');
  assert.deepEqual(rows[0], { orderID: 7, shipTo: 'Lyon, FR', total: 12.5, zip: '01234' });
  assert.equal(rows[1].total, null);
  assert.equal(parseTable('{"items":[{"a":1}]}', 'x.json')[0].a, 1);
  assert.throws(() => parseTable('just words', 'x.csv'), /No rows/);
});

test('the model is told about data only when it is named or asked for, and an app can read it', async () => {
  assert.equal(describeData('a packing list'), 'a packing list');
  assert.match(describeData('show relationships in my data'), /repo-changes\.json": Parts of this repository/);
  assert.match(describeData('use "/data/repo-areas.json"'), /kind: one of "Docs and checks"/);
  assert.equal(((await runHttpTool('/data/repo-areas.json')) as unknown[]).length, readData('/data/repo-areas.json').rows.length);
  await assert.rejects(runHttpTool('/data/../package.json'), /not one this app may call/);
});

test('dates compare in order', () => {
  assert.equal(FUNCTIONS.lt('2026-02-01', '2026-11-01'), true);
  assert.equal(FUNCTIONS.gt('10', '9'), true);
  assert.equal(FUNCTIONS.gte(3, '3'), true);
});
