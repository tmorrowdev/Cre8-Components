// @ts-check
/**
 * The seam between what a program means and what draws it.
 *
 * Telos compiles to a tree of roles. Those roles carry cre8's names, because
 * cre8 draws them as they are. Any other component library is a table from role
 * to its own component: it gets each role with real values already in place (no
 * expressions, no lists to expand) and returns what to draw. Everything else,
 * the language, the actions, the state and the diffing, is shared.
 *
 * `plain` is the smallest such library: the browser's own elements. shadcn/ui, in
 * ../shadcn, is a React one with its own renderer.
 */

import { registerCatalog } from './cre8.js';

/** @typedef {{ component: string, props?: Record<string, any>, children?: any[], slots?: Record<string, any[]>, events?: Record<string, any> }} Node */
/** @typedef {(node: Node, inside: any[], slot: (name: string) => any[]) => Node} Draw */
/** @typedef {{ draw: (spec: any) => void, close: () => void }} View  what is on the page */
/**
 * A library maps roles to elements the shared renderer creates (`catalog` and
 * `draw`), or, when it has a renderer of its own such as React, brings that
 * (`render`), and is handed every frame in roles. `send` runs a handler.
 * @typedef {{ name: string, catalog?: any, draw?: (spec: any) => any,
 *   render?: (root: HTMLElement, send: (handler: string, value?: unknown) => void, onError: (message: string) => void) => View }} Library
 */

/**
 * @param {string} name @param {any} catalog  the components it may emit
 * @param {Record<string, Draw>} table  role to component; a role left out is drawn as it is
 * @returns {Library}
 */
export function defineLibrary(name, catalog, table) {
  /** @param {any} node @returns {any} */
  const draw = (node) => {
    if (typeof node === 'string') return node;
    const inside = (node.children ?? []).map(draw);
    const slot = (/** @type {string} */ key) => (node.slots?.[key] ?? []).map(draw);
    const own = Object.hasOwn(table, node.component) ? table[node.component] : undefined;
    return own ? own(node, inside, slot) : { ...node, ...(node.children ? { children: inside } : {}) };
  };
  return { name, catalog, draw };
}

// ── plain HTML ─────────────────────────────────────────────────────────────

const TAGS = ['div', 'section', 'header', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'hr', 'button', 'a', 'label', 'input', 'select', 'option', 'fieldset', 'legend', 'progress', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'ul', 'li'];
const attribute = { type: ['string', 'number', 'boolean'] };
const property = { 'x-kind': 'property' };
const PROPS = {
  ...Object.fromEntries(['class', 'type', 'name', 'href', 'target', 'rel', 'role', 'placeholder', 'max', 'scope', 'aria-label', 'aria-busy'].map((p) => [p, attribute])),
  ...Object.fromEntries(['value', 'checked', 'selected', 'disabled'].map((p) => [p, property])),
};

/** @param {string} component @param {Record<string, any>} [props] @param {any[]} [children] @param {Record<string, any>} [events] @returns {Node} */
const el = (component, props = {}, children = [], events) => ({
  component,
  props: Object.fromEntries(Object.entries(props).filter(([, v]) => v !== undefined)),
  children,
  ...(events ? { events } : {}),
});
/** @param {any[]} columns @param {any[][]} rows */
const table = (columns, rows) =>
  el('table', {}, [
    el('thead', {}, [el('tr', {}, columns.map((c) => el('th', { scope: 'col' }, [String(c)])))]),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, [String(c ?? '')]))))),
  ]);
/** @type {Draw} */
const button = ({ component, props = {}, events }) => {
  const look = `button ${component === 'cre8-danger-button' ? 'danger ' : ''}${props.variant ?? 'secondary'}`;
  if (props.href) return el('a', { class: look, href: props.href, target: props.target, rel: props.target ? 'noopener noreferrer' : undefined }, [props.text]);
  return el('button', { class: look, type: 'button', disabled: Boolean(props.loading), 'aria-busy': props.loading ? 'true' : undefined }, [props.text], events);
};
/** @type {Draw} */
const field = ({ component, props = {}, events }) =>
  el('label', { class: 'field' }, [props.label ?? '', el('input', { type: component === 'cre8-date-picker' ? 'date' : (props.type ?? 'text'), value: props.value ?? '', placeholder: props.placeholder }, [], events)]);
