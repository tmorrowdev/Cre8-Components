/**
 * The build agent without the network: a scripted stand-in for the Messages
 * API stream drives buildProgram through a rejected Express response, a
 * repair and an accepted one. Every event it emits must parse as AG-UI, and the
 * interface must reach the page while the text is still streaming.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { EventSchemas } from '@ag-ui/core/schemas';
import { buildProgram } from '../src/generate.ts';
import { EXAMPLE_RESPONSE } from '../src/prompt.ts';
import { clone, example } from './helpers.ts';

/** A turn of thinking plus text, the text split into small deltas like the real stream. */
function fakeStream(text: string, stop = 'end_turn', thinking = 'Working out the state and tools.') {
  const events: unknown[] = [];
  let index = 0;
  if (thinking) {
    events.push({ type: 'content_block_start', index, content_block: { type: 'thinking', thinking: '' } });
    events.push({ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking } });
    events.push({ type: 'content_block_stop', index });
    index++;
  }
  if (text) {
    events.push({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
    for (let i = 0; i < text.length; i += 24) events.push({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: text.slice(i, i + 24) } });
    events.push({ type: 'content_block_stop', index });
  }
  return {
    async *[Symbol.asyncIterator]() {
      yield* events;
    },
    finalMessage: async () => ({
      content: text ? [{ type: 'text', text }] : [],
      stop_reason: stop,
      usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 80 },
    }),
  };
}

function fakeClient(turns: ReturnType<typeof fakeStream>[]) {
  const requests: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
  return {
    requests,
    client: {
      beta: {
        messages: {
          stream: (params: { messages: Array<{ role: string; content: unknown }> }) => {
            requests.push(clone(params));
            return turns.shift();
          },
        },
      },
    },
  };
}

test('buildProgram: streams Express, gets rejected, repairs, gets accepted', async () => {
  // A classic mistake: an Event that names no tool.
  const bad = EXAMPLE_RESPONSE.replace('Event("clear_done")', 'Event("clear_all")');
  const { client, requests } = fakeClient([fakeStream(bad), fakeStream(EXAMPLE_RESPONSE)]);

  const events: Array<Record<string, unknown>> = [];
  const result = await buildProgram({ client: client as never, request: 'A to-do list', emit: (e) => events.push(e) });

  assert.equal(result.program.title, 'To-do list');
  assert.match(result.summary, /running count/);
  assert.equal(result.usage.turns, 2);

  for (const e of events) {
    const parsed = EventSchemas.safeParse(e);
    assert.ok(parsed.success, `not an AG-UI event: ${JSON.stringify(e).slice(0, 200)}`);
  }

  // The surface streamed in pieces: one snapshot, then deltas, per attempt.
  const snapshots = events.filter((e) => e.type === 'ACTIVITY_SNAPSHOT');
  const deltas = events.filter((e) => e.type === 'ACTIVITY_DELTA');
  assert.equal(snapshots.length, 2);
  assert.ok(deltas.length >= 8, `expected the surface in many pieces, got ${deltas.length} deltas`);
  assert.equal((snapshots[0].content as { operations: Array<Record<string, unknown>> }).operations[0].createSurface !== undefined, true);

  // The first attempt was rejected, and the repair turn saw why.
  const rejected = events.find((e) => e.type === 'CUSTOM' && e.name === 'cre8.rejected');
  const errors = (rejected?.value as { errors: string[] }).errors.join('\n');
  assert.match(errors, /"clear_all" is not a tool name/);
  assert.match(String(requests[1].messages.at(-1)!.content), /didn't pass the checks/);

  // Narration never shows the blocks.
  const narration = events.filter((e) => e.type === 'TEXT_MESSAGE_CONTENT').map((e) => e.delta).join('');
  assert.doesNotMatch(narration, /<a2ui>|<tools>|surface\(/);
  assert.match(narration, /Building a to-do list/);

  // Exactly one checked program, carrying its A2UI messages for the next edit.
  const snapshot = events.filter((e) => e.type === 'STATE_SNAPSHOT');
  assert.equal(snapshot.length, 1);
  assert.ok(Array.isArray((snapshot[0].snapshot as { a2ui: unknown[] }).a2ui));
  assert.ok(events.some((e) => e.type === 'REASONING_MESSAGE_CONTENT'));
});

test('buildProgram: an edit sends the current app back as Express', async () => {
  const first = fakeClient([fakeStream(EXAMPLE_RESPONSE)]);
  const built = await buildProgram({ client: first.client as never, request: 'A to-do list', emit: () => {} });

  const edit = fakeClient([fakeStream(EXAMPLE_RESPONSE)]);
  await buildProgram({
    client: edit.client as never,
    request: 'Add due dates',
    current: { program: built.program, a2ui: built.a2ui },
    emit: () => {},
  });
  const userTurn = String(edit.requests[0].messages[0].content);
  assert.match(userTurn, /Here is the app the person has now/);
  assert.match(userTurn, /<a2ui>\nsurface\("app"\)/);
  assert.match(userTurn, /Cre8CheckboxFieldItem\(/);
  assert.match(userTurn, /"add_todo"/);
  assert.match(userTurn, /Add due dates/);
});

test('buildProgram: an edit of a saved JSON program sends its ui instead', async () => {
  const { client, requests } = fakeClient([fakeStream(EXAMPLE_RESPONSE)]);
  await buildProgram({ client: client as never, request: 'Add a 30% option', current: { program: clone(example('tip-calculator').program) }, emit: () => {} });
  const userTurn = String(requests[0].messages[0].content);
  assert.match(userTurn, /opened from a saved program/);
  assert.match(userTurn, /cre8-layout-container/);
});

test('buildProgram: a refusal ends the run with a plain message', async () => {
  const { client } = fakeClient([fakeStream('', 'refusal', '')]);
  await assert.rejects(buildProgram({ client: client as never, request: 'x', emit: () => {} }), /declined/);
});

test('buildProgram: gives up after four failed attempts', async () => {
  const broken = 'No blocks here.';
  const { client } = fakeClient([fakeStream(broken), fakeStream(broken), fakeStream(broken), fakeStream(broken)]);
  await assert.rejects(buildProgram({ client: client as never, request: 'x', emit: () => {} }), /No valid app after 4 attempts/);
});
