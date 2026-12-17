import test from 'node:test';
import assert from 'node:assert/strict';
import { needsComfy, comfyTool, ensureComfy, restartComfy } from '../src/comfy-start.mjs';

const comfyNode = { data: { execution: { command: 'python', args: ['tools/comfy_image.py'] } } };
test('needsComfy spots ComfyUI steps', () => {
  assert.equal(needsComfy([comfyNode]), true);
  assert.equal(needsComfy([{ data: { details: [{ key: 'url', value: 'http://127.0.0.1:8188' }] } }]), true);
  assert.equal(needsComfy([{ data: { execution: { command: 'ffmpeg' } } }]), false);
});
test('comfyTool needs a start command', () => {
  assert.equal(comfyTool([{ name: 'ComfyUI', url: '', command: '' }]), null);
  assert.equal(comfyTool([{ id: 'c', name: 'ComfyUI', command: 'python.exe' }]).id, 'c');
});
test('ensureComfy starts it and waits until it answers', async () => {
  let started = 0; let calls = 0;
  const desktop = { studioStart: async () => { started += 1; },
    studioStatus: async () => ({ tools: [{ id: 'c', name: 'ComfyUI', command: 'p', running: calls++ >= 2 }] }) };
  const msgs = [];
  assert.equal(await ensureComfy(desktop, [comfyNode], { wait: async () => {}, onWait: (m) => msgs.push(m) }), '');
  assert.equal(started, 1);
  assert.match(msgs[0], /picture maker/);
});
test('ensureComfy reports a start problem', async () => {
  let calls = 0;
  const desktop = { studioStart: async () => {}, studioStatus: async () => ({ tools: [{ id: 'c', name: 'ComfyUI', command: 'p', running: false, problem: calls++ ? 'broke' : '' }] }) };
  assert.equal(await ensureComfy(desktop, [comfyNode], { wait: async () => {} }), 'broke');
});

test('restartComfy starts a ComfyUI that has stopped', async () => {
  let started = 0; let calls = 0;
  const desktop = { studioStart: async () => { started += 1; }, studioStatus: async () => ({ tools: [{ id: 'c', name: 'ComfyUI', command: 'p', running: calls++ >= 3 }] }) };
  const out = await restartComfy(desktop, { wait: async () => {} });
  assert.deepEqual(out, { how: 'started', problem: '' });
  assert.equal(started, 1);
});
test('restartComfy stops and starts the ComfyUI that Studio started', async () => {
  let running = true; const log = [];
  const desktop = { studioStop: async () => { log.push('stop'); running = false; }, studioStart: async () => { log.push('start'); running = true; },
    studioStatus: async () => ({ tools: [{ id: 'c', name: 'ComfyUI', command: 'p', running, started: running }] }) };
  const out = await restartComfy(desktop, { wait: async () => {} });
  assert.equal(out.how, 'restarted');
  assert.deepEqual(log, ['stop', 'start']);
});
test('restartComfy only frees memory when ComfyUI was started by hand', async () => {
  let freed = 0;
  const desktop = { studioStop: async () => { throw new Error('not ours'); }, studioStatus: async () => ({ tools: [{ id: 'c', name: 'ComfyUI', command: 'p', running: true, started: false }] }) };
  const out = await restartComfy(desktop, { wait: async () => {}, free: async () => { freed += 1; } });
  assert.equal(out.how, 'freed');
  assert.equal(freed, 1);
});
test('restartComfy says when ComfyUI is not set up', async () => {
  const out = await restartComfy({ studioStatus: async () => ({ tools: [] }) });
  assert.match(out.problem, /not set up/);
});
