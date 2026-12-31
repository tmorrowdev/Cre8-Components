// @ts-check
/**
 * The expression language generated tools are written in.
 *
 * A model never ships code to this runtime. It ships data: literals, references
 * into state, and calls to a fixed table of pure functions. That is the same
 * line the A2UI renderer draws for UI ("handlers are names, never code"),
 * extended to behaviour. Nothing here calls eval, Function, or looks anything up
 * on a global object.
 *
 *   "Total: {{/total}}"                 string template
 *   { "$ref": "/cart/items" }           a value from state (RFC 6901 pointer)
 *   { "$ref": "$item/price" }           a value from the current list item
 *   { "$fn": "sum", "args": [ {"$ref": "/items"}, "price" ] }
 *
 *   { "$where": list, "cond": expr }     the items for which cond holds
 *   { "$map": list, "to": expr }         one value per item
 *
 * Refs: "/pointer" (state), "$item" / "$item/x", "$up/x" (the item around a
 * nested list), "$index", "$event" (the value an
 * input event carried), "$result" / "$result/x" (what an llm or http tool got back).
 */

import { pointerGet } from './pointer.js';

/**
 * @typedef {object} Scope
 * @property {Record<string, unknown>} state
 * @property {unknown} [item]
 * @property {unknown} [outer]     inside $where or $map: the item around the list
 * @property {string} [outerPath]  pointer to the item around the current one
 * @property {string} [itemPath]   pointer to the current item, e.g. "/todos/2"
 * @property {number} [index]
 * @property {boolean} [gone]      the item was deleted while an answer was on its way
 * @property {unknown} [event]
 * @property {unknown} [result]
 */

const TEMPLATE = /\{\{\s*([^{}]+?)\s*\}\}/g;
const WHOLE_TEMPLATE = /^\{\{\s*([^{}]+?)\s*\}\}$/;

/** @param {unknown} v */
const num = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/[, ]/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
};
/** @param {unknown} v */
const arr = (v) => (Array.isArray(v) ? v : []);
/** @param {unknown} v */
const str = (v) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
/** @param {unknown} v */
const truthy = (v) => (Array.isArray(v) ? v.length > 0 : Boolean(v));
/** @param {unknown} item @param {unknown} key */
const pick = (item, key) =>
  key === undefined || key === null || key === ''
    ? item
    : item && typeof item === 'object' && Object.hasOwn(item, String(key))
      ? /** @type {Record<string, unknown>} */ (item)[String(key)]
      : undefined;

/**
 * The field a list's items keep something under, given its name or the words a
 * menu shows for it: "Due date" finds dueDate and due_date.
 * @param {unknown[]} list @param {unknown} key
 */
function fieldOf(list, key) {
  const item = list.find((x) => x && typeof x === 'object');
  if (!item || !key || Object.hasOwn(/** @type {object} */ (item), String(key))) return key;
  const plain = (/** @type {string} */ s) => s.toLowerCase().replace(/[\s_-]/g, '');
  return Object.keys(/** @type {object} */ (item)).find((k) => plain(k) === plain(String(key))) ?? key;
}

let uuidCounter = 0;

/** Dates and other words compare in reading order; anything else as numbers. @param {unknown} a @param {unknown} b */
const order = (a, b) => (typeof a === 'string' && typeof b === 'string' && a.trim() && b.trim() && (isNaN(Number(a)) || isNaN(Number(b))) ? (a < b ? -1 : a > b ? 1 : 0) : num(a) - num(b));

