/** Who may call the server: this page, not other websites. */
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { after } from 'node:test';

Object.assign(process.env, { PORT: '0', HOST: '127.0.0.1', LITELLM_BASE_URL: 'http://127.0.0.1:9', CRE8_RUNTIME_TOKEN: '', CRE8_RUNTIME_HOSTS: 'apps.example' });
const { server } = await import('../src/server.ts');
if (!server.listening) await new Promise((r) => server.once('listening', r));
const port = (server.address() as AddressInfo).port;
after(() => void server.close());

/** The body is refused as data ("No rows"), so an allowed call answers 400 and writes nothing. */
const send = (method: string, path: string, headers: Record<string, string>) =>
  new Promise<number>((resolve, reject) => {
    const req = http.request({ port, host: '127.0.0.1', method, path, headers: { connection: 'close', ...headers } }, (res) => (res.resume(), resolve(res.statusCode!)));
    req.on('error', reject);
    req.end();
  });
const here = `127.0.0.1:${port}`;

test('this page and tools without an Origin may call it', async () => {
  assert.equal(await send('GET', '/api/info', { host: here }), 200);
  assert.equal(await send('GET', '/api/info', { host: `localhost:${port}` }), 200);
  assert.equal(await send('POST', '/api/data', { host: here, origin: `http://${here}` }), 400);
  assert.equal(await send('POST', '/api/data', { host: here }), 400);
});

test('another website may not post to it', async () => {
  for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1:1', 'http://localhost.evil.example'])
    assert.equal(await send('POST', '/api/data', { host: here, origin, 'content-type': 'text/plain' }), 403, origin);
});

test('a name that was pointed at this machine is refused', async () => {
  assert.equal(await send('GET', '/api/info', { host: 'evil.example' }), 403);
  assert.equal(await send('POST', '/api/data', { host: 'evil.example', origin: 'http://evil.example' }), 403);
});

test('a host named in CRE8_RUNTIME_HOSTS is served', async () => {
  assert.equal(await send('GET', '/api/info', { host: 'apps.example' }), 200);
  assert.equal(await send('POST', '/api/data', { host: 'apps.example', origin: 'https://apps.example' }), 400);
});
