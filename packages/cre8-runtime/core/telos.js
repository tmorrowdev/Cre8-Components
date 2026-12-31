// @ts-check
/**
 * Telos: syntax tree to program.
 *
 * Nothing in the source names a component. A mark says what something is for,
 * and four things decide what it becomes:
 *
 *   scale   ! is a quiet action, !!! the main one; * is rows, *** a wall of cards
 *   touch   ? on text is a field, on yes/no a checkbox, on a number a number box
 *   place   first title in a [ ] is its header, last actions its footer, one line is one row
 *   use     a name some action changes is memory; one nothing changes is a formula
 *
 * The result is an ordinary program (tools.js, template.js), so the same
 * validator and the same eval-free interpreter run it.
 */

import { FUNCTIONS, FUNCTION_NAMES } from './expr.js';
import { TelosError, closeOpen, parse } from './telos-parse.js';

/** @typedef {import('./telos-parse.js').Ast} Ast */
/** @typedef {{ t: 'text'|'number'|'bool'|'date'|'any'|'list'|'obj', of?: Type, f?: Record<string, Type> }} Type */
/** @typedef {{ item?: Type, outer?: Type, list?: string, inside?: boolean }} Env   what "item" is here, the list it came from, and whether a surface holds it */

/** @type {Type} */ const ANY = { t: 'any' };
/** @type {Type} */ const TEXT = { t: 'text' };
/** @type {Type} */ const NUMBER = { t: 'number' };
/** @type {Type} */ const BOOL = { t: 'bool' };
const TONES = /** @type {Record<string, string>} */ ({ '+': 'success', '!': 'warning', '-': 'error', '?': 'info' });
const GRID = ['', '', 'side-by-side', '3up', '4up'];
const WALL = ['', '', '2up', '3up', '4up'];
/** Fields that say how much a link carries, when "by" does not. */
const AMOUNTS = ['amount', 'value', 'weight', 'count', 'total', 'size', 'strength', 'times', 'users', 'people', 'orders'];
const TEXT_FNS = new Set(['change', 'string', 'concat', 'lower', 'upper', 'trim', 'join', 'fixed', 'currency', 'percent', 'format', 'plural', 'date', 'now', 'uuid']);
const NUMBER_FNS = new Set(['add', 'sub', 'mul', 'div', 'mod', 'round', 'floor', 'ceil', 'abs', 'pow', 'min', 'max', 'number', 'clamp', 'len', 'sum', 'avg', 'count']);
/** Functions whose second argument is worked out once per item, with the item's fields in reach. */
const PER_ITEM = new Set(['count', 'filter', 'reject', 'sum', 'avg', 'min', 'max', 'map', 'any', 'all', 'find']);

/**
 * @param {string} source
 * @param {{ partial?: boolean }} [options]  partial: the rest of the page is still being written
 * @returns {{ ok: true, program: any } | { ok: false, errors: string[] }}
 */
export function compileTelos(source, { partial = false } = {}) {
  try {
    const compiler = new Compiler(parse(source));
    compiler.partial = partial;
    const program = compiler.program();
    if (compiler.errors.length) return { ok: false, errors: [...new Set(compiler.errors)] };
    return { ok: true, program: { ...program, source } };
  } catch (error) {
    if (error instanceof TelosError) return { ok: false, errors: [error.message] };
    // Whoever wrote the source can repair an error; an exception would end the build.
    if (error instanceof RangeError) return { ok: false, errors: ['this is nested too deeply: use fewer brackets inside brackets'] };
    return { ok: false, errors: [`this could not be compiled (${/** @type {Error} */ (error).message}): write it another way`] };
  }
}

/** Compile what has been written so far; undefined when it does not stand on its own yet. @param {string} source */
export function compilePartial(source) {
  const result = compileTelos(closeOpen(source), { partial: true });
  return result.ok && result.program.ui.children.length ? { ...result.program, init: [] } : undefined;
}

class Compiler {
  /** @param {Ast[]} ast */
  constructor(ast) {
    this.ast = ast;
    /** @type {string[]} */
    this.errors = [];
    /** @type {Map<string, { type: Type, node?: Ast, changed: boolean }>} */
    this.vars = new Map([['error', { type: TEXT, changed: true }]]);
    /** @type {Map<string, Ast>} */
    this.actions = new Map();
    /** @type {any[]} */
    this.tools = [];
    /** @type {Set<string>} */
    this.names = new Set();
    /** The tool each named action became: addItem and add_item are two. @type {Map<string, string>} */
    this.toolOf = new Map();
    /** @type {Record<string, unknown>} */
    this.derived = {};
    /** @type {string[]} */
    this.init = [];
    /** @type {Set<string>} */
    this.busy = new Set();
    this.hoisted = 0;
    this.alertPlaced = false;
    /** Inside a ===== section, where type is largest. */
    this.grand = false;
    this.onPage = false;
    this.partial = false;
    /** Some action reports back in a passing note. */
    this.speaks = false;
    /** Some action asks before it runs. */
    this.asks = false;
    this.title = '';
    /** Names of sections, for links like "#menu". @type {Set<string>} */
    this.anchors = new Set();
  }

  /** @param {string} message @param {Ast} at */
  fail(message, at) {
    this.errors.push(new TelosError(message, at.line, at.col).message);
  }

  program() {
    const ui = this.ast.filter((n) => n.k === 'row' || n.k === 'section');
    const starts = this.ast.filter((n) => n.k === 'start');
    const undoable = mentions(this.ast, 'undoable');
    if (undoable) this.vars.set('undoable', { type: BOOL, changed: true });
    for (const n of this.ast) {
      if (n.k === 'let') {
        if (this.vars.get(n.name)?.node) this.fail(`"${n.name}" is already defined`, n);
        this.vars.set(n.name, { type: ANY, node: n, changed: false });
      } else if (n.k === 'action') {
        if (this.actions.has(n.name)) this.fail(`the action "${n.name}" is already defined`, n);
        else this.toolOf.set(n.name, this.reserve(slug(n.name)));
        this.actions.set(n.name, n);
      }
    }
    this.alertPlaced = mentions(ui, 'error');
    // Types settle in a few passes: a formula may read a name whose type an action reveals.
    for (let pass = 0; pass < 4; pass++) {
      for (const v of this.vars.values()) if (v.node) v.type = merge(v.type, this.typeOf(v.node.value, {}));
      for (const n of this.ast) this.learn(n, {});
    }

    /** @type {Record<string, unknown>} */
    const state = { error: '', ...(undoable ? { undoable: false } : {}) };
    /** @type {Ast[]} */
    const opening = [];
    for (const [name, v] of this.vars) {
      if (!v.node) continue;
      const value = v.node.value;
      if (isLiteral(value)) state[name] = literal(value);
      else if (v.changed) {
        state[name] = blank(v.type);
        opening.push({ ...v.node, k: 'assign', op: '=', target: { ...v.node, k: 'name', name } });
      }
    }
    for (const name of this.formulaOrder()) this.derived[`/${name}`] = this.expr(this.vars.get(name)?.node?.value, {});

    for (const [name, n] of this.actions) this.tool(name, n.body, {}, humanize(name), this.toolOf.get(name));
    const opened = [...opening, ...starts.flatMap((n) => n.body)];
    if (opened.length) this.init.push(this.tool('on_open', opened, {}, 'Runs when the app opens'));

    const every = this.ast.filter((n) => n.k === 'every').map((n) => {
      const seconds = n.seconds.k === 'lit' ? n.seconds.value : 0;
      if (!(seconds >= 0.2)) this.fail('"every" takes a number of seconds written out: every 1 { … }', n);
      return { seconds, tool: this.tool('every', n.body, {}, `Runs every ${seconds} seconds`) };
    });
    const sections = ui.some((n) => n.k === 'section');
    if (sections) for (const n of ui) if (n.k === 'section' && n.name) this.anchors.add(slug(this.plain(n.name)));
    const children = sections ? this.page(ui) : this.rows(ui, {}, 0);
    if (!ui.length) this.errors.push('nothing to show: add ui lines, such as [ ### "Title" ]');
    if (!this.alertPlaced && this.tools.some((t) => t.kind !== 'state' || canStop(t.steps))) children.unshift(errorAlert());
    if (this.speaks) {
      state._said = '';
      children.push({ $if: { $ref: '/_said' }, then: { component: 'telos-toast', props: { text: '{{/_said}}' } } });
    }
    if (this.asks) state._ask = {};
    if (this.busy.size) state.busy = Object.fromEntries([...this.busy].map((b) => [b, false]));

    return {
      title: this.title || 'App',
      state,
      derived: this.derived,
      tools: this.tools,
      init: this.init,
      ...(every.length ? { every } : {}),
      ui: { component: sections ? 'telos-page' : 'cre8-layout-container', children },
    };
  }

