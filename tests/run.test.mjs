import test from 'node:test';
import assert from 'node:assert/strict';
import { runCommand } from '../electron/run.mjs';
import { executeWorkflow, programSteps } from '../src/workflow.mjs';

const node = process.execPath;

test('runs a real program, passes arguments and reports progress', async () => {
  const lines = [];
  const result = await runCommand({ command: node, args: ['-e', 'console.log("step 1"); console.log(process.argv[1])', 'hello world'], timeout: 20 }, undefined, (l) => lines.push(l));
  assert.equal(result.stdout, 'step 1\nhello world');
  // Progress shows the newest line of each piece of output. Both lines can come in one piece (it happens on Windows),
  // so only the second one is shown then.
  assert.ok(lines.includes('hello world') || lines.includes('step 1'));
  assert.ok(lines.every((line) => ['step 1', 'hello world'].includes(line)), lines.join(', '));
});

test('stopping a tracked film job removes only its queued prompt and uses targeted interruption', async () => {
  const { createServer } = await import('node:http');
  const requests = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (part) => { body += part; });
    req.on('end', () => { requests.push({ path: req.url, body: JSON.parse(body) }); res.writeHead(200); res.end(); });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const controller = new AbortController();
    const job = { url: `http://127.0.0.1:${server.address().port}`, id: 'own-job-123', targeted: true };
    const script = `console.log('ANYTHINGOFLOW_COMFY_JOB ' + JSON.stringify(${JSON.stringify(job)})); console.log('ready'); setInterval(()=>{}, 1000)`;
    const running = runCommand({ command: node, args: ['-e', script], timeout: 20 }, controller.signal,
      (line) => { if (line === 'ready') controller.abort(); });
    await assert.rejects(running, /Run stopped/);
    assert.deepEqual(requests, [{ path: '/queue', body: { delete: ['own-job-123'] } },
      { path: '/interrupt', body: { prompt_id: 'own-job-123' } }]);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('reports failures, timeouts, stop and missing programs', async () => {
  await assert.rejects(runCommand({ command: node, args: ['-e', 'console.error("boom"); process.exit(3)'], timeout: 20 }), /boom[\s\S]*error code 3/);
  await assert.rejects(runCommand({ command: node, args: ['-e', 'setTimeout(()=>{}, 60000)'], timeout: 1 }), /stopped after 1 seconds/);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  await assert.rejects(runCommand({ command: node, args: ['-e', 'setTimeout(()=>{}, 60000)'], timeout: 60 }, controller.signal), /Run stopped/);
  await assert.rejects(runCommand({ command: 'no-such-program-xyz', args: [], timeout: 5 }), /Program not found/);
});

test('flow passes templated arguments to the program', async () => {
  const step = { id: 'render', type: 'step', position: { x: 0, y: 0 }, data: { title: 'Render', stepType: 'video', description: '', details: [], files: [],
    execution: { action: 'run', command: 'python', args: '-I\nrun_film.py\n{{vars.project}}\\prompts.txt\n', cwd: '{{vars.project}}', timeout: 3600 } } };
  const start = { id: 's', type: 'step', position: { x: -100, y: 0 }, data: { title: 'Start', stepType: 'start', description: '', details: [], files: [],
    execution: { variables: [{ name: 'project', value: 'D:\\Film' }] } } };
  let seen;
  const result = await executeWorkflow({ nodes: [start, step], edges: [{ id: 'e', source: 's', target: 'render' }],
    runCommand: async (config, _signal, _id, onLine) => { seen = config; onLine('50%'); return { exitCode: 0, stdout: 'done', stderr: '' }; } });
  assert.equal(result.status, 'done', result.message);
  assert.deepEqual(seen, { command: 'python', args: ['-I', 'run_film.py', 'D:\\Film\\prompts.txt'], cwd: 'D:\\Film', timeout: 3600 });
  assert.equal(result.outputs.render, 'done');
  assert.equal(programSteps([start, step]).length, 1);
  const browser = await executeWorkflow({ nodes: [step], edges: [] });
  assert.match(browser.message, /desktop app/);
});

test('ChatGPT account step sends the rendered prompt to the account connection', async () => {
  const step = { id: 'chat', type: 'step', position: { x: 0, y: 0 }, data: { title: 'Write', stepType: 'script', description: '', details: [], files: [],
    execution: { action: 'chatgpt', chatgptModel: 'sample-model', text: 'Write about {{vars.topic}}' } } };
  const start = { id: 'start', type: 'step', position: { x: 0, y: 0 }, data: { title: 'Start', stepType: 'start', description: '', details: [], files: [],
    execution: { variables: [{ name: 'topic', value: 'a rainy street' }] } } };
  let sent;
  const result = await executeWorkflow({ nodes: [start, step], edges: [{ id: 'edge', source: 'start', target: 'chat' }],
    requestChatgpt: async (config) => { sent = config; return 'A story'; } });
  assert.equal(result.status, 'done');
  assert.deepEqual(sent, { model: 'sample-model', input: 'Write about a rainy street' });
  assert.equal(result.outputs.chat, 'A story');
});
