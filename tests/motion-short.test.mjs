import test from 'node:test';
import assert from 'node:assert/strict';
import { motionMessages, pageProblems, parseMotionReply, parseWriter, writeMotionShort, writerCostText, writerRequest, writerText } from '../src/motion-short.mjs';

const GOOD = '<!doctype html><html><body><canvas width="1080" height="1920"></canvas><script>window.DUR=30;let s=1;window.seek=(t)=>{};window.sound=(r)=>[new Float32Array(r)];</script></body></html>';

test('the writer is told every rule that makes the page render first time', () => {
  const [system, user] = motionMessages({ idea: 'a whale made of stars', seconds: 30, format: 'vertical' });
  for (const rule of ['window.seek(t)', 'window.DUR', 'window.sound(sampleRate)', 'Float32Array', 'No timers', 'Math.random', 'No network', 'hook in the first 1.5 s',
    'loops', '3 times a second', '```markdown', '```html', 'width="1080" height="1920"', '20% and 80%'])
    assert.ok(system.content.includes(rule), rule);
  assert.match(user.content, /a whale made of stars/);
  assert.match(user.content, /30 seconds/);
  const wide = motionMessages({ idea: 'x', seconds: 20, format: 'wide' })[0].content;
  assert.match(wide, /width="1920" height="1080"/);
  assert.doesNotMatch(wide, /20% and 80%/);
});

test('reads the story and the page from the reply, with or without fences', () => {
  const reply = 'Here you go\n```markdown\n# Starfall\nA whale.\n```\n```html\n' + GOOD + '\n```\n';
  assert.deepEqual(parseMotionReply(reply), { story: '# Starfall\nA whale.', html: GOOD, voice: '', music: '' });
  const bare = parseMotionReply('STORY: a whale\n' + GOOD);
  assert.equal(bare.html, GOOD);
  assert.match(bare.story, /a whale/);
  assert.equal(parseMotionReply('no page here').html, '');
});

test('a page is checked for canvas, seek, DUR, network, timers and Math.random', () => {
  assert.deepEqual(pageProblems(GOOD), []);
  assert.deepEqual(pageProblems(''), ['The reply had no HTML page.']);
  assert.match(pageProblems('<script>window.seek=1;DUR=1</script>').join(), /no <canvas>/);
  assert.match(pageProblems(GOOD.replace('window.seek', 'window.draw')).join(), /window\.seek/);
  assert.match(pageProblems(GOOD.replace('let s=1', 'fetch("x")')).join(), /network/);
  assert.match(pageProblems(GOOD.replace('let s=1', 'const i=new Image();i.src="https://x.com/a.png"')).join(), /network/);
  assert.deepEqual(pageProblems(GOOD.replace('let s=1', 'document.createElementNS("http://www.w3.org/2000/svg","svg")')), []);
  assert.match(pageProblems(GOOD.replace('let s=1', 'setInterval(f,1)')).join(), /timers/);
  assert.match(pageProblems(GOOD.replace('let s=1', 'Math.random()')).join(), /seeded random/);
});

test('any model from any Plugins writer: Claude, OpenRouter (Kimi), Gemini, OpenAI, Sarvam, Ollama; ChatGPT uses its own connection', () => {
  const messages = motionMessages({ idea: 'x', seconds: 30, format: 'vertical' });
  const claude = writerRequest('claude:claude-opus-5-5', messages);
  assert.equal(claude.provider, 'claude');
  assert.ok(JSON.parse(claude.body).max_tokens >= 16000);
  assert.equal(JSON.parse(claude.body).messages[0].role, 'user');
  const kimi = writerRequest('openrouter:moonshotai/kimi-k3.1-pro', messages);
  assert.equal(kimi.provider, 'openrouter');
  assert.match(kimi.url, /^https:\/\/openrouter\.ai\/api\/v1\/chat\/completions$/);
  assert.equal(JSON.parse(kimi.body).model, 'moonshotai/kimi-k3.1-pro');
  const local = writerRequest('ollama:qwen3:14b', messages);
  assert.equal(JSON.parse(local.body).format, undefined); // a page is not JSON
  assert.equal(writerRequest('chatgpt:gpt-5', messages), null);
  for (const any of ['gemini:gemini-3-pro', 'openai:gpt-5.5', 'sarvam:sarvam-105b-conversations', 'openrouter:deepseek/deepseek-v4-pro', 'ollama:any-local:latest'])
    assert.equal(JSON.parse(writerRequest(any, messages).body).model ?? any.split(':')[1], any.slice(any.indexOf(':') + 1), any);
  assert.equal(writerRequest('sarvam:sarvam-105b-conversations', messages).provider, 'sarvam');
  assert.throws(() => parseWriter('claude:YOUR_CLAUDE_MODEL'), /model name/);
  assert.throws(() => parseWriter('nobody:x'), /Choose who writes/);
  assert.equal(writerText('claude:x', { content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }), 'ab');
  assert.equal(writerText('openrouter:x', { choices: [{ message: { content: 'hi' } }] }), 'hi');
  assert.throws(() => writerText('ollama:x', {}), /no answer/);
});

test('the cost is shown before the run', () => {
  assert.match(writerCostText('claude:claude-opus-5-5', 30), /^About \$0\.\d\d a try, up to \$0\.\d\d/);
  assert.match(writerCostText('ollama:qwen3:14b', 30), /Free/);
  assert.match(writerCostText('openrouter:moonshotai/kimi-k3.1-pro', 30), /tokens a try.*price not known/);
  assert.match(writerCostText('', 30), /Choose who writes/);
});

