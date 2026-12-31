/**
 * Telos against the A2UI JSON it replaced: the same requests, model and
 * renderer, two languages.
 *
 *   build   each language's own build loop writes every app (time, tokens, rejections)
 *   use     a tester model does one task in each finished app and says whether it worked
 *   judge   blind: scores for each app, then pairs side by side in both orders
 *   report  the summary
 *
 * Needs the gateway, the site and Google Chrome. Stages keep their results in
 * .eval/, so one can be run again alone: npm run eval -- judge report
 */

import Anthropic from '@anthropic-ai/sdk';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from 'playwright';

process.env.CRE8_RUNTIME_EFFORT ??= 'none';
const { BUILD_EFFORT, BUILD_MODEL, CRE8_WC_DIR, GATEWAY_KEY, GATEWAY_URL, PACKAGE_DIR, PORT } = await import('../src/config.js');

/** The last commit whose build agent wrote A2UI JSON. */
const A2UI_COMMIT = 'b00b5554';
const OUT = path.join(PACKAGE_DIR, '.eval');
const SITE = `http://127.0.0.1:${PORT}`;
const REPEATS = Number(process.env.EVAL_REPEATS ?? 2);
const TESTER = 'gpt-6-luna';
const JUDGE = process.env.EVAL_JUDGE ?? 'gpt-6.2-sol';
const LANGUAGES = ['a2ui', 'telos'] as const;
const CRITERIA = ['fit', 'clarity', 'looks'] as const;

type Language = (typeof LANGUAGES)[number];
interface Ask { id: string; set: 'shared' | 'beyond'; ask: string; task: string; expect: string }
interface Built { key: string; id: string; set: string; ask: string; language: Language; repeat: number; error?: string; firstLine?: number; accepted?: number; rejected: number; lookups: number; turns?: number; inputTokens?: number; cachedTokens?: number; outputTokens?: number; cost?: number; program?: Record<string, unknown>; written?: string; rejections: string[] }
interface Used { works: boolean; why: string; steps: string[]; pageErrors: string[]; overflow: number; blank: boolean }
type Scores = Record<(typeof CRITERIA)[number], number> & { why: string };
interface Pair { id: string; set: string; repeat: number; votes: Record<string, string>[]; winner: Record<string, string>; why: string[] }

const asks: Ask[] = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'evals/requests.json'), 'utf8')).filter((a: Ask) => !process.env.EVAL_ONLY || process.env.EVAL_ONLY.split(',').includes(a.id));
const file = (name: string) => path.join(OUT, name);
const save = (name: string, value: unknown) => fs.writeFileSync(file(name), JSON.stringify(value, null, 1));
const load = <T>(name: string): T => JSON.parse(fs.readFileSync(file(name), 'utf8'));

async function pool<T, R>(items: T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]);
    }
  }));
  return out;
}

// ── build ─────────────────────────────────────────────────────────────────

/** The committed JSON builder, changed only in how it calls the model: same gateway, no thinking. */
function restoreA2ui(): string {
  const dir = file('a2ui');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: PACKAGE_DIR, encoding: 'utf8' }).trim();
  const tar = execFileSync('git', ['archive', A2UI_COMMIT, 'packages/cre8-runtime/src', 'packages/cre8-runtime/core', 'packages/cre8-runtime/package.json'], { cwd: root, maxBuffer: 1e8 });
  // Its imports expect the design system beside it.
  if (!fs.existsSync(file('cre8-wc'))) fs.symlinkSync(CRE8_WC_DIR, file('cre8-wc'));
  execFileSync('tar', ['-x', '--strip-components=2', '-C', dir], { input: tar });
  const target = path.join(dir, 'src/generate.ts');
  let source = fs.readFileSync(target, 'utf8');
  for (const [from, to] of [
    ["        betas: ['server-side-fallback-2026-07-01'],\n        fallbacks: 'default',\n", ''],
    ["        thinking: { type: 'adaptive', display: 'summarized' },\n        output_config: { effort: BUILD_EFFORT },\n", "        thinking: { type: 'disabled' },\n"],
  ]) {
    if (!source.includes(from)) throw new Error(`The A2UI builder is not as expected: ${from}`);
    source = source.replace(from, to);
  }
  fs.writeFileSync(target, source);
  return target;
}

