// The page pieces core/site.js adds to the cre8 catalog, as custom elements.
// Sections, surfaces and gaps are styled by site.css; pictures and logos draw themselves.

/** @type {(ask: { about: string, shape: string, signal: AbortSignal }) => Promise<string | undefined>} */
let pictureSource = async () => undefined;
export const setPictureSource = (source) => (pictureSource = source);

const INVERSE = new Set(['bold', 'dark']);
const isAddress = (s) => /^(https:\/\/|\/)/.test(s ?? '');

/** Properties mirror attributes, so the renderer may set or remove either. */
class Piece extends HTMLElement {
  static props = [];
  static get observedAttributes() {
    return this.props;
  }
  static define(name) {
    for (const prop of this.props) {
      Object.defineProperty(this.prototype, prop, {
        get() {
          return this.getAttribute(prop);
        },
        set(value) {
          if (value === null || value === undefined || value === '') this.removeAttribute(prop);
          else if (this.getAttribute(prop) !== String(value)) this.setAttribute(prop, value);
        },
      });
    }
    if (!customElements.get(name)) customElements.define(name, this);
  }
  connectedCallback() {
    this.update();
  }
  attributeChangedCallback() {
    if (this.isConnected) this.update();
  }
  update() {}

  /** Find the picture for these words, and hand its address to show(). */
  fetchPicture(about, src, shape, show) {
    const key = JSON.stringify([about, src, shape]);
    if (key === this.wanted) return;
    // Someone editing the words gets time to finish them.
    const wait = this.wanted === undefined ? 300 : 1500;
    this.wanted = key;
    this.ask?.abort();
    const ready = src || (isAddress(about) ? about : '');
    if (ready || !about) return show(ready || undefined);
    const ask = (this.ask = new AbortController());
    show(undefined, 'waiting');
    setTimeout(async () => {
      if (ask.signal.aborted) return;
      try {
        const url = await pictureSource({ about, shape, signal: ask.signal });
        if (!ask.signal.aborted) show(url);
      } catch (error) {
        console.warn(`No picture for "${about}": ${error.message}`);
        if (!ask.signal.aborted) show(undefined);
      }
    }, wait);
  }
  disconnectedCallback() {
    this.ask?.abort();
    if (this.dataset.state === 'waiting') this.wanted = undefined;
  }
}

/** Dark backgrounds put what they hold in inverse mode, the way cre8-band does. */
function setMode(el, inverse) {
  if (inverse) {
    el.setAttribute('data-mode', 'inverse');
    el.setAttribute('data-cre8-theme', '');
  } else {
    el.removeAttribute('data-mode');
    el.removeAttribute('data-cre8-theme');
  }
}

class Section extends Piece {
  static props = ['size', 'tone', 'place', 'name', 'anchor', 'about', 'src'];
  update() {
    this.id = this.anchor ?? '';
    if (!this.anchor) this.removeAttribute('id');
    const role = { head: 'banner', foot: 'contentinfo' }[this.place] ?? (this.name ? 'region' : undefined);
    if (role) this.role = role;
    if (this.name) this.ariaLabel = this.name;
    const backed = Boolean(this.about || this.src);
    this.toggleAttribute('data-backed', backed);
    setMode(this, backed || INVERSE.has(this.tone));
    this.fetchPicture(this.about, this.src, 'wide', (url, state) => {
      this.dataset.state = state ?? (url ? 'ready' : 'none');
      if (url) this.style.setProperty('--picture', `url(${JSON.stringify(url)})`);
      else this.style.removeProperty('--picture');
    });
  }
}

class Surface extends Piece {
  static props = ['tone'];
  update() {
    setMode(this, INVERSE.has(this.tone));
  }
}

class Picture extends Piece {
  static props = ['size', 'about', 'src'];
  update() {
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' }).innerHTML = '<style>img{display:block;width:100%;height:100%;object-fit:cover}img:not([src]){visibility:hidden}</style><img>';
    }
    const img = this.shadowRoot.querySelector('img');
    img.alt = isAddress(this.about) ? '' : (this.about ?? '');
    // A thumbnail is the same picture cropped, so an item looks like itself everywhere.
    this.fetchPicture(this.about, this.src, 'wide', (url, state) => {
      this.dataset.state = state ?? (url ? 'ready' : 'none');
      if (url) img.src = url;
      else img.removeAttribute('src');
    });
  }
}

