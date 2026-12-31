// @ts-check
/**
 * validateProgram — the gate every generated program passes before it reaches
 * a browser. It collects every problem it can find (not just the first), each
 * with a path, because the errors go straight back to the model for a repair.
 *
 * Three layers:
 *   1. Shape: title, state, derived, tools, init, ui.
 *   2. Behaviour: tool names, step ops, expressions, allowlisted http hosts,
 *      and that every handler the ui emits names a real tool or a "set:" target.
 *   3. UI: the ui is expanded against the initial state (every $each and $if
 *      branch included) and run through cre8-wc's own validateSpec, so a spec
 *      the cre8 renderer would reject never ships.
 */

import { checkExpr } from './expr.js';
import { DATA_ADDRESS, HTTP_HOSTS, httpHostAllowed } from './hosts.js';
import { STEP_OPS, TOOL_KINDS, applyDerived } from './tools.js';
import { collectHandlers, expand } from './template.js';
import { validateSpec } from './cre8.js';

const NAME = /^[a-z][a-z0-9_]{0,47}$/;
const MAX_ERRORS = 25;

/**
 * @param {unknown} input
 * @param {import('../../cre8-wc/a2ui/types.js').RegisteredCatalog} catalog
 * @returns {{ ok: true, program: import('./tools.js').Program } | { ok: false, errors: string[] }}
 */
