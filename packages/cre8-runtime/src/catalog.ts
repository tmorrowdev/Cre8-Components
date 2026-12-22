/**
 * What the model knows about cre8, and how it looks more up.
 *
 * The system prompt carries a one-line index of every component (name, content
 * model, prop names and enums). Full detail comes from `get_component`, the same
 * idea as cre8-mcp's live lookup — Tyler's August eval had live lookup at 0.991
 * against 0.828 for a static skill document, so the prompt stays an index and the
 * catalog stays the source of truth.
 */

import fs from 'node:fs';
import path from 'node:path';
import { CRE8_WC_DIR } from './config.js';
import { registerCatalog } from '../core/cre8.js';

type JsonSchema = Record<string, any>;

const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(CRE8_WC_DIR, rel), 'utf8'));

export const catalogSchema: JsonSchema = readJson('a2ui/catalog.json');
export const catalog = registerCatalog(catalogSchema as any);
const compact: { libraryVersion: string; components: JsonSchema[] } = readJson('a2ui/catalog.compact.json');
const inertProps: JsonSchema = (() => {
  try {
    return readJson('a2ui/inert-props.json');
  } catch {
    return {};
  }
})();

export const libraryVersion: string = compact.libraryVersion;

function firstSentence(text: unknown, max = 110): string {
  if (typeof text !== 'string') return '';
  const flat = text.replace(/```[\s\S]*?```/g, ' ').replace(/[#*`]/g, '').replace(/\s+/g, ' ').trim();
  const end = flat.search(/[.!?](\s|$)/);
  const s = end > 0 ? flat.slice(0, end + 1) : flat;
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function contentModel(c: JsonSchema): string {
  if (c.acceptsChildren) return 'children';
  if (Array.isArray(c.slots) && c.slots.length) return `slots: ${c.slots.join(', ')}`;
  return 'leaf (content via props)';
}

function propSummary(name: string, schema: JsonSchema): string {
  if (Array.isArray(schema?.enum)) return `${name}(${schema.enum.join('|')})`;
  const t = Array.isArray(schema?.type) ? schema.type.join('/') : schema?.type;
  return t && t !== 'string' ? `${name}:${t}` : name;
}

/** One line per component, for the cached system prompt. */
export function componentIndex(): string {
  return compact.components
    .map((c) => {
      const full = catalog.components.get(c.name) as JsonSchema | undefined;
      const props = Object.entries(c.props ?? {}).map(([k, v]) => propSummary(k, v as JsonSchema));
      const events = Array.isArray(c.events) && c.events.length ? ` | events: ${c.events.join(', ')}` : '';
      return `${c.name} [${c.category}] ${contentModel(c)} | props: ${props.join(', ') || '—'}${events} — ${firstSentence(full?.description)}`;
    })
    .join('\n');
}

/** Everything about one component that a model needs to use it correctly. */
export function describeComponent(name: string): JsonSchema | { error: string } {
  const c = compact.components.find((x) => x.name === name);
  const full = catalog.components.get(name) as JsonSchema | undefined;
  if (!c || !full) {
    const close = compact.components.map((x) => x.name).filter((n) => n.includes(name.replace(/^cre8-/, '')));
    return { error: `no component "${name}"${close.length ? `; did you mean ${close.join(', ')}?` : ''}` };
  }
  const props: Record<string, unknown> = {};
  const fullProps = full.properties?.props?.properties ?? {};
  for (const [k, v] of Object.entries<JsonSchema>(fullProps)) {
    const { description, ...rest } = v;
    props[k] = { ...trimSchema(rest), ...(description ? { about: firstSentence(description, 160) } : {}) };
  }
  return {
    name,
    category: c.category,
    about: typeof full.description === 'string' ? full.description.replace(/```[\s\S]*?```/g, '').slice(0, 900) : '',
    content: contentModel(c),
    accepts: c.accepts ?? {},
    textAllowedIn: c.text ?? [],
    props,
    events: c.events ?? [],
    inertProps: inertProps[name] ?? undefined,
  };
}

function trimSchema(s: JsonSchema, depth = 0): JsonSchema {
  if (!s || typeof s !== 'object' || depth > 4) return s;
  const out: JsonSchema = Array.isArray(s) ? [] : {};
  for (const [k, v] of Object.entries(s)) {
    if (k === 'description' || k === 'x-kind' || k === '$comment') continue;
    out[k] = typeof v === 'object' ? trimSchema(v, depth + 1) : v;
  }
  return out;
}

/** Worked specs shipped with cre8-wc, by name. */
export function listExamples(): string[] {
  const names: string[] = [];
  for (const dir of ['a2ui/patterns', 'a2ui/examples']) {
    try {
      for (const f of fs.readdirSync(path.join(CRE8_WC_DIR, dir))) if (f.endsWith('.json')) names.push(f.replace(/\.json$/, ''));
    } catch {
      /* optional */
    }
  }
  return names;
}

export function readExample(name: string): unknown {
  if (!/^[a-z0-9-]+$/.test(name)) return { error: 'bad example name' };
  for (const dir of ['a2ui/patterns', 'a2ui/examples']) {
    const file = path.join(CRE8_WC_DIR, dir, `${name}.json`);
    if (fs.existsSync(file)) {
      const text = fs.readFileSync(file, 'utf8');
      return text.length > 12000 ? { note: 'truncated', spec: text.slice(0, 12000) } : JSON.parse(text);
    }
  }
  return { error: `no example "${name}". Available: ${listExamples().join(', ')}` };
}