async function build() {
  if (BUILD_EFFORT !== 'none') throw new Error('The A2UI builder is run without thinking, so run Telos the same way: CRE8_RUNTIME_EFFORT=none');
  process.env.CRE8_WC_DIR = CRE8_WC_DIR;
  process.env.CRE8_RUNTIME_MODEL = BUILD_MODEL;
  const builders = { a2ui: (await import(restoreA2ui())).buildProgram, telos: (await import('../src/generate.js')).buildProgram };
  const client = new Anthropic({ baseURL: GATEWAY_URL, apiKey: GATEWAY_KEY, authToken: null });
  const info = await (await fetch(`${GATEWAY_URL}/model/info`, { headers: { authorization: `Bearer ${GATEWAY_KEY}` } })).json() as { data: { model_name: string; model_info: Record<string, number> }[] };
  const price = info.data.find((m) => m.model_name === BUILD_MODEL)!.model_info;

  // One of each first, unmeasured, so neither language pays for a cold prompt cache.
  await Promise.all(LANGUAGES.map((l) => builders[l]({ client, request: 'A counter with plus and minus', emit: () => {} })));

  const jobs = Array.from({ length: REPEATS }, (_, repeat) => asks.flatMap((a, i) => ((i + repeat) % 2 ? [...LANGUAGES] : [...LANGUAGES].reverse()).map((language) => ({ ...a, language, repeat })))).flat();
  save('builds.json', await pool(jobs, 8, async ({ id, set, ask, language, repeat }): Promise<Built> => {
    const b: Built = { key: `${id}-${language}-${repeat}`, id, set, ask, language, repeat, rejected: 0, lookups: 0, rejections: [] };
    const start = performance.now();
    const at = () => +((performance.now() - start) / 1000).toFixed(2);
    const args = new Map<string, string>();
    const emit = (e: Record<string, any>) => {
      if (e.type === 'TOOL_CALL_START') {
        if (e.toolCallName !== 'submit_program') b.lookups++;
        else {
          b.firstLine ??= at();
          args.set(e.toolCallId, '');
        }
      } else if (e.type === 'TOOL_CALL_ARGS' && args.has(e.toolCallId)) args.set(e.toolCallId, args.get(e.toolCallId) + e.delta);
      else if (e.type === 'TOOL_CALL_RESULT' && args.has(e.toolCallId)) {
        if (e.content === 'accepted') b.written = args.get(e.toolCallId);
        else {
          b.rejected++;
          b.rejections.push(e.content);
        }
      } else if (e.type === 'STATE_SNAPSHOT') b.accepted = at();
    };
    try {
      const { program, usage } = await builders[language]({ client, request: ask, emit, signal: AbortSignal.timeout(180_000) });
      Object.assign(b, { program, turns: usage.turns, inputTokens: usage.inputTokens, cachedTokens: usage.cacheReadTokens, outputTokens: usage.outputTokens });
      b.cost = usage.inputTokens * price.input_cost_per_token + usage.cacheReadTokens * price.cache_read_input_token_cost + usage.outputTokens * price.output_cost_per_token;
    } catch (error) {
      b.error = String(error).slice(0, 300);
    }
    console.log(`  ${b.key.padEnd(18)} ${b.error ?? `${b.accepted}s, ${b.outputTokens} tokens, ${b.rejected} rejected`}`);
    return b;
  }));
}

// ── asking a model ────────────────────────────────────────────────────────

type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
const picture = (name: string): Part => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${fs.readFileSync(file(`shots/${name}.png`)).toString('base64')}` } });
const text = (value: string): Part => ({ type: 'text', text: value });
const shape = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

async function ask<T>(model: string, system: string, content: Part[], schema: object, effort: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${GATEWAY_URL}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${GATEWAY_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model, reasoning_effort: effort, messages: [{ role: 'system', content: system }, { role: 'user', content }], response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } } }),
      signal: AbortSignal.timeout(90_000),
    });
    if (res.ok) return JSON.parse(((await res.json()) as any).choices[0].message.content);
    if (attempt >= 3) throw new Error(`${model}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
}

// ── use ───────────────────────────────────────────────────────────────────

const NEXT = shape({
  thought: { type: 'string', description: 'What the page shows now, with the numbers that matter, and what is left to do.' },
  action: { type: 'string', enum: ['click', 'fill', 'select', 'press', 'finish'] },
  ref: { type: 'string', description: 'The element, e.g. e12. Empty when finishing.' },
  value: { type: 'string', description: 'Text to fill (dates as YYYY-MM-DD), option label to select, or key to press. Otherwise empty.' },
  works: { type: 'boolean', description: 'Only when finishing: did the app do what was expected?' },
});
const TESTER_RULES = `You test a small web app by using it as a person would. You see the page as an accessibility tree; [ref=e12] names an element. Take one step at a time towards the task. When the task is done, or clearly cannot be done, finish: works is true only if the page itself now shows what was expected. Work out expected numbers from what the page showed. Do not judge looks. If a step fails, try another way before giving up.`;

