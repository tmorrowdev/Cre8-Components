/**
 * cre8 runtime — the server.
 *
 *   POST /agui              AG-UI run: RunAgentInput in, an SSE stream of AG-UI
 *                           events out. The finished program arrives as a
 *                           STATE_SNAPSHOT; the agent's thinking, text and tool
 *                           calls stream as REASONING_*, TEXT_MESSAGE_* and
 *                           TOOL_CALL_* events.
 *   POST /api/tools/llm     run one program's llm tool (structured output)
 *   POST /api/tools/http    run one program's http tool (allowlisted GET proxy)
 *   POST /api/tools/picture make the picture an app describes, or return the kept one
 *   POST /api/files         keep a picture or logo the person supplies
 *   POST /api/data          keep a CSV or JSON table the person supplies
 *   GET  /api/info          gateway key present, brands, bundled examples
 *   GET  /                  the site; /core, /cre8-wc/* and /examples are static
 */

import Anthropic from '@anthropic-ai/sdk';
import { EventType, type BaseEvent } from '@ag-ui/core';
import { RunAgentInputSchema } from '@ag-ui/core/schemas';
import { EventEncoder } from '@ag-ui/encoder';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ACCESS_TOKEN, BUILD_MODEL, CRE8_WC_DIR, DECISION_MODEL, GATEWAY_KEY, GATEWAY_URL, HOST, HOST_NAMES, PACKAGE_DIR, PICTURES_DIR, PORT } from './config.js';
import { refusal } from './callers.js';
import { libraryVersion } from './catalog.js';
import { addData, describeData } from './data.js';
import { decideDirection } from './direction.js';
import { buildProgram } from './generate.js';
import { FILE_TYPES, findPicture, keepFile, makePicture } from './pictures.js';
import { runHttpTool, runLlmTool } from './services.js';
import { CLIENT_TRACING, startTelemetry, tracingEndpoint } from './telemetry.js';

const flushTelemetry = startTelemetry();

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  const error = refusal({ method: req.method, host: req.get('host'), origin: req.get('origin') }, HOST, HOST_NAMES);
  if (error) return void res.status(403).json({ error });
  next();
});
app.use(express.json({ limit: '1mb' }));

let client: Anthropic | undefined;
/** LiteLLM speaks the Anthropic Messages API for every provider. Explicit keys, so Anthropic credentials in the environment are never sent to it. */
function gateway(): Anthropic {
  return (client ??= new Anthropic({ baseURL: GATEWAY_URL, apiKey: GATEWAY_KEY, authToken: null, openTelemetry: CLIENT_TRACING }));
}

// ── access ────────────────────────────────────────────────────────────────

function requireToken(req: Request, res: Response, next: NextFunction) {
  if (!ACCESS_TOKEN) return next();
  const header = req.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : req.get('x-cre8-token');
  if (token === ACCESS_TOKEN) return next();
  res.status(401).json({ error: 'This server needs its access token.' });
}

/** A small per-process limit, because every call below spends model credits. */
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
  const current = input.state && typeof input.state === 'object' ? (input.state as { program?: Record<string, unknown> }).program : undefined;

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
    const result = await buildProgram({ client: gateway(), request: describeData(request.slice(0, 8000), typeof current?.source === 'string' ? current.source : ''), current, emit, signal: controller.signal, sessionId: input.threadId, decide: DECISION_MODEL === 'off' ? undefined : decideDirection });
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
    res.json({ result: await runLlmTool(gateway(), { prompt, output }) });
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

const pictureLimit = rateLimit(24);
app.post('/api/tools/picture', requireToken, (req, res) => {
  const about = String(req.body?.about ?? '').trim().slice(0, 600);
  const shape = req.body?.shape === 'square' ? 'square' : 'wide';
  if (!about) return void res.status(400).json({ error: 'Say what the picture shows.' });
  const kept = findPicture(about, shape);
  if (kept) return void res.json({ result: { url: kept } });
  pictureLimit(req, res, async () => {
    try {
      res.json({ result: { url: await makePicture(about, shape) } });
    } catch (error) {
      res.status(502).json({ error: explain(error) });
    }
  });
});

