import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** packages/cre8-runtime */
export const PACKAGE_DIR = path.resolve(here, '..');
/** packages/cre8-wc — the design system this site renders with. */
export const CRE8_WC_DIR = path.resolve(process.env.CRE8_WC_DIR ?? path.join(PACKAGE_DIR, '..', 'cre8-wc'));

export const PORT = Number(process.env.PORT ?? 8790);
/** Loopback by default: the tool endpoints spend your model credits. */
export const HOST = process.env.HOST ?? '127.0.0.1';
/** Other names this server is reached by, such as behind a proxy: "apps.example, www.apps.example". */
export const HOST_NAMES = (process.env.CRE8_RUNTIME_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
/** Optional shared secret. When set, every /agui and /api/tools call must send it. */
export const ACCESS_TOKEN = process.env.CRE8_RUNTIME_TOKEN ?? '';

/** The LiteLLM gateway (npm run gateway). It holds the provider keys; this server holds only the gateway's. */
export const GATEWAY_URL = process.env.LITELLM_BASE_URL ?? 'http://127.0.0.1:4000';
export const GATEWAY_KEY = process.env.LITELLM_API_KEY ?? '';

/** How much a model thinks before it answers. "none" turns thinking off. */
export type Effort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Builds programs. Models must be listed in litellm.config.yaml. */
export const BUILD_MODEL = process.env.CRE8_RUNTIME_MODEL ?? 'gpt-6.2-sol';
export const BUILD_EFFORT = (process.env.CRE8_RUNTIME_EFFORT ?? 'none') as Effort;
/** Runs a program's llm tools: short, structured answers. */
export const TOOL_MODEL = process.env.CRE8_RUNTIME_TOOL_MODEL ?? 'gpt-6-luna';
export const TOOL_EFFORT = (process.env.CRE8_RUNTIME_TOOL_EFFORT ?? 'none') as Effort;

/** Picks a new app's layout before it is written (OpenAI Decisions API). "off" skips that step. */
export const DECISION_MODEL = process.env.CRE8_RUNTIME_DECISION_MODEL ?? 'gpt-6-luna';

/** Makes the pictures an app describes, about 2 cents each. "off" leaves quiet placeholders. */
export const IMAGE_MODEL = process.env.CRE8_RUNTIME_IMAGE_MODEL ?? 'gpt-image-2.6-flare';
/** Made and uploaded pictures, kept so each is paid for once. */
export const PICTURES_DIR = path.join(PACKAGE_DIR, '.pictures');

/** Tables an app may read: DATA_DIR comes with the site, ADDED_DATA_DIR holds what people add. */
export const DATA_DIR = path.join(PACKAGE_DIR, 'data');
export const ADDED_DATA_DIR = path.join(PACKAGE_DIR, '.data');

/** How many submit_program attempts before giving up. */
export const MAX_TURNS = 10;
