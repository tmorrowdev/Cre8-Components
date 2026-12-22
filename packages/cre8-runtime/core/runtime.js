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
 *   root: HTMLElement,
 *   services: Services,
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
    /** @type {any} */
    this.model = null;
    /** @type {any} */
    this.renderer = null;
  }

  /** Mount a program, replacing whatever was running. @param {Program} program */
  load(program) {
    this.program = program;
    this.state = JSON.parse(JSON.stringify(program.state ?? {}));
    applyDerived(program, this.state);

    this.options.root.replaceChildren();
    this.model = new SurfaceModel(this.options.catalog, { surfaceId: 'app', title: program.title, strictSeq: false });
    this.renderer = new SurfaceRenderer(this.model, { root: this.options.root, onEvent: (evt) => this.onEvent(evt) });
    this.renderer.apply({
      v: 1,
      type: 'surface.create',
      surfaceId: 'app',
      catalogId: this.options.catalog.id,
      title: program.title,
      root: /** @type {any} */ (expand(program.ui, { state: this.state })),
    });
    this.options.onState?.(this.state);

    for (const name of program.init ?? []) void this.run(name, {});
  }

  /** Re-derive, re-expand, diff, patch. */
  commit() {
    if (!this.program || !this.model) return;
    applyDerived(this.program, this.state);
    try {
      const next = expand(this.program.ui, { state: this.state });
      const ops = diffSpecs(this.model.root, next);
      if (ops.length) this.renderer.apply({ v: 1, type: 'surface.patch', surfaceId: 'app', ops });
    } catch (error) {
      // The cre8 validator refused this frame (say, a value outside an enum).
      // The page keeps the last good frame and the problem is reported.
      this.options.onError?.(/** @type {Error} */ (error).message);
    }
    this.options.onState?.(this.state);
  }

  /** @param {string} name @param {Partial<import('./expr.js').Scope>} scope */
  async run(name, scope) {
    if (!this.program) return;
    await runTool(
      {
        program: this.program,
        state: this.state,
        services: this.options.services,
        commit: () => this.commit(),
        log: (entry) => this.options.onLog?.(entry),
      },
      name,
      scope
    );
  }

  /** @param {{ handler: string, detail?: unknown, nativeEvent?: Event, component: string }} evt */
  onEvent(evt) {
    const { name, itemPath, index } = parseHandler(evt.handler);
    const value = eventValue(evt);
    /** @type {Partial<import('./expr.js').Scope>} */
    const scope = itemPath ? { item: pointerGet(this.state, itemPath), itemPath, index, event: value } : { event: value };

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
