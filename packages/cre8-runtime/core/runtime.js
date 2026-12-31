// @ts-check
/**
 * ProgramRuntime — runs one program in the browser.
 *
 * State lives here. Every change re-expands the program's ui into a plain cre8
 * spec, diffs it against what the live surface holds (cre8-wc's diffSpecs), and
 * applies only the difference through cre8-wc's SurfaceModel and
 * SurfaceRenderer. So a field keeps its focus and caret while the app updates
 * around it, and the cre8 validator sees every frame before the DOM does.
 */

import { SurfaceModel, SurfaceRenderer, diffSpecs } from './cre8.js';
import { resolvePath } from './expr.js';
import { pointerGet, pointerSet } from './pointer.js';
import { expand, parseHandler } from './template.js';
import { applyDerived, runTool } from './tools.js';

/**
 * @typedef {import('./tools.js').Program} Program
 * @typedef {import('./tools.js').Services} Services
 * @typedef {{ tool: string, kind: string, ok: boolean, message?: string, ms?: number }} LogEntry
 * @typedef {{
 *   catalog: any,
 *   library?: import('./library.js').Library,
 *   download?: (name: string, text: string) => void,
 *   root: HTMLElement,
 *   services: Services,
 *   onHandle?: (handler: string, value: unknown) => void,
 *   onState?: (state: Record<string, unknown>) => void,
 *   onLog?: (entry: LogEntry) => void,
 *   onError?: (message: string) => void,
 * }} RuntimeOptions
 */

export class ProgramRuntime {
  /** @param {RuntimeOptions} options */
  constructor(options) {
    this.options = options;
    /** @type {Program | null} */
    this.program = null;
    /** @type {Record<string, unknown>} */
    this.state = {};
    /** @type {import('./library.js').View | undefined} */
    this.view = undefined;
    this.library = options.library;
    /** States an "undo" can go back to, newest last. @type {string[]} */
    this.past = [];
    /** @type {ReturnType<typeof setInterval>[]} */
    this.clocks = [];
  }

  /** The program's ui as it stands: roles, with every value filled in. */
  frame() {
    return expand(/** @type {Program} */ (this.program).ui, { state: this.state });
  }

  /** Draw the running app with another component library, keeping its state. @param {import('./library.js').Library | undefined} library */
  use(library) {
    this.library = library;
    if (this.program && this.view) this.mount();
  }

  stop() {
    for (const clock of this.clocks) clearInterval(clock);
    this.clocks = [];
    this.past = [];
    this.view?.close();
    this.view = undefined;
  }

  /** Mount a program, replacing whatever was running. @param {Program} program */
  load(program) {
    this.program = program;
    this.state = JSON.parse(JSON.stringify(program.state ?? {}));
    applyDerived(program, this.state);
    this.stop();
    this.mount();
    this.options.onState?.(this.state);

    for (const name of program.init ?? []) void this.run(name, {});
    for (const { seconds, tool } of program.every ?? []) this.clocks.push(setInterval(() => void this.run(tool, {}, true), seconds * 1000));
  }

  mount() {
    this.view?.close();
    this.options.root.replaceChildren();
    const report = (/** @type {string} */ message) => this.options.onError?.(message);
    this.view = this.library?.render ? this.library.render(this.options.root, (handler, value) => this.handle(handler, value), report) : this.elements();
    this.view.draw(this.frame());
  }

  /** The shared renderer: custom or plain elements, patched by cre8-wc's differ. @returns {import('./library.js').View} */
  elements() {
    const { catalog = this.options.catalog, draw = (/** @type {any} */ spec) => spec } = this.library ?? {};
    const title = this.program?.title;
    const model = new SurfaceModel(catalog, { surfaceId: 'app', title, strictSeq: false });
    const renderer = new SurfaceRenderer(model, { root: this.options.root, onEvent: (evt) => this.handle(evt.handler, eventValue(evt)) });
    let drawn = false;
    return {
      draw: (spec) => {
        const next = draw(spec);
        if (!drawn) renderer.apply({ v: 1, type: 'surface.create', surfaceId: 'app', catalogId: catalog.id, title, root: next });
        else {
          const ops = diffSpecs(/** @type {any} */ (model.root), next);
          if (ops.length) renderer.apply({ v: 1, type: 'surface.patch', surfaceId: 'app', ops });
        }
        drawn = true;
      },
      close: () => this.options.root.replaceChildren(),
    };
  }

  /** Show a program that is still being written: patch what is on the page, run nothing. @param {Program} program */
  preview(program) {
    if (!this.program || !this.view) return this.load({ ...program, init: [], every: [] });
    this.program = { ...program, init: [], every: [] };
    this.state = JSON.parse(JSON.stringify(program.state ?? {}));
    this.commit();
  }

  /** Re-derive, re-expand, diff, patch. */
  commit() {
    if (!this.program || !this.view) return;
    applyDerived(this.program, this.state);
    try {
      this.view.draw(this.frame());
    } catch (error) {
      // The cre8 validator refused this frame (say, a value outside an enum).
      // The page keeps the last good frame and the problem is reported.
      this.options.onError?.(/** @type {Error} */ (error).message);
    }
    this.options.onState?.(this.state);
  }