  // ── types and names ────────────────────────────────────────────────────

  /** Walk everything once, noting which names change and what lands in them. @param {any} n @param {Env} env */
  learn(n, env) {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) return n.forEach((c) => this.learn(c, env));
    if (n.k === 'many') {
      this.learn(n.lines, this.inside(n.list, env));
      this.learn(n.other, env);
      return;
    }
    if (n.k === 'ask' || n.k === 'assign' || n.k === 'wait') {
      const v = this.root(n.target, env);
      if (v) {
        v.changed = true;
        const list = this.typeOf(n.target, env);
        /** @type {Type} */
        const incoming =
          n.k === 'wait' ? (n.shape ? shapeType(n.shape) : ADDRESS.test(this.opens(n.from)) ? ANY : TEXT)
          : n.k === 'ask' ? ANY
          : n.op === '=' ? this.typeOf(n.value, env)
          : n.op === '+=' && list.t === 'list' ? { t: 'list', of: this.typeOf(n.value, env) }
          : ANY;
        if (n.target.k === 'name') v.type = merge(v.type, incoming);
      }
    }
    for (const key of ['body', 'other', 'lines', 'marks']) this.learn(n[key], env);
  }

  /** The variable a path starts from, or undefined for one that starts at the item. @param {Ast} path @param {Env} env */
  root(path, env) {
    let n = path;
    while (n.k === 'mem') n = n.of;
    if (n.k !== 'name' || n.name === 'item' || n.name === 'outer' || (env.item?.f && n.name in env.item.f) || (env.outer?.f && n.name in env.outer.f)) return undefined;
    return this.vars.get(n.name);
  }

  /** The env inside a list's items. @param {Ast} list @param {Env} env @returns {Env} */
  inside(list, env) {
    const type = this.typeOf(list, env);
    const ref = this.quietRef(list, env);
    return { item: type.of ?? ANY, outer: env.item, list: ref };
  }

  /** @param {Ast} n @param {Env} env @returns {Type} */
  typeOf(n, env) {
    switch (n?.k) {
      case 'lit':
        return typeof n.value === 'number' ? NUMBER : typeof n.value === 'boolean' ? BOOL : ANY;
      case 'str':
        return n.parts.length === 1 && /^\d{4}-\d\d-\d\d$/.test(n.parts[0]) ? { t: 'date' } : TEXT;
      case 'list':
        return { t: 'list', of: n.items.map((/** @type {Ast} */ i) => this.typeOf(i, env)).reduce(merge, ANY) };
      case 'obj':
        return { t: 'obj', f: Object.fromEntries(n.fields.map((/** @type {[string, Ast]} */ [k, v]) => [k, this.typeOf(v, env)])) };
      case 'not':
        return BOOL;
      case 'name': {
        if (env.item?.f && n.name in env.item.f) return env.item.f[n.name];
        if (env.item && n.name === 'item') return env.item;
        if (env.item && n.name === 'index') return NUMBER;
        if (n.name === 'outer') return env.outer ?? ANY;
        if (env.outer?.f && n.name in env.outer.f) return env.outer.f[n.name];
        return this.vars.get(n.name)?.type ?? ANY;
      }
      case 'mem': {
        const of = this.typeOf(n.of, env);
        if (of.t === 'list') {
          const field = of.of?.f?.[n.name];
          return field?.t === 'bool' ? of : { t: 'list', of: field ?? ANY };
        }
        return of.f?.[n.name] ?? ANY;
      }
      case 'bin': {
        const a = this.typeOf(n.a, env);
        const b = this.typeOf(n.b, env);
        if (n.op === 'or') return merge(a, b);
        if (n.op === 'and') return b;
        if (n.op === '+') return a.t === 'text' || b.t === 'text' ? TEXT : NUMBER;
        return ['-', '*', '/', '%'].includes(n.op) ? NUMBER : BOOL;
      }
      case 'call': {
        const first = n.args[0] ? this.typeOf(n.args[0], env) : ANY;
        if (n.name === 'if' && n.args.length === 3) return merge(this.typeOf(n.args[1], env), this.typeOf(n.args[2], env));
        if (n.name === 'today') return { t: 'date' };
        if (n.name === 'range') return { t: 'list', of: NUMBER };
        if (n.name === 'split') return { t: 'list', of: TEXT };
        if (n.name === 'any' || n.name === 'all' || n.name === 'contains') return BOOL;
        if (['filter', 'reject', 'sort', 'slice', 'search'].includes(n.name)) return first;
        if (['first', 'last', 'at', 'find'].includes(n.name)) return first.of ?? ANY;
        if (n.name === 'map' && n.args[1]) return { t: 'list', of: this.typeOf(n.args[1], { item: first.of ?? ANY, outer: env.item }) };
        return TEXT_FNS.has(n.name) ? TEXT : NUMBER_FNS.has(n.name) ? NUMBER : ANY;
      }
      default:
        return ANY;
    }
  }

  /** A name or path as a state reference, or undefined when it has to be computed. @param {Ast} n @param {Env} env @returns {string | undefined} */
  quietRef(n, env) {
    if (n.k === 'mem') {
      if (this.typeOf(n.of, env).t === 'list') return undefined;
      const base = this.quietRef(n.of, env);
      return base && `${base}/${n.name}`;
    }
    if (n.k !== 'name') return undefined;
    if (env.item?.f && n.name in env.item.f) return `$item/${n.name}`;
    if (env.item && n.name === 'item') return '$item';
    if (env.item && n.name === 'index') return '$index';
    if (env.outer && n.name === 'outer') return '$up';
    if (env.outer?.f && n.name in env.outer.f) return `$up/${n.name}`;
    if (this.vars.has(n.name)) return `/${n.name}`;
    return undefined;
  }

  /** @param {Ast} n @param {Env} env */
  unknownName(n, env) {
    const known = [...Object.keys(env.item?.f ?? {}), ...this.vars.keys()].filter((k) => k !== 'error' && k !== 'undoable');
    const hint = env.item ? `inside this list write item.${n.name} for a field of the item, or define ${n.name} at the top` : `define it at the top: ${n.name} = …`;
    this.fail(`"${n.name}" is not defined (${hint}). Known: ${known.join(', ') || 'nothing yet'}`, n);
  }

  /** Formulas, each after the ones it reads. */
  formulaOrder() {
    /** @type {string[]} */
    const order = [];
    /** @type {Set<string>} */
    const open = new Set();
    /** @param {string} name */
    const visit = (name) => {
      const v = this.vars.get(name);
      if (!v?.node || v.changed || isLiteral(v.node.value) || order.includes(name)) return;
      if (open.has(name)) return this.fail(`"${name}" is worked out from itself`, v.node);
      open.add(name);
      for (const other of this.vars.keys()) if (mentions(v.node.value, other)) visit(other);
      order.push(name);
    };
    for (const name of this.vars.keys()) visit(name);
    return order;
  }

  // ── expressions ────────────────────────────────────────────────────────

  /** @param {any} n @param {Env} env @returns {any} */
  expr(n, env) {
    switch (n.k) {
      case 'lit':
        return n.value;
      case 'str':
        return this.text(n, env);
      case 'list':
        return n.items.map((/** @type {Ast} */ i) => this.expr(i, env));
      case 'obj':
        return Object.fromEntries(n.fields.map((/** @type {[string, Ast]} */ [k, v]) => [k, this.expr(v, env)]));
      case 'not':
        return { $fn: 'not', args: [this.expr(n.of, env)] };
      case 'name': {
        const ref = this.quietRef(n, env);
        if (!ref) this.unknownName(n, env);
        return { $ref: ref ?? '/error' };
      }
      case 'mem': {
        const ref = this.quietRef(n, env);
        if (ref) return { $ref: ref };
        const of = this.typeOf(n.of, env);
        const base = this.expr(n.of, env);
        if (of.t !== 'list') return { $fn: 'get', args: [base, n.name] };
        // A yes/no field of a list picks the items that say yes; any other field collects it.
        const field = { $ref: `$item/${n.name}` };
        return of.of?.f?.[n.name]?.t === 'bool' ? { $where: base, cond: field } : { $map: base, to: field };
      }
      case 'bin': {
        const a = this.expr(n.a, env);
        const b = this.expr(n.b, env);
        const both = this.typeOf(n.a, env).t === 'bool' && this.typeOf(n.b, env).t === 'bool';
        if (n.op === 'or') return both ? { $fn: 'or', args: [a, b] } : { $fn: 'if', args: [a, a, b] };
        if (n.op === 'and') return both ? { $fn: 'and', args: [a, b] } : { $fn: 'if', args: [a, b, a] };
        if (n.op === '+') return { $fn: this.typeOf(n, env).t === 'text' ? 'concat' : 'add', args: [a, b] };
        const fn = /** @type {Record<string, string>} */ ({ '-': 'sub', '*': 'mul', '/': 'div', '%': 'mod', '==': 'eq', '!=': 'neq', '<': 'lt', '>': 'gt', '<=': 'lte', '>=': 'gte' })[n.op];
        return { $fn: fn, args: [a, b] };
      }
      case 'call':
        return this.call(n, env);
      default:
        this.fail('expected a value', n);
        return null;
    }
  }

  /** @param {Ast} n @param {Env} env */
  call(n, env) {
    const [first, second] = n.args;
    if (PER_ITEM.has(n.name) && first && !(n.name === 'reject' && n.args.length > 2) && (second || ['any', 'all', 'find'].includes(n.name)) && (this.typeOf(first, env).t === 'list' || !['min', 'max'].includes(n.name))) {
      const list = this.expr(first, env);
      const each = second && this.expr(second, { item: this.typeOf(first, env).of ?? ANY, outer: env.item, list: '(computed)' });
      const some = second ? { $where: list, cond: each } : list;
      if (n.name === 'filter') return some;
      if (n.name === 'reject') return { $where: list, cond: { $fn: 'not', args: [each] } };
      if (n.name === 'count') return { $fn: 'len', args: [some] };
      if (n.name === 'any') return { $fn: 'gt', args: [{ $fn: 'len', args: [some] }, 0] };
      if (n.name === 'find') return { $fn: 'first', args: [some] };
      if (n.name === 'all') return { $fn: 'eq', args: [{ $fn: 'len', args: [some] }, { $fn: 'len', args: [list] }] };
      const mapped = { $map: list, to: each };
      return n.name === 'map' ? mapped : { $fn: n.name, args: [mapped] };
    }
    if (n.name === 'sort' && second) {
      const way = n.args[2];
      const dir = !way ? 'asc' : way.k === 'name' && ['asc', 'desc'].includes(way.name) ? way.name : this.expr(way, env);
      return { $fn: 'sort', args: [this.expr(first, env), this.field(n.name, first, second, env), dir] };
    }
    if (n.name === 'search' && second?.k === 'name') return { $fn: 'search', args: [this.expr(first, env), this.field(n.name, first, second, env), n.args[2] ? this.expr(n.args[2], env) : ''] };
    if (!Object.prototype.hasOwnProperty.call(FUNCTIONS, n.name)) {
      this.fail(`there is no function "${n.name}". Functions: ${[...new Set([...PER_ITEM, ...FUNCTION_NAMES])].join(', ')}`, n);
      return null;
    }
    return { $fn: n.name, args: n.args.map((/** @type {Ast} */ a) => this.expr(a, env)) };
  }

  /**
   * Which field of a list's items to go by: one written out, sort(todos, price),
   * or one held in a name the person can change, sort(todos, key).
   * @param {string} does @param {Ast} list @param {Ast} n @param {Env} env @returns {any}
   */
  field(does, list, n, env) {
    if (n.k === 'str' && n.parts.length === 1 && typeof n.parts[0] === 'string') return n.parts[0];
    if (n.k !== 'name') {
      if (['str', 'call', 'mem'].includes(n.k)) return this.expr(n, env);
      this.fail(`${does} takes a field name: ${does}(todos, ${does === 'sort' ? 'title) or sort(todos, price, desc)' : 'title, words)'}`, n);
      return '';
    }
    if (n.name === 'item') return '';
    const fields = this.typeOf(list, env).of?.f;
    if (fields ? n.name in fields : this.typeOf(n, env).t !== 'text') return n.name;
    if (this.quietRef(n, env)) return this.expr(n, env);
    if (fields) this.fail(`these items have no field "${n.name}". Fields: ${Object.keys(fields).join(', ')}`, n);
    return n.name;
  }

  /** A string with holes: a template when every hole is a plain reference, else a concat. @param {Ast} n @param {Env} env */
  text(n, env) {
    const parts = n.parts.map((/** @type {any} */ p) => (typeof p === 'string' ? p : this.shown(p, env)));
    if (parts.length === 1) return typeof parts[0] === 'string' ? parts[0] : { $fn: 'string', args: parts };
    if (parts.every((/** @type {any} */ p) => typeof p === 'string' || p?.$ref)) return parts.map((/** @type {any} */ p) => (typeof p === 'string' ? p : `{{${p.$ref}}}`)).join('');
    return { $fn: 'concat', args: parts };
  }

  /** A value on its way to a reader: worked-out numbers lose their floating-point tail. @param {Ast} n @param {Env} env */
  shown(n, env) {
    const e = this.expr(n, env);
    const formula = n.k !== 'name' || !!this.vars.get(n.name)?.node && `/${n.name}` in this.derived;
    return this.typeOf(n, env).t === 'number' && formula && n.k !== 'lit' ? { $fn: 'round', args: [e, 2] } : e;
  }

  /** A value for a prop or text node that must be a string. @param {Ast} n @param {Env} env */
  string(n, env) {
    if (n.k === 'str') {
      const t = this.text(n, env);
      return typeof t === 'string' ? t : { $expr: t };
    }
    return n.k === 'lit' ? String(n.raw ?? n.value) : { $expr: { $fn: 'string', args: [this.shown(n, env)] } };
  }

  // ── actions ────────────────────────────────────────────────────────────

  /**
   * Compile an action to one tool, plus one more for each wait after the first
   * step, chained so nothing runs after a wait that failed. Returns its name.
   * @param {string} wanted @param {Ast[]} body @param {Env} env @param {string} description @param {string} [name]  already reserved
   */
  tool(wanted, body, env, description, name = this.reserve(slug(wanted))) {
    const place = this.tools.length;
    this.tools.push(null);
    this.tools[place] = this.lower(name, name, this.sequence(body, env), description);
    return name;
  }

  /** A tool name nothing else has. @param {string} base */
  reserve(base) {
    let name = base;
    for (let i = 2; this.names.has(name); i++) name = `${base}_${i}`;
    this.names.add(name);
    return name;
  }

  /** @param {string} name @param {string} busy @param {any[]} steps @param {string} description */
  lower(name, busy, steps, description) {
    const [first, ...rest] = steps;
    if (!first?.wait) return { name, description, kind: 'state', steps: this.chain(name, busy, steps, description) };
    this.busy.add(busy);
    return { name, description, ...first.wait, loadingPath: `/busy/${busy}`, then: [first.land, ...this.chain(name, busy, rest, description)] };
  }

  /** @param {string} name @param {string} busy @param {any[]} steps @param {string} description @returns {any[]} */
  chain(name, busy, steps, description) {
    const at = steps.findIndex((s) => s.wait);
    if (at < 0) return steps;
    const next = this.reserve(`${name}_then`);
    this.tools.push(this.lower(next, busy, steps.slice(at), description));
    return [...steps.slice(0, at), { op: 'call', tool: next }];
  }

  /** @param {Ast[]} body @param {Env} env @returns {any[]} */
  sequence(body, env) {
    return body.flatMap((s) => this.step(s, env));
  }

  /** @param {Ast} s @param {Env} env @returns {any[]} */
  step(s, env) {
    switch (s.k) {
      case 'raw':
        return s.steps;
      case 'tell':
        if (s.op !== 'save') this.speaks = true;
        return [{ op: s.op, value: s.op === 'save' ? this.expr(s.value, env) : this.shown(s.value, env), ...(s.op === 'save' ? { file: s.file ? this.plain(s.file) : 'download.txt' } : {}) }];
      case 'run':
        if (s.name === 'undo' && !this.actions.has('undo')) return [{ op: 'undo' }];
        if (!this.actions.has(s.name)) {
          this.fail(`there is no action "${s.name}". Define it at the top: ! ${s.name} { … }`, s);
          return [];
        }
        return [{ op: 'call', tool: this.toolOf.get(s.name) }];
      case 'guard': {
        if (!s.cond) return [{ op: 'guard', cond: false, message: this.expr(s.message, env) }];
        const cond = this.expr(s.cond, env);
        const written = ['text', 'date', 'any'].includes(this.typeOf(s.cond, env).t);
        return [{ op: 'guard', cond: written ? { $fn: 'not', args: [{ $fn: 'empty', args: [cond] }] } : cond, message: this.expr(s.message, env) }];
      }
      case 'if': {
        /** @param {Ast[]} body */
        const branch = (body) => {
          const steps = this.sequence(body, env);
          if (!steps.some((x) => x.wait)) return steps;
          const name = this.reserve('step');
          this.tools.push(this.lower(name, name, steps, 'Part of a longer action'));
          return [{ op: 'call', tool: name }];
        };
        return [{ op: 'if', cond: this.expr(s.cond, env), then: branch(s.body), ...(s.other ? { else: branch(s.other) } : {}) }];
      }
      case 'wait':
        return this.wait(s, env);
      default:
        return this.assign(s, env);
    }
  }

  /** @param {Ast} target @param {Env} env @returns {string} */
  place(target, env) {
    const ref = this.quietRef(target, env);
    if (!ref || ref === '$index') {
      if (target.k === 'name') this.unknownName(target, env);
      else this.fail('this cannot be changed: use a name or item.field', target);
      return '/error';
    }
    if (ref.startsWith('$item') && env.list?.startsWith('/_')) this.fail('these items are copies made by a function, so changing one would be lost. Loop over the list itself, with "where" to filter it', target);
    return ref;
  }

  /** @param {Ast} s @param {Env} env @returns {any[]} */
  assign(s, env) {
    const path = this.place(s.target, env);
    const type = this.typeOf(s.target, env);
    const incoming = this.typeOf(s.value, env);
    if (s.op === '-=' && type.t === 'list') {
      if (s.value.k === 'name' && s.value.name === 'item' && env.item) {
        if (env.list !== path.replace(/^\$up\//, '$item/')) this.fail(`"item" here comes from another list, so it cannot be taken out of this one`, s);
        return [{ op: 'remove', path: '$item' }];
      }
      const one = { item: type.of ?? ANY, outer: env.item, list: path };
      const kind = this.typeOf(s.value, one).t;
      const where = this.expr(s.value, one);
      return [{ op: 'removeWhere', path, where: kind === 'bool' ? where : { $fn: 'eq', args: [{ $ref: '$item' }, where] } }];
    }
    const value = this.expr(s.value, env);
    if (s.op === '=') return [{ op: 'set', path, value }];
    if (s.op === '-=') return [{ op: 'increment', path, by: { $fn: 'sub', args: [0, value] } }];
    if (type.t === 'list' || (type.t === 'any' && incoming.t === 'obj')) return [{ op: 'append', path, value }];
    if (type.t === 'text') return [{ op: 'set', path, value: { $fn: 'concat', args: [{ $ref: path }, value] } }];
    return [{ op: 'increment', path, by: value }];
  }

  /**
   * How a value's text begins, as far as the source says: "https://…" for
   * "{base}/x" and base + "/x" when base is that address.
   * @param {Ast} n @param {number} [depth] @returns {string}
   */
  opens(n, depth = 0) {
    if (!n || depth > 8) return '';
    if (n.k === 'str') return typeof n.parts[0] === 'string' ? n.parts[0] : this.opens(n.parts[0], depth + 1);
    if (n.k === 'bin' && n.op === '+') return this.opens(n.a, depth + 1);
    if (n.k === 'bin' && ['or', 'and'].includes(n.op)) return [n.a, n.b].map((x) => this.opens(x, depth + 1)).find((s) => ADDRESS.test(s)) ?? '';
    if (n.k === 'call') return n.args.map((/** @type {Ast} */ x) => this.opens(x, depth + 1)).find((/** @type {string} */ s) => ADDRESS.test(s)) ?? '';
    if (n.k === 'name') return this.opens(/** @type {Ast} */ (this.vars.get(n.name)?.node?.value), depth + 1);
    return '';
  }

  /** The same address as one string that starts with it, or undefined when it can change or be one of several. @param {Ast} n @returns {any[] | undefined} */
  address(n) {
    if (n.k === 'str') return typeof n.parts[0] === 'string' ? n.parts : join(this.address(n.parts[0]), n.parts.slice(1));
    if (n.k === 'bin' && n.op === '+') return join(this.address(n.a), n.b.k === 'str' ? n.b.parts : [n.b]);
    const v = n.k === 'name' ? this.vars.get(n.name) : undefined;
    return v?.node && !v.changed ? this.address(v.node.value) : undefined;
  }

  /** x <~ "https://…" fetches; x <~ "words" asks a model. @param {Ast} s @param {Env} env @returns {any[]} */
  wait(s, env) {
    const path = this.place(s.target, env);
    /** @type {any[]} */
    const before = [];
    const found = ADDRESS.test(this.opens(s.from));
    const parts = found ? this.address(s.from) : undefined;
    if (found && !parts) this.fail('a web address has to be written out where it is used, with the parts that change in { }: x <~ "https://…/{city}"', s.from);
    if (parts?.[0].startsWith('http://')) this.fail('a web address starts with https://', s.from);
    const source = parts ? { ...s.from, k: 'str', parts } : s.from.k === 'str' ? s.from : { ...s.from, k: 'str', parts: [s.from] };
    // Prompts and urls only read references, so anything worked out is worked out first.
    const template = source.parts
      .map((/** @type {any} */ part) => {
        if (typeof part === 'string') return part;
        const e = this.shown(part, env);
        if (e?.$ref) return `{{${e.$ref}}}`;
        const spot = `/_part${++this.hoisted}`;
        before.push({ op: 'set', path: spot, value: e });
        return `{{${spot}}}`;
      })
      .join('');
    if (isData(source) && s.shape?.k !== 'list') this.fail('say what each row holds, with the fields you use: rows <~ "/data/….json" as [{ name, amount: number }]', s);
    if (isUrl(source) || isData(source)) return [...before, { wait: { kind: 'http', url: template }, land: { op: 'set', path, value: { $ref: '$result' } } }];
    const schema = s.shape ? shapeSchema(s.shape) : { type: 'string' };
    const whole = schema.type === 'object';
    const output = whole ? schema : { type: 'object', properties: { value: schema }, required: ['value'] };
    return [...before, { wait: { kind: 'llm', prompt: template, output }, land: { op: 'set', path, value: { $ref: whole ? '$result' : '$result/value' } } }];
  }

  // ── ui ─────────────────────────────────────────────────────────────────

  /** @param {Ast[]} rows @param {Env} env @param {number} depth @returns {any[]} */
  rows(rows, env, depth) {
    /** @type {any[]} */
    const out = [];
    for (const row of rows) {
      const before = this.alertPlaced;
      const nodes = this.row(row, env, depth);
      // The message of an action that stops shows up right under the control that ran it.
      const here = !before && !this.alertPlaced && !env.item && this.canFail(row);
      if (here) {
        this.alertPlaced = true;
        if (row.marks.some((/** @type {Ast} */ m) => m.k === 'many')) out.push(errorAlert(), ...nodes);
        else out.push(...nodes, errorAlert());
      } else out.push(...nodes);
    }
    return out;
  }

  // ── pages ──────────────────────────────────────────────────────────────

  /** Lines above the first section are the site's header when they only hold a logo and links. @param {Ast[]} ui */
  page(ui) {
    this.onPage = true;
    const first = ui.findIndex((n) => n.k === 'section');
    const top = ui.slice(0, first);
    /** @type {any[]} */
    const out = [];
    if (top.length) {
      const bar = top.every((row) => row.marks.every((/** @type {Ast} */ m) => m.k === 'logo' || m.k === 'act'));
      if (bar) out.push({ component: 'telos-section', props: { place: 'head' }, children: top.flatMap((row) => row.marks.flatMap((/** @type {Ast} */ m) => this.mark(m, {}, 0))) });
      else out.push({ component: 'telos-section', props: { size: 3 }, children: this.rows(top, {}, 0) });
    }
    for (const s of ui.slice(first)) {
      if (!s.lines.length && !this.partial) this.fail('this section is empty: what it holds goes on the lines below', s);
      const lead = s.size > 4 && s.tone !== 'foot' && !holds(s.lines, ['picture', 'group', 'ask', 'many', 'chart', 'links', 'meter', 'stack']);
      const place = s.tone === 'foot' ? 'foot' : lead ? 'lead' : undefined;
      const props = {
        size: Math.min(s.size, 5),
        ...(s.tone && s.tone !== 'foot' ? { tone: s.tone } : {}),
        ...(place ? { place } : {}),
        ...(s.name ? { name: this.plain(s.name), anchor: `s-${slug(this.plain(s.name))}` } : {}),
        ...(s.picture ? this.source(s.picture, {}) : {}),
      };
      this.grand = s.size > 4;
      out.push({ component: 'telos-section', props, children: this.rows(s.lines, {}, 0) });
      this.grand = false;
    }
    return out;
  }

  /** Text without holes. @param {Ast} n @returns {string} */
  plain(n) {
    if (n.parts.some((/** @type {any} */ p) => typeof p !== 'string')) this.fail('a section name is plain text, without {holes}', n);
    return n.parts.filter((/** @type {any} */ p) => typeof p === 'string').join('');
  }

  /** What a picture shows, and where it comes from when it already exists. @param {Ast} m @param {Env} env */
  source(m, env) {
    const value = this.string(m.value, env);
    if (m.about) return { src: value, about: this.string(m.about, env) };
    if (m.value.k === 'str' && /^(https:|\/)/.test(String(m.value.parts[0]))) this.fail('say what this picture shows, for people who cannot see it: @@ "address" "what it shows"', m);
    return { about: value };
  }

  /** @param {Ast} row @param {Env} env @param {number} depth @returns {any[]} */
  row(row, env, depth) {
    const marks = row.marks;
    if (marks.length === 1) return this.mark(marks[0], env, depth);
    const cells = marks.map((/** @type {Ast} */ m) => this.mark(m, env, depth));
    if (marks.every((/** @type {Ast} */ m) => m.k === 'act' && !asksFirst(m))) return [{ component: 'cre8-button-group', children: cells.flat() }];
    const together = this.together(marks, env);
    if (together) return [{ component: 'telos-line', props: { by: together }, children: cells.map((/** @type {any[]} */ c) => ({ component: 'cre8-grid-item', children: c })) }];
    // On a page, columns stand further apart, and stack on a phone.
    const columns = this.onPage && !depth && holds(marks, ['picture', 'stack', 'group']);
    return [
      {
        component: 'cre8-grid',
        props: { variant: (columns ? WALL : GRID)[Math.min(cells.length, 4)], ...(columns ? { gap: 'lg' } : holds(marks, ['ask']) ? {} : { gap: 'sm' }) },
        children: cells.map((/** @type {any[]} */ c) => ({ component: 'cre8-grid-item', ...(columns ? { props: { fullHeight: true } } : {}), children: c })),
      },
    ];
  }

  /**
   * Whether a line is one thing rather than columns. A thumbnail belongs to the
   * words after it; in a surface, fine print belongs to the words before it.
   * Lines straight under a * stay columns, so its rows line up.
   * @param {Ast[]} marks @param {Env} env
   */
  together(marks, env) {
    const [first, ...rest] = marks;
    if (first.k === 'picture' && first.size === 1 && !rest.some((m) => m.k === 'picture' || m.k === 'group' || m.k === 'stack')) return 'picture';
    const words = (/** @type {Ast} */ m) => m.k === 'show' && !['code', 'prose'].includes(m.tone) && this.typeOf(m.value, env).t !== 'list';
    return env.inside && words(first) && !first.tone && first.size > 1 && rest.every((m) => words(m) && m.size === 1) ? 'words' : undefined;
  }

  /** @param {Ast} m @param {Env} env @param {number} depth @returns {any[]} */
  mark(m, env, depth) {
    switch (m.k) {
      case 'group':
        return [this.group(m, env, depth)];
      case 'stack':
        return this.rows(m.lines, env, depth);
      case 'picture':
        return [{ component: 'telos-picture', props: { size: Math.min(m.size, 4), ...this.source(m, env) } }];
      case 'logo': {
        const name = this.string(m.about ?? m.value, env);
        if (!this.title && typeof name === 'string') this.title = name;
        return [{ component: 'telos-logo', props: { name, ...(m.about ? { src: this.string(m.value, env) } : {}) } }];
      }
      case 'gap':
        return [{ component: 'telos-gap', props: { size: Math.min(m.size, 3) } }];
      case 'rule':
        return [{ component: 'cre8-divider' }];
      case 'when': {
        const then = this.rows(m.lines, env, depth);
        return [{ $if: this.expr(m.cond, env), then, ...(m.other ? { else: this.rows(m.other, env, depth) } : {}) }];
      }
      case 'show':
        return this.show(m, env, depth);
      case 'meter': {
        const number = (/** @type {Ast} */ n) => ({ $expr: { $fn: 'number', args: [this.expr(n, env)] } });
        const label = m.label ? { label: this.string(m.label, env) } : {};
        const status = TONES[m.tone] && m.tone !== '?' ? { status: TONES[m.tone] } : {};
        return [
          ...(m.label ? [{ component: 'cre8-text-passage', props: { size: 'small' }, children: [label.label] }] : []),
          { component: 'cre8-progress-meter', props: { ...label, value: number(m.value), max: number(m.max), ...status } },
        ];
      }
      case 'chart':
        return this.chart(m, env);
      case 'links':
        return [this.links(m, env)];
      case 'ask':
        return [this.ask(m, env)];
      case 'act':
        return asksFirst(m) ? [this.askFirst(m, env)] : [this.act(m, env)];
      case 'more':
        if (!m.lines.length) this.fail(`say what "${m.size > 1 ? '++' : '+'}" opens: indent lines under it`, m);
        return [{ component: m.size > 1 ? 'telos-dialog' : 'telos-fold', props: { label: this.string(m.label, env) }, children: this.rows(m.lines, env, depth + 1) }];
      case 'why':
        return this.why(m, env, depth);
      case 'change':
        return this.change(m, env, depth);
      default:
        return this.many(m, env, depth);
    }
  }

  /** @param {Ast} m @param {Env} around @param {number} depth */
  group(m, around, depth) {
    const env = { ...around, inside: true };
    const lines = [...m.lines];
    /** @type {Record<string, any[]>} */
    const slots = {};
    const only = (/** @type {Ast | undefined} */ row) => (row?.marks.length === 1 ? row.marks[0] : undefined);
    const head = only(lines[0]);
    if (head?.k === 'show' && head.size >= 3 && !head.tone) {
      lines.shift();
      slots.header = [this.heading(head, env, depth, depth ? 'title-default' : head.size > 3 ? 'headline-large' : 'title-large')];
    }
    const foot = lines.length > 1 ? lines.at(-1) : undefined;
    if (foot?.marks.every((/** @type {Ast} */ a) => a.k === 'act' && !asksFirst(a))) lines.pop();
    slots.default = this.rows(lines, env, depth + 1);
    if (foot && !lines.includes(foot)) {
      slots.footer = this.row(foot, env, depth + 1);
      if (!this.alertPlaced && !env.item && this.canFail(foot)) {
        this.alertPlaced = true;
        slots.default.push(errorAlert());
      }
    }
    slots.default = this.inset(slots.default);
    // Cards side by side on a page end at the same height.
    const card = { component: 'cre8-card', ...(this.onPage ? { props: { fullHeight: true } } : {}), slots };
    return m.tone ? { component: 'telos-surface', props: { tone: m.tone }, children: [card] } : card;
  }

  /** A surface on a surface: cre8 takes a card inside a card only by way of a grid. @param {any[]} nodes @returns {any[]} */
  inset(nodes) {
    return nodes.map((n) => {
      if (n?.component === 'cre8-card' || n?.component === 'telos-surface') return { component: 'cre8-grid', props: { gap: 'sm' }, children: [{ component: 'cre8-grid-item', children: [n] }] };
      const out = { ...n };
      for (const key of ['then', 'else', 'empty']) if (Array.isArray(n?.[key])) out[key] = this.inset(n[key]);
      if (n?.$each && n.node) out.node = this.inset([n.node])[0];
      return typeof n === 'string' ? n : out;
    });
  }

  /** @param {Ast} m @param {Env} env @param {number} depth @param {string} type */
  heading(m, env, depth, type) {
    if (!this.title && m.value.k === 'str' && m.value.parts.length === 1 && typeof m.value.parts[0] === 'string') this.title = m.value.parts[0];
    return { component: 'cre8-heading', props: { tagVariant: `h${Math.min(depth + 2, 6)}`, type }, children: [this.string(m.value, env)] };
  }

  /** @param {Ast} m @param {Env} env @param {number} depth @returns {any[]} */
  show(m, env, depth) {
    const type = this.typeOf(m.value, env);
    if (type.t === 'list') {
      const fields = Object.entries(type.of?.f ?? {}).filter(([, t]) => ['text', 'number', 'date', 'any'].includes(t.t));
      if (fields.length) {
        const row = Object.fromEntries(fields.map(([k]) => [k, { $fn: 'string', args: [{ $ref: `$item/${k}` }] }]));
        return [{ component: 'cre8-table', props: { behavior: 'responsive', columns: fields.map(([key]) => ({ label: humanize(key), key })), rows: { $expr: { $map: this.expr(m.value, env), to: row } } } }];
      }
      return this.many({ ...m, k: 'many', size: 1, list: m.value, lines: [{ ...m, k: 'row', marks: [{ ...m, k: 'show', size: 2, tone: '', value: { ...m, k: 'name', name: 'item' } }] }] }, env, depth);
    }
    const text = this.string(m.value, env);
    if (m.tone === 'code' || m.tone === 'prose') return [{ component: `telos-${m.tone}`, props: { text } }];
    if (m.tone) {
      const status = TONES[m.tone];
      return [m.size === 1 ? { component: 'cre8-badge', props: { text, status, variant: 'light' } } : { component: 'cre8-inline-alert', props: { status }, children: [text] }];
    }
    if (m.size >= 3) return [this.heading(m, env, depth, m.size > 3 ? (this.grand ? 'display-default' : 'display-small') : depth ? 'title-default' : 'headline-default')];
    return [{ component: 'cre8-text-passage', ...(m.size === 1 ? { props: { size: 'small' } } : this.grand && !depth ? { props: { size: 'large' } } : {}), children: [text] }];
  }

  /** Why to believe it: a number is confidence, words are a reason, words and an address a source. @param {Ast} m @param {Env} env @param {number} depth @returns {any[]} */
  why(m, env, depth) {
    const type = this.typeOf(m.value, env);
    /** @type {any[]} */
    let nodes;
    let label = 'Why';
    if (type.t === 'list') {
      const f = type.of?.f ?? {};
      const [title, url] = [['title', 'name', 'source', 'label'], ['url', 'link', 'href', 'address']].map((names) => names.find((n) => n in f));
      const field = (/** @type {string} */ name) => ({ ...m, k: 'name', name });
      if (type.of?.f && !title) this.fail('a list of sources needs a title field, and a url field to link them', m);
      const line = { ...m, size: 1, value: field(title ?? 'item'), url: url ? field(url) : undefined, source: true };
      nodes = this.many({ ...m, k: 'many', size: 1, tone: '', list: m.value, lines: [{ ...m, k: 'row', marks: [line] }] }, env, depth);
      label = 'Sources';
    } else if (type.t === 'number') {
      const value = this.expr(m.value, env);
      nodes = [{ component: 'cre8-badge', props: { text: { $expr: { $fn: '_sure', args: [value] } }, status: { $expr: { $fn: '_sure', args: [value, 'status'] } }, variant: 'light' } }];
      label = 'How sure';
    } else if (m.url || m.source) {
      nodes = [{ component: 'telos-source', props: { title: this.string(m.value, env), ...(m.url ? { url: this.string(m.url, env) } : {}) } }];
      label = 'Source';
    } else nodes = [{ component: 'telos-why', props: { text: this.string(m.value, env) } }];
    return m.size > 1 ? [{ component: 'telos-fold', props: { label }, children: nodes }] : nodes;
  }

  /** What changed: numbers show how far they moved, texts show their edits. @param {Ast} m @param {Env} env @param {number} depth @returns {any[]} */
  change(m, env, depth) {
    const bare = (/** @type {Ast} */ n) => (n.k === 'call' && ['currency', 'fixed', 'percent', 'round'].includes(n.name) ? n.args[0] : n);
    if (this.typeOf(bare(m.value), env).t === 'text') return [{ component: 'telos-diff', props: { before: this.string(m.from, env), after: this.string(m.value, env) } }];
    const moved = { $expr: { $fn: 'change', args: [this.expr(bare(m.value), env), this.expr(bare(m.from), env)] } };
    return [...this.show({ ...m, k: 'show', tone: '' }, env, depth), { component: 'cre8-text-passage', props: { size: 'small' }, children: [moved] }];
  }

  /** An action with consequences: it says what will happen, and runs on the second press. @param {Ast} m @param {Env} env */
  askFirst(m, env) {
    if (!m.body && m.label.k === 'name' && this.actions.has(m.label.name)) {
      const { name } = m.label;
      m = { ...m, label: { ...m.label, k: 'str', parts: [humanize(name)] }, body: [{ ...m, k: 'run', name }] };
    }
    const own = env.item && !env.list?.startsWith('/_');
    const words = m.label.k === 'str' ? m.label.parts.filter((/** @type {any} */ p) => typeof p === 'string').join(' ') : 'act';
    const key = slug(`${words}_${++this.hoisted}`);
    if (!own) this.asks = true;
    const path = own ? `$item/_ask_${key}` : `/_ask/${key}`;
    const on = env.item && !own ? { $ref: '$index' } : true;
    const set = (/** @type {any} */ value) => ({ ...m, k: 'raw', steps: [{ op: 'set', path, value }] });
    const plain = { ...m, tone: m.tone.replace('?', ''), warning: undefined };
    if (!m.body) this.fail('this action asks first, so it needs { steps } to run after a yes', m);
    const first = this.act({ ...plain, body: [set(on)] }, env);
    const yes = this.act({ ...plain, size: 3, body: [set(false), ...(m.body ?? [])] }, env);
    const no = this.act({ ...plain, size: 1, tone: '', label: { ...m, k: 'str', parts: ['Cancel'] }, body: [set(false)] }, env);
    if (this.waits(m.body)) first.props.loading = yes.props.loading;
    const warning = m.warning ? this.string(m.warning, env) : 'Are you sure?';
    const asked = env.item && !own ? { $fn: 'eq', args: [{ $ref: path }, { $ref: '$index' }] } : { $ref: path };
    return { $if: asked, then: [{ component: 'cre8-text-passage', children: [warning] }, { component: 'cre8-button-group', children: [yes, no] }], else: [first] };
  }

  /** Until there is something to draw, a chart says so in the space it will take. @param {Ast} m @param {Env} env */
  chart(m, env) {
    const name = (/** @type {Ast} */ n) => humanize(n.k === 'mem' || n.k === 'name' ? n.name : 'Value');
    const datasets = m.series.map((/** @type {Ast} */ s) => ({ label: name(s), data: this.expr(s, env) }));
    const args = datasets.map((/** @type {any} */ d) => d.data);
    const height = [0, 140, 260, 300, 380][Math.min(m.size, 4)];
    const options = { $expr: { maintainAspectRatio: false, scales: { y: { ticks: { precision: { $fn: '_decimals', args } } } } } };
    return [
      {
        $if: { $fn: '_drawn', args },
        then: [{ component: 'cre8-chart', props: { type: m.size === 3 ? 'bar' : 'line', height, options, data: { $expr: { labels: this.expr(m.by, env), datasets } } } }],
        else: [{ component: 'telos-empty', props: { height, text: `No ${datasets.length > 1 ? 'data' : datasets[0].label.toLowerCase()} yet` } }],
      },
    ];
  }

  /** Rows that connect things: each is worked out to { from, to, amount }. @param {Ast} m @param {Env} env */
  links(m, env) {
    const type = this.typeOf(m.list, env);
    const row = { item: type.of ?? ANY, outer: env.item, list: '(computed)' };
    const fields = row.item.f;
    /** @param {string} name @returns {Ast} */
    const field = (name) => ({ k: 'name', line: m.line, col: m.col, name });
    for (const end of ['from', 'to']) if (fields && !m[end] && !(end in fields)) this.fail(`each row needs a "${end}": give it that field, or say which one it is: &${m.form} rows from customer to product`, m);
    const by = m.by ?? (fields && AMOUNTS.filter((a) => a in fields).map(field)[0]);
    const numbers = Object.entries(fields ?? {}).filter(([k, t]) => t.t === 'number' && k !== 'from' && k !== 'to').map(([k]) => k);
    if (!by && numbers.length) this.fail(`say how much each row counts: by ${numbers.join(' or by ')}, or by 1 when every row counts the same`, m);
    const end = (/** @type {string} */ name) => (m[name] ? this.expr(m[name], row) : { $ref: `$item/${name}` });
    const list = this.expr(m.list, env);
    const rows = m.where ? { $where: list, cond: this.expr(m.where, row) } : list;
    const unit = by && (by.k === 'name' || by.k === 'mem') && !['amount', 'value', 'weight', 'count', 'total', 'size'].includes(by.name) ? humanize(by.name).toLowerCase() : '';
    return {
      component: 'telos-links',
      props: {
        form: m.form,
        size: Math.min(m.size, 3),
        ...(m.label ? { label: this.string(m.label, env) } : {}),
        ...(unit ? { unit } : {}),
        links: { $expr: { $map: rows, to: { from: end('from'), to: end('to'), amount: by ? this.expr(by, row) : 1 } } },
        ...(m.of ? { things: { $expr: this.expr(m.of, env) } } : {}),
      },
    };
  }

  /** @param {Ast} m @param {Env} env */
  ask(m, env) {
    const path = this.place(m.target, env);
    const type = this.typeOf(m.target, env);
    const label = m.label ? this.string(m.label, env) : humanize(m.target.name);
    const value = { $expr: { $fn: 'string', args: [{ $ref: path }] } };
    const number = (/** @type {Ast} */ n) => ({ $expr: { $fn: 'number', args: [this.expr(n, env)] } });
    if (m.range) return { component: 'telos-range', props: { label, value: number(m.target), min: number(m.range.from), max: number(m.range.to), ...(m.range.step ? { step: number(m.range.step) } : {}) }, events: { input: `set:${path}` } };
    if (m.most) return { component: 'telos-rating', props: { label, value: number(m.target), max: number(m.most) }, events: { change: `set:${path}` } };
    if (type.t === 'list' && !m.options) this.fail('the answer here is a list, so say what to choose from: ? name in ["A", "B"]', m);
    if (m.options && (type.t === 'list' || m.tone === 'tabs')) {
      const items = { $expr: { $fn: 'options', args: [this.expr(m.options, env)] } };
      if (type.t === 'list') return { component: 'telos-choices', props: { label, items, value: { $expr: { $ref: path } } }, events: { change: `set:${path}` } };
      return { component: 'telos-views', props: { label, items, value }, events: { change: `set:${path}` } };
    }
    if (m.options) {
      /** @type {any} */
      let items;
      if (m.options.k === 'list' && isLiteral(m.options)) items = m.options.items.map((/** @type {Ast} */ o) => ({ label: capital(String(o.raw ?? literal(o))), value: String(literal(o)) }));
      else items = { $expr: { $fn: 'options', args: [this.expr(m.options, env)] } };
      if (m.size > 1 && Array.isArray(items)) {
        const group = path.replace(/\W+/g, '-');
        return {
          component: 'cre8-radio-field',
          props: { label },
          children: items.map((o) => ({ component: 'cre8-radio-field-item', props: { name: group, ...o, checked: { $expr: { $fn: 'eq', args: [{ $fn: 'string', args: [{ $ref: path }] }, o.value] } } }, events: { click: `set:${path}` } })),
        };
      }
      return { component: 'cre8-select', props: { label, value, items }, events: { change: `set:${path}` } };
    }
    if (type.t === 'bool') return { component: 'cre8-checkbox-field', children: [this.tick(m, env, path, label)] };
    const hint = m.hint ? { placeholder: this.string(m.hint, env) } : {};
    if (m.size > 1 && type.t !== 'number' && type.t !== 'date') return { component: 'telos-writing', props: { label, value, ...hint }, events: { input: `set:${path}` } };
    if (type.t === 'date') return { component: 'cre8-date-picker', props: { label, value }, events: { input: `set:${path}` } };
    return { component: 'cre8-field', props: { label, value, ...(type.t === 'number' ? { type: 'number' } : {}), ...hint }, events: { input: `set:${path}` } };
  }

  /** @param {Ast} m @param {Env} env @param {string} path @param {any} label */
  tick(m, env, path, label) {
    const flip = this.tool(`toggle_${m.target.name}`, [{ ...m, k: 'assign', op: '=', value: { ...m, k: 'not', of: m.target } }], env, `Switch ${humanize(m.target.name).toLowerCase()} on or off`);
    return {
      component: 'cre8-checkbox-field-item',
      props: { label, checked: { $expr: { $fn: 'not', args: [{ $fn: 'not', args: [{ $ref: path }] }] } }, value: env.item ? { $expr: { $fn: 'string', args: [{ $ref: '$index' }] } } : m.target.name },
      events: { change: flip },
    };
  }

  /** @param {Ast} m @param {Env} env */
  act(m, env) {
    const named = m.label.k === 'name' && this.actions.has(m.label.name) && !m.body && !m.link ? m.label.name : undefined;
    const text = named ? humanize(named) : this.string(m.label, env);
    const variant = ['', 'tertiary', 'secondary', 'primary'][Math.min(m.size, 3)];
    /** @type {any} */
    const node = { component: m.tone?.includes('-') ? 'cre8-danger-button' : 'cre8-button', props: { text, variant, ...(env.item ? { size: 'sm' } : {}) } };
    if (m.link) {
      const anchor = m.link.k === 'str' && String(m.link.parts[0]).startsWith('#') ? slug(this.plain(m.link)) : undefined;
      if (anchor !== undefined) {
        if (!this.anchors.has(anchor) && !this.partial) this.fail(`no section is named "${anchor}": name it on its line, === "${humanize(anchor)}"`, m.link);
        node.props.href = `#s-${anchor}`;
        return node;
      }
      if (!isUrl(m.link)) this.fail('a link starts with https:// written out, or is "#name" of a section', m.link);
      node.props.href = this.string(m.link, env);
      node.props.target = '_blank';
      return node;
    }
    const body = named ? [{ ...m, k: 'run', name: named }] : m.body;
    if (!body) {
      this.fail('this action does nothing: give it { steps } or the name of an action', m);
      return node;
    }
    const direct = body.length === 1 && body[0].k === 'run' && this.actions.has(body[0].name) ? this.toolOf.get(body[0].name) : undefined;
    const words = m.label.k === 'str' ? m.label.parts.filter((/** @type {any} */ p) => typeof p === 'string').join(' ') : (m.label.name ?? '');
    const tool = direct ?? this.tool(words || 'act', body, env, typeof text === 'string' ? text : humanize(words || 'act'));
    node.events = { click: tool };
    if (this.waits(body)) node.props.loading = { $bind: `/busy/${tool}`, default: false };
    return node;
  }

  /** @param {Ast} m @param {Env} env @param {number} depth @returns {any[]} */
  many(m, env, depth) {
    const type = this.typeOf(m.list, env);
    let path = this.quietRef(m.list, env);
    let where = m.where;
    if (path && /^\/\w+$/.test(path) && this.isFormula(path.slice(1))) path = this.copyOf(this.expr(m.list, env));
    if (!path && m.list.k === 'mem') {
      // * todos.done is * todos where done, so its items are the real ones.
      const base = this.typeOf(m.list.of, env);
      const from = this.quietRef(m.list.of, env);
      if (from && base.of?.f?.[m.list.name]?.t === 'bool' && !where) {
        path = from;
        where = { ...m.list, k: 'name', name: m.list.name };
      }
    }
    if (!path) {
      const list = this.expr(m.list, env);
      if (env.item) this.fail('inside a list, loop over a plain field: * item.parts', m.list);
      path = this.copyOf(list);
    }
    /** @type {Env} */
    const inner = { item: type.of ?? ANY, outer: env.item, list: path };
    const condition = where ? { where: this.expr(where, inner) } : {};
    const only = m.lines.length === 1 && m.lines[0].marks.length === 1 ? m.lines[0].marks[0] : undefined;
    const label = m.label ? this.string(m.label, env) : undefined;
    const empty = m.other ? this.rows(m.other, env, depth) : undefined;
    /** @param {any} wrap */
    const elseEmpty = (wrap) => (empty ? { empty: wrap } : {});
    if (!m.lines.length) this.fail('say what each item looks like: indent lines under "*"', m);

    if (MANNERS[m.tone]) return [...this.heads(label, depth), this.manner(m, path, condition, inner, depth, elseEmpty(empty))];
    if (m.size === 1 && only?.k === 'act' && !asksFirst(only)) return [...this.heads(label, depth), { component: 'cre8-button-group', children: [{ $each: path, ...condition, node: this.act(only, inner), ...elseEmpty(empty) }] }];
    if (m.size === 1 && only?.k === 'ask' && !only.options && this.typeOf(only.target, inner).t === 'bool') {
      const text = only.label ? this.string(only.label, inner) : humanize(only.target.name);
      const field = { component: 'cre8-checkbox-field', ...(label ? { props: { label } } : {}), children: [{ $each: path, ...condition, node: this.tick(only, inner, this.place(only.target, inner), text) }] };
      if (!empty) return [field];
      const some = where ? { $where: { $ref: path }, cond: condition.where } : { $ref: path };
      return [{ $if: { $fn: 'len', args: [some] }, then: [field], else: empty }];
    }
    const heading = this.heads(label, depth);
    if (m.size === 1 && only?.k === 'show' && !only.tone && only.size < 3 && this.typeOf(only.value, inner).t !== 'list') {
      const item = { component: 'cre8-list-item', children: [this.string(only.value, inner)] };
      return [...heading, { component: 'cre8-list', children: [{ $each: path, ...condition, node: item, ...elseEmpty([{ component: 'cre8-list-item', children: empty }]) }] }];
    }
    const body = this.rows(m.lines, inner, depth + 1);
    if (m.size === 1) return [...heading, { $each: path, ...condition, node: { $if: true, then: body }, ...elseEmpty(empty) }];
    const tile = only?.k === 'group' ? body : [this.group({ ...m, k: 'group', lines: m.lines }, inner, depth + 1)];
    return [
      ...heading,
      {
        component: 'cre8-grid',
        props: { variant: WALL[Math.min(m.size, 4)], gap: this.onPage && !depth ? 'lg' : 'sm' },
        children: [{ $each: path, ...condition, node: { component: 'cre8-grid-item', ...(this.onPage ? { props: { fullHeight: true } } : {}), children: tile }, ...elseEmpty([{ component: 'cre8-grid-item', children: empty }]) }],
      },
    ];
  }

  /** @param {any} label @param {number} depth */
  heads(label, depth) {
    return label === undefined ? [] : [{ component: 'cre8-heading', props: { tagVariant: `h${Math.min(depth + 2, 6)}`, type: 'label-default' }, children: [label] }];
  }

  /** Lists with an order in time: steps of a process, things to browse, turns in a talk. @param {Ast} m @param {string} path @param {any} condition @param {Env} inner @param {number} depth @param {any} rest */
  manner(m, path, condition, inner, depth, rest) {
    const [holder, each] = MANNERS[m.tone];
    /** @type {any} */
    const props = {};
    let lines = m.lines;
    if (m.tone === 'steps') props.stage = { $expr: { $fn: '_stage', args: [{ $ref: '$item' }] } };
    if (m.tone === 'talk') {
      const who = ['who', 'role', 'from', 'author', 'speaker', 'name'].find((n) => n in (inner.item?.f ?? {}));
      if (!who) this.fail('each turn of a talk needs a who field: { who: "me", text: "Hi" }', m);
      else {
        props.who = `{{$item/${who}}}`;
        props.mine = { $expr: { $fn: '_mine', args: [{ $ref: `$item/${who}` }] } };
      }
    }
    if (m.tone === 'slides' && lines.length === 1 && lines[0].marks.length === 1 && lines[0].marks[0].k !== 'group') lines = [{ ...m, k: 'row', marks: [{ ...m, k: 'group', tone: '', lines }] }];
    return { component: holder, children: [{ $each: path, ...condition, node: { component: each, props, children: this.rows(lines, inner, depth + 1) }, ...rest }] };
  }

  /** @param {string} name */
  isFormula(name) {
    const v = this.vars.get(name);
    return !!v?.node && !v.changed && !isLiteral(v.node.value);
  }

  /** Keep a computed list in state so items have somewhere to live. @param {any} list */
  copyOf(list) {
    const spot = `/_list${++this.hoisted}`;
    this.derived[spot] = list;
    return spot;
  }

  // ── what an action can do ──────────────────────────────────────────────

  /** @param {any} n @returns {boolean} */
  waits(n) {
    return this.reaches(n, (s) => s.k === 'wait');
  }
  /** @param {any} n @returns {boolean} */
  canFail(n) {
    return this.reaches(n, (s) => s.k === 'wait' || s.k === 'guard');
  }
  /** @param {any} n @param {(s: Ast) => boolean} test @param {Set<string>} [seen] @returns {boolean} */
  reaches(n, test, seen = new Set()) {
    if (!n || typeof n !== 'object') return false;
    if (Array.isArray(n)) return n.some((c) => this.reaches(c, test, seen));
    if (test(n)) return true;
    const called = n.k === 'run' ? n.name : n.k === 'act' && n.label.k === 'name' && !n.body ? n.label.name : undefined;
    if (called && !seen.has(called)) {
      seen.add(called);
      if (this.reaches(this.actions.get(called)?.body, test, seen)) return true;
    }
    return ['marks', 'lines', 'body', 'other'].some((k) => this.reaches(n[k], test, seen));
  }
}

/** @type {Record<string, [string, string]>} */
const MANNERS = { steps: ['telos-steps', 'telos-step'], slides: ['telos-slides', 'telos-slide'], talk: ['telos-talk', 'telos-said'] };
/** @param {Ast} m */
const asksFirst = (m) => m.k === 'act' && !!m.tone?.includes('?');

const errorAlert = () => ({ $if: { $ref: '/error' }, then: { component: 'cre8-inline-alert', props: { status: 'warning' }, children: ['{{/error}}'] } });

/** @param {any[]} steps @returns {boolean} */
const canStop = (steps) => (steps ?? []).some((s) => s.op === 'guard' || canStop(s.then) || canStop(s.else));

/** @param {Type} a @param {Type} b @returns {Type} the more telling of two types */
function merge(a, b) {
  if (a.t === 'any') return b;
  if (b.t === 'any') return a;
  if (a.t === 'list' && b.t === 'list') return { t: 'list', of: merge(a.of ?? ANY, b.of ?? ANY) };
  if (a.t === 'obj' && b.t === 'obj') {
    const f = { ...a.f };
    for (const [k, v] of Object.entries(b.f ?? {})) f[k] = f[k] ? merge(f[k], v) : v;
    return { t: 'obj', f };
  }
  return a;
}

/** @param {Ast} s @returns {Type} */
function shapeType(s) {
  if (s.k === 'list') return { t: 'list', of: shapeType(s.of) };
  if (s.k === 'obj') return { t: 'obj', f: Object.fromEntries(s.fields.map((/** @type {[string, Ast]} */ [k, v]) => [k, shapeType(v)])) };
  return s.k === 'number' ? NUMBER : s.k === 'bool' ? BOOL : TEXT;
}

/** @param {Ast} s @returns {any} */
function shapeSchema(s) {
  if (s.k === 'list') return { type: 'array', items: shapeSchema(s.of) };
  if (s.k === 'obj') {
    const properties = Object.fromEntries(s.fields.map((/** @type {[string, Ast]} */ [k, v]) => [k, shapeSchema(v)]));
    return { type: 'object', properties, required: Object.keys(properties) };
  }
  if (s.k === 'choice') return { type: 'string', enum: s.options };
  return { type: s.k === 'number' ? 'number' : s.k === 'bool' ? 'boolean' : 'string' };
}

/** @param {Type} type */
const blank = (type) => (type.t === 'list' ? [] : type.t === 'obj' ? {} : type.t === 'number' ? 0 : type.t === 'bool' ? false : type.t === 'any' ? null : '');

/** @param {Ast} n @returns {boolean} */
function isLiteral(n) {
  if (n.k === 'lit') return true;
  if (n.k === 'str') return n.parts.every((/** @type {any} */ p) => typeof p === 'string');
  if (n.k === 'list') return n.items.every(isLiteral);
  if (n.k === 'obj') return n.fields.every((/** @type {[string, Ast]} */ [, v]) => isLiteral(v));
  return n.k === 'bin' && n.op === '-' && n.a.k === 'lit' && n.b.k === 'lit';
}

/** @param {Ast} n @returns {any} */
function literal(n) {
  if (n.k === 'str') return n.parts.join('');
  if (n.k === 'list') return n.items.map(literal);
  if (n.k === 'obj') return Object.fromEntries(n.fields.map((/** @type {[string, Ast]} */ [k, v]) => [k, literal(v)]));
  return n.k === 'bin' ? n.a.value - n.b.value : n.value;
}

/** @param {any} n @param {string} name @returns {boolean} */
function mentions(n, name) {
  if (!n || typeof n !== 'object') return false;
  if (n.k === 'name' && n.name === name) return true;
  return Object.values(n).some((c) => mentions(c, name));
}

/** @param {any} n @param {string[]} kinds @returns {boolean} */
function holds(n, kinds) {
  if (!n || typeof n !== 'object') return false;
  return kinds.includes(n.k) || Object.values(n).some((c) => holds(c, kinds));
}

/** What a wait fetches rather than asks a model. */
const ADDRESS = /^(https?:\/\/|\/data\/)/;
/** @param {any[] | undefined} start @param {any[]} rest */
const join = (start, rest) => start && [...start, ...rest];
/** @param {Ast} n */
const isUrl = (n) => n.k === 'str' && typeof n.parts[0] === 'string' && n.parts[0].startsWith('https://');
/** Rows the person added, or that came with the site. @param {Ast} n */
const isData = (n) => n.k === 'str' && typeof n.parts[0] === 'string' && n.parts[0].startsWith('/data/');
/** @param {string} s */
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/** @param {string} s */
const humanize = (s) => capital(s.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
/** @param {string} s */
const slug = (s) => (s.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^[_0-9]+|_+$/g, '').slice(0, 36).replace(/_+$/, '') || 'act');
