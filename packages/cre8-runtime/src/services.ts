/**
 * The server side of a program's llm and http tools.
 *
 * The browser never holds a key and never fetches another origin itself: an llm
 * tool is one model call with structured output, and an http tool is a GET
 * through this proxy, which only reaches the hosts in core/hosts.js.
 */

import Anthropic from '@anthropic-ai/sdk';
import { TOOL_EFFORT, TOOL_MODEL } from './config.js';
import { DATA_ADDRESS, httpHostAllowed } from '../core/hosts.js';
import { readData } from './data.js';
import { setOutput, withSpan } from './telemetry.js';

const MAX_PROMPT_CHARS = 24_000;
const MAX_HTTP_BYTES = 2_000_000;

const TOOL_SYSTEM =
  'You are one tool inside a small app someone is using right now. Answer only with JSON that matches the schema. Be accurate, specific and concise. If something cannot be known, say so inside the JSON rather than inventing it.';

type LlmToolRequest = { prompt: string; output?: Record<string, unknown> };

export function runLlmTool(client: Anthropic, request: LlmToolRequest): Promise<unknown> {
  return withSpan('app llm tool', 'TOOL', { 'tool.name': 'llm', 'input.value': String(request.prompt ?? '') }, async (span) => {
    const result = await answerLlmTool(client, request);
    setOutput(span, result);
    return result;
  });
}

async function answerLlmTool(client: Anthropic, request: LlmToolRequest): Promise<unknown> {
  const prompt = String(request.prompt ?? '').slice(0, MAX_PROMPT_CHARS);
  if (!prompt.trim()) throw new Error('empty prompt');
  const schema = request.output && typeof request.output === 'object' ? closeObjects(request.output) : undefined;

  const base = {
    model: TOOL_MODEL,
    max_tokens: 16000,
    system: TOOL_SYSTEM,
  };

  let response: Anthropic.Beta.BetaMessage;
  try {
    response = await client.beta.messages.create({
      ...base,
      ...(TOOL_EFFORT === 'none' ? { thinking: { type: 'disabled' as const } } : {}),
      output_config: { ...(TOOL_EFFORT === 'none' ? {} : { effort: TOOL_EFFORT }), ...(schema ? { format: { type: 'json_schema', schema } } : {}) },
      messages: [{ role: 'user', content: prompt }],
    });
  } catch (error) {
    // A model-written schema can use a keyword structured outputs does not
    // support. Ask for the JSON in words instead of failing the tool.
    if (!(error instanceof Anthropic.BadRequestError) || !schema) throw error;
    response = await client.beta.messages.create({
      ...base,
      ...(TOOL_EFFORT === 'none' ? { thinking: { type: 'disabled' as const } } : { output_config: { effort: TOOL_EFFORT } }),
      messages: [
        {
          role: 'user',
          content: `${prompt}\n\nReply with only a JSON object matching this JSON Schema, no prose:\n${JSON.stringify(request.output)}`,
        },
      ],
    });
  }

  if (response.stop_reason === 'refusal') throw new Error('The model declined this request.');
  if ((response.stop_reason as string) === 'schema_enforcement_failed') throw new Error('The answer did not fit the expected shape. Try again.');
  if (response.stop_reason === 'max_tokens') throw new Error('The answer was too long.');
  const text = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
  return parseJsonLoose(text);
}

export function runHttpTool(url: string): Promise<unknown> {
  return withSpan('app http tool', 'TOOL', { 'tool.name': 'http', 'input.value': url }, async (span) => {
    const result = DATA_ADDRESS.test(url) ? readData(url).rows : await fetchJson(url);
    setOutput(span, result);
    return result;
  });
}

async function fetchJson(url: string): Promise<unknown> {
  if (!httpHostAllowed(url)) throw new Error('That address is not one this app may call.');
  const { hostname } = new URL(url);
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': 'cre8-runtime/0.1' },
    redirect: 'manual', // never followed: it could lead off the list
    signal: AbortSignal.timeout(10_000),
  }).catch((error: Error) => {
    throw new Error(error.name === 'TimeoutError' ? `${hostname} took too long to answer.` : `${hostname} could not be reached.`);
  });
  if (res.status >= 300 && res.status < 400) throw new Error(`What was asked of ${hostname} has moved, so it cannot be read.`);
  if (!res.ok) throw new Error(`The service answered ${res.status}.`);
  const length = Number(res.headers.get('content-length') ?? 0);
  if (length > MAX_HTTP_BYTES) throw new Error('The answer was too large.');
  const text = await res.text();
  if (text.length > MAX_HTTP_BYTES) throw new Error('The answer was too large.');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('The service did not answer with JSON.');
  }
}

/** Structured outputs wants every object closed; model-written schemas rarely are. */
export function closeObjects(schema: Record<string, unknown>): Record<string, unknown> {
  const walk = (s: unknown): unknown => {
    if (Array.isArray(s)) return s.map(walk);
    if (!s || typeof s !== 'object') return s;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(s)) out[k] = walk(v);
    if (out.type === 'object' || out.properties) {
      out.additionalProperties = false;
      if (out.properties && !Array.isArray(out.required)) out.required = Object.keys(out.properties as object);
    }
    return out;
  };
  return walk(schema) as Record<string, unknown>;
}

export function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error('The model did not answer with JSON.');
  }
}
