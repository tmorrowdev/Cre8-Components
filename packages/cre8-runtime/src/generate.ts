/**
 * The build agent: a person's request in, a validated program out, streamed as
 * AG-UI events the whole way.
 *
 * It is a manual tool loop on the Messages API (served by LiteLLM) with one tool of its own:
 *   submit_program  Telos source in; compileTelos, then validateProgram, with
 *                   every error sent back by line
 *
 * The program only leaves this function after it passes the same validator the
 * browser uses, so a spec cre8-wc would reject never reaches the page.
 */

import Anthropic from '@anthropic-ai/sdk';
import { EventType, type BaseEvent } from '@ag-ui/core';
import { randomUUID } from 'node:crypto';
import { BUILD_EFFORT, BUILD_MODEL, MAX_TURNS } from './config.js';
import { catalog } from './catalog.js';
import { buildSystemPrompt } from './prompt.js';
import type { Decide } from './direction.js';
import { failSpan, setOutput, withSpan } from './telemetry.js';
import { compileTelos } from '../core/telos.js';
import { validateProgram } from '../core/validate.js';

type Program = Record<string, unknown>;
type Emit = (event: BaseEvent & Record<string, unknown>) => void;

let systemPrompt: string | undefined;
const system = () => (systemPrompt ??= buildSystemPrompt());

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'submit_program',
    description: 'Submit the whole app as Telos source. Returns "accepted", or errors by line to fix before submitting again.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { source: { type: 'string', description: 'The complete Telos source.' } },
      required: ['source'],
    },
  },
];

export interface BuildOptions {
  client: Anthropic;
  request: string;
  current?: Program;
  emit: Emit;
  signal?: AbortSignal;
  /** Picks a new app's form before it is written. */
  decide?: Decide;
  /** Groups one browser tab's builds in the trace viewer. */
  sessionId?: string;
}

export interface BuildResult {
  program: Program;
  summary: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; turns: number };
}

export function buildProgram(options: BuildOptions): Promise<BuildResult> {
  const { request, current, sessionId } = options;
  const attributes = { 'input.value': request, ...(sessionId ? { 'session.id': sessionId } : {}) };
  return withSpan(current ? 'edit program' : 'build program', 'AGENT', attributes, async (span) => {
    const result = await runBuild(options);
    setOutput(span, result.program);
    span.setAttribute('metadata', JSON.stringify({ summary: result.summary, turns: result.usage.turns }));
    return result;
  });
}

