// @ts-check
/**
 * A2UI v1.0 → cre8 runtime program.
 *
 * Claude writes the UI in A2UI Express. Google's @a2ui/agent SDK compiles it
 * into standard A2UI v1.0 messages (createSurface, updateComponents,
 * updateDataModel) against the cre8-wc catalog from cre8_a2ui_v1. This module
 * keeps the surface those messages describe and turns it into the program `ui`
 * and `state` that ProgramRuntime renders with cre8-wc. It runs the same way in
 * Node (to validate) and in the browser (to draw each message as it streams).
 *
 * The mapping:
 *   - each component becomes its cre8 tag (from the catalog map);
 *   - `Text` becomes a string, or "{{/pointer}}" when it is bound;
 *   - a binding {"@path"} becomes {$bind}; inside a template a relative path
 *     reads the list item ($item/...);
 *   - `children` and `slot_*` lists become children and slots, and a template
 *     {componentId, path} becomes {$each, node};
 *   - `on_*` actions become handlers named by the event's name (a tool);
 *   - a bound `value` or `checked` writes back by itself ("set:" handler);
 *   - `when` wraps the node in {$if}.
 *
 * @typedef {{ tag: string, props: Record<string,string>, slots: Record<string,string>, events: Record<string,string>, children: boolean }} MapEntry
 * @typedef {{ catalogId: string, nativeEvents: Record<string,string>, components: Record<string, MapEntry> }} CatalogMap
 * @typedef {{ components: Map<string, Record<string, any>>, dataModel: Record<string, any>, created: boolean }} Surface
 */

import { pointerSet, pointerRemove } from './pointer.js';

export const SURFACE_ID = 'app';

/** Form controls whose bound `value` follows the input event; the rest follow change. */
const INPUT_VALUE_TAGS = new Set(['cre8-field']);

/** @returns {Surface} */
export function createSurface() {
  return { components: new Map(), dataModel: {}, created: false };
}

/**
 * Apply A2UI v1.0 messages to a surface. Messages for other surfaces are ignored.
 * @param {Surface} surface @param {any[]} messages
 */
export function applyMessages(surface, messages) {
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue;
    if (message.createSurface) {
      const m = message.createSurface;
      if (m.surfaceId !== SURFACE_ID) continue;
      surface.components = new Map();
      surface.dataModel = clone(m.dataModel ?? {});
      for (const c of m.components ?? []) surface.components.set(c.id, c);
      surface.created = true;
    } else if (message.updateComponents) {
      const m = message.updateComponents;
      if (m.surfaceId !== SURFACE_ID) continue;
      for (const c of m.components ?? []) surface.components.set(c.id, c);
    } else if (message.updateDataModel) {
      const m = message.updateDataModel;
      if (m.surfaceId !== SURFACE_ID) continue;
      const path = typeof m.path === 'string' ? m.path : '/';
      if (path === '/' || path === '') {
        if (m.value === undefined) surface.dataModel = {};
        else surface.dataModel = clone(m.value);
      } else if (m.value === undefined) {
        try {
          pointerRemove(surface.dataModel, path);
        } catch {
          // already gone
        }
      } else pointerSet(surface.dataModel, path, clone(m.value));
    } else if (message.deleteSurface) {
      if (message.deleteSurface.surfaceId === SURFACE_ID) Object.assign(surface, createSurface());
    }
  }
  return surface;
}

/**
 * The surface as A2UI v1.0 messages again (what a renderer would need to
 * rebuild it), e.g. for the next edit request.
 * @param {Surface} surface @param {string} catalogId
 */
export function surfaceMessages(surface, catalogId) {
  if (!surface.created) return [];
  return [
    {
      version: '1.0',
      createSurface: {
        surfaceId: SURFACE_ID,
        catalogId,
        components: [...surface.components.values()],
        dataModel: clone(surface.dataModel),
      },
    },
  ];
}

