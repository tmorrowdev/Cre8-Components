/**
 * cre8 runtime — the server.
 *
 *   POST /agui              AG-UI run: RunAgentInput in, an SSE stream of AG-UI
 *                           events out. The interface streams as A2UI v1.0
 *                           messages (ACTIVITY_SNAPSHOT / ACTIVITY_DELTA,
 *                           activityType "a2ui-surface") compiled from Claude's
 *                           A2UI Express; the checked program arrives as a
 *                           STATE_SNAPSHOT; thinking and narration stream as
 *                           REASONING_* and TEXT_MESSAGE_* events.
 *   POST /api/tools/llm     run one program's llm tool (Claude, structured output)
 *   POST /api/tools/http    run one program's http tool (allowlisted GET proxy)
 *   GET  /api/info          credentials present, brands, bundled examples
 *   GET  /                  the site; /core, /catalog, /cre8-wc/* and /examples are static
 */

import Anthropic from '@anthropic-ai/sdk';
import { EventType, type BaseEvent } from '@ag-ui/core';
import { RunAgentInputSchema } from '@ag-ui/core/schemas';
import { EventEncoder } from '@ag-ui/encoder';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ACCESS_TOKEN, BUILD_MODEL, CRE8_WC_DIR, HOST, PACKAGE_DIR, PORT } from './config.js';
import { libraryVersion } from './catalog.js';
import { buildProgram } from './generate.js';
import { runHttpTool, runLlmTool } from './services.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

let client: Anthropic | undefined;
function claude(): Anthropic {
  // Resolves ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or an `ant auth login` profile.
  return (client ??= new Anthropic());
}

function credentialsLikelyPresent(): boolean {
  return Boolean(
    process.env.ANTHROPIC_API_KEY ||
      process.env.ANTHROPIC_AUTH_TOKEN ||
      process.env.ANTHROPIC_PROFILE ||
      fs.existsSync(path.join(os.homedir(), '.config', 'anthropic'))
  );
}

// ── access ────────────────────────────────────────────────────────────────

function requireToken(req: Request, res: Response, next: NextFunction) {
  if (!ACCESS_TOKEN) return next();
  const header = req.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.get('x-cre8-token');
  if (token === ACCESS_TOKEN) return next();
  res.status(401).json({ error: 'This server needs its access token.' });
}

/** A small per-process limit, because every call below spends Claude credits. */
function rateLimit(perMinute: number) {
  const hits: number[] = [];
  return (_req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    while (hits.length && now - hits[0] > 60_000) hits.shift();
    if (hits.length >= perMinute) return void res.status(429).json({ error: 'Too many requests. Wait a minute.' });
    hits.push(now);
    next();
  };
}

// ── AG-UI run: build or change a program ─────────────────────────────────

app.post('/agui', requireToken, rateLimit(8), async (req, res) => {
  const parsed = RunAgentInputSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: 'Expected an AG-UI RunAgentInput.', issues: parsed.error.issues.slice(0, 5) });
  const input = parsed.data;

  const lastUser = [...input.messages].reverse().find((m) => m.role === 'user');
  const request = typeof lastUser?.content === 'string'
    ? lastUser.content
    : Array.isArray(lastUser?.content)
      ? lastUser.content.map((p: { type: string; text?: string }) => (p.type === 'text' ? p.text ?? '' : '')).join('\n')
      : '';
  const state = input.state && typeof input.state === 'object' ? (input.state as { program?: unknown; a2ui?: unknown }) : {};
  const current =
    state.program && typeof state.program === 'object'
      ? { program: state.program as Record<string, unknown>, a2ui: Array.isArray(state.a2ui) ? state.a2ui : undefined }
      : undefined;

  const encoder = new EventEncoder({ accept: req.get('accept') ?? undefined });
  res.status(200);
  res.setHeader('content-type', 'text/event-stream; charset=utf-8');
  res.setHeader('cache-control', 'no-cache, no-transform');
  res.setHeader('x-accel-buffering', 'no');
  res.flushHeaders();

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  const emit = (event: BaseEvent & Record<string, unknown>) => {
    if (!res.writableEnded) res.write(encoder.encodeSSE({ timestamp: Date.now(), ...event } as BaseEvent));
  };

  emit({ type: EventType.RUN_STARTED, threadId: input.threadId, runId: input.runId });
  try {
    if (!request.trim()) throw Object.assign(new Error('Describe what you need.'), { code: 'empty_request' });
    const result = await buildProgram({ client: claude(), request: request.slice(0, 8000), current, emit, signal: controller.signal });
    emit({
      type: EventType.RUN_FINISHED,
      threadId: input.threadId,
      runId: input.runId,
      result: { summary: result.summary, usage: result.usage, model: BUILD_MODEL },
    });
  } catch (error) {
    emit({ type: EventType.RUN_ERROR, message: explain(error), code: errorCode(error) });
  } finally {
    res.end();
  }
});

