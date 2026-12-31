/**
 * The build agent without the network: a scripted stand-in for the Messages API
 * stream drives buildProgram through an unknown tool, a rejected submit, a repair
 * and an accepted submit. Every event it emits must parse as AG-UI.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { EventSchemas } from '@ag-ui/core/schemas';
import { readAnswers } from '../src/direction.ts';
import { buildProgram } from '../src/generate.ts';
import { clone, example, telos } from './helpers.ts';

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

test('buildProgram: wrong tool, get rejected, repair, get accepted', async () => {
  const good = telos('todo-list');
  const bad = good.replace('? draft', '? drafft');

  const turns = [
    fakeStream([{ type: 'text', text: 'Planning.' }, { type: 'tool_use', id: 'tu1', name: 'get_component', input: {} }], 'tool_use'),
    fakeStream([{ type: 'tool_use', id: 'tu2', name: 'submit_program', input: { source: bad } }], 'tool_use'),
    fakeStream([{ type: 'tool_use', id: 'tu3', name: 'submit_program', input: { source: good } }], 'tool_use'),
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
  assert.match(results[0], /Unknown tool/);
  assert.match(results[1], /line 10:5: "drafft" is not defined/);
  assert.equal(result.program.source, good);
  assert.equal(results[2], 'accepted');
  assert.equal(events.filter((e) => e.type === 'STATE_SNAPSHOT').length, 1);

  // The repair turn saw the validator's errors as an is_error tool result.
  const repairTurn = requests[2].messages.at(-1)!.content as Array<{ is_error?: boolean; content: string }>;
  assert.equal(repairTurn[0].is_error, true);
});

test('buildProgram: an edit sends the current source, or an older JSON app to rewrite', async () => {
  const source = telos('tip-calculator');
  const firstTurn = async (current: Record<string, unknown>) => {
    let seen = '';
    const stream = (params: { messages: Array<{ content: unknown }> }) => {
      seen ||= String(params.messages[0].content);
      return params.messages.length === 1
        ? fakeStream([{ type: 'tool_use', id: 'a', name: 'submit_program', input: { source } }], 'tool_use')
        : fakeStream([{ type: 'text', text: 'Done.' }], 'end_turn');
    };
    await buildProgram({ client: { beta: { messages: { stream } } } as never, request: 'Add a 30% option', current, emit: () => {} });
    return seen;
  };
  const fromTelos = await firstTurn({ title: 'Tip', source });
  assert.ok(fromTelos.includes(source) && fromTelos.includes('Add a 30% option'));
  assert.match(await firstTurn(clone(example('tip-calculator').program)), /older JSON form/);
});

test('buildProgram: a refusal ends the run with a plain message', async () => {
  const client = { beta: { messages: { stream: () => fakeStream([], 'refusal') } } };
  await assert.rejects(buildProgram({ client: client as never, request: 'x', emit: () => {} }), /declined/);
});

test('direction: sure picks steer a new app, unsure or unknown ones are dropped, edits skip it', async () => {
  const direction = readAnswers([
    { name: 'layout', choice: 'board', confidence: 0.9 },
    { name: 'lead', choice: 'figure', confidence: 0.3 },
    { name: 'density', choice: 'toString', confidence: 1 },
  ]);
  assert.deepEqual(direction?.picks, { layout: 'board' });
  assert.equal(readAnswers([{ name: 'density', choice: 'regular', confidence: 1 }]), undefined);

  const source = telos('todo-list');
  const build = async (options: object) => {
    let seen = '';
    const events: Array<Record<string, unknown>> = [];
    const stream = (params: { messages: Array<{ content: unknown }> }) => {
      seen ||= String(params.messages[0].content);
      return params.messages.length === 1
        ? fakeStream([{ type: 'tool_use', id: 'a', name: 'submit_program', input: { source } }], 'tool_use')
        : fakeStream([{ type: 'text', text: 'Done.' }], 'end_turn');
    };
    await buildProgram({ client: { beta: { messages: { stream } } } as never, request: 'A board', emit: (e) => events.push(e), ...options });
    return { seen, custom: events.filter((e) => e.type === 'CUSTOM') };
  };
  const steered = await build({ decide: async () => direction });
  assert.match(steered.seen, /^A board\n\nArt direction[^]*layout: groups side by side/);
  assert.deepEqual(steered.custom.map((e) => e.value), [{ layout: 'board' }]);
  assert.equal((await build({ decide: async () => undefined })).seen, 'A board');
  const edited = await build({ current: { source }, decide: () => assert.fail('an edit keeps its form') });
  assert.equal(edited.custom.length, 0);
});
