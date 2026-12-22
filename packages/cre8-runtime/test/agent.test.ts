/**
 * The build agent without the network: a scripted stand-in for the Messages API
 * stream drives buildProgram through lookup, a rejected submit, a repair and an
 * accepted submit. Every event it emits must parse as AG-UI.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { EventSchemas } from '@ag-ui/core/schemas';
import { buildProgram } from '../src/generate.ts';
import { clone, example } from './helpers.ts';

type Block = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown };

function fakeStream(blocks: Block[], stop: string) {
  const events: unknown[] = [];
  blocks.forEach((b, index) => {
    if (b.type === 'text') {
      events.push({ type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      events.push({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: b.text } });
    } else {
      events.push({ type: 'content_block_start', index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      events.push({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    events.push({ type: 'content_block_stop', index });
  });
  return {
    async *[Symbol.asyncIterator]() {
      yield* events;
    },
    finalMessage: async () => ({
      content: blocks,
      stop_reason: stop,
      usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 80 },
    }),
  };
}

test('buildProgram: look up, get rejected, repair, get accepted', async () => {
  const good = clone(example('todo-list').program);
  const bad = clone(good);
  // The classic mistake: a button label as a child.
  bad.ui.children[0].slots.default[0].children[1].children[0] = { component: 'cre8-button', children: ['Add'], events: { click: 'add_todo' } };

  const turns = [
    fakeStream([{ type: 'text', text: 'Planning.' }, { type: 'tool_use', id: 'tu1', name: 'get_component', input: { names: ['cre8-nope'] } }], 'tool_use'),
    fakeStream([{ type: 'tool_use', id: 'tu2', name: 'submit_program', input: { program: bad } }], 'tool_use'),
    fakeStream([{ type: 'tool_use', id: 'tu3', name: 'submit_program', input: { program: good } }], 'tool_use'),
    fakeStream([{ type: 'text', text: 'A to-do list with add, tick and clear.' }], 'end_turn'),
  ];
  const requests: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
  const client = {
    beta: {
      messages: {
        stream: (params: { messages: Array<{ role: string; content: unknown }> }) => {
          requests.push(clone(params));
          return turns.shift();
        },
      },
    },
  };

  const events: Array<Record<string, unknown>> = [];
  const result = await buildProgram({ client: client as never, request: 'A to-do list', emit: (e) => events.push(e) });

  assert.equal(result.program.title, 'To-do list');
  assert.equal(result.summary, 'A to-do list with add, tick and clear.');
  assert.equal(result.usage.turns, 4);

  for (const e of events) {
    const parsed = EventSchemas.safeParse(e);
    assert.ok(parsed.success, `not an AG-UI event: ${JSON.stringify(e).slice(0, 200)}`);
  }

  const results = events.filter((e) => e.type === 'TOOL_CALL_RESULT').map((e) => String(e.content));
  assert.match(results[0], /no component/);
  assert.match(results[1], /cre8-button does not accept/);
  assert.equal(results[2], 'accepted');
  assert.equal(events.filter((e) => e.type === 'STATE_SNAPSHOT').length, 1);

  // The repair turn saw the validator's errors as an is_error tool result.
  const repairTurn = requests[2].messages.at(-1)!.content as Array<{ is_error?: boolean; content: string }>;
  assert.equal(repairTurn[0].is_error, true);
});

test('buildProgram: an edit sends the current program with the request', async () => {
  const current = clone(example('tip-calculator').program);
  let firstUser = '';
  const client = {
    beta: {
      messages: {
        stream: (params: { messages: Array<{ role: string; content: unknown }> }) => {
          firstUser ||= String(params.messages[0].content);
          return params.messages.length === 1
            ? fakeStream([{ type: 'tool_use', id: 'a', name: 'submit_program', input: { program: current } }], 'tool_use')
            : fakeStream([{ type: 'text', text: 'Done.' }], 'end_turn');
        },
      },
    },
  };
  await buildProgram({ client: client as never, request: 'Add a 30% option', current, emit: () => {} });
  assert.match(firstUser, /Here is the current program/);
  assert.match(firstUser, /Add a 30% option/);
});

test('buildProgram: a refusal ends the run with a plain message', async () => {
  const client = { beta: { messages: { stream: () => fakeStream([], 'refusal') } } };
  await assert.rejects(buildProgram({ client: client as never, request: 'x', emit: () => {} }), /declined/);
});
