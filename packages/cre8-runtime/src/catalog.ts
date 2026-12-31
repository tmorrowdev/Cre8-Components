/** The cre8 catalog compiled programs are validated against. */

import fs from 'node:fs';
import path from 'node:path';
import { CRE8_WC_DIR } from './config.js';
import { registerCatalog } from '../core/cre8.js';

const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(CRE8_WC_DIR, rel), 'utf8'));

export const catalog = registerCatalog(readJson('a2ui/catalog.json'));
export const libraryVersion: string = readJson('a2ui/catalog.compact.json').libraryVersion;