// ── a program's tools ─────────────────────────────────────────────────────

app.post('/api/tools/llm', requireToken, rateLimit(30), async (req, res) => {
  try {
    const { prompt, output } = req.body ?? {};
    res.json({ result: await runLlmTool(claude(), { prompt, output }) });
  } catch (error) {
    res.status(errorStatus(error)).json({ error: explain(error) });
  }
});

app.post('/api/tools/http', requireToken, rateLimit(60), async (req, res) => {
  try {
    res.json({ result: await runHttpTool(String(req.body?.url ?? '')) });
  } catch (error) {
    res.status(400).json({ error: explain(error) });
  }
});

// ── info and static files ─────────────────────────────────────────────────

app.get('/api/info', (_req, res) => {
  const brandsDir = path.join(CRE8_WC_DIR, 'design-tokens', 'brands');
  const brands = fs
    .readdirSync(brandsDir)
    .filter((b) => fs.existsSync(path.join(brandsDir, b, 'css', `tokens_${b}.css`)));
  const examplesDir = path.join(PACKAGE_DIR, 'examples');
  const examples = fs
    .readdirSync(examplesDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const data = JSON.parse(fs.readFileSync(path.join(examplesDir, f), 'utf8'));
      return { file: f, title: data.program?.title ?? f, request: data.request ?? '' };
    });
  res.json({
    credentials: credentialsLikelyPresent(),
    needsToken: Boolean(ACCESS_TOKEN),
    model: BUILD_MODEL,
    libraryVersion,
    brands,
    examples,
  });
});

const staticOptions = { fallthrough: true, index: false, dotfiles: 'deny' as const };
app.use('/core', express.static(path.join(PACKAGE_DIR, 'core'), staticOptions));
app.use('/catalog', express.static(path.join(PACKAGE_DIR, 'catalog'), staticOptions));
app.use('/examples', express.static(path.join(PACKAGE_DIR, 'examples'), staticOptions));
app.use('/cre8-wc/a2ui', express.static(path.join(CRE8_WC_DIR, 'a2ui'), staticOptions));
app.use('/cre8-wc/cdn', express.static(path.join(CRE8_WC_DIR, 'cdn'), staticOptions));
app.use('/cre8-wc/brands', express.static(path.join(CRE8_WC_DIR, 'design-tokens', 'brands'), staticOptions));
app.use(express.static(path.join(PACKAGE_DIR, 'public'), { ...staticOptions, index: 'index.html' }));

// ── errors ────────────────────────────────────────────────────────────────

function explain(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError) return 'Claude credentials are missing or invalid on the server.';
  if (error instanceof Anthropic.PermissionDeniedError) return 'These Claude credentials are not allowed to use this model.';
  if (error instanceof Anthropic.RateLimitError) return 'Claude is rate limiting this server. Try again shortly.';
  if (error instanceof Anthropic.APIError) return `Claude API error ${error.status ?? ''}: ${error.message}`.trim();
  if (error instanceof Error && /credentials|api key|apiKey|authToken/i.test(error.message)) {
    return 'No Claude credentials on the server. Set ANTHROPIC_API_KEY (or run the Anthropic CLI\'s `ant auth login`), then restart.';
  }
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string {
  if (error instanceof Anthropic.APIError) return `anthropic_${error.status ?? 'error'}`;
  return (error as { code?: string })?.code ?? 'build_failed';
}

function errorStatus(error: unknown): number {
  if (error instanceof Anthropic.RateLimitError) return 429;
  if (error instanceof Anthropic.APIError) return 502;
  return 400;
}

const server = app.listen(PORT, HOST, () => {
  const where = `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
  console.log(`cre8 runtime on ${where}  (model ${BUILD_MODEL}, cre8-wc ${libraryVersion})`);
  if (!credentialsLikelyPresent()) {
    console.log('  No Claude credentials found. The bundled examples work; building new apps needs ANTHROPIC_API_KEY, or a sign-in with the Anthropic CLI (`ant auth login`).');
  }
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && !ACCESS_TOKEN) {
    console.log(`  ⚠ Listening on ${HOST} with no CRE8_RUNTIME_TOKEN: anyone who can reach this port can spend your Claude credits.`);
  }
});

export { app, server };