test('a page that is wrong goes back to the writer once, with the reason', async () => {
  const asked = [];
  const replies = ['```html\n<html><script>window.seek=1;window.DUR=30</script></html>\n```', '```markdown\nstory\n```\n```html\n' + GOOD + '\n```'];
  const result = await writeMotionShort({ idea: 'idea', seconds: 30, format: 'vertical',
    ask: async (messages) => { asked.push(messages.map((m) => m.content)); return replies[asked.length - 1]; }, tryPage: async () => ({ output: 'short.mp4' }) });
  assert.equal(result.tries, 2);
  assert.equal(result.html, GOOD);
  assert.deepEqual(result.result, { output: 'short.mp4' });
  assert.match(asked[1].at(-1), /no <canvas>/);
});

test('a page that breaks when rendered goes back once; a second failure stops with the reason', async () => {
  let tries = 0;
  await assert.rejects(writeMotionShort({ idea: 'idea', seconds: 30, format: 'vertical', ask: async () => '```html\n' + GOOD + '\n```',
    tryPage: async () => { tries += 1; throw new Error('The page took longer than 30 s.'); } }), /still doesn't work after one fix: The page took longer/);
  assert.equal(tries, 2);
});

test('a PC problem (not the page) is not sent to the writer', async () => {
  let asks = 0;
  await assert.rejects(writeMotionShort({ idea: 'idea', seconds: 30, format: 'vertical', ask: async () => { asks += 1; return '```html\n' + GOOD + '\n```'; },
    tryPage: async () => { throw new Error('ffmpeg was not found.'); } }), /ffmpeg was not found/);
  assert.equal(asks, 1);
});

test('the idea and a length of 15 to 60 s are required', async () => {
  const run = (over) => writeMotionShort({ idea: 'x', seconds: 30, format: 'vertical', ask: async () => '', tryPage: async () => null, ...over });
  await assert.rejects(run({ idea: ' ' }), /Write the idea/);
  await assert.rejects(run({ seconds: 10 }), /15 to 60/);
  await assert.rejects(run({ seconds: 61 }), /15 to 60/);
});

// ---- the Motion Short step in a workflow (src/workflow.mjs action 'motion') ----
import { actionsFor, executeWorkflow, normalizeWorkflow, validateExecution } from '../src/workflow.mjs';
import { readFileSync } from 'node:fs';

const motionNode = (execution = {}) => ({ id: 'make', type: 'step', position: { x: 0, y: 0 },
  data: { title: 'Make', stepType: 'video', description: '', details: [], files: [],
    execution: { action: 'motion', text: 'a whale of stars', motionWriter: 'claude:claude-opus-5-5', motionSeconds: 30, motionFormat: 'vertical', motionFolder: 'D:/Shorts', ...execution } } });

test('the Motion step is offered for video steps in the desktop app only', () => {
  assert.ok(actionsFor('video', 'demo', { desktop: true }).some((a) => a.value === 'motion'));
  assert.ok(!actionsFor('video', 'demo', { desktop: false }).some((a) => a.value === 'motion'));
});

test('the Motion step needs an idea, a writer, 15-60 s and a folder', () => {
  assert.doesNotThrow(() => validateExecution([motionNode()], []));
  assert.throws(() => validateExecution([motionNode({ text: ' ' })], []), /idea/);
  assert.throws(() => validateExecution([motionNode({ motionWriter: 'claude:YOUR_CLAUDE_MODEL' })], []), /model name/);
  assert.throws(() => validateExecution([motionNode({ motionSeconds: 90 })], []), /15 to 60/);
  assert.throws(() => validateExecution([motionNode({ motionFolder: '' })], []), /folder/);
});

test('the Motion step asks the writer through Plugins (keys and budget), renders, saves the story and page, and outputs the video', async () => {
  const requests = []; const renders = []; const saved = []; const progress = [];
  const result = await executeWorkflow({ nodes: [motionNode()], edges: [],
    request: async (call) => { requests.push(call); return { content: [{ type: 'text', text: '```markdown\nStarfall\n```\n```html\n' + GOOD + '\n```' }] }; },
    renderMotion: async (job, _signal, onProgress) => { renders.push(job); onProgress({ stage: 'frames', frame: 3, frames: 900 }); return { output: 'D:/Shorts/a-whale-of-stars.mp4', sound: true, note: '' }; },
    saveMotion: async (files) => { saved.push(files); },
    onStep: (_id, update) => { if (update.progress) progress.push(update.progress); } });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].provider, 'claude');
  assert.equal(renders[0].html, GOOD);
  assert.equal(renders[0].outDir, 'D:/Shorts');
  assert.equal(renders[0].name, 'a-whale-of-stars');
  assert.equal(renders[0].format, 'vertical');
  assert.deepEqual(saved[0], { outDir: 'D:/Shorts', name: 'a-whale-of-stars', story: 'Starfall', html: GOOD });
  assert.ok(progress.includes('Frame 3 of 900'));
  assert.equal(result.status, 'done', result.message);
  assert.equal(result.outputs.make.video, 'D:/Shorts/a-whale-of-stars.mp4');
  assert.equal(result.outputs.make.tries, 1);
});

test('outside the desktop app the Motion step says where it works', async () => {
  const result = await executeWorkflow({ nodes: [motionNode()], edges: [], request: async () => ({}) });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /desktop app/);
});

test('the Idea to YouTube Short template opens with a filled example and the Motion step', () => {
  const flow = normalizeWorkflow(JSON.parse(readFileSync(new URL('../examples/idea-to-short.flow.json', import.meta.url), 'utf8')));
  const make = flow.nodes.find((n) => n.id === 'make');
  assert.equal(make.data.execution.action, 'motion');
  assert.match(flow.nodes.find((n) => n.id === 'idea').data.execution.text, /whale made of stars/);
});