class Logo extends Piece {
  static props = ['name', 'src'];
  update() {
    const name = this.name ?? '';
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
    if (this.src) {
      const img = document.createElement('img');
      img.src = this.src;
      img.alt = name;
      img.part = 'image';
      root.replaceChildren(img);
      return;
    }
    // No logo file: the name set as a wordmark, with its initial in a brand tile.
    const tile = document.createElement('span');
    tile.part = 'tile';
    tile.ariaHidden = 'true';
    tile.textContent = [...name.trim()][0]?.toUpperCase() ?? '';
    const word = document.createElement('span');
    word.textContent = name;
    root.replaceChildren(tile, word);
  }
}

/** A piece drawn in its own shadow root from its properties. */
class Drawn extends Piece {
  static css = '';
  get body() {
    if (!this.shadowRoot) {
      const root = this.attachShadow({ mode: 'open' });
      root.append(make('style', { textContent: `${CONTROL}${this.constructor.css}` }), make('div', { id: 'body' }));
    }
    return this.shadowRoot.getElementById('body');
  }
  tell(type) {
    this.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  }
}

const make = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};

const CONTROL = `
:host{display:block;color:var(--cre8-color-content-default);font-family:var(--cre8-font-family-base,inherit);font-size:.9375rem;line-height:1.5}
:host([hidden]){display:none}
*{box-sizing:border-box;font-family:inherit}
label,legend,.label{display:block;padding:0;margin:0 0 6px;font-size:.8125rem;font-weight:500}
fieldset{border:0;margin:0;padding:0;min-width:0}
:focus-visible{outline:2px solid var(--cre8-focus-ring-color,var(--cre8-color-border-active-outline));outline-offset:2px}
button,summary{cursor:pointer;color:inherit;font-size:inherit}
.row{display:flex;flex-wrap:wrap;gap:var(--cre8-spacing-8)}
.away{position:absolute;opacity:0;width:1px;height:1px}
`;

class Fold extends Drawn {
  static props = ['label'];
  static css = 'summary{font-weight:500;padding:6px 0}slot{display:grid;gap:12px;padding:6px 0 0 16px}';
  update() {
    if (!this.body.firstChild) this.body.append(make('details', {}, make('summary'), make('slot')));
    this.body.querySelector('summary').textContent = this.label ?? 'More';
  }
}

class Dialog extends Drawn {
  static props = ['label'];
  static css = `dialog{width:min(34rem,calc(100vw - 32px));max-height:85vh;overflow:auto;padding:var(--cre8-spacing-24);color:inherit;background:var(--cre8-color-bg-default);border:1px solid var(--cre8-color-border-default);border-radius:var(--cre8-border-radius-container)}
dialog::backdrop{background:var(--cre8-color-bg-opacity-default,#0008)}h2{margin:0;font-size:1.125rem}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px}slot{display:grid;gap:12px}`;
  update() {
    const label = this.label ?? 'Open';
    if (!this.body.firstChild) {
      const title = make('h2', { id: 'title' });
      const close = make('cre8-button', { text: 'Close', variant: 'tertiary', size: 'sm' });
      const box = make('dialog', {}, make('div', { className: 'top' }, title, close), make('slot'));
      box.setAttribute('aria-labelledby', 'title');
      const open = make('cre8-button', { variant: 'secondary' });
      open.addEventListener('click', () => box.showModal());
      close.addEventListener('click', () => box.close());
      this.body.append(open, box);
    }
    this.body.querySelector('h2').textContent = label;
    this.body.firstChild.text = label;
  }
}

class Step extends Piece {
  static props = ['stage'];
  update() {
    this.role = 'listitem';
    this.ariaCurrent = this.stage === 'now' ? 'step' : null;
    this.ariaLabel = { done: 'Done', now: 'In progress', failed: 'Failed' }[this.stage] ?? 'Waiting';
  }
}
class Steps extends Piece {
  update() {
    this.role = 'list';
  }
}
class Slides extends Piece {
  static props = ['label'];
  update() {
    this.role = 'region';
    this.ariaLabel = this.label ?? 'Browse sideways';
    this.tabIndex = 0;
  }
}
class Talk extends Piece {
  connectedCallback() {
    this.role = 'log';
    this.tabIndex = 0;
    this.watch = new MutationObserver(() => this.scrollTo({ top: this.scrollHeight }));
    this.watch.observe(this, { childList: true });
    this.scrollTo({ top: this.scrollHeight });
  }
  disconnectedCallback() {
    this.watch?.disconnect();
  }
}
class Said extends Piece {
  static props = ['who', 'mine'];
  update() {
    this.role = 'group';
    this.ariaLabel = this.who ?? '';
  }
}