/**
 * Convert a surface into the runtime's `ui` and `state`.
 *
 * With `partial`, missing components are skipped (they are still streaming);
 * without it, they are errors. Errors are written for Claude to repair.
 *
 * @param {Surface} surface @param {CatalogMap} map @param {{ partial?: boolean }} [options]
 * @returns {{ ui: any, state: Record<string, any>, errors: string[] }}
 */
export function surfaceToProgram(surface, map, options = {}) {
  /** @type {string[]} */
  const errors = [];
  const ctx = { surface, map, partial: Boolean(options.partial), errors, path: /** @type {string[]} */ ([]) };
  const root = surface.components.get('root');
  if (!root) {
    if (!options.partial) errors.push('no component has the id "root"');
    return { ui: null, state: clone(surface.dataModel), errors };
  }
  const ui = convert(ctx, 'root', false);
  return { ui: ui ?? null, state: clone(surface.dataModel), errors };
}

/**
 * @param {{ surface: Surface, map: CatalogMap, partial: boolean, errors: string[], path: string[] }} ctx
 * @param {string} id @param {boolean} inTemplate
 * @returns {any}
 */
function convert(ctx, id, inTemplate) {
  const def = ctx.surface.components.get(id);
  if (!def) {
    if (!ctx.partial) ctx.errors.push(`${where(ctx)}: no component has the id "${id}"`);
    return undefined;
  }
  if (ctx.path.includes(id)) {
    ctx.errors.push(`${where(ctx)}: "${id}" contains itself`);
    return undefined;
  }
  ctx.path.push(id);
  try {
    return convertDef(ctx, id, def, inTemplate);
  } finally {
    ctx.path.pop();
  }
}

/**
 * @param {{ surface: Surface, map: CatalogMap, partial: boolean, errors: string[], path: string[] }} ctx
 * @param {string} id @param {Record<string, any>} def @param {boolean} inTemplate
 */
function convertDef(ctx, id, def, inTemplate) {
  if (def.component === 'Text') {
    const text = def.text;
    if (isBinding(text)) return `{{${pointer(text['@path'], inTemplate)}}}`;
    if (isCall(text)) return callExpr(ctx, id, text, inTemplate) ? `{{$index}}` : '';
    return typeof text === 'string' ? escapeTemplate(text) : String(text ?? '');
  }

  const entry = ctx.map.components[def.component];
  if (!entry) {
    ctx.errors.push(`${id}: ${def.component} is not in the cre8 catalog`);
    return undefined;
  }

  /** @type {Record<string, any>} */
  const node = { component: entry.tag };
  /** @type {Record<string, unknown>} */
  const props = {};
  /** @type {Record<string, string[]>} */
  const handlers = {};
  /** @type {Record<string, any[]>} */
  const slots = {};
  /** @type {any} */
  let when;

  for (const [key, value] of Object.entries(def)) {
    if (key === 'id' || key === 'component') continue;
    if (key === 'when') {
      when = isBinding(value) ? { $ref: pointer(value['@path'], inTemplate) } : Boolean(value);
      continue;
    }
    if (key === 'children') {
      node.children = childList(ctx, id, key, value, inTemplate);
      continue;
    }
    if (key in entry.slots) {
      slots[entry.slots[key]] = childList(ctx, id, key, value, inTemplate);
      continue;
    }
    const domEvent = entry.events[key] ?? ctx.map.nativeEvents[key];
    if (domEvent) {
      const name = value?.event?.name;
      if (typeof name !== 'string' || !name) {
        ctx.errors.push(`${id}.${key}: use Event("tool_name"); renderer functions aren't supported here`);
        continue;
      }
      (handlers[domEvent] ??= []).push(name);
      continue;
    }
    const propName = entry.props[key];
    if (!propName) {
      ctx.errors.push(`${id}: ${def.component} has no property "${key}"`);
      continue;
    }
    if (isBinding(value)) props[propName] = { $bind: pointer(value['@path'], inTemplate) };
    else if (isCall(value)) {
      if (callExpr(ctx, id, value, inTemplate)) props[propName] = { $expr: indexExpr(value) };
    } else if (typeof value === 'string') props[propName] = escapeTemplate(value);
    else props[propName] = value;
  }

  // A bound value or checked state writes back by itself, before any tool the
  // same event runs, so the tool sees what was typed or ticked.
  for (const [propName, domEvent] of [
    ['value', INPUT_VALUE_TAGS.has(entry.tag) ? 'input' : 'change'],
    ['checked', 'change'],
  ]) {
    const bound = /** @type {any} */ (props[propName]);
    if (bound && typeof bound === 'object' && typeof bound.$bind === 'string' && entry.tag !== 'cre8-button') {
      const set = `set:${bound.$bind}`;
      const list = (handlers[domEvent] ??= []);
      if (!list.includes(set)) list.unshift(set);
    }
  }

  if (Object.keys(props).length) node.props = props;
  if (Object.keys(handlers).length) {
    node.events = Object.fromEntries(Object.entries(handlers).map(([evt, names]) => [evt, names.join(HANDLER_JOIN)]));
  }
  if (Object.keys(slots).length) node.slots = slots;
  return when === undefined ? node : { $if: when, then: node };
}