/** Every function a generated tool can call. Pure, total, and small on purpose. */
export const FUNCTIONS = /** @type {Record<string, (...a: any[]) => unknown>} */ ({
  // arithmetic
  add: (...a) => a.reduce((s, x) => s + num(x), 0),
  sub: (a, b) => num(a) - num(b),
  mul: (...a) => a.reduce((s, x) => s * num(x), 1),
  div: (a, b) => (num(b) === 0 ? 0 : num(a) / num(b)),
  mod: (a, b) => (num(b) === 0 ? 0 : num(a) % num(b)),
  round: (a, digits = 0) => {
    const f = 10 ** Math.max(0, Math.min(10, num(digits)));
    return Math.round(num(a) * f) / f;
  },
  floor: (a) => Math.floor(num(a)),
  ceil: (a) => Math.ceil(num(a)),
  abs: (a) => Math.abs(num(a)),
  pow: (a, b) => num(num(a) ** num(b)),
  min: (...a) => (a.length === 1 && Array.isArray(a[0]) ? Math.min(...a[0].map(num)) : Math.min(...a.map(num))),
  max: (...a) => (a.length === 1 && Array.isArray(a[0]) ? Math.max(...a[0].map(num)) : Math.max(...a.map(num))),
  number: (a) => num(a),
  clamp: (a, lo, hi) => Math.min(num(hi), Math.max(num(lo), num(a))),

  // comparison and logic
  eq: (a, b) => a === b || (typeof a !== 'object' && str(a) === str(b)),
  neq: (a, b) => !(a === b || (typeof a !== 'object' && str(a) === str(b))),
  gt: (a, b) => order(a, b) > 0,
  gte: (a, b) => order(a, b) >= 0,
  lt: (a, b) => order(a, b) < 0,
  lte: (a, b) => order(a, b) <= 0,
  and: (...a) => a.every(truthy),
  or: (...a) => a.some(truthy),
  not: (a) => !truthy(a),
  if: (c, a, b) => (truthy(c) ? a : b),
  empty: (a) => !truthy(a) || (typeof a === 'string' && a.trim() === ''),
  coalesce: (...a) => a.find((x) => x !== undefined && x !== null && x !== ''),

  // strings
  string: (a) => str(a),
  concat: (...a) => a.map(str).join(''),
  lower: (a) => str(a).toLowerCase(),
  upper: (a) => str(a).toUpperCase(),
  trim: (a) => str(a).trim(),
  split: (a, sep = ',') => str(a).split(str(sep)).map((s) => s.trim()).filter(Boolean),
  join: (a, sep = ', ') => arr(a).map(str).join(str(sep)),
  contains: (a, b) =>
    Array.isArray(a) ? a.some((x) => x === b) : str(a).toLowerCase().includes(str(b).toLowerCase()),
  fixed: (a, digits = 2) => num(a).toFixed(Math.max(0, Math.min(10, num(digits)))),
  currency: (a, code = 'USD') => {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: str(code) || 'USD' }).format(num(a));
    } catch {
      return num(a).toFixed(2);
    }
  },
  percent: (a, digits = 0) => `${(num(a) * 100).toFixed(Math.max(0, Math.min(6, num(digits))))}%`,
  format: (a, digits = 0) =>
    new Intl.NumberFormat(undefined, { maximumFractionDigits: Math.max(0, Math.min(10, num(digits))) }).format(num(a)),
  plural: (n, one, many) => (num(n) === 1 ? str(one) : str(many)),

  // lists (an optional key reads a field of each item)
  len: (a) => (Array.isArray(a) ? a.length : typeof a === 'string' ? a.length : a && typeof a === 'object' ? Object.keys(a).length : 0),
  sum: (a, key) => arr(a).reduce((s, x) => s + num(pick(x, key)), 0),
  avg: (a, key) => {
    const xs = arr(a);
    return xs.length ? xs.reduce((s, x) => s + num(pick(x, key)), 0) / xs.length : 0;
  },
  count: (a, key, value) =>
    key === undefined ? arr(a).length : arr(a).filter((x) => (value === undefined ? truthy(pick(x, key)) : pick(x, key) === value)).length,
  filter: (a, key, value) => arr(a).filter((x) => (value === undefined ? truthy(pick(x, key)) : pick(x, key) === value)),
  reject: (a, key, value) => arr(a).filter((x) => !(value === undefined ? truthy(pick(x, key)) : pick(x, key) === value)),
  search: (a, key, q) => {
    const needle = str(q).toLowerCase().trim();
    if (!needle) return arr(a);
    key = fieldOf(arr(a), key);
    return arr(a).filter((x) => str(pick(x, key)).toLowerCase().includes(needle));
  },
  pluck: (a, key) => arr(a).map((x) => pick(x, key)),
  sort: (a, key, dir = 'asc') => {
    const sign = /^desc/i.test(str(dir)) ? -1 : 1;
    key = fieldOf(arr(a), key);
    return [...arr(a)].sort((x, y) => {
      const vx = pick(x, key);
      const vy = pick(y, key);
      if (typeof vx === 'number' || typeof vy === 'number') return sign * (num(vx) - num(vy));
      return sign * str(vx).localeCompare(str(vy));
    });
  },
  first: (a) => arr(a)[0],
  last: (a) => arr(a)[arr(a).length - 1],
  at: (a, i) => (Array.isArray(a) ? a[num(i)] : pick(a, i)),
  slice: (a, start = 0, end) => arr(a).slice(num(start), end === undefined ? undefined : num(end)),
  get: (obj, key) => pick(obj, key),
  range: (n) => Array.from({ length: Math.max(0, Math.min(1000, num(n))) }, (_, i) => i),
  options: (a, labelKey, valueKey) =>
    arr(a).map((x) =>
      x && typeof x === 'object' ? { label: str(pick(x, labelKey ?? "label")), value: str(pick(x, valueKey ?? "value")) } : { label: str(x), value: str(x) }
    ),

  // time and ids
  now: () => new Date().toISOString(),
  // The date here, as date() reads it, not in Greenwich.
  today: () => {
    const d = new Date();
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  },
  date: (iso, style = 'medium') => {
    // A plain date means that day here, not midnight in Greenwich.
    const d = new Date(/^\d{4}-\d\d-\d\d$/.test(str(iso)) ? `${iso}T00:00` : str(iso));
    if (Number.isNaN(d.getTime())) return str(iso);
    const s = str(style);
    if (s === 'time') return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    if (s === 'weekday') return d.toLocaleDateString(undefined, { weekday: 'short' });
    return d.toLocaleDateString(undefined, { dateStyle: s === 'long' ? 'long' : s === 'short' ? 'short' : 'medium' });
  },
  /** How a number moved: "▲ 12%". */
  change: (now, before) => {
    const [a, b] = [Number(now) || 0, Number(before) || 0];
    if (a === b) return 'No change';
    const size = b ? new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(Math.abs((a - b) / b)) : new Intl.NumberFormat().format(Math.abs(a - b));
    return `${a > b ? '▲' : '▼'} ${size}`;
  },
  /** Whether a chart has anything to draw. */
  _drawn: (...lists) => lists.some((l) => Array.isArray(l) && l.some((n) => Number(n))),
  /** Decimals a chart's axis needs: none when it counts things. */
  _decimals: (...lists) => (lists.every((l) => !Array.isArray(l) || l.every((n) => Number.isInteger(Number(n)))) ? 0 : null),
  _sure: (n, part) => {
    const share = Number(n) > 1 ? Number(n) / 100 : Number(n) || 0;
    const [word, status] = share >= 0.8 ? ['High', 'success'] : share >= 0.5 ? ['Medium', 'warning'] : ['Low', 'error'];
    return part === 'status' ? status : `${word} confidence, ${Math.round(share * 100)}%`;
  },
  _stage: (item) => {
    const o = /** @type {Record<string, unknown>} */ (item && typeof item === 'object' ? item : {});
    const word = String(o.status ?? o.state ?? o.stage ?? '').toLowerCase();
    if (/fail|error|block/.test(word)) return 'failed';
    if (/^(done|complete|finish|success|approved)/.test(word) || o.done === true) return 'done';
    return /now|doing|running|active|current|progress|working/.test(word) ? 'now' : 'waiting';
  },
  _mine: (who) => /^(me|you|user|i)$/i.test(String(who ?? '').trim()),
  uuid: () => {
    const c = /** @type {{ randomUUID?: () => string }} */ (globalThis.crypto ?? {});
    return c.randomUUID ? c.randomUUID() : `id-${Date.now().toString(36)}-${(uuidCounter++).toString(36)}`;
  },
});

