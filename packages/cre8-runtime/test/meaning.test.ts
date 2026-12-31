/** Source that used to compile and quietly do something else: sorting, dates, web addresses; and what the page does when it is refused. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FUNCTIONS } from '../core/expr.js';
import { HTTP_HOSTS } from '../core/hosts.js';
import { compileTelos } from '../core/telos.js';
import { applyDerived, runTool } from '../core/tools.js';
import { validateProgram } from '../core/validate.js';
import { runHttpTool } from '../src/services.ts';
import { PKG, catalog, clone } from './helpers.ts';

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
const derive = (source: string, change: object = {}) => {
  const program = build(source);
  const state: any = Object.assign(clone(program.state), change);
  applyDerived(program, state);
  return state;
};

// ── sorting ───────────────────────────────────────────────────────────────

const ITEMS = 'xs = [{ name: "b", price: 1, dueDate: "2026-02-01" }, { name: "a", price: 3, dueDate: "2026-01-01" }, { name: "c", price: 2, dueDate: "2026-03-01" }]\n';
const MENUS = `${ITEMS}key = "price"\nway = "asc"\nq = ""\nys = sort(xs, key, way)\n? key in ["price", "name", "Due date"]\n? way in ["asc", "desc"]\n? q\n## ys`;
const names = (state: any) => state.ys.map((y: any) => y.name).join('');

test('a list sorts by the field, and in the direction, the person picked', () => {
  assert.equal(names(derive(MENUS)), 'bca');
  assert.equal(names(derive(MENUS, { way: 'desc' })), 'acb');
  assert.equal(names(derive(MENUS, { key: 'name' })), 'abc');
});

test('a field can be picked by the words a menu shows for it', () => assert.equal(names(derive(MENUS, { key: 'Due date' })), 'abc'));

test('a field written out still sorts, even when something else has its name', () => {
  assert.equal(names(derive(`${ITEMS}price = "name"\nys = sort(xs, price, desc)\n? price\n## ys`)), 'acb');
  assert.equal(names(derive(`${ITEMS}ys = sort(xs, "name")\n## ys`)), 'abc');
});

test('a direction can be worked out', () => assert.equal(names(derive(`${ITEMS}up = no\nys = sort(xs, price, if(up, "asc", "desc"))\n? up\n## ys`)), 'acb'));

test('sorting by something no item has is an error', () => assert.match(errorsOf(`${ITEMS}ys = sort(xs, cost)\n## ys`), /line 2:15: .*no field "cost".*name, price, dueDate/));

test('a list searches the field the person picked', () => {
  const source = `${ITEMS}key = "name"\nq = "c"\nys = search(xs, key, q)\n? key\n? q\n## ys`;
  assert.equal(names(derive(source)), 'c');
  assert.equal(names(derive(source, { key: 'price', q: '3' })), 'a');
});

// ── dates ─────────────────────────────────────────────────────────────────

test('today is the date where the person is', (t) => {
  const zone = process.env.TZ;
  t.after(() => (zone === undefined ? delete process.env.TZ : (process.env.TZ = zone)));
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-31T02:00:00Z') });
  process.env.TZ = 'America/Los_Angeles';
  assert.equal(FUNCTIONS.today(), '2026-12-30');
  process.env.TZ = 'Asia/Tokyo';
  assert.equal(FUNCTIONS.today(), '2026-12-31');
});

// ── web addresses ─────────────────────────────────────────────────────────

/** Runs the opening steps and says which service was asked for what. */
async function asked(source: string, change: object = {}) {
  const program = build(source);
  const state: any = Object.assign(clone(program.state), change);
  const out: string[] = [];
  const services = { llm: async ({ prompt }: any) => (out.push(`llm ${prompt}`), { value: '' }), http: async (url: string) => (out.push(`http ${url}`), {}) };
  applyDerived(program, state);
  await runTool({ program, state, services, commit: () => applyDerived(program, state) }, 'go', {});
  return [...out, state.error].filter(Boolean).join('\n');
}
const GO = '\n? c\n## x\n! "Go" go';
const WIKI = 'https://en.wikipedia.org/api/rest_v1/page/summary/';

test('what the person typed is one value in an address, whatever is in it', async () => {
  const source = `c = ""\nx = ""\n! go { x <~ "https://geocoding-api.open-meteo.com/v1/search?name={c}&count=1" }${GO}`;
  assert.equal(await asked(source, { c: 'Trinidad & Tobago #1/2' }), 'http https://geocoding-api.open-meteo.com/v1/search?name=Trinidad%20%26%20Tobago%20%231%2F2&count=1');
});