async function open(page: Page, program: unknown) {
  await page.goto(`${SITE}/view.html?library=cre8`);
  await page.waitForFunction(() => (window as any).telos);
  await page.evaluate((p) => (window as any).telos.runtime.load(p), program as any);
  await page.waitForTimeout(1200);
  // Pictures are made as the page opens.
  await page.waitForFunction(() => !document.querySelector('#surface [data-state=waiting]'), null, { timeout: 40_000 }).catch(() => {});
}
const shoot = async (page: Page, name: string) => {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.screenshot({ path: file(`shots/${name}.png`), fullPage: true, clip: { x: 0, y: 0, width: 1200, height: Math.min(Math.max(height, 500), 2000) } });
};

async function use() {
  fs.mkdirSync(file('shots'), { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  const builds = load<Built[]>('builds.json').filter((b) => b.program);
  const results = await pool(builds, 8, async (b): Promise<[string, Used]> => {
    const goal = asks.find((a) => a.id === b.id)!;
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    const used: Used = { works: false, why: 'Ran out of steps.', steps: [], pageErrors: [], overflow: 0, blank: false };
    page.on('pageerror', (e) => used.pageErrors.push(String(e).slice(0, 200)));
    try {
      await open(page, b.program);
      used.blank = (await page.locator('#surface').innerText()).trim().length < 10;
      await shoot(page, `${b.key}-first`);
      for (let step = 0; step < 16; step++) {
        const tree = (await page.ariaSnapshot({ mode: 'ai' })).slice(0, 14_000);
        const next = await ask<{ thought: string; action: string; ref: string; value: string; works: boolean }>(TESTER, TESTER_RULES, [text(`The person asked for: ${goal.ask}\n\nTask: ${goal.task}\nExpected: ${goal.expect}\n\nSteps so far:\n${used.steps.join('\n') || '(none)'}\n\nThe page now:\n${tree}`)], NEXT, 'low');
        if (next.action === 'finish') {
          used.works = next.works;
          used.why = next.thought;
          break;
        }
        let outcome = 'ok';
        try {
          const target = page.locator(`aria-ref=${next.ref}`);
          if (next.action === 'click') await target.click();
          else if (next.action === 'fill') await target.fill(next.value);
          else if (next.action === 'select') await target.selectOption({ label: next.value });
          else await target.press(next.value);
        } catch (error) {
          outcome = `failed: ${String(error).split('\n')[0].slice(0, 160)}`;
        }
        used.steps.push(`${next.thought} → ${next.action} ${next.ref} ${next.value} (${outcome})`);
        await page.waitForTimeout(250);
      }
      await shoot(page, `${b.key}-used`);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(400);
      used.overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth));
    } catch (error) {
      used.why = `The test stopped: ${String(error).slice(0, 200)}`;
    }
    await context.close();
    console.log(`  ${b.key.padEnd(18)} ${used.works ? 'works' : `FAILS  ${used.why.slice(0, 140)}`}`);
    return [b.key, used];
  });
  await browser.close();
  save('used.json', Object.fromEntries(results));
}

// ── judge ─────────────────────────────────────────────────────────────────

const JUDGE_RULES = `You are a demanding product designer reviewing small web apps made from one-line requests. All use the same component library, so judge what was composed, not the brand. For each app you see it when it first opens and after someone used it.
fit: does it cover what was asked, with nothing missing and nothing pointless?
clarity: is it obvious what matters, what to do first and what happened?
looks: hierarchy, spacing, alignment, balance. Would you be glad to ship it?
The tester's steps were not chosen by the app, so do not mark an app down if little changed between its two pictures. Longer or busier is not better. Give reasons you can point at in the pictures.`;

