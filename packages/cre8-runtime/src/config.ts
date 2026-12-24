import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** packages/cre8-runtime */
export const PACKAGE_DIR = path.resolve(here, '..');
/** packages/cre8-wc — the design system this site renders with. */
export const CRE8_WC_DIR = path.resolve(process.env.CRE8_WC_DIR ?? path.join(PACKAGE_DIR, '..', 'cre8-wc'));

export const PORT = Number(process.env.PORT ?? 8790);
/** Loopback by default: the tool endpoints spend your Claude credits. */
export const HOST = process.env.HOST ?? '127.0.0.1';
/** Optional shared secret. When set, every /agui and /api/tools call must send it. */
export const ACCESS_TOKEN = process.env.CRE8_RUNTIME_TOKEN ?? '';

/** Builds programs. Intelligence-sensitive, so high effort. */
export const BUILD_MODEL = process.env.CRE8_RUNTIME_MODEL ?? 'claude-opus-5-6';
export const BUILD_EFFORT = (process.env.CRE8_RUNTIME_EFFORT ?? 'high') as 'low' | 'medium' | 'high' | 'xhigh' | 'max';
/** Runs a program's llm tools: short, structured answers, so low effort. */
export const TOOL_MODEL = process.env.CRE8_RUNTIME_TOOL_MODEL ?? BUILD_MODEL;
export const TOOL_EFFORT = (process.env.CRE8_RUNTIME_TOOL_EFFORT ?? 'low') as 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** How many times Claude may write the app (the first try plus repairs). */
export const MAX_TURNS = 4;
