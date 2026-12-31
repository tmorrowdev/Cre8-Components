// @ts-check
/**
 * What a page needs that no cre8 component covers: full-width sections with a
 * background, pictures, a logo, gaps, and toned surfaces. They hold cre8
 * components and take every value from --cre8-* tokens (public/site.css).
 */

/** Backgrounds, by role. The last two flip everything on them to inverse. */
export const SURFACE_TONES = ['soft', 'tint', 'bold', 'dark'];

const text = { type: 'string' };
const number = { type: 'number' };
/** @param {string} type */
const live = (type) => ({ type, 'x-kind': 'property' });
const tone = { type: 'string', enum: SURFACE_TONES };

/** @param {Record<string, any>} props @param {boolean} [holds] */
const piece = (props, holds) => ({
  type: 'object',
  properties: { props: { type: 'object', properties: props }, ...(holds ? { children: { type: 'array' } } : {}) },
});

const PIECES = {
  'telos-page': piece({}, true),
  'telos-section': piece({ size: number, tone, place: { type: 'string', enum: ['head', 'lead', 'foot'] }, name: text, anchor: text, about: text, src: text }, true),
  'telos-surface': piece({ tone }, true),
  'telos-picture': piece({ size: number, about: text, src: text }),
  'telos-logo': piece({ name: text, src: text }),
  'telos-gap': piece({ size: number }),
  'telos-line': piece({ by: { type: 'string', enum: ['picture', 'words'] } }, true),
  'telos-empty': piece({ text, height: number }),
  'telos-links': piece({ form: { type: 'string', enum: ['web', 'flow'] }, size: number, label: text, unit: text, links: live('array'), things: live('array') }),
  'telos-fold': piece({ label: text }, true),
  'telos-dialog': piece({ label: text }, true),
  'telos-steps': piece({}, true),
  'telos-step': piece({ stage: { type: 'string', enum: ['waiting', 'now', 'done', 'failed'] } }, true),
  'telos-slides': piece({ label: text }, true),
  'telos-slide': piece({}, true),
  'telos-talk': piece({}, true),
  'telos-said': piece({ who: text, mine: { type: 'boolean' } }, true),
  'telos-why': piece({ text }),
  'telos-source': piece({ title: text, url: text }),
  'telos-diff': piece({ before: text, after: text }),
  'telos-code': piece({ text }),
  'telos-prose': piece({ text }),
  'telos-writing': piece({ label: text, value: live('string'), placeholder: text }),
  'telos-range': piece({ label: text, min: number, max: number, step: number, value: live('number') }),
  'telos-rating': piece({ label: text, max: number, value: live('number') }),
  'telos-choices': piece({ label: text, items: live('array'), value: live('array') }),
  'telos-views': piece({ label: text, items: live('array'), value: live('string') }),
  'telos-toast': piece({ text }),
};
const INSIDE = Object.keys(PIECES).filter((name) => !['telos-page', 'telos-section', 'telos-step', 'telos-slide', 'telos-said'].includes(name));
const HOLDERS = ['cre8-layout-container', 'cre8-grid-item'];

/** The cre8 catalog with the page pieces added. @param {any} catalog */
export function withSite(catalog) {
  const components = { ...catalog.$defs.components, ...PIECES };
  /** @param {any} region */
  const admit = (region) => (Array.isArray(region?.['x-accepts']) ? { ...region, 'x-accepts': [...region['x-accepts'], ...INSIDE] } : region);
  for (const name of HOLDERS) {
    const def = components[name];
    components[name] = { ...def, properties: { ...def.properties, children: admit(def.properties.children) } };
  }
  const card = components['cre8-card'];
  const slots = card.properties.slots;
  const parts = { ...slots.properties, default: admit(slots.properties.default) };
  components['cre8-card'] = { ...card, properties: { ...card.properties, slots: { ...slots, properties: parts } } };
  return { ...catalog, $defs: { ...catalog.$defs, components } };
}
