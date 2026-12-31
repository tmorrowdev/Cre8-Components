// @ts-check
/**
 * Template expansion: a program's `ui` plus the current state in, a plain cre8
 * A2UI spec out.
 *
 * The output is an ordinary nested ComponentSpec, so cre8-wc's own validator,
 * differ, surface model and renderer take it from there. Everything this file
 * adds lives in four places:
 *
 *   prop values   { "$bind": "/ptr" }, { "$expr": … }, "text with {{/ptr}}"
 *   text nodes    "Total: {{/total}}", { "$expr": … }
 *   content lists { "$each": "/todos", "where": …, "node": {…}, "empty": [...] }
 *                 { "$if": …, "then": {…} | [...], "else": {…} | [...] }
 *   handlers      inside $each, "remove_todo" becomes "remove_todo|/todos/2|2"
 *                 so the tool knows which item fired it.
 */

import { evaluate, readRef, resolvePath } from './expr.js';

/**
 * @typedef {import('./expr.js').Scope} Scope
 * @typedef {{ component: string, props?: Record<string, unknown>, children?: unknown[], slots?: Record<string, unknown[]>, events?: Record<string, unknown> }} Node
 * @typedef {{ validate?: boolean, errors?: string[] }} ExpandOptions
 */

export const HANDLER_SEPARATOR = '|';

/**
 * Expand a program's ui into a concrete spec.
 * @param {unknown} ui @param {Scope} scope @param {ExpandOptions} [options]
 * @returns {Node}
 */
export function expand(ui, scope, options = {}) {
  const out = expandChild(ui, scope, options, '$');
  if (out.length !== 1 || typeof out[0] !== 'object') {
    throw new Error('ui must expand to exactly one root component (wrap lists and conditionals in a container)');
  }
  return /** @type {Node} */ (out[0]);
}

/**
 * @param {unknown} child @param {Scope} scope @param {ExpandOptions} options @param {string} at
 * @returns {Array<Node | string>}
 */
function expandChild(child, scope, options, at) {
  try {
    if (typeof child === 'string') return [String(evaluate(child, scope) ?? '')];
    if (typeof child === 'number' || typeof child === 'boolean') return [String(child)];
    if (!child || typeof child !== 'object' || Array.isArray(child)) {
      throw new Error(`expected a component, a string, $each or $if; got ${JSON.stringify(child)}`);
    }
    const o = /** @type {Record<string, unknown>} */ (child);
    if ('$each' in o) return expandEach(o, scope, options, at);
    if ('$if' in o) return expandIf(o, scope, options, at);
    if ('$expr' in o) return [String(evaluate(o.$expr, scope) ?? '')];
    if (typeof o.component !== 'string') throw new Error('a node needs a "component" tag name');
    return [expandNode(/** @type {Node} */ (o), scope, options, at)];
  } catch (error) {
    if (!options.validate) throw error;
    options.errors?.push(`${at}: ${/** @type {Error} */ (error).message}`);
    return [];
  }
}

/**
 * @param {Record<string, unknown>} o @param {Scope} scope @param {ExpandOptions} options @param {string} at
 * @returns {Array<Node | string>}
 */
function expandEach(o, scope, options, at) {
  if (typeof o.$each !== 'string') throw new Error('$each must be a "/pointer" (or "$item/…") to an array in state');
  if (!o.node || typeof o.node !== 'object') throw new Error('$each needs a "node" template');
  const listPath = resolvePath(o.$each, scope);
  const raw = readRef(listPath, scope);
  const list = Array.isArray(raw) ? raw : [];

  /** @type {Array<Node | string>} */
  const out = [];
  list.forEach((item, index) => {
    /** @type {Scope} */
    const itemScope = { ...scope, item, index, itemPath: `${listPath}/${index}`, outerPath: scope.itemPath };
    if (o.where !== undefined && !evaluate(o.where, itemScope)) return;
    out.push(...expandChild(o.node, itemScope, options, `${at}.$each[${index}]`));
  });

  if (options.validate) {
    // An empty list in the initial state would leave the template unchecked, so
    // validation always expands it once against a blank item.
    if (list.length === 0) {
      /** @type {Scope} */
      const probe = { ...scope, item: {}, index: 0, itemPath: `${listPath}/0`, outerPath: scope.itemPath };
      if (o.where !== undefined) evaluate(o.where, probe);
      out.push(...expandChild(o.node, probe, options, `${at}.$each.node`));
    }
    if (o.empty !== undefined) out.push(...expandList(o.empty, scope, options, `${at}.$each.empty`));
    return out;
  }
  if (out.length === 0 && o.empty !== undefined) return expandList(o.empty, scope, options, `${at}.$each.empty`);
  return out;
}

/**
 * @param {Record<string, unknown>} o @param {Scope} scope @param {ExpandOptions} options @param {string} at
 * @returns {Array<Node | string>}
 */
function expandIf(o, scope, options, at) {
  const cond = evaluate(o.$if, scope);
  if (options.validate) {
    return [
      ...(o.then !== undefined ? expandList(o.then, scope, options, `${at}.then`) : []),
      ...(o.else !== undefined ? expandList(o.else, scope, options, `${at}.else`) : []),
    ];
  }
  const truthy = Array.isArray(cond) ? cond.length > 0 : Boolean(cond);
  const branch = truthy ? o.then : o.else;
  return branch === undefined ? [] : expandList(branch, scope, options, at);
}

