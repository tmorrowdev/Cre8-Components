import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerCatalog } from '../core/cre8.js';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WC = path.resolve(PKG, '..', 'cre8-wc');
export const catalog = registerCatalog(JSON.parse(fs.readFileSync(path.join(WC, 'a2ui/catalog.json'), 'utf8')));
export const example = (name: string) => JSON.parse(fs.readFileSync(path.join(PKG, 'examples', `${name}.json`), 'utf8'));
export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
