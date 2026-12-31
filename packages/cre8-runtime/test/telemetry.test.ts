/**
 * The spans a build and an app tool leave behind, through the real Anthropic
 * client (scripted fetch), since the client emits the model spans itself.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { SpanStatusCode } from '@opentelemetry/api';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace';
import { buildProgram } from '../src/generate.ts';
import { runHttpTool, runLlmTool } from '../src/services.ts';
import { CLIENT_TRACING, startTelemetry } from '../src/telemetry.ts';
import { scriptedFetch, telos } from './helpers.ts';

const exporter = new InMemorySpanExporter();
startTelemetry(new SimpleSpanProcessor({ exporter }));
test.beforeEach(() => exporter.reset());

const clientFor = (replies: Parameters<typeof scriptedFetch>[0]) =>
  new Anthropic({ apiKey: 'test', maxRetries: 0, fetch: scriptedFetch(replies), openTelemetry: CLIENT_TRACING });

test('a build is one trace: agent, turns with a model call each, tools', async () => {
    const client = clientFor([
    { content: [{ type: 'tool_use', id: 'a', name: 'submit_program', input: { source: '## nope' } }], stop_reason: 'tool_use' },
    { content: [{ type: 'tool_use', id: 'b', name: 'submit_program', input: { source: telos('todo-list') } }], stop_reason: 'tool_use' },
    { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' },
  ]);
  await buildProgram({ client, request: 'A to-do list', emit: () => {}, sessionId: 's1' });

  const spans = exporter.getFinishedSpans();
  const agent = spans.find((s) => s.name === 'build program')!;
  assert.equal(agent.attributes['session.id'], 's1');
  assert.ok(spans.every((s) => s.spanContext().traceId === agent.spanContext().traceId));

  const childrenOf = (id: string) => spans.filter((s) => s.parentSpanContext?.spanId === id);
  const children = childrenOf(agent.spanContext().spanId);
  assert.deepEqual(children.map((s) => s.name), ['plan', 'submit_program', 'repair', 'submit_program', 'summarize']);

  const modelCalls = children.filter((s) => s.name !== 'submit_program').flatMap((s) => childrenOf(s.spanContext().spanId));
  assert.equal(modelCalls.length, 3);
  assert.match(JSON.stringify(modelCalls[0].attributes), /A to-do list/);
  assert.equal(modelCalls[0].attributes['gen_ai.usage.output_tokens'], 50);

  const [rejected, accepted] = children.filter((s) => s.name === 'submit_program');
  assert.equal(rejected.status.code, SpanStatusCode.ERROR);
  assert.match(String(rejected.attributes['output.value']), /Fix these/);
  assert.notEqual(accepted.status.code, SpanStatusCode.ERROR);
});

test('a failed build marks its spans and still throws', async () => {
  await assert.rejects(buildProgram({ client: clientFor([]), request: 'x', emit: () => {} }), /no reply left/);
  const spans = exporter.getFinishedSpans();
  assert.deepEqual(spans.slice(1).map((s) => s.name), ['plan', 'build program']);
  assert.ok(spans.every((s) => s.status.code === SpanStatusCode.ERROR));
});

test('app tools are traced', async () => {
  const client = clientFor([{ content: [{ type: 'text', text: '{"n":4}' }], stop_reason: 'end_turn' }]);
  assert.deepEqual(await runLlmTool(client, { prompt: '2+2' }), { n: 4 });
  await assert.rejects(runHttpTool('https://not-allowed.invalid/'));
  const [call, llm, http] = exporter.getFinishedSpans();
  assert.equal(call.parentSpanContext?.spanId, llm.spanContext().spanId);
  assert.equal(llm.attributes['output.value'], '{"n":4}');
  assert.equal(http.status.code, SpanStatusCode.ERROR);
});