async function runBuild({ client, request, current, emit, signal, decide }: BuildOptions): Promise<BuildResult> {
  const direction = current ? undefined : await decide?.(request, signal);
  if (direction) emit({ type: EventType.CUSTOM, name: 'direction', value: direction.picks });
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: userTurn(request, current, direction?.text) }];
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, turns: 0 };
  let accepted: Program | undefined;
  let summary = '';
  let nudged = false;
  let streamRetries = 0;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    usage.turns++;
    const stepName = turn === 0 ? 'plan' : accepted ? 'summarize' : 'repair';
    emit({ type: EventType.STEP_STARTED, stepName });

    const openStream = () => client.beta.messages.stream(
      {
        model: BUILD_MODEL,
        max_tokens: 64000,
        ...(BUILD_EFFORT === 'none'
          ? { thinking: { type: 'disabled' as const } }
          : { thinking: { type: 'adaptive' as const, display: 'summarized' as const }, output_config: { effort: BUILD_EFFORT } }),
        cache_control: { type: 'ephemeral' },
        system: [{ type: 'text', text: system(), cache_control: { type: 'ephemeral' } }],
        tools: TOOLS,
        messages,
      },
      { signal }
    );

    const turnText: string[] = [];
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await withSpan(stepName, 'CHAIN', {}, () => relay(openStream(), emit, turnText));
      streamRetries = 0;
    } catch (error) {
      // A dropped connection or an unparseable streamed tool input is retried;
      // API errors (auth, rate limits, bad requests) go to the caller.
      if (!isRetryableStreamError(error) || signal?.aborted || streamRetries++ >= 2) throw error;
      turn--;
      continue;
    }
    emit({ type: EventType.STEP_FINISHED, stepName });

    usage.inputTokens += message.usage.input_tokens;
    usage.outputTokens += message.usage.output_tokens;
    usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;
    if (turnText.length) summary = turnText.join('').trim();

    if (message.stop_reason === 'refusal') throw new Error('The model declined to build this one.');
    if (message.stop_reason === 'max_tokens') throw new Error('The program grew past the output limit. Try a smaller request.');

    if (accepted) break;

    if (message.stop_reason !== 'tool_use') {
      if (nudged) throw new Error('The model stopped without submitting a program.');
      nudged = true;
      messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.BetaContentBlockParam[] });
      messages.push({ role: 'user', content: 'Build it now: call submit_program with the whole app.' });
      continue;
    }

    messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.BetaContentBlockParam[] });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const block of message.content) {
      if (block.type !== 'tool_use') continue;
      const { content, isError, program } = await tracedBuildTool(block.name, block.input, `${request}\n${current?.source ?? ''}`);
      if (program) accepted = program;
      results.push({ type: 'tool_result', tool_use_id: block.id, content, ...(isError ? { is_error: true } : {}) });
      emit({ type: EventType.TOOL_CALL_RESULT, messageId: randomUUID(), toolCallId: block.id, role: 'tool', content: preview(content) });
    }
    messages.push({ role: 'user', content: results });

    if (accepted) {
      emit({ type: EventType.STATE_SNAPSHOT, snapshot: { program: accepted } });
      // One short closing turn for the summary sentence; any tool call in it is ignored.
    }
  }

  if (!accepted) throw new Error(`No valid program after ${MAX_TURNS} attempts.`);
  return { program: accepted, summary, usage };
}

function userTurn(request: string, current?: Program, direction?: string): string {
  if (!current) return direction ? `${request}\n\nArt direction, unless the request says otherwise:\n${direction}` : request;
  if (typeof current.source === 'string') return `Here is the current app:\n\n${current.source}\n\nChange it like this: ${request}`;
  return `Here is the current app, in an older JSON form. Rewrite it in Telos:\n\n${JSON.stringify(current)}\n\nChange it like this: ${request}`;
}

type BuildToolResult = { content: string; isError?: boolean; program?: Program };

function tracedBuildTool(name: string, input: unknown, known: string): Promise<BuildToolResult> {
  const attributes = { 'tool.name': name, 'input.value': JSON.stringify(input) ?? '', 'input.mime_type': 'application/json' };
  return withSpan(name, 'TOOL', attributes, async (span) => {
    const result = runBuildTool(name, input, known);
    setOutput(span, result.content);
    if (result.isError) failSpan(span, result.content);
    return result;
  });
}

/** Data addresses the model made up. */
export const inventedData = (source: string, known: string): string[] => [...new Set([...source.matchAll(/["'](\/data\/[^"']*)["']/g)].map((m) => m[1]))].filter((url) => !known.includes(url));