/** Joins the handlers one event runs, in order (see ProgramRuntime.onEvent). */
export const HANDLER_JOIN = '+';

/**
 * @param {{ surface: Surface, map: CatalogMap, partial: boolean, errors: string[], path: string[] }} ctx
 * @param {string} id @param {string} key @param {unknown} value @param {boolean} inTemplate
 * @returns {any[]}
 */
function childList(ctx, id, key, value, inTemplate) {
  if (Array.isArray(value)) {
    return value.map((childId) => convert(ctx, String(childId), inTemplate)).filter((c) => c !== undefined);
  }
  if (value && typeof value === 'object' && typeof (/** @type {any} */ (value).componentId) === 'string') {
    const t = /** @type {{ componentId: string, path: string }} */ (value);
    const node = convert(ctx, t.componentId, true);
    if (node === undefined) return [];
    return [{ $each: pointer(t.path, inTemplate), node }];
  }
  ctx.errors.push(`${id}.${key}: expected a list of components or _template(...)`);
  return [];
}

/** A data path as the runtime reads it. @param {string} path @param {boolean} inTemplate */
function pointer(path, inTemplate) {
  const p = String(path ?? '');
  if (p.startsWith('/')) return p;
  if (!inTemplate) return `/${p}`;
  return p === '' ? '$item' : `$item/${p}`;
}

/** @param {unknown} v @returns {v is { '@path': string }} */
function isBinding(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v) && typeof (/** @type {any} */ (v)['@path']) === 'string');
}

/** @param {unknown} v */
function isCall(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v) && ('@call' in v || '@index' in v));
}

/**
 * Only @index (the row number in a template) is supported.
 * @param {{ errors: string[] }} ctx @param {string} id @param {any} value @param {boolean} inTemplate
 */
function callExpr(ctx, id, value, inTemplate) {
  const name = value['@call'] ?? ('@index' in value ? '@index' : undefined);
  if (name === '@index' || name === 'index') {
    if (!inTemplate) ctx.errors.push(`${id}: @index only works inside a _template item`);
    return inTemplate;
  }
  ctx.errors.push(`${id}: the function ${name} isn't supported; compute the value with "derived" in the tools block`);
  return false;
}

/** @param {any} value */
function indexExpr(value) {
  const offset = Number(value?.args?.offset ?? value?.['@index']?.offset ?? 0) || 0;
  return offset ? { $fn: 'add', args: [{ $ref: '$index' }, offset] } : { $ref: '$index' };
}

/** A literal from Express must never be read as a "{{template}}". @param {string} s */
function escapeTemplate(s) {
  return s.includes('{{') ? s.replaceAll('{{', '{\u200b{') : s;
}

/** @param {{ path: string[] }} ctx */
function where(ctx) {
  return ctx.path.at(-1) ?? 'root';
}

/** @template T @param {T} v @returns {T} */
function clone(v) {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}