export const FUNCTION_NAMES = Object.keys(FUNCTIONS);

/**
 * Turn a ref ("/a/b", "$item/x", "$index", "$event", "$result/x") into a value.
 * @param {string} ref @param {Scope} scope
 */
export function readRef(ref, scope) {
  const r = ref.trim();
  if (r === '$index') return scope.index;
  if (r === '$event') return scope.event;
  if (r === '$item' || r.startsWith('$item/')) return pointerGet(scope.item, r.slice('$item'.length));
  if (r === '$up' || r.startsWith('$up/')) {
    const rest = r.slice('$up'.length);
    return scope.outer === undefined ? pointerGet(scope.state, outerPath(ref, scope) + rest) : pointerGet(scope.outer, rest);
  }
  if (r === '$result' || r.startsWith('$result/')) return pointerGet(scope.result, r.slice('$result'.length));
  if (r.startsWith('/') || r === '') return pointerGet(scope.state, r);
  throw new Error(`unknown reference "${ref}" (use "/pointer", "$item/…", "$index", "$event" or "$result/…")`);
}

/**
 * Resolve a path that a step writes to. "$item" and "$item/x" become absolute
 * pointers under the item's own path; templates are interpolated.
 * @param {string} path @param {Scope} scope
 */
export function resolvePath(path, scope) {
  const p = interpolate(path, scope);
  if (p === '$item' || p.startsWith('$item/')) {
    if (!scope.itemPath) throw new Error(`"${path}" used outside a list item`);
    return scope.itemPath + p.slice('$item'.length);
  }
  if (p === '$up' || p.startsWith('$up/')) return outerPath(path, scope) + p.slice('$up'.length);
  if (!p.startsWith('/')) throw new Error(`path "${path}" must be a "/pointer" or "$item/…"`);
  return p;
}

