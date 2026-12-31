// @ts-check
// The cre8 A2UI runtime this site renders with: catalog registry, validator,
// live-surface model and renderer, and the spec differ. Same relative-path
// trick as pointer.js.
import { registerCatalog as register } from '../../cre8-wc/a2ui/registry.js';
import { withSite } from './site.js';

export { validateSpec } from '../../cre8-wc/a2ui/registry.js';
export { SurfaceModel, SurfaceRenderer, diffSpecs } from '../../cre8-wc/a2ui/stream/index.js';

/** @param {any} catalog */
export const registerCatalog = (catalog) => register(withSite(catalog));