/** @type {Draw} */
const group = ({ props = {} }, inside) => el('fieldset', {}, [...(props.label ? [el('legend', {}, [props.label])] : []), ...inside]);
/** @param {string} type @returns {Draw} */
const tick = (type) => ({ props = {}, events }) => el('label', { class: 'tick' }, [el('input', { type, name: props.name, value: props.value, checked: Boolean(props.checked) }, [], events), props.label ?? '']);

/** @type {Record<string, Draw>} */
const PLAIN = {
  'cre8-layout-container': (_, inside) => el('div', { class: 'stack' }, inside),
  'cre8-grid': ({ props = {} }, inside) => el('div', { class: `grid grid-${props.variant ?? '1'}` }, inside),
  'cre8-grid-item': (_, inside) => el('div', { class: 'stack' }, inside),
  'cre8-card': (_, __, slot) => {
    const [head, foot] = [slot('header'), slot('footer')];
    return el('section', { class: 'card stack' }, [...(head.length ? [el('header', {}, head)] : []), ...slot('default'), ...(foot.length ? [el('footer', { class: 'row' }, foot)] : [])]);
  },
  'cre8-heading': ({ props = {} }, inside) => el(props.tagVariant ?? 'h2', { class: props.type }, inside),
  'cre8-text-passage': ({ props = {} }, inside) => el('p', { class: props.size }, inside),
  'cre8-badge': ({ props = {} }) => el('span', { class: `badge ${props.status ?? ''}` }, [props.text ?? '']),
  'cre8-inline-alert': ({ props = {} }, inside) => el('div', { class: `note ${props.status ?? ''}`, role: 'status' }, inside),
  'cre8-divider': () => el('hr'),
  'cre8-button': button,
  'cre8-danger-button': button,
  'cre8-button-group': (_, inside) => el('div', { class: 'row' }, inside),
  'cre8-field': field,
  'cre8-date-picker': field,
  'cre8-select': ({ props = {}, events }) =>
    el('label', { class: 'field' }, [props.label ?? '', el('select', {}, (props.items ?? []).map((/** @type {any} */ o) => el('option', { value: o.value, selected: String(o.value) === String(props.value) }, [String(o.label)])), events)]),
  'cre8-checkbox-field': group,
  'cre8-checkbox-field-item': tick('checkbox'),
  'cre8-radio-field': group,
  'cre8-radio-field-item': tick('radio'),
  'cre8-progress-meter': ({ props = {} }) => el('progress', { max: props.max, value: props.value ?? 0, 'aria-label': props.label }),
  'cre8-list': (_, inside) => el('ul', {}, inside),
  'cre8-list-item': (_, inside) => el('li', {}, inside),
  'telos-dialog': (node, inside) => ({ component: 'telos-fold', props: node.props, children: inside }),
  'cre8-table': ({ props = {} }) => table(props.columns.map((/** @type {any} */ c) => c.label), (props.rows ?? []).map((/** @type {any} */ r) => props.columns.map((/** @type {any} */ c) => r[c.key]))),
  // The browser has no chart element, so the same numbers are a table.
  'cre8-chart': ({ props = {} }) => {
    const { labels = [], datasets = [] } = props.data ?? {};
    return table(['', ...datasets.map((/** @type {any} */ d) => d.label)], labels.map((/** @type {any} */ l, /** @type {number} */ i) => [l, ...datasets.map((/** @type {any} */ d) => d.data?.[i])]));
  },
};

/** @param {any} cre8Catalog  the raw cre8 catalog, for the page pieces and native events */
export function plainLibrary(cre8Catalog) {
  const def = { type: 'object', properties: { props: { type: 'object', properties: PROPS }, children: { type: 'array' } } };
  const components = { ...cre8Catalog.$defs.components, ...Object.fromEntries(TAGS.map((t) => [t, def])) };
  return defineLibrary('Plain HTML', registerCatalog({ ...cre8Catalog, $id: 'plain-html', $defs: { ...cre8Catalog.$defs, components } }), PLAIN);
}
/** Every role a library has to draw. */
export const ROLES = Object.keys(PLAIN);
