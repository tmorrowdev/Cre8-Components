// @ts-check
/**
 * Running the tools a program defines.
 *
 * A tool is data. Three kinds:
 *
 *   state  steps that change the program's state, written in the expression
 *          language (expr.js). Runs in the browser, instantly.
 *   llm    a prompt template and an output schema. The server asks a model and
 *          the JSON it returns lands at `resultPath`, then `then` steps run.
 *   http   a GET to one of the allowlisted public APIs (hosts.js), proxied by
 *          the server. Same `resultPath` / `then` shape.
 *
 * Steps: set, append, prepend, remove, removeWhere, toggle, increment, merge,
 * call (another tool), if, guard (stop with a message unless a condition holds).
 */

import { evaluate, interpolate, resolvePath } from './expr.js';
import { parsePointer, pointerGet, pointerRemove, pointerSet } from './pointer.js';

export const TOOL_KINDS = ['state', 'llm', 'http'];
export const STEP_OPS = ['set', 'append', 'prepend', 'remove', 'removeWhere', 'toggle', 'increment', 'merge', 'call', 'if', 'guard', 'undo', 'say', 'copy', 'save'];
const MAX_CALL_DEPTH = 6;

/**
 * @typedef {import('./expr.js').Scope} Scope
 * @typedef {{ op: string, path?: string, value?: unknown, by?: unknown, where?: unknown, tool?: string, cond?: unknown, then?: Step[], else?: Step[], message?: unknown, file?: string }} Step
 * @typedef {{ name: string, description?: string, kind: 'state'|'llm'|'http', steps?: Step[], prompt?: string, output?: Record<string, unknown>, url?: string, resultPath?: string, loadingPath?: string, errorPath?: string, then?: Step[] }} ToolDef
 * @typedef {{ title?: string, state?: Record<string, unknown>, derived?: Record<string, unknown>, tools?: ToolDef[], init?: string[], every?: { seconds: number, tool: string }[], ui: unknown }} Program
 * @typedef {{
 *   llm: (request: { tool: string, prompt: string, output?: Record<string, unknown> }) => Promise<unknown>,
 *   http: (url: string) => Promise<unknown>,
 * }} Services
 * @typedef {{
 *   program: Program,
 *   state: Record<string, unknown>,
 *   services: Services,
 *   commit: () => void,
 *   effects?: { undo: () => void, say: (text: string) => void, copy: (text: string) => void, save: (value: unknown, file: string) => void },
 *   log?: (entry: { tool: string, kind: string, ok: boolean, message?: string, ms?: number }) => void,
 *   touched?: Set<string>,
 *   waits?: number,
 * }} RunContext
 */

class GuardStop extends Error {}
/** A called tool stopped or failed and has said why; the tools that called it stop too. */
class Stopped extends GuardStop {}

/** Write to state, noting which part of it this run changed. @param {RunContext} ctx @param {string} path @param {unknown} value */
function write(ctx, path, value) {
  ctx.touched?.add(parsePointer(path)[0]);
  pointerSet(ctx.state, path, value);
}

/**
 * Remember which things a pointer passes through ("/days/1/tasks/2"), and find
 * them again after a wait: lists may have been added to, cut, sorted or copied.
 * @param {Record<string, unknown>} state @param {string | undefined} path @returns {() => string | undefined}
 */
