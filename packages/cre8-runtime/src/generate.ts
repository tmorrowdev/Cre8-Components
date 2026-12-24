/**
 * The build agent: a person's request in, a validated program out, streamed as
 * AG-UI events the whole way.
 *
 * Claude writes the app as plain streamed text:
 *   one line on what it is building,
 *   <a2ui> … </a2ui>   the interface in A2UI Express,
 *   <tools> … </tools> state changes, llm and http tools, derived values (JSON),
 *   one closing line.
 *
 * Google's @a2ui/agent SDK compiles the Express block statement by statement
 * into A2UI v1.0 messages against the cre8-wc catalog. Each batch goes to the
 * page as soon as it compiles (AG-UI ACTIVITY_SNAPSHOT / ACTIVITY_DELTA,
 * activityType "a2ui-surface"), so the app draws while Claude is still
 * writing. At the end the surface and the tools block are put together and
 * checked by the same validator the browser uses; any error goes back to
 * Claude for a full rewrite, and only an accepted program is sent as the
 * STATE_SNAPSHOT.
 */

import Anthropic from '@anthropic-ai/sdk';
import { EventType, type BaseEvent } from '@ag-ui/core';
import { randomUUID } from 'node:crypto';
import { BUILD_EFFORT, BUILD_MODEL, MAX_TURNS } from './config.js';
import { buildSystemPrompt } from './prompt.js';
import { ExpressReader, assemble, decompileSurface } from './express.js';

type Program = Record<string, unknown>;
type Emit = (event: BaseEvent & Record<string, unknown>) => void;

export const SURFACE_ACTIVITY = 'a2ui-surface';

let systemPrompt: string | undefined;
const system = () => (systemPrompt ??= buildSystemPrompt());

export interface BuildOptions {
  client: Anthropic;
  request: string;
  /** The app on the page now: the accepted program and its A2UI messages. */
  current?: { program?: Program; a2ui?: unknown[] };
  emit: Emit;
  signal?: AbortSignal;
}

export interface BuildResult {
  program: Program;
  a2ui: unknown[];
  summary: string;
  usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; turns: number };
}

export async function buildProgram({ client, request, current, emit, signal }: BuildOptions): Promise<BuildResult> {
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: userTurn(request, current) }];
  const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, turns: 0 };
  let streamRetries = 0;

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    usage.turns++;
    const stepName = turn === 0 ? 'write' : 'repair';
    emit({ type: EventType.STEP_STARTED, stepName });

    const surfaceMessageId = randomUUID();
    let opened = false;
    let textId: string | undefined;
    const narrate = (delta: string) => {
      if (!delta) return;
      if (!textId) {
        textId = randomUUID();
        emit({ type: EventType.TEXT_MESSAGE_START, messageId: textId, role: 'assistant' });
      }
      emit({ type: EventType.TEXT_MESSAGE_CONTENT, messageId: textId, delta });
    };
    const reader = new ExpressReader({
      messages: (batch) => {
        if (!opened) {
          opened = true;
          emit({
            type: EventType.ACTIVITY_SNAPSHOT,
            messageId: surfaceMessageId,
            activityType: SURFACE_ACTIVITY,
            content: { surfaceId: 'app', operations: batch },
            replace: true,
          });
        } else {
          emit({
            type: EventType.ACTIVITY_DELTA,
            messageId: surfaceMessageId,
            activityType: SURFACE_ACTIVITY,
            patch: batch.map((value) => ({ op: 'add', path: '/operations/-', value })),
          });
        }
      },
      narration: narrate,
    });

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
        messages,
      },
      { signal }
    );

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await relay(stream, emit, reader);
      streamRetries = 0;
    } catch (error) {
      if (textId) emit({ type: EventType.TEXT_MESSAGE_END, messageId: textId });
      // A dropped connection is retried; API errors (auth, rate limits, bad
      // requests) go to the caller.
      if (!(error instanceof Anthropic.APIConnectionError) || signal?.aborted || streamRetries++ >= 2) throw error;
      turn--;
      continue;
    }
    if (textId) emit({ type: EventType.TEXT_MESSAGE_END, messageId: textId });
    emit({ type: EventType.STEP_FINISHED, stepName });

    usage.inputTokens += message.usage.input_tokens;
    usage.outputTokens += message.usage.output_tokens;
    usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;

    if (message.stop_reason === 'refusal') throw new Error('Claude declined to build this one.');
    if (message.stop_reason === 'max_tokens') throw new Error('The app grew past the output limit. Try a smaller request.');

    const result = assemble(reader);
    if (result.ok) {
      emit({ type: EventType.STATE_SNAPSHOT, snapshot: { program: result.program, a2ui: result.a2ui } });
      return { program: result.program, a2ui: result.a2ui, summary: reader.summary(), usage };
    }

    const errors = result.errors.slice(0, 25);
    emit({ type: EventType.CUSTOM, name: 'cre8.rejected', value: { attempt: turn + 1, errors } });
    messages.push({ role: 'assistant', content: message.content as Anthropic.Beta.BetaContentBlockParam[] });
    messages.push({
      role: 'user',
      content: `The app didn't pass the checks:\n- ${errors.join('\n- ')}\n\nWrite the whole app again, fixed: one line, the <a2ui> block, the <tools> block and one closing line.`,
    });
  }

  throw new Error(`No valid app after ${MAX_TURNS} attempts.`);
}

function userTurn(request: string, current?: BuildOptions['current']): string {
  if (!current?.program) return request;
  const { ui, state, ...behaviour } = current.program;
  let express: string | undefined;
  if (Array.isArray(current.a2ui) && current.a2ui.length) {
    try {
      express = decompileSurface(current.a2ui);
    } catch {
      express = undefined;
    }
  }
  const surface = express
    ? `<a2ui>\n${express}\n</a2ui>`
    : `(This app was opened from a saved program, so here are its ui and state in cre8-wc's own format. Write them as Express.)\n${JSON.stringify({ ui, state })}`;
  return `Here is the app the person has now.\n\n${surface}\n<tools>${JSON.stringify(behaviour)}</tools>\n\nChange it like this: ${request}\n\nKeep everything they didn't ask to change, and write the whole app again.`;
}

/** Forward one streamed turn as AG-UI events; resolve with the final message. */
async function relay(
  stream: ReturnType<Anthropic['beta']['messages']['stream']>,
  emit: Emit,
  reader: ExpressReader
): Promise<Anthropic.Beta.BetaMessage> {
  const open = new Map<number, string>();

  for await (const event of stream) {
    if (event.type === 'content_block_start') {
      if (event.content_block.type === 'thinking') {
        const id = randomUUID();
        open.set(event.index, id);
        emit({ type: EventType.REASONING_START, messageId: id });
        emit({ type: EventType.REASONING_MESSAGE_START, messageId: id, role: 'reasoning' });
      }
    } else if (event.type === 'content_block_delta') {
      const d = event.delta;
      if (d.type === 'text_delta' && d.text) reader.feed(d.text);
      else if (d.type === 'thinking_delta' && d.thinking) {
        const id = open.get(event.index);
        if (id) emit({ type: EventType.REASONING_MESSAGE_CONTENT, messageId: id, delta: d.thinking });
      }
    } else if (event.type === 'content_block_stop') {
      const id = open.get(event.index);
      if (!id) continue;
      open.delete(event.index);
      emit({ type: EventType.REASONING_MESSAGE_END, messageId: id });
      emit({ type: EventType.REASONING_END, messageId: id });
    }
  }
  reader.close();
  return stream.finalMessage();
}