export function validateProgram(input, catalog) {
  /** @type {string[]} */
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['program must be a JSON object'] };
  }
  const program = /** @type {Record<string, any>} */ (input);

  if (typeof program.title !== 'string' || !program.title.trim()) errors.push('title: give the app a short title');
  if (program.state !== undefined && !isObject(program.state)) errors.push('state: must be an object');
  if (program.derived !== undefined) {
    if (!isObject(program.derived)) errors.push('derived: must be an object of "/pointer": expression');
    else {
      for (const [ptr, expr] of Object.entries(program.derived)) {
        if (!ptr.startsWith('/')) errors.push(`derived: key "${ptr}" must be a "/pointer"`);
        checkExpr(expr, `derived["${ptr}"]`, errors);
      }
    }
  }

  // ── tools ──────────────────────────────────────────────────────────────
  const tools = program.tools ?? [];
  /** @type {Set<string>} */
  const names = new Set();
  if (!Array.isArray(tools)) errors.push('tools: must be an array');
  else {
    tools.forEach((tool, i) => {
      const at = `tools[${i}]`;
      if (!isObject(tool)) return errors.push(`${at}: must be an object`);
      const t = /** @type {Record<string, any>} */ (tool);
      if (typeof t.name !== 'string' || !NAME.test(t.name)) errors.push(`${at}.name: use snake_case, e.g. "add_item"`);
      else if (names.has(t.name)) errors.push(`${at}.name: "${t.name}" is defined twice`);
      else names.add(t.name);
      if (!TOOL_KINDS.includes(t.kind)) errors.push(`${at}.kind: must be one of ${TOOL_KINDS.join(', ')}`);
      if (t.kind === 'state' && !Array.isArray(t.steps)) errors.push(`${at}.steps: a state tool needs a steps array`);
      if (t.kind === 'llm') {
        if (typeof t.prompt !== 'string' || !t.prompt.trim()) errors.push(`${at}.prompt: an llm tool needs a prompt`);
        else checkExpr(t.prompt, `${at}.prompt`, errors);
        if (!isObject(t.output) || t.output.type !== 'object') {
          errors.push(`${at}.output: give a JSON Schema with "type": "object" for the result`);
        }
        if (!t.resultPath && !t.then) errors.push(`${at}: set resultPath or then, or the result goes nowhere`);
      }
      if (t.kind === 'http') {
        if (typeof t.url !== 'string') errors.push(`${at}.url: an http tool needs a url`);
        else {
          checkExpr(t.url, `${at}.url`, errors);
          const literalBase = t.url.split('{{')[0];
          const host = /^https:\/\/([^/?#]+)/.exec(literalBase)?.[1];
          if (!DATA_ADDRESS.test(t.url) && (!host || !httpHostAllowed(`https://${host}/`))) {
            errors.push(`${at}.url: the host must be written literally and be one of ${Object.keys(HTTP_HOSTS).join(', ')}`);
          }
        }
        if (!t.resultPath && !t.then) errors.push(`${at}: set resultPath or then, or the result goes nowhere`);
      }
      for (const key of ['resultPath', 'loadingPath', 'errorPath']) {
        if (t[key] !== undefined && (typeof t[key] !== 'string' || !/^(\/|\$item|\$up)/.test(t[key]))) {
          errors.push(`${at}.${key}: must be a "/pointer"`);
        }
      }
      if (t.steps !== undefined) checkSteps(t.steps, `${at}.steps`, errors);
      if (t.then !== undefined) checkSteps(t.then, `${at}.then`, errors);
    });
  }

  // Calls must point at real tools.
  if (Array.isArray(tools)) {
    tools.forEach((t, i) => walkSteps(t?.steps ?? [], (s, at) => {
      if (s.op === 'call' && !names.has(s.tool)) errors.push(`tools[${i}].${at}: calls unknown tool "${s.tool}"`);
    }));
  }

  if (program.init !== undefined) {
    if (!Array.isArray(program.init)) errors.push('init: must be an array of tool names');
    else program.init.forEach((n, i) => !names.has(n) && errors.push(`init[${i}]: unknown tool "${n}"`));
  }

  if (program.every !== undefined) {
    if (!Array.isArray(program.every)) errors.push('every: must be an array');
    else for (const e of program.every) if (!names.has(e?.tool) || !(e.seconds >= 0.2)) errors.push('every: needs a tool and at least 0.2 seconds');
  }

  // ── handlers ───────────────────────────────────────────────────────────
  if (program.ui === undefined) errors.push('ui: missing');
  else {
    for (const { handler, inList } of collectHandlers(program.ui)) {
      if (handler.startsWith('set:')) {
        const target = handler.slice(4);
        if (!target.startsWith('/') && !/^\$(item|up)/.test(target)) {
          errors.push(`handler "${handler}": "set:" needs a "/pointer" or "$item/…" target`);
        } else if (/^\$(item|up)/.test(target) && !inList) {
          errors.push(`handler "${handler}": "$item" only works inside $each`);
        }
      } else if (!names.has(handler)) {
        errors.push(`handler "${handler}" is not a tool name. Define a tool called "${handler}" or use "set:/pointer"`);
      }
    }

    // ── ui against cre8-wc's validator ─────────────────────────────────
    const state = structuredCloneSafe(isObject(program.state) ? program.state : {});
    applyDerived(/** @type {any} */ (program), state);
    /** @type {string[]} */
    const expandErrors = [];
    try {
      const spec = expand(program.ui, { state }, { validate: true, errors: expandErrors });
      errors.push(...expandErrors);
      try {
        validateSpec(/** @type {any} */ (spec), catalog, '$');
      } catch (e) {
        errors.push(`ui ${/** @type {Error} */ (e).message}`);
      }
    } catch (e) {
      errors.push(...expandErrors, `ui: ${/** @type {Error} */ (e).message}`);
    }
  }

  if (errors.length) return { ok: false, errors: errors.slice(0, MAX_ERRORS) };
  return { ok: true, program: /** @type {any} */ (program) };
}

/** @param {unknown} steps @param {string} at @param {string[]} errors */
function checkSteps(steps, at, errors) {
  if (!Array.isArray(steps)) return errors.push(`${at}: must be an array`);
  steps.forEach((step, i) => {
    const here = `${at}[${i}]`;
    if (!isObject(step)) return errors.push(`${here}: must be an object`);
    const s = /** @type {Record<string, any>} */ (step);
    if (!STEP_OPS.includes(s.op)) return errors.push(`${here}.op: must be one of ${STEP_OPS.join(', ')}`);
    const needsPath = !['call', 'if', 'guard', 'undo', 'say', 'copy', 'save'].includes(s.op);
    if (needsPath && (typeof s.path !== 'string' || !/^(\/|\$item|\$up)/.test(s.path))) {
      errors.push(`${here}.path: needs a "/pointer" or "$item/…"`);
    }
    if (s.op === 'call' && typeof s.tool !== 'string') errors.push(`${here}.tool: name the tool to call`);
    if (s.op === 'if') {
      if (!('cond' in s)) errors.push(`${here}.cond: missing`);
      checkSteps(s.then ?? [], `${here}.then`, errors);
      if (s.else !== undefined) checkSteps(s.else, `${here}.else`, errors);
    }
    if (s.op === 'guard' && !('cond' in s)) errors.push(`${here}.cond: missing`);
    for (const key of ['value', 'by', 'where', 'cond', 'message']) if (key in s) checkExpr(s[key], `${here}.${key}`, errors);
  });
}

/** @param {any} steps @param {(s: any, at: string) => void} visit @param {string} [at] */
function walkSteps(steps, visit, at = 'steps') {
  if (!Array.isArray(steps)) return;
  steps.forEach((s, i) => {
    if (!isObject(s)) return;
    visit(s, `${at}[${i}]`);
    if (s.op === 'if') {
      walkSteps(s.then, visit, `${at}[${i}].then`);
      walkSteps(s.else, visit, `${at}[${i}].else`);
    }
  });
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
function isObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** @param {Record<string, unknown>} v */
function structuredCloneSafe(v) {
  return JSON.parse(JSON.stringify(v));
}