app.post('/api/files', requireToken, rateLimit(30), express.raw({ type: Object.keys(FILE_TYPES), limit: '6mb' }), (req, res) => {
  const type = String(req.get('content-type')).split(';')[0];
  if (!Buffer.isBuffer(req.body) || !req.body.length || !FILE_TYPES[type]) return void res.status(400).json({ error: 'Use a PNG, JPEG, WebP, GIF or SVG picture under 6 MB.' });
  res.json({ result: { url: keepFile(req.body, type) } });
});

app.post('/api/data', requireToken, rateLimit(30), express.text({ type: () => true, limit: '4mb' }), (req, res) => {
  try {
    res.json({ result: addData(String(req.body ?? ''), String(req.query.name ?? 'data')) });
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
    .filter((f) => f.endsWith('.telos'))
    .map((f) => {
      const source = fs.readFileSync(path.join(examplesDir, f), 'utf8');
      return { file: f, title: /(?:@logo|###) "([^"{]+)"/.exec(source)?.[1] ?? f, request: /^\/\/ (.*)/.exec(source)?.[1] ?? '' };
    });
  res.json({
    credentials: Boolean(GATEWAY_KEY),
    needsToken: Boolean(ACCESS_TOKEN),
    model: BUILD_MODEL,
    libraryVersion,
    brands,
    examples,
  });
});

const staticOptions = { fallthrough: true, index: false, dotfiles: 'deny' as const };
// An uploaded SVG opened on its own must not run scripts on this origin.
app.use('/pictures', express.static(PICTURES_DIR, { ...staticOptions, setHeaders: (res) => void res.setHeader('content-security-policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'") }));
app.use('/core', express.static(path.join(PACKAGE_DIR, 'core'), staticOptions));
app.use('/examples', express.static(path.join(PACKAGE_DIR, 'examples'), staticOptions));
app.use('/cre8-wc/a2ui', express.static(path.join(CRE8_WC_DIR, 'a2ui'), staticOptions));
app.use('/cre8-wc/cdn', express.static(path.join(CRE8_WC_DIR, 'cdn'), staticOptions));
app.use('/cre8-wc/brands', express.static(path.join(CRE8_WC_DIR, 'design-tokens', 'brands'), staticOptions));
app.use(express.static(path.join(PACKAGE_DIR, 'public'), { ...staticOptions, index: 'index.html' }));

// ── errors ────────────────────────────────────────────────────────────────

function explain(error: unknown): string {
  if (error instanceof Anthropic.APIUserAbortError) return 'The build was cancelled.';
  if (error instanceof Anthropic.APIConnectionError) return `The LiteLLM gateway did not answer at ${GATEWAY_URL}. Start it with \`npm run gateway\`.`;
  if (error instanceof Anthropic.AuthenticationError) return 'LiteLLM or the model provider rejected its key. Check LITELLM_API_KEY here and the provider key on the gateway.';
  if (error instanceof Anthropic.PermissionDeniedError) return 'These credentials are not allowed to use this model.';
  if (error instanceof Anthropic.RateLimitError) return 'The model provider is rate limiting this server. Try again shortly.';
  if (error instanceof Anthropic.APIError) return `Model API error ${error.status ?? ''}: ${error.message}`.trim();
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string {
  if (error instanceof Anthropic.APIError) return `model_${error.status ?? 'error'}`;
  return (error as { code?: string })?.code ?? 'build_failed';
}

function errorStatus(error: unknown): number {
  if (error instanceof Anthropic.RateLimitError) return 429;
  if (error instanceof Anthropic.APIError) return 502;
  return 400;
}

const server = app.listen(PORT, HOST, () => {
  const where = `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
  console.log(`cre8 runtime on ${where}  (model ${BUILD_MODEL} via ${GATEWAY_URL}, cre8-wc ${libraryVersion})`);
  if (tracingEndpoint()) console.log(`  Tracing to ${tracingEndpoint()} (prompts and answers included)`);
  if (!GATEWAY_KEY) {
    console.log('  No LITELLM_API_KEY. The bundled examples work; building new apps needs the gateway (see README).');
  }
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && !ACCESS_TOKEN) {
    console.log(`  ⚠ Listening on ${HOST} with no CRE8_RUNTIME_TOKEN: anyone who can reach this port can spend your model credits.`);
  }
});

if (tracingEndpoint()) {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => void flushTelemetry().catch(() => {}).finally(() => process.exit(0)));
  }
}

export { app, server };
