#!/usr/bin/env node
/**
 * Builds the A2UI v1.0 catalog the runtime gives Claude for Express, from the
 * cre8-wc catalog in tmorrowdev/cre8_a2ui_v1 (vendored as
 * catalog/cre8-wc.a2ui-v1.json).
 *
 * The runtime renders through cre8-wc's own A2UI renderer, so the catalog keeps
 * only what that renderer can draw:
 *   - the seven Html* structural elements go (cre8 has layout components);
 *   - the token spacing and box-style props go (cre8 specs carry no styles);
 *   - Text may bind its text to the data model, so lists can show item values;
 *   - every component gets `when`, the runtime's show-only-when binding;
 *   - props and events the cre8-wc dialect catalog doesn't list go (internal
 *     state such as dropdownOpen), so whatever Claude writes, cre8 can render.
 *
 * It also writes catalog/cre8-wc.runtime.map.json, the small table the
 * converter (core/a2ui-v1.js) uses in the server and the browser: each A2UI
 * component's tag, prop names, slots and events in the cre8 dialect.
 *
 *   node scripts/build-catalog.mjs          write both files
 *   node scripts/build-catalog.mjs --check  fail if either is stale
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'catalog');
const source = JSON.parse(fs.readFileSync(path.join(dir, 'cre8-wc.a2ui-v1.json'), 'utf8'));
const wcDir = process.env.CRE8_WC_DIR ?? path.join(dir, '..', '..', 'cre8-wc');
const dialect = JSON.parse(fs.readFileSync(path.join(wcDir, 'a2ui', 'catalog.json'), 'utf8'));
const dialectComponents = dialect.$defs.components;
const nativeEvents = new Set(dialect['x-native-events']);
const DROPPED_TRAITS = new Set(['#/$defs/SpacingProps', '#/$defs/BoxStyle']);

const out = structuredClone(source);
out.title = `${source.title} (cre8 runtime)`;
out.description =
  'The cre8-wc web components as an A2UI v1.0 catalog, for the cre8 runtime. Layout comes from cre8 components such as Cre8LayoutContainer, Cre8Grid and Cre8Card.';
out.instructions = source.instructions
  .split('\n')
  .filter((line) => !/^Every component accepts token spacing|^Html\* components/.test(line))
  .join('\n');

for (const [name, def] of Object.entries(out.components)) {
  if (def['x-html-tag']) {
    delete out.components[name];
    continue;
  }
  if (Array.isArray(def.allOf)) def.allOf = def.allOf.filter((part) => !DROPPED_TRAITS.has(part.$ref));
}

/** @type {Record<string, any>} */
const map = {};
for (const [name, def] of Object.entries(out.components)) {
  if (name === 'Text') continue;
  const tag = def['x-cre8-tag'];
  const target = dialectComponents[tag];
  if (!target) throw new Error(`${name}: the cre8-wc dialect has no ${tag}`);
  const dialectProps = target.properties?.props?.properties ?? {};
  const dialectEvents = new Set([...nativeEvents, ...Object.keys(target['x-events'] ?? {})]);
  const own = def.allOf.at(-1);
  const entry = { tag, props: {}, slots: {}, events: {}, children: 'children' in own.properties };
  for (const [key, prop] of Object.entries(own.properties)) {
    if (key === 'component' || key === 'children') continue;
    if (prop['x-cre8-slot']) entry.slots[key] = prop['x-cre8-slot'];
    else if (prop['x-cre8-event']) {
      if (dialectEvents.has(prop['x-cre8-event'])) entry.events[key] = prop['x-cre8-event'];
      else delete own.properties[key];
    } else {
      const dialectName = prop['x-cre8-prop'] ?? key;
      if (dialectName in dialectProps) entry.props[key] = dialectName;
      else delete own.properties[key];
    }
  }
  if (Array.isArray(own.required)) own.required = own.required.filter((k) => k in own.properties);
  map[name] = entry;
}
for (const [key, prop] of Object.entries(out.$defs.NativeEventHandlers.properties)) {
  if (!nativeEvents.has(prop['x-cre8-event'])) throw new Error(`NativeEventHandlers.${key}: not a native event`);
}
out.components.Text.properties.text = {
  anyOf: [{ type: 'string' }, { $ref: 'common_types.json#/$defs/DataBinding' }],
  description: 'The text, literal or bound to the data model (inside a template, $field reads the item).',
};
out.$defs.anyComponent.oneOf = out.$defs.anyComponent.oneOf.filter((r) => out.components[r.$ref.split('/').pop()]);
out.$defs.RuntimeProps = {
  type: 'object',
  description: 'Props the cre8 runtime reads itself; the element never sees them.',
  properties: {
    when: {
      anyOf: [{ type: 'boolean' }, { $ref: 'common_types.json#/$defs/DataBinding' }],
      description: 'Show this component only while the bound value is truthy (a non-empty list counts as true).',
    },
  },
};
for (const [name, def] of Object.entries(out.components)) {
  if (name !== 'Text' && Array.isArray(def.allOf)) def.allOf.splice(1, 0, { $ref: '#/$defs/RuntimeProps' });
}
for (const key of ['SpacingProps', 'BoxStyle', 'Space', 'Radius', 'Background', 'BorderColor']) delete out.$defs[key];

const nativeHandlers = Object.fromEntries(
  Object.entries(out.$defs.NativeEventHandlers.properties).map(([key, prop]) => [key, prop['x-cre8-event']])
);
const files = {
  'cre8-wc.runtime.json': out,
  'cre8-wc.runtime.map.json': { catalogId: out.catalogId, nativeEvents: nativeHandlers, components: map },
};
let stale = false;
for (const [name, value] of Object.entries(files)) {
  const file = path.join(dir, name);
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (process.argv.includes('--check')) {
    if ((fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '') !== text) {
      console.error(`catalog/${name} is stale; run node scripts/build-catalog.mjs`);
      stale = true;
    }
  } else fs.writeFileSync(file, text);
}
if (stale) process.exit(1);
console.log(process.argv.includes('--check') ? 'catalog files are current' : `wrote the catalog and its map: ${Object.keys(map).length + 1} components`);
