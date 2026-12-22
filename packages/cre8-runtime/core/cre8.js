// @ts-check
// The cre8 A2UI runtime this site renders with: catalog registry, validator,
// live-surface model and renderer, and the spec differ. Same relative-path
// trick as pointer.js.
export { registerCatalog, validateSpec } from '../../cre8-wc/a2ui/registry.js';
export { SurfaceModel, SurfaceRenderer, diffSpecs } from '../../cre8-wc/a2ui/stream/index.js';
