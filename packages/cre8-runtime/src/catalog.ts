/**
 * cre8-wc's own A2UI catalog (the cre8 dialect). Every program is checked
 * against it before it reaches a page, the same check cre8-wc's renderer runs.
 *
 * Claude itself writes against the A2UI v1.0 catalog in catalog/ (see
 * express.ts); core/a2ui-v1.js turns that into this dialect.
 */

import fs from 'node:fs';
import path from 'node:path';
import { CRE8_WC_DIR } from './config.js';
import { registerCatalog } from '../core/cre8.js';

const readJson = (rel: string) => JSON.parse(fs.readFileSync(path.join(CRE8_WC_DIR, rel), 'utf8'));

export const catalog = registerCatalog(readJson('a2ui/catalog.json'));
export const libraryVersion: string = readJson('a2ui/catalog.compact.json').libraryVersion;