test('a prompt keeps its words as they are', async () => {
  assert.equal(await asked(`c = "a & b"\nx = ""\n! go { x <~ "About {c}" }${GO}`), 'llm About a & b');
});

test('an address put together from parts is still an address', async () => {
  const want = `http ${WIKI}New%20York`;
  assert.equal(await asked(`c = "New York"\nx = ""\n! go { x <~ "${WIKI}" + c }${GO}`), want);
  assert.equal(await asked(`c = "New York"\nx = ""\nbase = "${WIKI}"\n! go { x <~ "{base}{c}" }${GO}`), want);
  assert.equal(await asked(`c = "New York"\nx = ""\nurl = "${WIKI}{c}"\n! go { x <~ url }${GO}`), want);
});

test('an address that cannot be known in advance is an error, not a prompt', () => {
  assert.match(errorsOf(`c = ""\nx = ""\nu = "${WIKI}Tea"\n! go { x <~ u }\n? u${GO}`), /line 4:13: .*written out/);
  assert.match(errorsOf(`c = ""\nx = ""\n! go { x <~ if(c == "", "${WIKI}Tea", "${WIKI}Milk") }${GO}`), /written out/);
  assert.match(errorsOf(`c = ""\nx = ""\n! go { x <~ "http://example.com" }${GO}`), /https:\/\//);
});

test('an address the person typed is not sent to a model as a prompt', async () => {
  assert.match(await asked(`c = "https://example.com/a"\nx = ""\n! go { x <~ "{c}" }${GO}`.replace('c = "https://example.com/a"', 'c = ""'), { c: 'https://example.com/a' }), /^[^\n]*web address[^\n]*$/);
});

// ── the services themselves ───────────────────────────────────────────────

test('a service that moved or cannot be reached says so', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 301, headers: { location: 'https://elsewhere.example/' } }));
  await assert.rejects(runHttpTool(`${WIKI}Tea`), /en\.wikipedia\.org has moved/);
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed');
  });
  await assert.rejects(runHttpTool(`${WIKI}Tea`), /en\.wikipedia\.org could not be reached/);
});

test('the retired country service is not offered', () => assert.ok(!('restcountries.com' in HTTP_HOSTS)));

// ── the page ──────────────────────────────────────────────────────────────

const store = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
};
const guarded = (tokens: (string | null)[] = []) => {
  const seen: string[] = [];
  return { seen, ask: () => tokens.shift() ?? null, fetch: async (_: string, init: any) => (seen.push(init.headers.authorization ?? ''), Response.json({}, { status: init.headers.authorization === 'Bearer right' ? 200 : 401 })) };
};

test('a mistyped access token is asked for again', async () => {
  const { createAccess } = await import('../public/access.js' as string);
  const s = guarded(['wrong', 'right']);
  const send = createAccess({ ...s, store: store() });
  assert.equal((await send('/x', { method: 'POST', headers: {} })).status, 200);
  assert.deepEqual(s.seen, ['', 'Bearer wrong', 'Bearer right']);
  assert.equal((await send('/x', { method: 'POST' })).status, 200);
  assert.equal(s.seen.length, 4);
});

test('declining to give a token returns the refusal, once for calls made together', async () => {
  const { createAccess } = await import('../public/access.js' as string);
  let asks = 0;
  const s = guarded();
  const send = createAccess({ ...s, ask: () => (asks++, null), store: store() });
  const answers = await Promise.all([send('/x', {}), send('/y', {})]);
  assert.deepEqual(answers.map((a: Response) => a.status), [401, 401]);
  assert.equal(asks, 1);
});

test('every shadcn chart series has a colour the theme defines, and no two look alike', async () => {
  const { seriesLook } = await import('../public/shadcn/library.js' as string);
  const theme = fs.readFileSync(path.join(PKG, 'shadcn/theme.css'), 'utf8');
  const looks = Array.from({ length: 12 }, (_, n) => seriesLook(n));
  for (const { color } of looks) assert.ok(theme.includes(`${/--[\w-]+/.exec(color)![0]}: oklch`), color);
  assert.equal(new Set(looks.map((l) => JSON.stringify(l))).size, 12);
});
