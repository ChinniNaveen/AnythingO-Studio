import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { createOllamaService, findOllamaExecutable, isOllamaUrl } from '../electron/ollama-service.mjs';

test('isOllamaUrl accepts only loopback HTTP(S) URLs on port 11434', () => {
  for (const good of [
    'http://127.0.0.1:11434/api/tags',
    'http://127.0.0.1:11434',
    'https://localhost:11434/api/chat',
    'http://LOCALHOST:11434/api/generate',
    'http://[::1]:11434/api/tags',
  ]) {
    assert.equal(isOllamaUrl(good), true, good);
  }
  for (const bad of [
    'http://127.0.0.1:8188/prompt',
    'http://localhost/api/tags',
    'http://127.0.0.2:11434/api/tags',
    'https://api.openai.com:11434/v1/chat',
    'ws://127.0.0.1:11434/api/tags',
    'file:///C:/ollama.exe',
    'not a url',
    '',
    null,
    undefined,
  ]) {
    assert.equal(isOllamaUrl(bad), false, String(bad));
  }
});

test('findOllamaExecutable checks OS standard locations and walks env.PATH', () => {
  const winLocal = 'C:\\Users\\test\\AppData\\Local\\Programs\\Ollama\\ollama.exe';
  const winProg = 'C:\\Program Files\\Ollama\\ollama.exe';
  assert.equal(
    findOllamaExecutable({
      platform: 'win32',
      env: { LOCALAPPDATA: 'C:\\Users\\test\\AppData\\Local', ProgramFiles: 'C:\\Program Files' },
      existsSync: (p) => p === winLocal,
    }),
    winLocal,
  );
  assert.equal(
    findOllamaExecutable({
      platform: 'win32',
      env: { localappdata: 'C:\\Users\\test\\AppData\\Local', ProgramFiles: 'C:\\Program Files' },
      existsSync: (p) => p === winProg,
    }),
    winProg,
  );
  assert.equal(
    findOllamaExecutable({
      platform: 'win32',
      env: { PATH: '"D:\\Tools\\Ollama";E:\\Other' },
      existsSync: (p) => p === 'D:\\Tools\\Ollama\\ollama.exe',
    }),
    'D:\\Tools\\Ollama\\ollama.exe',
  );

  assert.equal(
    findOllamaExecutable({
      platform: 'darwin',
      env: {},
      existsSync: (p) => p === '/Applications/Ollama.app/Contents/Resources/ollama',
    }),
    '/Applications/Ollama.app/Contents/Resources/ollama',
  );
  assert.equal(
    findOllamaExecutable({
      platform: 'darwin',
      env: { PATH: '/custom/bin:/usr/bin' },
      existsSync: (p) => p === '/custom/bin/ollama',
    }),
    '/custom/bin/ollama',
  );

  assert.equal(
    findOllamaExecutable({
      platform: 'linux',
      env: {},
      existsSync: (p) => p === '/usr/bin/ollama',
    }),
    '/usr/bin/ollama',
  );
  assert.equal(
    findOllamaExecutable({
      platform: 'linux',
      env: { PATH: '/opt/ollama/bin' },
      existsSync: (p) => p === '/opt/ollama/bin/ollama',
    }),
    '/opt/ollama/bin/ollama',
  );
  assert.equal(
    findOllamaExecutable({ platform: 'linux', env: { PATH: '/none' }, existsSync: () => false }),
    '',
  );
});

const makeChild = () => {
  const child = new EventEmitter();
  child.pid = 4242;
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.unrefCalled = false;
  child.unref = () => { child.unrefCalled = true; };
  child.kill = () => { child.killed = true; return true; };
  return child;
};