class Why extends Drawn {
  static props = ['text'];
  static css = ':host{font-size:.8125rem;border-left:2px solid var(--cre8-color-border-brand);padding-left:10px}b{font-weight:600}';
  update() {
    this.body.replaceChildren(make('b', { textContent: 'Why: ' }), this.text ?? '');
  }
}

class Source extends Drawn {
  static props = ['title', 'url'];
  static css = ':host{font-size:.8125rem}a{color:var(--cre8-color-content-link)}';
  update() {
    const title = this.getAttribute('title') ?? '';
    let host = '';
    try {
      const url = new URL(this.url);
      if (url.protocol === 'https:') host = url.hostname.replace(/^www\./, '');
    } catch {}
    this.body.replaceChildren(host ? make('a', { href: this.url, target: '_blank', rel: 'noopener noreferrer', textContent: title || host }) : title, host && title ? ` · ${host}` : '');
  }
}

/** Words both texts share, in order; the rest was removed or added. */
export function diffWords(before, after) {
  const a = before.match(/\s+|[^\s]+/g) ?? [];
  const b = after.match(/\s+|[^\s]+/g) ?? [];
  if (a.length * b.length > 4e6) return [['del', before], ['ins', after]];
  const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const out = [];
  const add = (kind, word) => (out.at(-1)?.[0] === kind ? (out.at(-1)[1] += word) : out.push([kind, word]));
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) add('same', a[i++]), j++;
    else if (i < a.length && (j >= b.length || common[i + 1][j] >= common[i][j + 1])) add('del', a[i++]);
    else add('ins', b[j++]);
  }
  return out;
}
class Diff extends Drawn {
  static props = ['before', 'after'];
  static css = ':host{white-space:pre-wrap;overflow-wrap:anywhere}ins{text-decoration:underline;background:var(--cre8-color-bg-success)}del{background:var(--cre8-color-bg-error)}';
  update() {
    this.body.replaceChildren(...diffWords(this.before ?? '', this.after ?? '').map(([kind, text]) => (kind === 'same' ? text : make(kind, { textContent: text }))));
  }
}

class Code extends Drawn {
  static props = ['text'];
  static css = 'pre{margin:0;overflow:auto;padding:12px;font:.8125rem/1.55 var(--cre8-font-family-mono,ui-monospace,monospace);background:var(--cre8-color-bg-subtle);border-radius:var(--cre8-border-radius-small)}';
  update() {
    this.body.replaceChildren(make('pre', { tabIndex: 0, textContent: this.text ?? '' }));
  }
}