function follow(state, path) {
  if (!path) return () => path;
  const tokens = parsePointer(path);
  const met = tokens.map((_, i) => pointerGet(state, pointer(tokens.slice(0, i + 1))));
  return () => {
    const now = [...tokens];
    for (let i = 0; i < tokens.length; i++) {
      const list = pointerGet(state, pointer(now.slice(0, i)));
      if (!Array.isArray(list)) continue;
      const was = met[i];
      const text = JSON.stringify(was);
      const same = (/** @type {unknown} */ v) => JSON.stringify(v) === text;
      let at = was !== null && typeof was === 'object' ? list.indexOf(was) : -1;
      if (at < 0) at = Number(tokens[i]) in list && same(list[Number(tokens[i])]) ? Number(tokens[i]) : list.findIndex(same);
      if (at < 0) return undefined;
      now[i] = String(at);
    }
    return pointer(now);
  };
}
/** @param {string[]} tokens */
const pointer = (tokens) => tokens.map((t) => `/${t.replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');

/**
 * Hold on to a scope's item across a wait. The scope that comes back points at
 * where the item is now, or says it is gone. Without a wait nothing else can
 * have moved it.
 * @param {RunContext} ctx @param {Scope} scope @returns {() => Scope}
 */
function keepPlace(ctx, scope) {
  const { state, waits } = ctx;
  const item = follow(state, scope.itemPath);
  const outer = follow(state, scope.outerPath);
  return () => {
    if (ctx.waits === waits) return scope;
    const itemPath = item();
    const index = itemPath && itemPath !== scope.itemPath ? Number(parsePointer(itemPath).at(-1)) : scope.index;
    return { ...scope, itemPath, outerPath: outer(), index, gone: scope.gone || (!!scope.itemPath && !itemPath) };
  };
}
/** A write to an item that is gone has nowhere to land. @param {string | undefined} path @param {Scope} scope */
const lost = (path, scope) => !!scope.gone && /^\$(item|up)(\/|$)/.test(path ?? '');

/** Recompute `derived` values into state, in declaration order. @param {Program} program @param {Record<string, unknown>} state */
export function applyDerived(program, state) {
  for (const [pointer, expr] of Object.entries(program.derived ?? {})) {
    try {
      pointerSet(state, pointer, evaluate(expr, { state }));
    } catch {
      // A derived value that cannot be computed yet (missing input) stays as it was.
    }
  }
}

/**
 * Run one tool by name.
 * @param {RunContext} ctx @param {string} name @param {Partial<Scope>} [extra] @param {number} [depth]
 */
export async function runTool(ctx, name, extra = {}, depth = 0) {
  if (depth > MAX_CALL_DEPTH) throw new Error(`tool calls nested deeper than ${MAX_CALL_DEPTH}`);
  const tool = (ctx.program.tools ?? []).find((t) => t.name === name);
  if (!tool) throw new Error(`no tool named "${name}"`);
  /** @type {Scope} */
  let scope = { ...extra, state: ctx.state };
  const errorPath = tool.errorPath ?? '/error';
  const started = Date.now();

  try {
    if (tool.kind === 'state') {
      // A tool that can refuse (guard) owns the error line; clear its last refusal.
      if ((tool.steps ?? []).some((s) => s.op === 'guard')) pointerSet(ctx.state, errorPath, '');
      await runSteps(ctx, tool.steps ?? [], scope, depth);
      ctx.log?.({ tool: name, kind: tool.kind, ok: true, ms: Date.now() - started });
      return;
    }

    if (tool.loadingPath) pointerSet(ctx.state, resolvePath(tool.loadingPath, scope), true);
    pointerSet(ctx.state, errorPath, '');
    ctx.commit();

    const place = keepPlace(ctx, scope);
    ctx.waits = (ctx.waits ?? 0) + 1;
    let result;
    try {
      if (tool.kind === 'llm') {
        const prompt = interpolate(tool.prompt ?? '', scope);
        // A model would make up what it says there.
        if (/^\s*https?:\/\/\S+\s*$/.test(prompt)) throw new Error('This app can only open a web address that is written out in it.');
        result = await ctx.services.llm({ tool: name, prompt, output: tool.output });
      } else if (tool.kind === 'http') {
        result = await ctx.services.http(interpolate(tool.url ?? '', scope, encodeURIComponent));
      } else {
        throw new Error(`unknown tool kind "${tool.kind}"`);
      }
    } finally {
      scope = place();
    }

    /** @type {Scope} */
    const resultScope = { ...scope, state: ctx.state, result };
    if (tool.resultPath && !lost(tool.resultPath, scope)) write(ctx, resolvePath(tool.resultPath, resultScope), result);
    await runSteps(ctx, tool.then ?? [], resultScope, depth);
    ctx.log?.({ tool: name, kind: tool.kind, ok: true, ms: Date.now() - started });
  } catch (error) {
    const message = /** @type {Error} */ (error).message;
    if (!(error instanceof GuardStop)) {
      ctx.log?.({ tool: name, kind: tool.kind, ok: false, message, ms: Date.now() - started });
    }
    if (!(error instanceof Stopped)) pointerSet(ctx.state, errorPath, message);
    if (depth > 0) throw new Stopped(message);
  } finally {
    if (tool.loadingPath && tool.kind !== 'state' && !lost(tool.loadingPath, scope)) {
      try {
        pointerSet(ctx.state, resolvePath(tool.loadingPath, scope), false);
      } catch {
        /* reported above */
      }
    }
    ctx.commit();
  }
}

/** @param {RunContext} ctx @param {Step[]} steps @param {Scope} scope @param {number} depth */
async function runSteps(ctx, steps, scope, depth) {
  for (const step of steps) {
    const s = { ...scope, state: ctx.state };
    if (lost(step.path, s)) continue;
    switch (step.op) {
      case 'set':
        write(ctx, resolvePath(need(step.path), s), copy(evaluate(step.value, s)));
        break;
      case 'append':
      case 'prepend': {
        const p = resolvePath(need(step.path), s);
        const list = pointerGet(ctx.state, p);
        const next = Array.isArray(list) ? [...list] : [];
        const value = copy(evaluate(step.value, s));
        if (step.op === 'append') next.push(value);
        else next.unshift(value);
        write(ctx, p, next);
        break;
      }
      case 'remove': {
        const p = resolvePath(need(step.path), s);
        ctx.touched?.add(parsePointer(p)[0]);
        pointerRemove(ctx.state, p);
        break;
      }
      case 'removeWhere': {
        const p = resolvePath(need(step.path), s);
        const list = pointerGet(ctx.state, p);
        if (Array.isArray(list)) {
          write(
            ctx,
            p,
            list.filter((item, index) => !evaluate(step.where, { ...s, item, index, itemPath: `${p}/${index}`, outerPath: s.itemPath }))
          );
        }
        break;
      }
      case 'toggle': {
        const p = resolvePath(need(step.path), s);
        write(ctx, p, !pointerGet(ctx.state, p));
        break;
      }
      case 'increment': {
        const p = resolvePath(need(step.path), s);
        const by = step.by === undefined ? 1 : Number(evaluate(step.by, s)) || 0;
        write(ctx, p, (Number(pointerGet(ctx.state, p)) || 0) + by);
        break;
      }
      case 'merge': {
        const p = resolvePath(need(step.path), s);
        const current = pointerGet(ctx.state, p);
        const value = evaluate(step.value, s);
        write(ctx, p, { ...(isObject(current) ? current : {}), ...(isObject(value) ? copy(value) : {}) });
        break;
      }
      case 'call': {
        const place = keepPlace(ctx, scope);
        await runTool(ctx, need(step.tool, 'tool'), { item: s.item, itemPath: s.itemPath, outerPath: s.outerPath, index: s.index, event: s.event, gone: s.gone }, depth + 1);
        scope = place();
        break;
      }
      case 'if': {
        const place = keepPlace(ctx, scope);
        await runSteps(ctx, truthy(evaluate(step.cond, s)) ? step.then ?? [] : step.else ?? [], scope, depth);
        scope = place();
        break;
      }
      case 'undo':
        ctx.effects?.undo();
        break;
      case 'say':
      case 'copy':
        ctx.effects?.[step.op](String(evaluate(step.value, s) ?? ''));
        break;
      case 'save':
        ctx.effects?.save(evaluate(step.value, s), step.file ?? 'download.txt');
        break;
      case 'guard':
        if (!truthy(evaluate(step.cond, s))) {
          throw new GuardStop(String(evaluate(step.message ?? 'Check the form and try again.', s)));
        }
        break;
      default:
        throw new Error(`unknown step op "${step.op}"`);
    }
  }
}

/** @param {unknown} v @param {string} [what] @returns {string} */
function need(v, what = 'path') {
  if (typeof v !== 'string' || !v) throw new Error(`step is missing "${what}"`);
  return v;
}
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** @param {unknown} v */
const truthy = (v) => (Array.isArray(v) ? v.length > 0 : Boolean(v));
/** @template T @param {T} v @returns {T} */
const copy = (v) => (v === null || typeof v !== 'object' ? v : JSON.parse(JSON.stringify(v)));
