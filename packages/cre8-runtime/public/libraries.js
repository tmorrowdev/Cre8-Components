// The component libraries this site can draw with, and how each is had.

import { registerCatalog } from '/core/cre8.js';
import { plainLibrary } from '/core/library.js';
import { diffWords, prose } from '/site.js';

const cre8Catalog = await (await fetch('/cre8-wc/a2ui/catalog.json')).json();
export const catalog = registerCatalog(cre8Catalog);

/** shadcn/ui is React and 1.5 MB, so it is fetched when first picked. */
const libraries = {
  cre8: () => undefined,
  shadcn: async () => {
    const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: '/shadcn/library.css' });
    const styled = new Promise((resolve, reject) => Object.assign(link, { onload: resolve, onerror: () => reject(new Error('its styles did not load')) }));
    document.head.append(link);
    const [{ shadcnLibrary }] = await Promise.all([import('/shadcn/library.js'), styled]);
    return shadcnLibrary({ diffWords, prose });
  },
  plain: () => plainLibrary(cre8Catalog),
};

const loaded = {};
/** The library by name; undefined means cre8, which needs none. */
export async function loadLibrary(name) {
  try {
    return await (loaded[name] ??= Promise.resolve(libraries[name]()));
  } catch (error) {
    delete loaded[name];
    throw error;
  }
}