/** Model answers often come as light Markdown. Everything lands as text nodes, never as HTML. */
export function prose(text) {
  const inline = (line) => {
    const out = [];
    let rest = line;
    const next = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https:\/\/[^\s)]+)\)|\*([^*\s][^*]*)\*/;
    for (let m; (m = next.exec(rest)); rest = rest.slice(m.index + m[0].length)) {
      out.push(rest.slice(0, m.index));
      if (m[1]) out.push(make('strong', { textContent: m[1] }));
      else if (m[2]) out.push(make('code', { textContent: m[2] }));
      else if (m[3]) out.push(make('a', { href: m[4], target: '_blank', rel: 'noopener noreferrer', textContent: m[3] }));
      else out.push(make('em', { textContent: m[5] }));
    }
    return [...out, rest];
  };
  const out = [];
  const lines = text.split('\n');
  let list;
  let para;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const item = /^\s*(?:([-*•])|(\d+)[.)])\s+(.*)/.exec(line);
    const title = /^#{1,6}\s+(.*)/.exec(line);
    if (!item) list = undefined;
    if (/^\s*```/.test(line)) {
      const code = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
      out.push(make('pre', { textContent: code.join('\n') }));
      para = undefined;
    } else if (item) {
      const tag = item[1] ? 'ul' : 'ol';
      if (list?.localName !== tag) out.push((list = make(tag, item[2] ? { start: Number(item[2]) } : {})));
      list.append(make('li', {}, ...inline(item[3])));
      para = undefined;
    } else if (title) {
      out.push(make('p', { className: 'title' }, ...inline(title[1])));
      para = undefined;
    } else if (!line.trim()) para = undefined;
    else if (para) para.append(' ', ...inline(line));
    else out.push((para = make('p', {}, ...inline(line))));
  }
  return out;
}
class Prose extends Drawn {
  static props = ['text'];
  static css = '#body{display:grid;gap:.6em;max-width:65ch;overflow-wrap:anywhere}p,ul,ol,pre{margin:0}ul,ol{padding-left:1.3em}.title{font-weight:650}code,pre{font-family:var(--cre8-font-family-mono,monospace);font-size:.9em}pre{overflow:auto;white-space:pre-wrap}a{color:var(--cre8-color-content-link)}';
  update() {
    this.body.replaceChildren(...prose(this.text ?? ''));
  }
}

class Writing extends Drawn {
  static props = ['label', 'placeholder'];
  static css = 'textarea{display:block;width:100%;min-height:6.5rem;resize:vertical;padding:10px 12px;font-size:1rem;color:inherit;background:var(--cre8-color-bg-default);border:1px solid var(--cre8-color-border-strong);border-radius:var(--cre8-border-radius-field)}';
  get field() {
    if (!this.body.firstChild) this.body.append(make('label', { htmlFor: 'field' }), make('textarea', { id: 'field' }));
    return this.body.lastChild;
  }
  get value() {
    return this.field.value;
  }
  set value(text) {
    if (this.field.value !== String(text ?? '')) this.field.value = text ?? '';
  }
  update() {
    this.field.placeholder = this.placeholder ?? '';
    this.body.firstChild.textContent = this.label ?? '';
  }
}

class Range extends Drawn {
  static props = ['label', 'min', 'max', 'step'];
  static css = '.top{display:flex;justify-content:space-between}output{font-variant-numeric:tabular-nums;font-weight:600}input{display:block;width:100%;accent-color:var(--cre8-color-bg-brand-strong)}';
  get field() {
    if (!this.body.firstChild) {
      const field = make('input', { id: 'field', type: 'range' });
      field.addEventListener('input', () => this.show());
      this.body.append(make('div', { className: 'top' }, make('label', { htmlFor: 'field' }), make('output')), field);
    }
    return this.body.lastChild;
  }
  get value() {
    return Number(this.field.value);
  }
  set value(n) {
    this.wanted = n;
    this.field.value = n;
    this.show();
  }
  show() {
    this.body.querySelector('output').textContent = this.field.value;
  }
  update() {
    this.field.min = this.min ?? 0;
    this.field.max = this.max ?? 100;
    this.field.step = this.step ?? 1;
    this.field.value = this.wanted ?? 0;
    this.body.querySelector('label').textContent = this.label ?? '';
    this.show();
  }
}

/** Choices drawn as native radios or checkboxes, so keys and screen readers work as usual. */
class Options extends Drawn {
  static props = ['label'];
  static css = `.row label{display:inline-flex;align-items:center;min-height:36px;margin:0;padding:4px 14px;font-size:.875rem;cursor:pointer;border:1px solid var(--cre8-color-border-strong);border-radius:var(--cre8-border-radius-pill)}
.row label:has(:checked){color:var(--cre8-color-content-knockout);background:var(--cre8-color-bg-brand-strong);border-color:transparent}.row label:has(:focus-visible){outline:2px solid var(--cre8-focus-ring-color,var(--cre8-color-border-active-outline));outline-offset:2px}`;
  kind = 'radio';
  list = [];
  chosen = [];
  get items() {
    return this.list;
  }
  set items(list) {
    this.list = list ?? [];
    this.update();
  }
  options() {
    return this.list.map((o) => ({ value: String(o.value ?? o), text: String(o.label ?? o.value ?? o) }));
  }
  update() {
    const key = JSON.stringify([this.label, this.options()]);
    if (key !== this.drawn) {
      this.drawn = key;
      const boxes = this.options().map(({ value, text }) => {
        const box = make('input', { type: this.kind, name: 'option', value, className: 'away' });
        box.addEventListener('change', () => {
          this.chosen = [...this.shadowRoot.querySelectorAll('input:checked')].map((b) => b.value);
          this.tell('change');
        });
        return make('label', {}, box, text);
      });
      this.body.replaceChildren(make('fieldset', {}, make('legend', { textContent: this.label ?? '' }), make('div', { className: 'row' }, ...boxes)));
    }
    for (const box of this.shadowRoot.querySelectorAll('input')) box.checked = this.chosen.includes(box.value);
  }
}
class Choices extends Options {
  kind = 'checkbox';
  get value() {
    return [...this.chosen];
  }
  set value(list) {
    this.chosen = (list ?? []).map(String);
    this.update();
  }
}
class Views extends Options {
  static css = `${Options.css}legend{position:absolute;opacity:0}.row{gap:4px;border-bottom:1px solid var(--cre8-color-border-default)}.row label{border:0;border-radius:0;border-bottom:2px solid transparent}.row label:has(:checked){color:var(--cre8-color-content-brand);background:none;border-color:var(--cre8-color-border-brand)}`;
  get value() {
    return this.chosen[0] ?? '';
  }
  set value(one) {
    this.chosen = [String(one ?? '')];
    this.update();
  }
}
class Rating extends Options {
  static props = ['label', 'max'];
  static css = '.row{gap:2px}.row label{margin:0;font-size:1.5rem;line-height:1;padding:4px;cursor:pointer;color:var(--cre8-color-content-brand)}.row label:has(~ label :checked) .star::before,.row label:has(:checked) .star::before{content:"★"}.star::before{content:"☆"}.row label:has(:focus-visible){outline:2px solid var(--cre8-focus-ring-color,var(--cre8-color-border-active-outline))}';
  options() {
    return Array.from({ length: Math.min(Number(this.max) || 5, 10) }, (_, i) => ({ value: String(i + 1), text: '' }));
  }
  get value() {
    return Number(this.chosen[0]) || 0;
  }
  set value(n) {
    this.chosen = [String(n)];
    this.update();
  }
  update() {
    super.update();
    for (const box of this.shadowRoot.querySelectorAll('input')) {
      box.ariaLabel = `${box.value} of ${this.max ?? 5}`;
      if (!box.nextElementSibling) box.after(make('span', { className: 'star' }));
    }
  }
}

class Toast extends Piece {
  static props = ['text'];
  update() {
    this.role = 'status';
    this.textContent = this.text ?? '';
  }
}

class Empty extends Piece {
  static props = ['text', 'height'];
  update() {
    this.textContent = this.text ?? '';
    this.style.minHeight = `${this.height ?? 0}px`;
  }
}

/** Connected things, drawn with D3 (links/links.js, about 100 KB), which is fetched when first needed. */
let drawing;
class Links extends Piece {
  static props = ['form', 'size', 'label', 'unit'];
  set links(rows) {
    this.rows = rows ?? [];
    this.update();
  }
  get links() {
    return this.rows ?? [];
  }
  set things(list) {
    this.about = list ?? [];
    this.update();
  }
  get things() {
    return this.about ?? [];
  }
  /** Several properties change at once; they are drawn as one change. */
  update() {
    if (this.due || !this.isConnected) return;
    this.due = true;
    queueMicrotask(async () => {
      this.due = false;
      try {
        const { drawLinks } = await (drawing ??= import('/links/links.js'));
        if (!this.isConnected) return;
        const next = { form: this.form ?? 'web', size: Number(this.size ?? 2), label: this.label, unit: this.unit, links: this.links, things: this.things };
        const key = JSON.stringify(next);
        if (this.view && key === this.drawn) return;
        this.drawn = key;
        this.view ??= drawLinks(this.shadowRoot ?? this.attachShadow({ mode: 'open' }), { still: matchMedia('(prefers-reduced-motion: reduce)').matches });
        this.view.update(next);
      } catch (error) {
        drawing = undefined;
        if (this.view) console.error(error);
        else this.textContent = `This drawing could not be loaded (${error.message}). Run "npm run build" and reload.`;
      }
    });
  }
  disconnectedCallback() {
    this.view?.close();
    this.view = undefined;
  }
}

class Page extends Piece {}
class Line extends Piece {
  static props = ['by'];
}
class Gap extends Piece {
  static props = ['size'];
}

Section.define('telos-section');
Surface.define('telos-surface');
Picture.define('telos-picture');
Logo.define('telos-logo');
Page.define('telos-page');
Gap.define('telos-gap');
Line.define('telos-line');
Empty.define('telos-empty');
Links.define('telos-links');
for (const [name, piece] of Object.entries({ fold: Fold, dialog: Dialog, step: Step, steps: Steps, slides: Slides, slide: class extends Piece {}, talk: Talk, said: Said, why: Why, source: Source, diff: Diff, code: Code, prose: Prose, writing: Writing, range: Range, choices: Choices, views: Views, rating: Rating, toast: Toast })) piece.define(`telos-${name}`);
