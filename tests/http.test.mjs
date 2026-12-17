import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { requestHttp } from '../electron/http.mjs';

test('HTTP transport against a real local API', async (t) => {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/slow') return;
    if (req.url === '/error') { res.writeHead(503); res.end(); return; }
    if (req.url === '/redirect') { res.writeHead(302, { Location: '/echo' }); res.end(); return; }
    if (req.url === '/binary') { res.writeHead(200, { 'Content-Type': 'application/zip' }); res.end('binary'); return; }
    if (req.url === '/sound') { res.writeHead(200, { 'Content-Type': 'audio/mpeg' }); res.end(Buffer.from([0xff, 0xfb, 0x90, 0x00])); return; }
    if (req.url === '/big-sound') { res.writeHead(200, { 'Content-Type': 'audio/wav' }); res.end(Buffer.alloc(20_000_001)); return; }
    if (req.url === '/large') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('x'.repeat(20_000_001)); return; }
    if (req.url === '/bad-json') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('broken'); return; }
    let body = '';
    for await (const chunk of req) body += chunk;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ method: req.method, auth: req.headers.authorization, body: body ? JSON.parse(body) : null }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const config = { url: `${url}/echo`, method: 'POST', body: '{"prompt":"Hello"}', token: 'test-token', timeout: 5 };

  await t.test('sends JSON and bearer authentication', async () => {
    assert.deepEqual(await requestHttp(config), { method: 'POST', auth: 'Bearer test-token', body: { prompt: 'Hello' } });
  });
  await t.test('handles GET without a body', async () => {
    assert.deepEqual(await requestHttp({ url, method: 'GET', timeout: 5 }), { method: 'GET', body: null });
  });
  for (const [route, error] of [['error', /HTTP 503/], ['binary', /binary file/], ['large', /exceeds 20 MB/], ['big-sound', /exceeds 20 MB/], ['bad-json', /invalid JSON/], ['redirect', /fetch failed/]]) {
    await t.test(`rejects ${route}`, () => assert.rejects(requestHttp({ ...config, url: `${url}/${route}` }), error));
  }
  await t.test('a voice, picture or video answer comes back as a data address', async () => {
    assert.equal(await requestHttp({ ...config, url: `${url}/sound` }), 'data:audio/mpeg;base64,//uQAA==');
  });
  await t.test('times out a stalled API', () => assert.rejects(requestHttp({ ...config, url: `${url}/slow`, timeout: 1 }), /timed out/));
  await t.test('aborts an in-flight request', async () => {
    const controller = new AbortController();
    const pending = requestHttp({ ...config, url: `${url}/slow` }, controller.signal);
    setTimeout(() => controller.abort(), 20);
    await assert.rejects(pending, { name: 'AbortError' });
  });
});