  /** What actions can do besides change state. */
  effects() {
    const say = (/** @type {string} */ text) => {
      this.state._said = text;
      clearTimeout(this.hush);
      this.hush = setTimeout(() => {
        this.state._said = '';
        this.commit();
      }, 4000);
    };
    return {
      say,
      undo: () => {
        const before = this.past.pop();
        if (!before) return;
        const { busy, _said } = this.state;
        for (const key of Object.keys(this.state)) delete this.state[key];
        Object.assign(this.state, JSON.parse(before), busy === undefined ? {} : { busy }, _said === undefined ? {} : { _said });
        this.undid = true;
      },
      copy: (/** @type {string} */ text) => {
        const copied = globalThis.navigator?.clipboard?.writeText(text) ?? Promise.reject();
        copied.then(() => say('Copied'), () => say('Copying is blocked here')).then(() => this.commit());
      },
      save: (/** @type {unknown} */ value, /** @type {string} */ file) => this.options.download?.(file, fileText(value, file)),
    };
  }

  /** @param {string} name @param {Partial<import('./expr.js').Scope>} scope @param {boolean} [clock]  run by "every", so not something to undo */
  async run(name, scope, clock = false) {
    if (!this.program) return;
    const before = 'undoable' in this.state && !clock ? JSON.stringify(this.state) : undefined;
    this.undid = false;
    await runTool(
      {
        program: this.program,
        state: this.state,
        services: this.options.services,
        effects: this.effects(),
        commit: () => this.commit(),
        log: (entry) => this.options.onLog?.(entry),
      },
      name,
      scope
    );
    if (before === undefined) return;
    if (!this.undid && meaning(before) !== meaning(JSON.stringify(this.state))) this.past = [...this.past.slice(-19), before];
    if (this.state.undoable !== this.past.length > 0) {
      this.state.undoable = this.past.length > 0;
      this.commit();
    }
  }

  /** Something happened to a component: set the answer it holds, or run its action. @param {string} handler @param {unknown} [value] */
  handle(handler, value) {
    this.options.onHandle?.(handler, value);
    const { name, itemPath, index, outerPath } = parseHandler(handler);
    /** @type {Partial<import('./expr.js').Scope>} */
    const scope = itemPath ? { item: pointerGet(this.state, itemPath), itemPath, outerPath, index, event: value } : { event: value };

    if (name.startsWith('set:')) {
      try {
        pointerSet(this.state, resolvePath(name.slice(4), { ...scope, state: this.state }), value);
        this.commit();
      } catch (error) {
        this.options.onError?.(/** @type {Error} */ (error).message);
      }
      return;
    }
    void this.run(name, scope).catch((error) => this.options.onError?.(error.message));
  }
}

/** State without its bookkeeping: opening an "are you sure" is not a change to undo. @param {string} json */
const meaning = (json) => JSON.stringify(JSON.parse(json, (key, value) => (key.startsWith('_') || key === 'busy' || key === 'undoable' || key === 'error' ? undefined : value)));

/** A value as the text of a file: csv for a list of records, otherwise words or JSON. @param {unknown} value @param {string} file */
export function fileText(value, file) {
  if (typeof value === 'string') return value;
  const clean = JSON.parse(JSON.stringify(value ?? '', (key, v) => (key.startsWith('_') ? undefined : v)));
  if (!file.endsWith('.csv') || !Array.isArray(clean)) return JSON.stringify(clean, null, 2);
  const keys = [...new Set(clean.flatMap((row) => Object.keys(row ?? {})))];
  // A leading = + - @ would run as a formula in a spreadsheet.
  const cell = (/** @type {unknown} */ v) => {
    const text = typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '');
    return `"${(typeof v === 'string' && /^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  };
  return [keys.map(cell), ...clean.map((row) => keys.map((k) => cell(row?.[k])))].map((r) => r.join(',')).join('\n');
}

/**
 * What value an event carried. Custom events from cre8 components put it in
 * `detail` (often `{ name, value }`); native input events leave it on the host
 * element. A UIEvent's numeric `detail` (click count) is not a value.
 * @param {{ detail?: unknown, nativeEvent?: Event }} evt
 */
export function eventValue(evt) {
  const native = evt.nativeEvent;
  const isCustom = typeof CustomEvent !== 'undefined' && native instanceof CustomEvent;
  const detail = isCustom ? evt.detail : undefined;
  /** @type {any} */
  const el = native?.currentTarget ?? native?.target;
  if (detail !== undefined && detail !== null && typeof detail !== 'object') return detail;
  if (detail && typeof detail === 'object' && 'value' in detail) {
    if (el && typeof el.checked === 'boolean' && /checkbox|switch|toggle/.test(String(el.localName ?? el.type))) return el.checked;
    return /** @type {any} */ (detail).value;
  }
  if (el && typeof el.checked === 'boolean' && /checkbox|switch|toggle/.test(String(el.localName ?? el.type))) return el.checked;
  if (el && 'value' in el) return el.value;
  return detail;
}