/** The item around this one. Failing a recorded one, "/days/1/tasks/2" sits inside "/days/1". @param {string} ref @param {Scope} scope */
function outerPath(ref, scope) {
  const outer = scope.outerPath ?? scope.itemPath?.split('/').slice(0, -2).join('/');
  if (!outer) throw new Error(`"${ref}" used outside a nested list`);
  return outer;
}

/** @param {string} s @param {Scope} scope @param {(value: string) => string} [write]  how each value is written into the text */
export function interpolate(s, scope, write = (value) => value) {
  return s.replace(TEMPLATE, (_, ref) => write(str(readRef(ref, scope))));
}

/**
 * Evaluate an expression.
 * @param {unknown} expr @param {Scope} scope @returns {unknown}
 */
export function evaluate(expr, scope) {
  if (typeof expr === 'string') {
    const whole = WHOLE_TEMPLATE.exec(expr);
    if (whole) return readRef(whole[1], scope);
    return expr.includes('{{') ? interpolate(expr, scope) : expr;
  }
  if (expr === null || typeof expr !== 'object') return expr;
  if (Array.isArray(expr)) return expr.map((e) => evaluate(e, scope));
  const o = /** @type {Record<string, unknown>} */ (expr);
  // $bind is the live-surface spelling of the same thing; $expr just wraps one.
  const ref = typeof o.$ref === 'string' ? o.$ref : typeof o.$bind === 'string' ? o.$bind : undefined;
  if (ref !== undefined) {
    const v = readRef(ref, scope);
    return v === undefined ? o.default : v;
  }
  if ('$expr' in o) return evaluate(o.$expr, scope);
  if ('$where' in o || '$map' in o) {
    const list = evaluate('$where' in o ? o.$where : o.$map, scope);
    const items = Array.isArray(list) ? list : [];
    /** @param {unknown} item @param {number} index */
    const inside = (item, index) => ({ ...scope, item, index, itemPath: undefined, outer: scope.item });
    return '$where' in o
      ? items.filter((item, i) => truthy(evaluate(o.cond, inside(item, i))))
      : items.map((item, i) => evaluate(o.to, inside(item, i)));
  }
  if (typeof o.$fn === 'string') {
    const fn = Object.prototype.hasOwnProperty.call(FUNCTIONS, o.$fn) ? FUNCTIONS[o.$fn] : undefined;
    if (!fn) throw new Error(`unknown function "${o.$fn}"`);
    const args = Array.isArray(o.args) ? o.args.map((a) => evaluate(a, scope)) : [];
    return fn(...args);
  }
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [k, v] of Object.entries(o)) out[k] = evaluate(v, scope);
  return out;
}

/**
 * Walk an expression and report problems a model can fix, without running it.
 * @param {unknown} expr @param {string} at @param {string[]} errors
 */
export function checkExpr(expr, at, errors) {
  if (typeof expr === 'string') {
    for (const m of expr.matchAll(TEMPLATE)) checkRef(m[1], at, errors);
    return;
  }
  if (expr === null || typeof expr !== 'object') return;
  if (Array.isArray(expr)) {
    expr.forEach((e, i) => checkExpr(e, `${at}[${i}]`, errors));
    return;
  }
  const o = /** @type {Record<string, unknown>} */ (expr);
  if ('$ref' in o || '$bind' in o) {
    const ref = '$ref' in o ? o.$ref : o.$bind;
    if (typeof ref !== 'string') errors.push(`${at}: a reference must be a string`);
    else checkRef(ref, at, errors);
    return;
  }
  if ('$expr' in o) return checkExpr(o.$expr, `${at}.$expr`, errors);
  if ('$fn' in o) {
    if (typeof o.$fn !== 'string' || !Object.prototype.hasOwnProperty.call(FUNCTIONS, o.$fn)) {
      errors.push(`${at}: unknown function ${JSON.stringify(o.$fn)}. Known: ${FUNCTION_NAMES.join(', ')}`);
    }
    if (o.args !== undefined && !Array.isArray(o.args)) errors.push(`${at}.args must be an array`);
    if (Array.isArray(o.args)) o.args.forEach((a, i) => checkExpr(a, `${at}.args[${i}]`, errors));
    return;
  }
  for (const [k, v] of Object.entries(o)) checkExpr(v, `${at}.${k}`, errors);
}

/** @param {string} ref @param {string} at @param {string[]} errors */
function checkRef(ref, at, errors) {
  const r = ref.trim();
  if (r === '$index' || r === '$event' || r === '$item' || r === '$up' || r === '$result') return;
  if (r.startsWith('$item/') || r.startsWith('$up/') || r.startsWith('$result/') || r.startsWith('/')) return;
  errors.push(`${at}: bad reference "${ref}" (use "/pointer", "$item/…", "$index", "$event" or "$result/…")`);
}
