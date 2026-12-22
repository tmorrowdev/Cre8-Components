/**
 * The build agent: a person's request in, a validated program out, streamed as
 * AG-UI events the whole way.
 *
 * It is a manual tool loop on the Messages API with three tools of its own:
 *   get_component   live catalog lookup (content model, props, enums, events)
 *   get_example     a worked cre8 A2UI spec from cre8-wc
 *   submit_program  the gate: validateProgram, with every error sent back
 *
 * The program only leaves this function after it passes the same validator the
 * browser uses, so a spec cre8-wc would reject never reaches the page.
 */

import Anthropic from '@anthropic-ai/sdk';
import { EventType, type BaseEvent } from '@ag-ui/core';
import { randomUUID } from 'node:crypto';
import { BUILD_EFFORT, BUILD_MODEL, MAX_TURNS } from './config.js';
import { catalog, describeComponent, readExample } from './catalog.js';
import { buildSystemPrompt } from './prompt.js';
import { validateProgram } from '../core/validate.js';

type Program = Record<string, unknown>;
type Emit = (event: BaseEvent & Record<string, unknown>) => void;

let systemPrompt: string | undefined;
const system = () => (systemPrompt ??= buildSystemPrompt());

const TOOLS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'get_component',
    description:
      'Look up cre8 components: content model (children or which slots), what each slot accepts, every prop with its type and allowed values, events, and props known to render nothing. Ask for several at once.',
    input_schema: {
      type: 'object',
      properties: { names: { type: 'array', items: { type: 'string' }, description: 'Tag names, e.g. ["cre8-card", "cre8-field"]' } },
      required: ['names'],
    },
  },
  {
    name: 'get_example',
    description: 'Read a worked cre8 A2UI spec that ships with cre8-wc (names are listed in the system prompt).',
    input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'submit_program',
    description:
      'Submit the whole program. It is validated (shape, tools, expressions, handlers, and the ui against the cre8 catalog). Returns "accepted" or a list of errors to fix before submitting again.',
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      properties: { program: { type: 'object', description: 'The complete program: title, state, derived, tools, init, ui.' } },
      required: ['program'],
    },
  },
];

export interface BuildOptions {
  client: Anthropic;
  request: string;
  current?: Program;
  emit: Emit;
  signal?: AbortSignal;
}

export interface BuildResult {
  program: Program;
  summary: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; turns: number };
}

export async function buildProgram({ client, request, current, emit, signal }: BuildOptions): Promise<BuildResult> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: userTurn(request, current) }];
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, turns: 0 };
  let accepted: Program | undefined;
  let summary = '';
  let nudged = false;
  let streamRetries = 0;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    usage.turns++;
    emit({ type: EventType.STEP_STARTED, stepName: turn === 0 ? 'plan' : accepted ? 'summarize' : 'repair' });

    const stream = client.beta.messages.stream(
      {
        model: BUILD_MODEL,
        max_tokens: 64000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive', display: 'summarized' },
        output_config: { effort: BUILD_EFFORT },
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
      message = await relay(stream, emit, turnText);
      streamRetries = 0;
    } catch (error) {
      // A dropped connection or an unparseable streamed tool input is retried;
      // API errors (auth, rate limits, bad requests) go to the caller.
      if (!isRetryableStreamError(error) || signal?.aborted || streamRetries++ >= 2) throw error;
      turn--;
      continue;
    }
    emit({ type: EventType.STEP_FINISHED, stepName: turn === 0 ? 'plan' : accepted ? 'summarize' : 'repair' });

    usage.inputTokens += message.usage.input_tokens;
    usage.outputTokens += message.usage.output_tokens;
    usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;
    if (turnText.length) summary = turnText.join('').trim();

    if (message.stop_reason === 'refusal') throw new Error('Claude declined to build this one.');
    if (message.stop_reason === 'max_tokens') throw new Error('The program grew past the output limit. Try a smaller request.');

    if (accepted) break;

    if (message.stop_reason !== 'tool_use') {
      if (nudged) throw new Error('Claude stopped without submitting a program.');
      nudged = true;
      messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.BetaContentBlockParam[] });
      messages.push({ role: 'user', content: 'Build it now: call submit_program with the whole program.' });
      continue;
    }

    messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.BetaContentBlockParam[] });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const block of message.content) {
      if (block.type !== 'tool_use') continue;
      const { content, isError, program } = runBuildTool(block.name, block.input);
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

function userTurn(request: string, current?: Program): string {
  if (!current) return request;
  return `Here is the current program:\n\n\`\`\`json\n${JSON.stringify(current)}\n\`\`\`\n\nChange it like this: ${request}`;
}

function runBuildTool(name: string, input: unknown): { content: string; isError?: boolean; program?: Program } {
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  switch (name) {
    case 'get_component': {
      const names = Array.isArray(args.names) ? args.names.filter((n): n is string => typeof n === 'string').slice(0, 12) : [];
      if (!names.length) return { content: 'Pass names: an array of cre8 tag names.', isError: true };
      return { content: JSON.stringify(names.map(describeComponent)) };
    }
    case 'get_example':
      return { content: JSON.stringify(readExample(String(args.name ?? ''))) };
    case 'submit_program': {
      if (!args.program || typeof args.program !== 'object') {
        return { content: 'Pass program: the whole program object.', isError: true };
      }
      const result = validateProgram(args.program, catalog);
      if (result.ok) return { content: 'accepted', program: result.program as Program };
      return { content: `Fix these and submit the whole program again:\n- ${result.errors.join('\n- ')}`, isError: true };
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
