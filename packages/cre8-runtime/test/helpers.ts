import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerCatalog } from '../core/cre8.js';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WC = path.resolve(PKG, '..', 'cre8-wc');
export const catalog = registerCatalog(JSON.parse(fs.readFileSync(path.join(WC, 'a2ui/catalog.json'), 'utf8')));
export const example = (name: string) => JSON.parse(fs.readFileSync(path.join(PKG, 'examples', `${name}.json`), 'utf8'));
export const telos = (name: string): string => fs.readFileSync(path.join(PKG, 'examples', `${name}.telos`), 'utf8');
export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

type ScriptedBlock = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown };

/** A fetch for the real Anthropic client: each request takes the next scripted reply, streamed when asked. */
export function scriptedFetch(replies: Array<{ content: ScriptedBlock[]; stop_reason: string }>, delayMs = 0): typeof fetch {
  const usage = { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 80, cache_creation_input_tokens: 20 };
  return async (_url, init) => {
    const reply = replies.shift();
    if (!reply) return Response.json({ type: 'error', error: { type: 'invalid_request_error', message: 'no reply left' } }, { status: 400 });
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const message = { id: 'msg_scripted', type: 'message', role: 'assistant', model: 'scripted-model', stop_sequence: null, usage };
    if (!JSON.parse(String(init?.body)).stream) return Response.json({ ...message, ...reply });
    const events: Array<Record<string, unknown> & { type: string }> = [
      { type: 'message_start', message: { ...message, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } },
    ];
    reply.content.forEach((block, index) => {
      const text = block.type === 'text';
      events.push({ type: 'content_block_start', index, content_block: text ? { type: 'text', text: '' } : { ...block, input: {} } });
      events.push({
        type: 'content_block_delta',
        index,
        delta: text ? { type: 'text_delta', text: block.text } : { type: 'input_json_delta', partial_json: JSON.stringify(block.input) },
      });
      events.push({ type: 'content_block_stop', index });
    });
    events.push({ type: 'message_delta', delta: { stop_reason: reply.stop_reason, stop_sequence: null }, usage: { output_tokens: 50 } });
    events.push({ type: 'message_stop' });
    const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  };
}
