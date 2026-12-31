// @ts-check
/**
 * Telos, the language apps are written in: text to syntax tree.
 *
 * A few marks carry the intent (# show, ? ask, ! act, * many, [ ] group,
 * -> when, <~ wait for). Repeating a mark is its scale, a mark joined to it is
 * its tone, and its line and indent are its place. telos.js gives them meaning.
 */

import { SURFACE_TONES } from './site.js';

export class TelosError extends Error {
  /** @param {string} message @param {number} line @param {number} col */
  constructor(message, line, col) {
    super(`line ${line}:${col}: ${message}`);
    this.line = line;
  }
}

/** @typedef {{ k: string, v?: any, line: number, col: number, space?: boolean, raw?: string, size?: number, tone?: string }} Token */
/** @typedef {{ k: string, line: number, col: number, [key: string]: any }} Ast */

const KEYWORDS = new Set(['and', 'or', 'not', 'in', 'where', 'by', 'of', 'as', 'else', 'stop', 'yes', 'no', 'true', 'false', 'nothing']);
const LINKS = new Set(['in', 'where', 'by', 'of', 'as']);
/** A surface with a background: the tone is joined to the bracket. */
const SURFACE = new RegExp(`^(\\[)(${SURFACE_TONES.join('|')})(?=\\s|$)`);
/** A word joined to a mark is its manner: *steps plan. With a space it is an ordinary name. */
const MANNER = /^([#*?])(code|prose|steps|slides|talk|tabs)(?=[ \t]+[A-Za-z_"'[])/;
/** What connects: &web is a network, &flow is movement from one thing to the next. */
const CONNECT = /^(&+)(web|flow)?(?=\s)/;
const OPS = ['---', '..', '<~', '->', '+=', '-=', '==', '!=', '<=', '>=', '<', '>', '=', '+', '-', '/', '%', '(', ')', '[', ']', '{', '}', ',', ':', ';', '.', '|'];

/** The one name that would reach past the app's own data. @param {number} line @param {number} col @returns {never} */
const reserved = (line, col) => {
  throw new TelosError('"__proto__" cannot be used as a name', line, col);
};

/** @param {string} src @param {number} [line] @param {number} [col] @returns {Token[]} */
export function lex(src, line = 1, col = 1) {
  /** @type {Token[]} */
  const out = [];
  let i = 0;
  let fresh = true;
  /** @param {number} n */
  const move = (n) => {
    for (let j = 0; j < n; j++) {
      if (src[i] === '\n') (line++, (col = 1));
      else col++;
      i++;
    }
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') {
      move(1);
      fresh = true;
      continue;
    }
    if (/\s/.test(c)) {
      move(1);
      continue;
    }
    if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') move(1);
      continue;
    }
    const at = { line, col };
    if (fresh) {
      out.push({ k: 'nl', v: col, ...at });
      fresh = false;
    }
    const space = i === 0 || /\s/.test(src[i - 1]);
    if (c === '"' || c === "'") {
      out.push({ k: 'str', v: readString(c), space, ...at });
      continue;
    }
    const rest = src.slice(i);
    let m = /^\d+(\.\d+)?(%(?![ \t]*[\w("]))?/.exec(rest);
    if (m) {
      out.push({ k: 'num', v: m[2] ? parseFloat(m[0]) / 100 : Number(m[0]), raw: m[0], space, ...at });
      move(m[0].length);
      continue;
    }
    m = /^[A-Za-z_]\w*/.exec(rest);
    if (m) {
      if (m[0] === '__proto__') reserved(line, col);
      out.push({ k: KEYWORDS.has(m[0]) ? 'key' : 'name', v: m[0], space, ...at });
      move(m[0].length);
      continue;
    }
    // Marks: the run length is the scale, a joined sign is the tone.
    m = MANNER.exec(rest) ?? CONNECT.exec(rest) ?? /^(#+)([-+!?](?!=))?/.exec(rest) ?? /^(!+)(?!=)(-\?|-|\?)?/.exec(rest) ?? /^(\^+)/.exec(rest) ?? /^(\?+)/.exec(rest) ?? /^(\*+)/.exec(rest)
      ?? /^(@+)(logo\b)?/.exec(rest) ?? /^(~+)/.exec(rest) ?? /^(={3,})/.exec(rest) ?? SURFACE.exec(rest);
    if (m) {
      out.push({ k: 'mark', v: m[1][0], raw: m[0], space, ...at, ...{ size: m[1].length, tone: m[2] ?? '' } });
      move(m[0].length);
      continue;
    }
    const op = OPS.find((o) => rest.startsWith(o));
    if (!op) throw new TelosError(`unexpected "${c}"`, line, col);
    out.push({ k: 'op', v: op, space, ...at });
    move(op.length);
  }
  out.push({ k: 'end', line, col });
  return out;

  /** A string is a list of parts: plain text, or the tokens of a {hole}. @param {string} quote */
  function readString(quote) {
    const start = { line, col };
    /** @type {Array<string | Token[]>} */
    const parts = [];
    let text = '';
    move(1);
    while (src[i] !== quote) {
      if (i >= src.length) throw new TelosError('this string never closes', start.line, start.col);
      if (src[i] === '\\') {
        const e = src[i + 1];
        text += e === 'n' ? '\n' : e === 't' ? '\t' : (e ?? '');
        move(2);
      } else if (src[i] === '{') {
        move(1);
        const from = { i, line, col };
        let depth = 1;
        let quoted = '';
        while (depth > 0) {
          if (i >= src.length) throw new TelosError('a {hole} in this string never closes', start.line, start.col);
          if (quoted ? src[i] === quoted : src[i] === '"' || src[i] === "'") quoted = quoted ? '' : src[i];
          else if (!quoted && src[i] === '{') depth++;
          else if (!quoted && src[i] === '}') depth--;
          move(1);
        }
        if (text) parts.push(text);
        text = '';
        parts.push(lex(src.slice(from.i, i - 1), from.line, from.col).filter((t) => t.k !== 'nl'));
      } else {
        text += src[i];
        move(1);
      }
    }
    move(1);
    if (text || !parts.length) parts.push(text);
    return parts;
  }
}

/** @param {string} src @returns {Ast[]} top-level declarations, actions and ui lines */
export function parse(src) {
  return new Parser(lex(src)).program();
}

class Parser {
  /** @param {Token[]} tokens */
  constructor(tokens) {
    this.t = tokens;
    this.p = 0;
  }
  get cur() {
    return this.t[this.p];
  }
  /** @param {number} [n] */
  peek(n = 1) {
    return this.t[Math.min(this.p + n, this.t.length - 1)];
  }
  /** @param {string} k @param {any} [v] @param {Token} [t] */
  is(k, v, t = this.cur) {
    return t.k === k && (v === undefined || t.v === v);
  }
  /** @param {string} k @param {any} [v] */
  eat(k, v) {
    if (!this.is(k, v)) return undefined;
    return this.t[this.p++];
  }
  /** @param {string} k @param {any} v @param {string} why @returns {Token} */
  need(k, v, why) {
    return this.eat(k, v) ?? this.fail(`expected ${v ? `"${v}"` : k} ${why}, found ${this.show()}`);
  }
  show() {
    const c = this.cur;
    return c.k === 'nl' ? 'a new line' : c.k === 'end' ? 'the end' : c.k === 'str' ? 'a string' : `"${c.raw ?? c.v}"`;
  }
  /** @param {string} message @param {{ line: number, col: number }} [at] @returns {never} */
  fail(message, at = this.cur) {
    throw new TelosError(message, at.line, at.col);
  }
  lines() {
    while (this.eat('nl') || this.eat('op', ',') || this.eat('op', ';'));
  }
  /** @template {Record<string, any>} T @param {string} k @param {{ line: number, col: number }} at @param {T} rest @returns {Ast} */
  node(k, at, rest) {
    return { k, line: at.line, col: at.col, ...rest };
  }

  program() {
    /** @type {Ast[]} */
    const out = [];
    /** @type {Ast | undefined} */
    let section;
    for (;;) {
      const nl = this.eat('nl');
      if (!nl) {
        if (this.eat('end')) return out;
        this.fail(`did not expect ${this.show()} here`);
      }
      const at = this.cur;
      if (this.is('name') && this.is('op', '=', this.peek())) {
        this.p += 2;
        out.push(this.node('let', at, { name: at.v, value: this.expr() }));
      } else if (this.is('mark', '!') && this.is('name', undefined, this.peek()) && this.is('op', '{', this.peek(2))) {
        this.p += 2;
        out.push(this.node('action', at, { name: this.t[this.p - 1].v, body: this.block() }));
      } else if (this.is('mark', '!') && this.is('op', '{', this.peek())) {
        this.p++;
        out.push(this.node('start', at, { body: this.block() }));
      } else if (!section && this.is('mark', '!') && at.raw === '!' && this.is('name', undefined, this.peek()) && ['nl', 'end'].includes(this.peek(2).k)) {
        this.p += 2;
        out.push(this.node('start', at, { body: [this.node('run', at, { name: this.t[this.p - 1].v })] }));
      } else if (this.is('name', 'every') && !this.is('op', undefined, this.peek())) {
        this.p++;
        out.push(this.node('every', at, { seconds: this.expr(), body: this.block() }));
      } else if (this.is('mark', '=')) {
        section = this.section();
        out.push(section);
      } else {
        this.line(section?.lines ?? out, nl.v);
      }
    }
  }

  /** A rule across the page: everything below it, up to the next one, is that section. */
  section() {
    const at = this.cur;
    this.p++;
    let tone = '';
    if (this.is('name')) {
      tone = this.t[this.p++].v;
      if (tone !== 'foot' && !SURFACE_TONES.includes(tone)) this.fail(`"${tone}" is not a background: use ${SURFACE_TONES.join(', ')} or foot`, at);
    }
    const name = this.is('str') ? this.expr() : undefined;
    const picture = this.is('mark', '@') ? this.picture() : undefined;
    if (!['nl', 'end'].includes(this.cur.k)) this.fail(`did not expect ${this.show()} after "===": what the section holds goes on the lines below`);
    return this.node('section', at, { size: at.size, tone, name, picture, lines: [] });
  }

  /** @returns {Ast} */
  picture() {
    const at = this.cur;
    this.p++;
    const value = this.expr();
    const described = value.k !== 'str' || /^(https:|\/)/.test(String(value.parts[0]));
    const about = described && this.is('str') ? this.expr() : undefined;
    return this.node(at.tone ? 'logo' : 'picture', at, { size: at.size, value, about });
  }

  /** &flow visits from page to next by people of pages where day == today "Label", its parts in any order. @returns {Ast} */
  links() {
    const at = this.cur;
    this.p++;
    /** @type {Record<string, Ast>} */
    const parts = { list: this.expr() };
    for (;;) {
      const word = this.is('name', 'from') || this.is('name', 'to') || this.is('key', 'by') || this.is('key', 'of') || this.is('key', 'where') ? this.cur.v : undefined;
      if (word) {
        this.p++;
        parts[word] = this.expr();
      } else if (this.is('str') && !parts.label) parts.label = this.expr();
      else return this.node('links', at, { size: at.size, form: at.tone || 'web', ...parts });
    }
  }

  // ── ui ─────────────────────────────────────────────────────────────────

  /** One line: marks side by side. An "else" line joins the line above. @param {Ast[]} into @param {number} indent */
  line(into, indent) {
    const at = this.cur;
    if (this.eat('key', 'else')) {
      const above = this.openElse(into.at(-1)?.marks?.at(-1), (n) => n.other[0]?.marks?.at(-1));
      if (!above || !['when', 'many'].includes(above.k)) this.fail('"else" follows a "->" or "*" line at the same indent', at);
      this.eat('op', '->');
      above.chained = this.cur.k !== 'nl';
      above.other = this.body(indent);
      return;
    }
    /** @type {Ast[]} */
    const marks = [];
    while (!['nl', 'end'].includes(this.cur.k) && !this.is('op', ']') && !this.is('op', ')')) marks.push(this.mark(indent));
    if (marks.length) into.push(this.node('row', at, { marks }));
  }

  /**
   * Where the next "else" goes: past every "else cond ->" already in the chain.
   * @param {Ast | undefined} from @param {(n: Ast) => Ast | undefined} next
   */
  openElse(from, next) {
    let n = from;
    while (n?.other) n = n.chained ? next(n) : undefined;
    return n;
  }

  /** The rest of this line, or the lines indented under it. @param {number} indent @returns {Ast[]} */
  body(indent) {
    /** @type {Ast[]} */
    const out = [];
    if (this.cur.k !== 'nl') this.line(out, indent);
    while (this.is('nl') && this.cur.v > indent && !this.is('op', ']', this.peek()) && !this.is('op', ')', this.peek())) {
      const nl = /** @type {Token} */ (this.eat('nl'));
      this.line(out, nl.v);
    }
    return out;
  }

  /** @param {string} close @param {Token} open */
  enclosed(close, open) {
    /** @type {Ast[]} */
    const out = [];
    for (;;) {
      const nl = this.eat('nl');
      if (this.eat('op', close)) return out.length ? out : this.fail(`this "${open.v} ${close}" is empty: what it holds goes between the brackets`, open);
      if (this.is('end')) this.fail(`this "${open.v}" never closes`, open);
      if (this.is('op', ']') || this.is('op', ')')) this.fail(`"${open.v}" on line ${open.line} is closed by ${this.show()}`);
      this.line(out, nl?.v ?? this.cur.col);
    }
  }

  /** @param {number} indent @returns {Ast} */
  mark(indent) {
    const at = this.cur;
    if (this.eat('op', '[')) return this.node('group', at, { lines: this.enclosed(']', at) });
    if (this.eat('mark', '[')) return this.node('group', at, { tone: at.tone, lines: this.enclosed(']', at) });
    if (this.is('mark', '@')) return this.picture();
    if (this.is('mark', '&')) return this.links();
    if (this.eat('mark', '~')) return this.node('gap', at, { size: at.size });
    if (this.is('mark', '=')) this.fail('"===" starts a section, so it goes on its own line, outside any brackets');
    if (this.eat('op', '(')) return this.node('stack', at, { lines: this.enclosed(')', at) });
    if (this.eat('op', '---')) return this.node('rule', at, {});
    if (this.eat('op', '+')) {
      const size = this.is('op', '+') && !this.cur.space && this.eat('op', '+') ? 2 : 1;
      return this.node('more', at, { size, label: this.expr(), lines: this.body(indent) });
    }
    if (at.k === 'mark') {
      this.p++;
      const { size, tone } = /** @type {any} */ (at);
      if (at.v === '#') return this.show_(at, size, tone);
      if (at.v === '^') return this.node('why', at, { size, value: this.expr(), url: this.startsExpr() ? this.expr() : undefined });
      if (at.v === '?') {
        const target = this.path();
        const top = () => (this.eat('key', 'of') ? this.expr() : undefined);
        let most = top();
        let label = this.startsExpr() ? this.expr() : undefined;
        const hint = this.is('str') ? this.expr() : undefined;
        most ??= top();
        const options = this.eat('key', 'in') ? this.expr() : undefined;
        if (options && this.eat('op', '..')) {
          const range = { from: options, to: this.expr(), step: this.eat('key', 'by') ? this.expr() : undefined };
          if (!label && this.is('str')) label = this.expr();
          return this.node('ask', at, { size, target, label, range });
        }
        if (!label && this.is('str')) label = this.expr();
        return this.node('ask', at, { size, tone, target, label, hint, options, most });
      }
      if (at.v === '!') {
        const label = this.expr();
        /** @type {Ast[] | undefined} */
        let body;
        let link;
        const warning = tone?.includes('?') && this.is('str') ? this.expr() : undefined;
        if (this.is('op', '{')) body = this.block();
        else if (this.is('str')) link = this.expr();
        else if (this.is('name')) body = [this.statement()];
        return this.node('act', at, { size, tone, label, body, link, warning });
      }
      const list = this.expr();
      const where = this.eat('key', 'where') ? this.expr() : undefined;
      const label = this.is('str') ? this.expr() : undefined;
      return this.node('many', at, { size, tone, list, where, label, lines: this.body(indent) });
    }
    if (!this.startsExpr()) this.fail(`did not expect ${this.show()} here`);
    const value = this.expr();
    if (this.eat('op', '->')) return this.node('when', at, { cond: value, lines: this.body(indent) });
    return this.node('show', at, { size: 2, tone: '', value });
  }

  /** @param {Token} at @param {number} size @param {string} tone */
  show_(at, size, tone) {
    const value = this.expr();
    if (this.eat('key', 'of')) {
      const max = this.expr();
      return this.node('meter', at, { size, tone, value, max, label: this.is('str') ? this.expr() : undefined });
    }
    const series = [value];
    while (this.eat('op', ',')) series.push(this.expr());
    if (this.eat('key', 'by')) return this.node('chart', at, { size, series, by: this.expr() });
    if (series.length > 1) this.fail('several values after # need "by" (a chart): ## high, low by day', at);
    if (this.is('name', 'from')) {
      this.p++;
      return this.node('change', at, { size, value, from: this.expr() });
    }
    return this.node('show', at, { size, tone, value });
  }

  // ── actions ────────────────────────────────────────────────────────────

  /** @returns {Ast[]} */
  block() {
    const open = this.need('op', '{', 'to start an action');
    /** @type {Ast[]} */
    const out = [];
    for (;;) {
      this.lines();
      if (this.eat('op', '}')) return out;
      if (this.is('end')) this.fail('this "{" never closes', open);
      if (this.eat('key', 'else')) {
        const above = this.openElse(out.at(-1), (n) => n.other[0]);
        if (above?.k !== 'if') this.fail('"else" follows a "->" step');
        this.eat('op', '->');
        above.chained = !this.is('op', '{');
        above.other = this.is('op', '{') ? this.block() : [this.statement()];
        continue;
      }
      out.push(this.statement());
    }
  }

  /** @returns {Ast} */
  statement() {
    const at = this.cur;
    if (this.eat('key', 'stop')) return this.node('guard', at, { message: this.expr() });
    if (this.is('name') && ['say', 'copy', 'save'].includes(this.cur.v) && ['str', 'name'].includes(this.peek().k)) {
      const op = this.t[this.p++].v;
      return this.node('tell', at, { op, value: this.expr(), file: op === 'save' && this.is('str') ? this.expr() : undefined });
    }
    const left = this.expr();
    if (this.eat('op', '->')) return this.node('if', at, { cond: left, body: this.is('op', '{') ? this.block() : [this.statement()] });
    if (this.is('key', 'or') && this.is('key', 'stop', this.peek())) {
      this.p += 2;
      return this.node('guard', at, { cond: left, message: this.expr() });
    }
    const op = ['=', '+=', '-=', '<~'].find((o) => this.eat('op', o));
    if (op) {
      if (left.k !== 'name' && left.k !== 'mem') this.fail(`only a name can go left of "${op}"`, at);
      if (op !== '<~') return this.node('assign', at, { op, target: left, value: this.expr() });
      const from = this.expr();
      return this.node('wait', at, { target: left, from, shape: this.eat('key', 'as') ? this.shape() : undefined });
    }
    if (left.k === 'name') return this.node('run', at, { name: left.name });
    return this.fail('an action step changes something: use =, +=, -=, <~, "-> step", "or stop" or an action name', at);
  }

  /** What an answer looks like: text, number, yes, "a" | "b", [shape], { name: shape }. @returns {Ast} */
  shape() {
    const at = this.cur;
    if (this.eat('op', '[')) {
      this.lines();
      const of = this.is('op', ']') ? this.node('text', at, {}) : this.shape();
      this.lines();
      this.need('op', ']', 'to end the list');
      return this.node('list', at, { of });
    }
    if (this.eat('op', '{')) {
      /** @type {Array<[string, Ast]>} */
      const fields = [];
      for (this.lines(); !this.eat('op', '}'); this.lines()) {
        const key = this.word('as a field name');
        fields.push([key, this.eat('op', ':') ? this.shape() : this.node('text', at, {})]);
      }
      return this.node('obj', at, { fields });
    }
    if (this.is('str')) {
      const options = [];
      do options.push(String(this.need('str', undefined, 'as a choice').v[0]));
      while (this.eat('op', '|'));
      return this.node('choice', at, { options });
    }
    if (this.is('key', 'yes') || this.is('key', 'no')) {
      this.p++;
      if (this.eat('op', '/') && !this.eat('key', 'no') && !this.eat('key', 'yes')) this.fail(`expected yes/no, found ${this.show()}`);
      return this.node('bool', at, {});
    }
    const w = this.word('as a type');
    if (w === 'text' || w === 'number') return this.node(w, at, {});
    if (w === 'bool' || w === 'boolean') return this.node('bool', at, {});
    if (w === 'string') return this.node('text', at, {});
    return this.fail(`"${w}" is not a type: use text, number, yes, "a" | "b", [ ] or { }`, at);
  }

  // ── expressions ────────────────────────────────────────────────────────

  startsExpr() {
    const c = this.cur;
    if (c.k === 'key') return ['yes', 'no', 'true', 'false', 'nothing', 'not'].includes(c.v);
    return ['name', 'num', 'str'].includes(c.k) || (c.k === 'op' && c.v === '-');
  }
  /** @param {string} why @returns {string} */
  word(why) {
    if (this.is('name') || this.is('key') || this.is('str')) {
      const { k, v, line, col } = this.t[this.p++];
      if (k === 'str' && v[0] === '__proto__') reserved(line, col);
      return k === 'str' ? String(v[0]) : v;
    }
    return this.fail(`expected a word ${why}, found ${this.show()}`);
  }
  /** @returns {Ast} */
  path() {
    const at = this.cur;
    /** @type {Ast} */
    let e = this.node('name', at, { name: this.need('name', undefined, 'after "?" (what the answer is stored in)').v });
    while (this.is('op', '.') && !this.cur.space) {
      this.p++;
      e = this.node('mem', at, { of: e, name: this.word('after "."') });
    }
    return e;
  }
  /** @returns {Ast} */
  expr() {
    let a = this.all();
    while (this.is('key', 'or') && !this.is('key', 'stop', this.peek())) {
      const at = /** @type {Token} */ (this.eat('key'));
      a = this.node('bin', at, { op: 'or', a, b: this.all() });
    }
    return a;
  }
  /** @returns {Ast} */
  all() {
    let a = this.negation();
    while (this.is('key', 'and')) {
      const at = /** @type {Token} */ (this.eat('key'));
      a = this.node('bin', at, { op: 'and', a, b: this.negation() });
    }
    return a;
  }
  /** @returns {Ast} */
  negation() {
    const at = this.cur;
    if (this.eat('key', 'not')) return this.node('not', at, { of: this.negation() });
    const a = this.sum();
    const op = this.cur;
    if (op.k === 'op' && ['==', '!=', '<', '>', '<=', '>='].includes(op.v)) {
      this.p++;
      return this.node('bin', op, { op: op.v, a, b: this.sum() });
    }
    return a;
  }
  /** @returns {Ast} */
  sum() {
    let a = this.product();
    while (this.is('op', '+') || this.is('op', '-')) {
      const op = this.t[this.p++];
      a = this.node('bin', op, { op: op.v, a, b: this.product() });
    }
    return a;
  }
  /** @returns {Ast} */
  product() {
    let a = this.unary();
    while (this.is('op', '/') || this.is('op', '%') || (this.is('mark', '*') && this.cur.raw === '*')) {
      const op = this.t[this.p++];
      a = this.node('bin', op, { op: op.v, a, b: this.unary() });
    }
    return a;
  }
  /** @returns {Ast} */
  unary() {
    const at = this.cur;
    if (this.eat('op', '-')) return this.node('bin', at, { op: '-', a: this.node('lit', at, { value: 0 }), b: this.unary() });
    let e = this.primary();
    while (this.is('op', '.') && !this.cur.space) {
      this.p++;
      e = this.node('mem', at, { of: e, name: this.word('after "."') });
    }
    return e;
  }
  /** @returns {Ast} */
  primary() {
    const at = this.cur;
    this.p++;
    if (at.k === 'num') return this.node('lit', at, { value: at.v, raw: at.raw });
    if (at.k === 'str') {
      const parts = at.v.map((/** @type {any} */ part) => {
        if (typeof part === 'string') return part;
        const sub = new Parser(part);
        const e = sub.expr();
        if (!sub.is('end')) sub.fail(`did not expect ${sub.show()} inside a string's { }`);
        return e;
      });
      return this.node('str', at, { parts });
    }
    if (at.k === 'key' && ['yes', 'true'].includes(at.v)) return this.node('lit', at, { value: true });
    if (at.k === 'key' && ['no', 'false'].includes(at.v)) return this.node('lit', at, { value: false });
    if (at.k === 'key' && at.v === 'nothing') return this.node('lit', at, { value: null });
    // Linking words link only between values; where a value starts they are plain names.
    if (at.k === 'name' || (at.k === 'key' && LINKS.has(at.v))) {
      if (!this.is('op', '(') || this.cur.space) return this.node('name', at, { name: at.v });
      this.p++;
      const args = [];
      for (this.lines(); !this.eat('op', ')'); this.lines()) args.push(this.expr());
      return this.node('call', at, { name: at.v, args });
    }
    if (at.k === 'op' && at.v === '(') {
      const e = this.expr();
      this.need('op', ')', 'to close "("');
      return e;
    }
    if (at.k === 'op' && at.v === '[') {
      const items = [];
      for (this.lines(); !this.eat('op', ']'); this.lines()) items.push(this.expr());
      return this.node('list', at, { items });
    }
    if (at.k === 'op' && at.v === '{') {
      /** @type {Array<[string, Ast]>} */
      const fields = [];
      for (this.lines(); !this.eat('op', '}'); this.lines()) {
        const key = this.cur;
        const name = this.word('as a field name');
        fields.push([name, this.eat('op', ':') ? this.expr() : this.node('name', key, { name })]);
      }
      return this.node('obj', at, { fields });
    }
    this.p--;
    return this.fail(`expected a value, found ${this.show()}`);
  }
}

/**
 * Make the lines written so far a complete program, so an app can be drawn while
 * it is still being typed: drop the unfinished line, close what is open.
 * @param {string} src
 */
export function closeOpen(src) {
  const text = src.slice(0, src.lastIndexOf('\n') + 1);
  /** @type {string[]} */
  const open = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (text.startsWith('//', i)) i = text.indexOf('\n', i);
    else if (c === '[' || c === '{' || c === '(') open.push(c === '[' ? ']' : c === '{' ? '}' : ')');
    else if (c === ']' || c === '}' || c === ')') open.pop();
  }
  return text + (quoted ? '"' : '') + open.reverse().join('\n');
}