test('createOllamaService does not spawn when Ollama is already running and stop() leaves external Ollama untouched', async () => {
  let spawned = 0;
  const service = createOllamaService({
    fetcher: async () => ({ ok: true, body: { cancel: async () => {} } }),
    spawn: () => { spawned += 1; return makeChild(); },
    existsSync: () => true,
  });
  assert.equal(await service.isRunning(), true);
  assert.deepEqual(await service.ensureRunning(), { ok: true, started: false });
  assert.equal(spawned, 0);
  assert.equal(service.stop(), false);
});

test('createOllamaService spawns headless serve inheriting env, deduplicates concurrent calls, and stops only Studio-spawned child', async () => {
  let polls = 0;
  const spawnCalls = [];
  const child = makeChild();
  const exe = 'C:\\Program Files\\Ollama\\ollama.exe';
  const service = createOllamaService({
    platform: 'win32',
    env: { ProgramFiles: 'C:\\Program Files', OLLAMA_MODELS: 'D:\\AI-Models\\Ollama' },
    existsSync: (p) => p === exe,
    fetcher: async () => {
      polls += 1;
      if (polls >= 3) return { ok: true };
      throw new Error('ECONNREFUSED');
    },
    spawn: (cmd, args, opts) => {
      spawnCalls.push({ cmd, args, opts });
      return child;
    },
    pollIntervalMs: 5,
  });

  const [r1, r2] = await Promise.all([
    service.ensureRunning({ timeoutMs: 1000 }),
    service.ensureRunning({ timeoutMs: 1000 }),
  ]);
  assert.deepEqual(r1, { ok: true, started: true });
  assert.deepEqual(r2, { ok: true, started: true });
  assert.equal(spawnCalls.length, 1);
  assert.equal(spawnCalls[0].cmd, exe);
  assert.deepEqual(spawnCalls[0].args, ['serve']);
  assert.equal(spawnCalls[0].opts.windowsHide, true);
  assert.equal(spawnCalls[0].opts.stdio, 'ignore');
  assert.equal(spawnCalls[0].opts.env.OLLAMA_MODELS, 'D:\\AI-Models\\Ollama');
  assert.equal(child.unrefCalled, true);

  assert.equal(service.stop(), true);
  assert.equal(child.killed, true);
  assert.equal(service.stop(), false, 'stop() is idempotent');
});

test('createOllamaService clears spawnedChild on exit/error and respects cooldown + force', async () => {
  let clock = 1000;
  let spawnCount = 0;
  const children = [];
  const service = createOllamaService({
    platform: 'linux',
    env: {},
    existsSync: () => false,
    fetcher: async () => ({ ok: false }),
    now: () => clock,
    failCooldownMs: 5000,
  });
  assert.deepEqual(await service.ensureRunning(), { ok: false, reason: 'not-installed' });
  assert.deepEqual(await service.ensureRunning(), { ok: false, reason: 'cooldown' });
  assert.deepEqual(await service.ensureRunning({ force: true }), { ok: false, reason: 'not-installed' });

  const timeoutSvc = createOllamaService({
    platform: 'linux',
    env: {},
    existsSync: (p) => p === '/usr/bin/ollama',
    fetcher: async () => { throw new Error('down'); },
    spawn: () => {
      spawnCount += 1;
      const c = makeChild();
      children.push(c);
      return c;
    },
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
    pollIntervalMs: 50,
    failCooldownMs: 5000,
  });
  assert.deepEqual(await timeoutSvc.ensureRunning({ timeoutMs: 100 }), { ok: false, reason: 'timeout' });
  assert.equal(spawnCount, 1);
  assert.deepEqual(await timeoutSvc.ensureRunning({ timeoutMs: 100 }), { ok: false, reason: 'cooldown' });
  clock += 6000;
  assert.deepEqual(await timeoutSvc.ensureRunning({ timeoutMs: 100 }), { ok: false, reason: 'timeout' });
  assert.equal(spawnCount, 2);
  children[1].emit('exit', 1);
  assert.equal(timeoutSvc.stop(), false, 'exited child is cleared and not killed again');
});
