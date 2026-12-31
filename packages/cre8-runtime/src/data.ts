/**
 * Tables an app can read: some come with the site (data/), some the person
 * adds as CSV or JSON (.data/). The build model is told each one's fields and
 * a few rows; the app reads all of it when it opens.
 */

import { csvParse, tsvParse } from 'd3-dsv';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ADDRESS } from '../core/hosts.js';
import { ADDED_DATA_DIR, DATA_DIR } from './config.js';

type Row = Record<string, unknown>;
interface Table {
  about: string;
  rows: Row[];
}
const MAX_ROWS = 2000;

export function readData(url: string): Table {
  const name = DATA_ADDRESS.exec(url)?.[1];
  const file = name && [DATA_DIR, ADDED_DATA_DIR].map((dir) => path.join(dir, `${name}.json`)).find((f) => fs.existsSync(f));
  if (!file) throw new Error('That data is not on this server.');
  return JSON.parse(fs.readFileSync(file, 'utf8')) as Table;
}

/** A column name Telos can use as a field: "Ship to" is shipTo. */
function fieldName(column: string, taken: Set<string>): string {
  const words = column.trim().split(/[^A-Za-z0-9]+/).filter(Boolean);
  const joined = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : /^[A-Z0-9]+$/.test(w) ? w.toLowerCase() : w[0].toLowerCase() + w.slice(1))).join('');
  const base = /^[a-z_]/i.test(joined) ? joined : `field${joined}`;
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
  taken.add(name);
  return name;
}

export function parseTable(text: string, name: string): Row[] {
  const body = text.replace(/^\uFEFF/, '').trim();
  let rows: Row[];
  if (/^[[{]/.test(body)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body, keepLongNumbers);
    } catch {
      throw new Error('That file is not valid JSON.');
    }
    const list = Array.isArray(parsed) ? parsed : Object.values(parsed as object).find(Array.isArray);
    rows = ((list ?? []) as unknown[]).filter((r): r is Row => Boolean(r) && typeof r === 'object' && !Array.isArray(r));
  } else rows = (/\.tsv$/i.test(name) || /^[^\n,]*\t/.test(body) ? tsvParse : csvParse)(body) as unknown as Row[];
  if (!rows.length) throw new Error('No rows found. Use a CSV with a header line, or a JSON list of objects.');

  const taken = new Set<string>();
  const columns = [...new Set(rows.slice(0, 200).flatMap((r) => Object.keys(r)))].map((key) => {
    const values = rows.map((r) => r[key]).filter((v) => v !== null && v !== undefined && v !== '');
    // A leading zero means a code, such as a postcode, not an amount. So does a number too long to hold exactly.
    const numeric = values.length > 0 && values.every((v) => typeof v === 'number' || (typeof v === 'string' && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v.trim()) && Math.abs(Number(v)) <= Number.MAX_SAFE_INTEGER));
    return { key, field: fieldName(key, taken), numeric };
  });
  return rows.map((r) => Object.fromEntries(columns.map(({ key, field, numeric }) => [field, numeric ? (r[key] === '' || r[key] == null ? null : Number(r[key])) : (r[key] ?? '')])));
}

/** JSON.parse rounds a long id; its own text does not. */
function keepLongNumbers(_key: string, value: unknown, context?: { source?: string }): unknown {
  return typeof value === 'number' && Math.abs(value) > Number.MAX_SAFE_INTEGER && /^-?\d+$/.test(context?.source ?? '') ? context?.source : value;
}

export function addData(text: string, name: string): { url: string; kept: number; total: number } {
  const rows = parseTable(text, name);
  const kept = rows.slice(0, MAX_ROWS);
  const table: Table = { about: `${name.replace(/[\r\n"]/g, '').slice(0, 80)}, added by the person`, rows: kept };
  const id = createHash('sha256').update(JSON.stringify(table)).digest('hex').slice(0, 16);
  fs.mkdirSync(ADDED_DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(ADDED_DATA_DIR, `${id}.json`), JSON.stringify(table));
  return { url: `/data/${id}.json`, kept: kept.length, total: rows.length };
}

function describe(url: string): string {
  const { about, rows } = readData(url);
  const kind = (field: string) => {
    const values = rows.map((r) => r[field]).filter((v) => v !== null && v !== '');
    if (values.every((v) => typeof v === 'number')) return `number, ${Math.min(...(values as number[]))} to ${Math.max(...(values as number[]))}`;
    if (values.every((v) => typeof v === 'boolean')) return 'yes/no';
    const different = [...new Set(values.map(String))];
    return different.length <= 12 && different.every((v) => v.length < 30) ? `one of ${different.map((v) => JSON.stringify(v)).join(', ')}` : `text, ${different.length} different`;
  };
  return `"${url}": ${about}. ${rows.length} rows.\n${Object.keys(rows[0]).map((f) => `  ${f}: ${kind(f)}`).join('\n')}\n  first rows: ${JSON.stringify(rows.slice(0, 3)).slice(0, 700)}`;
}

/** "my data" or "this repo", but not "my data plan" or "this project", which are about something else. */
const ABOUT_HERE = /\b(my|our|this) ((own )?data(?! (usage|plan|limit|allowance|cap)\b)|(git )?(workspace|repo(sitory)?)\b)(?!\w)/i;

/** The request, with what the model needs to know about the data it names, or about this workspace when it asks for "my data". */
export function describeData(request: string, source = ''): string {
  const named = [...new Set([...`${request}\n${source}`.matchAll(/\/data\/[a-z0-9-]+\.json/g)].map((m) => m[0]))];
  const own = !named.length && ABOUT_HERE.test(request) && fs.existsSync(DATA_DIR);
  const urls = own ? fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.json')).map((f) => `/data/${f}`) : named;
  const known = urls.flatMap((url) => {
    try {
      return [describe(url)];
    } catch {
      return [];
    }
  });
  return known.length ? `${request}\n\nData the app can read when it opens, with rows <~ "address" as [{ field, amount: number }]:\n${known.join('\n')}` : request;
}