/**
 * @param {unknown} value @param {Scope} scope @param {ExpandOptions} options @param {string} at
 * @returns {Array<Node | string>}
 */
function expandList(value, scope, options, at) {
  const items = Array.isArray(value) ? value : [value];
  return items.flatMap((c, i) => expandChild(c, scope, options, `${at}[${i}]`));
}

/**
 * @param {Node} node @param {Scope} scope @param {ExpandOptions} options @param {string} at
 * @returns {Node}
 */
function expandNode(node, scope, options, at) {
  /** @type {Node} */
  const out = { component: node.component };

  if (node.props !== undefined) {
    if (!node.props || typeof node.props !== 'object' || Array.isArray(node.props)) {
      throw new Error('props must be an object');
    }
    /** @type {Record<string, unknown>} */
    const props = {};
    for (const [key, value] of Object.entries(node.props)) {
      const v = resolvePropValue(value, scope);
      if (v !== undefined) props[key] = v;
    }
    out.props = props;
  }

  if (node.events !== undefined) out.events = rewriteEvents(node.events, scope);

  if (node.children !== undefined) {
    if (!Array.isArray(node.children)) throw new Error('children must be an array');
    out.children = node.children.flatMap((c, i) => expandChild(c, scope, options, `${at}.children[${i}]`));
  }
  if (node.slots !== undefined) {
    if (!node.slots || typeof node.slots !== 'object' || Array.isArray(node.slots)) {
      throw new Error('slots must be an object of arrays');
    }
    /** @type {Record<string, unknown[]>} */
    const slots = {};
    for (const [name, list] of Object.entries(node.slots)) {
      if (!Array.isArray(list)) throw new Error(`slots.${name} must be an array`);
      slots[name] = list.flatMap((c, i) => expandChild(c, scope, options, `${at}.slots.${name}[${i}]`));
    }
    out.slots = slots;
  }
  return out;
}

/** @param {unknown} value @param {Scope} scope */
function resolvePropValue(value, scope) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const o = /** @type {Record<string, unknown>} */ (value);
    if (typeof o.$bind === 'string') {
      const v = readRef(o.$bind, scope);
      return v === undefined ? o.default : clone(v);
    }
    if ('$expr' in o) return clone(evaluate(o.$expr, scope));
  }
  const v = evaluate(value, scope);
  return v === undefined ? undefined : clone(v);
}

/** @param {unknown} events @param {Scope} scope */
function rewriteEvents(events, scope) {
  if (!events || typeof events !== 'object' || Array.isArray(events)) throw new Error('events must be an object');
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [name, binding] of Object.entries(events)) {
    if (typeof binding === 'string') out[name] = tagHandler(binding, scope);
    else if (binding && typeof binding === 'object' && typeof (/** @type {any} */ (binding).handler) === 'string') {
      out[name] = { ...binding, handler: tagHandler(/** @type {any} */ (binding).handler, scope) };
    } else out[name] = binding;
  }
  return out;
}

/** @param {string} handler @param {Scope} scope */
function tagHandler(handler, scope) {
  if (!scope.itemPath) return handler;
  return [handler, scope.itemPath, String(scope.index ?? 0), ...(scope.outerPath ? [scope.outerPath] : [])].join(HANDLER_SEPARATOR);
}

/**
 * Undo tagHandler: the tool (or "set:" target) plus which list item fired it.
 * @param {string} handler
 * @returns {{ name: string, itemPath?: string, index?: number, outerPath?: string }}
 */
export function parseHandler(handler) {
  const [name, itemPath, index, outerPath] = handler.split(HANDLER_SEPARATOR);
  return itemPath ? { name, itemPath, index: Number(index), ...(outerPath ? { outerPath } : {}) } : { name };
}

/**
 * Every handler name the ui can emit, with whether it sits inside a $each.
 * @param {unknown} ui
 * @returns {Array<{ handler: string, inList: boolean }>}
 */
export function collectHandlers(ui) {
  /** @type {Array<{ handler: string, inList: boolean }>} */
  const found = [];
  /** @param {unknown} n @param {boolean} inList */
  const walk = (n, inList) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach((c) => walk(c, inList));
    const o = /** @type {Record<string, any>} */ (n);
    if ('$each' in o) {
      walk(o.node, true);
      walk(o.empty, inList);
      return;
    }
    if ('$if' in o) {
      walk(o.then, inList);
      walk(o.else, inList);
      return;
    }
    if (o.events && typeof o.events === 'object') {
      for (const b of Object.values(o.events)) {
        const h = typeof b === 'string' ? b : b && typeof b === 'object' ? b.handler : undefined;
        if (typeof h === 'string') found.push({ handler: h, inList });
      }
    }
    walk(o.children, inList);
    if (o.slots && typeof o.slots === 'object') Object.values(o.slots).forEach((s) => walk(s, inList));
  };
  walk(ui, false);
  return found;
}

/** @template T @param {T} v @returns {T} */
function clone(v) {
  if (v === null || typeof v !== 'object') return v;
  return JSON.parse(JSON.stringify(v));
}
