/** Asking for an app over AG-UI, and changing your mind. */
import assert from 'node:assert/strict';
import test from 'node:test';

const { runAgent } = await import('../public/run.js' as string);

/** A server whose stream the test writes by hand. */
function server() {
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const seen = { cancelled: false };
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (out = c), cancel: () => void (seen.cancelled = true) });
  const send = (text: string) => out.enqueue(new TextEncoder().encode(text));
  return { seen, send, end: () => out.close(), fetch: async () => new Response(body) };
}
const settle = () => new Promise((r) => setTimeout(r, 5));

test('events arrive whole, however the stream is cut', async () => {
  const s = server();
  const events: any[] = [];
  const done = runAgent({ body: {}, headers: {}, signal: new AbortController().signal, onEvent: (e: any) => events.push(e), fetch: s.fetch });
  s.send('data: {"type":"A"}\n\ndata: {"ty');
  s.send('pe":"B"}\n\n');
  s.end();
  await done;
  assert.deepEqual(events.map((e) => e.type), ['A', 'B']);
});

test('nothing arrives after a run is cancelled, and the stream is let go', async () => {
  const s = server();
  const run = new AbortController();
  const events: any[] = [];
  const done = runAgent({ body: {}, headers: {}, signal: run.signal, onEvent: (e: any) => events.push(e), fetch: s.fetch });
  s.send('data: {"type":"A"}\n\n');
  await settle();
  run.abort();
  try {
    s.send('data: {"type":"STATE_SNAPSHOT"}\n\n');
  } catch {} // already let go
  await done;
  assert.deepEqual(events.map((e) => e.type), ['A']);
  assert.equal(s.seen.cancelled, true);
});

test('cancelling from inside an event stops the ones that came with it', async () => {
  const s = server();
  const run = new AbortController();
  const events: any[] = [];
  const done = runAgent({ body: {}, headers: {}, signal: run.signal, onEvent: (e: any) => (events.push(e), run.abort()), fetch: s.fetch });
  s.send('data: {"type":"A"}\n\ndata: {"type":"B"}\n\n');
  await done;
  assert.equal(events.length, 1);
});

test('a refusal is reported in the server\'s words', async () => {
  const fetch = async () => Response.json({ error: 'Too many requests. Wait a minute.' }, { status: 429 });
  await assert.rejects(runAgent({ body: {}, headers: {}, signal: new AbortController().signal, onEvent() {}, fetch }), /Too many requests/);
});