async function judge() {
  const builds = load<Built[]>('builds.json').filter((b) => b.program && fs.existsSync(file(`shots/${b.key}-used.png`)));
  const views = (b: Built) => [text('When it opens:'), picture(`${b.key}-first`), text('After use:'), picture(`${b.key}-used`)];
  const mark = { type: 'integer', enum: [1, 2, 3, 4, 5] };
  const side = { type: 'string', enum: ['A', 'B', 'tie'] };
  const pairs = builds.filter((b) => b.language === 'a2ui').flatMap((a) => {
    const s = builds.find((b) => b.language === 'telos' && b.id === a.id && b.repeat === a.repeat);
    return s ? [{ a, s }] : [];
  });
  const [scores, compared] = await Promise.all([
    pool(builds, 8, async (b) => [b.key, await ask<Scores>(JUDGE, JUDGE_RULES, [text(`The request: ${b.ask}\n\nScore this app from 1 (poor) to 5 (excellent).`), ...views(b)], shape({ why: { type: 'string' }, fit: mark, clarity: mark, looks: mark }), 'low')] as const),
    pool(pairs, 4, async ({ a, s }): Promise<Pair> => {
      // Each pair is judged twice with the sides swapped; a side wins only if it wins from both.
      const rounds = await Promise.all([[a, s], [s, a]].map(async ([A, B]) => {
        const v = await ask<Record<string, string>>(JUDGE, JUDGE_RULES, [text(`The request: ${a.ask}\n\nWhich app is better on each point, and which would you ship? Say "tie" only if you cannot choose.\n\nApp A.`), ...views(A), text('App B.'), ...views(B)], shape({ why: { type: 'string' }, fit: side, clarity: side, looks: side, overall: side }), 'low');
        const name = (x: string) => (x === 'A' ? A.language : x === 'B' ? B.language : 'tie');
        return { why: `(A is ${A.language}, B is ${B.language}) ${v.why}`, fit: name(v.fit), clarity: name(v.clarity), looks: name(v.looks), overall: name(v.overall) } as Record<string, string>;
      }));
      const winner = Object.fromEntries([...CRITERIA, 'overall'].map((c) => [c, rounds[0][c] === rounds[1][c] ? rounds[0][c] : 'tie']));
      return { id: a.id, set: a.set, repeat: a.repeat, votes: rounds.map(({ why: _, ...v }) => v), winner, why: rounds.map((r) => r.why) };
    }),
  ]);
  save('scores.json', Object.fromEntries(scores));
  save('pairs.json', compared);
}

// ── report ────────────────────────────────────────────────────────────────

function report() {
  const builds = load<Built[]>('builds.json');
  const used = load<Record<string, Used>>('used.json');
  const scores = load<Record<string, Scores>>('scores.json');
  const pairs = load<Pair[]>('pairs.json');
  const mean = (xs: (number | undefined)[]) => { const n = xs.filter((x): x is number => x !== undefined); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : NaN; };
  const lines = [`Model ${BUILD_MODEL}, no thinking, ${REPEATS} builds of each request. Judge ${JUDGE}, tester ${TESTER}.`];
  for (const set of ['shared', 'beyond']) {
    const of = (l: Language) => builds.filter((b) => b.language === l && b.set === set);
    if (!of('a2ui').length) continue;
    const row = (label: string, value: (bs: Built[]) => string) => lines.push(`| ${label} | ${value(of('a2ui'))} | ${value(of('telos'))} |`);
    const share = (test: (b: Built) => boolean) => (bs: Built[]) => `${bs.filter(test).length} of ${bs.length}`;
    lines.push('', set === 'shared' ? '## Requests both languages can serve' : '## Requests that need pages or connections', '', '| | A2UI JSON | Telos |', '|---|---|---|');
    row('Built at all', share((b) => !!b.program));
    row('Accepted first time', share((b) => !!b.program && !b.rejected));
    row('Task worked when used', share((b) => !!used[b.key]?.works));
    row('Page errors', share((b) => !!used[b.key]?.pageErrors.length));
    row('Overflows a phone', share((b) => (used[b.key]?.overflow ?? 0) > 0));
    row('Seconds to first line', (bs) => mean(bs.map((b) => b.firstLine)).toFixed(1));
    row('Seconds to accepted', (bs) => mean(bs.map((b) => b.accepted)).toFixed(1));
    row('Tokens written', (bs) => mean(bs.map((b) => b.outputTokens)).toFixed(0));
    row('Tokens read', (bs) => mean(bs.map((b) => b.inputTokens! + b.cachedTokens!)).toFixed(0));
    row('Cost, cents', (bs) => (100 * mean(bs.map((b) => b.cost))).toFixed(2));
    for (const c of CRITERIA) row(`Judge: ${c} (1–5)`, (bs) => mean(bs.map((b) => scores[b.key]?.[c])).toFixed(2));
    const ps = pairs.filter((p) => p.set === set);
    lines.push('', `Side by side (${ps.length} pairs, each judged in both orders)`, '', '| | A2UI JSON | Telos | No clear winner |', '|---|---|---|---|');
    for (const c of [...CRITERIA, 'overall']) lines.push(`| ${c} | ${['a2ui', 'telos', 'tie'].map((w) => ps.filter((p) => p.winner[c] === w).length).join(' | ')} |`);
  }
  fs.writeFileSync(file('report.md'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}

const stages = { build, use, judge, report };
fs.mkdirSync(OUT, { recursive: true });
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(stages);
for (const name of wanted) {
  if (!(name in stages)) throw new Error(`No stage "${name}": choose from ${Object.keys(stages).join(', ')}`);
  console.log(`${name}…`);
  await stages[name as keyof typeof stages]();
}
