// One AG-UI run: post the request, hand over each event, and stop at once when
// the person changes their mind. Closing the stream also stops the model.

/**
 * Resolves when the run ends or is cancelled; rejects with the server's own words.
 * @param {{ body: unknown, headers: Record<string, string>, signal: AbortSignal, onEvent: (event: any) => void, fetch?: typeof globalThis.fetch }} run
 */
export async function runAgent({ body, headers, signal, onEvent, fetch = globalThis.fetch }) {
  let reader;
  const letGo = () => void reader?.cancel().catch(() => {});
  signal.addEventListener('abort', letGo, { once: true });
  try {
    const res = await fetch('/agui', { method: 'POST', headers, body: JSON.stringify(body), signal });
    if (!res.ok || !res.body) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error ?? `The server answered ${res.status}`);
    }
    reader = res.body.getReader();
    if (signal.aborted) return letGo();
    await readEvents(reader, (event) => signal.aborted || onEvent(event));
  } catch (error) {
    if (!signal.aborted) throw error;
  } finally {
    signal.removeEventListener('abort', letGo);
  }
}

/** Parse an SSE body into AG-UI events. */
async function readEvents(reader, onEvent) {
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 2);
      const data = frame
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart())
        .join('\n');
      if (data) onEvent(JSON.parse(data));
    }
  }
}