/** Picture addresses the model made up: ones neither the request nor the current app holds. */
export function inventedPictures(source: string, known: string): string[] {
  const found = [...source.matchAll(/@+(?:logo)?\s*["'](https:[^"']+|\/[^"']+)["']/g), ...source.matchAll(/["'](https:[^"']+\.(?:png|jpe?g|webp|gif|svg|avif)[^"']*)["']/gi)];
  return [...new Set(found.map((m) => m[1]))].filter((url) => !known.includes(url));
}

function runBuildTool(name: string, input: unknown, known: string): BuildToolResult {
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  switch (name) {
    case 'submit_program': {
      if (typeof args.source !== 'string') return { content: 'Pass source: the whole app as Telos source.', isError: true };
      const invented = inventedPictures(args.source, known);
      if (invented.length) return { content: `Fix these and submit the whole app again:\n- ${invented.map((url) => `"${url}" is not a picture the person gave you: describe the picture in words instead`).join('\n- ')}`, isError: true };
      const noData = inventedData(args.source, known);
      if (noData.length) return { content: `Fix these and submit the whole app again:\n- ${noData.map((url) => `there is no data at "${url}": write a little sample data in the source, and say so`).join('\n- ')}`, isError: true };
      const compiled = compileTelos(args.source);
      const result = compiled.ok ? validateProgram(compiled.program, catalog) : compiled;
      if (result.ok) return { content: 'accepted', program: result.program as Program };
      return { content: `Fix these and submit the whole app again:\n- ${result.errors.join('\n- ')}`, isError: true };
    }
    default:
      return { content: `Unknown tool ${name}`, isError: true };
  }
}

/** Forward one streamed turn as AG-UI events; resolve with the final message. */
async function relay(
  stream: ReturnType<Anthropic['beta']['messages']['stream']>,
  emit: Emit,
  text: string[]
): Promise<Anthropic.Beta.BetaMessage> {
  const open = new Map<number, { kind: 'text' | 'reasoning' | 'tool'; id: string }>();

  for await (const event of stream) {
    if (event.type === 'content_block_start') {
      const block = event.content_block;
      if (block.type === 'text') {
        const id = randomUUID();
        open.set(event.index, { kind: 'text', id });
        emit({ type: EventType.TEXT_MESSAGE_START, messageId: id, role: 'assistant' });
      } else if (block.type === 'thinking') {
        const id = randomUUID();
        open.set(event.index, { kind: 'reasoning', id });
        emit({ type: EventType.REASONING_START, messageId: id });
        emit({ type: EventType.REASONING_MESSAGE_START, messageId: id, role: 'reasoning' });
      } else if (block.type === 'tool_use') {
        open.set(event.index, { kind: 'tool', id: block.id });
        emit({ type: EventType.TOOL_CALL_START, toolCallId: block.id, toolCallName: block.name });
      }
    } else if (event.type === 'content_block_delta') {
      const o = open.get(event.index);
      if (!o) continue;
      const d = event.delta;
      if (d.type === 'text_delta' && d.text) {
        text.push(d.text);
        emit({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: o.id, delta: d.text });
      } else if (d.type === 'thinking_delta' && d.thinking) {
        emit({ type: EventType.REASONING_MESSAGE_CONTENT, messageId: o.id, delta: d.thinking });
      } else if (d.type === 'input_json_delta' && d.partial_json) {
        emit({ type: EventType.TOOL_CALL_ARGS, toolCallId: o.id, delta: d.partial_json });
      }
    } else if (event.type === 'content_block_stop') {
      const o = open.get(event.index);
      if (!o) continue;
      open.delete(event.index);
      if (o.kind === 'text') emit({ type: EventType.TEXT_MESSAGE_END, messageId: o.id });
      else if (o.kind === 'reasoning') {
        emit({ type: EventType.REASONING_MESSAGE_END, messageId: o.id });
        emit({ type: EventType.REASONING_END, messageId: o.id });
      } else emit({ type: EventType.TOOL_CALL_END, toolCallId: o.id });
    }
  }
  return stream.finalMessage();
}

/** A streamed tool input that would not parse, or a connection that dropped mid-stream. */
function isRetryableStreamError(error: unknown): boolean {
  if (error instanceof Anthropic.APIConnectionError) return true;
  if (error instanceof Anthropic.APIError) return false;
  if (error instanceof SyntaxError) return true;
  return error instanceof Anthropic.AnthropicError && /json/i.test(error.message);
}

function preview(content: string): string {
  return content.length > 4000 ? `${content.slice(0, 4000)}…` : content;
}
