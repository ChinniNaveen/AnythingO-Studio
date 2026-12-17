import test from 'node:test';
import assert from 'node:assert/strict';
import { agentModelRequest, agentModelText, parseAgentModel, parseAgentReply, toolName } from '../src/agent.mjs';
import { executeWorkflow, runOrder, validateExecution } from '../src/workflow.mjs';

const step = (id, stepType, title, x, execution, description = '') => ({ id, type: 'step', position: { x, y: 0 },
  data: { stepType, title, description, status: 'todo', details: [], files: [], ...(execution ? { execution } : {}) } });

// Start -> Agent; the agent's Tools dot -> "Make caption" (a text step); "When done" -> Output.
function agentFlow(agentTools = 'ask') {
  const nodes = [
    step('start', 'start', 'Start', 0, { variables: [{ name: 'topic', value: 'a tanker at night' }] }),
    step('agent', 'agent', 'Agent', 200, { prompt: 'Write a caption about {{vars.topic}}', agentModel: 'ollama:qwen2.5:3b', agentTools, agentMaxSteps: 5 }),
    step('caption', 'script', 'Make caption', 400, { action: 'text', text: 'CAPTION: {{input}}' }, 'Turns a short idea into a caption.'),
    step('out', 'output', 'Output', 600, { action: 'text', text: 'Final: {{input}}' }),
  ];
  const edges = [
    { id: 'e1', source: 'start', target: 'agent' },
    { id: 'e2', source: 'agent', sourceHandle: 'tools', target: 'caption' },
    { id: 'e3', source: 'agent', sourceHandle: 'default', target: 'out' },
  ];
  return { nodes, edges };
}

// A fake model that replies with the scripted JSON turns and records what it was sent.
function scriptedModel(replies) {
  const calls = [];
  const request = async (config) => {
    calls.push(config);
    const reply = replies[Math.min(calls.length - 1, replies.length - 1)];
    return { message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } };
  };
  return { request, calls };
}

test('model names are read and checked', () => {
  assert.deepEqual(parseAgentModel('ollama:qwen2.5:3b'), { provider: 'ollama', model: 'qwen2.5:3b' });
  assert.throws(() => parseAgentModel('qwen2.5'), /Choose the agent/);
  assert.throws(() => parseAgentModel('claude:YOUR_CLAUDE_MODEL'), /Write the claude model name/);
  assert.equal(agentModelRequest('chatgpt:gpt-5', []), null);
  assert.equal(agentModelText('claude:x', { content: [{ type: 'text', text: 'hi' }] }), 'hi');
});

test('replies are read from JSON, code fences or plain text', () => {
  assert.deepEqual(parseAgentReply('```json\n{"thought":"t","tool":"ask_user","input":{"question":"q?"}}\n```'),
    { thought: 't', tool: 'ask_user', input: { question: 'q?' } });
  assert.deepEqual(parseAgentReply('{"thought":"done","final":"All good"}'), { thought: 'done', final: 'All good' });
  assert.deepEqual(parseAgentReply('Just an answer'), { thought: '', final: 'Just an answer' });
  assert.equal(toolName('Make a picture!', new Set(['make_a_picture'])), 'make_a_picture_2');
});

test('tool steps run only when the agent calls them, and the run continues from "When done"', async () => {
  const { nodes, edges } = agentFlow();
  assert.deepEqual(runOrder(nodes, edges).map((n) => n.id), ['start', 'agent', 'caption', 'out']);
  const model = scriptedModel([
    { thought: 'Use the caption step', tool: 'make_caption', input: 'tanker' },
    { thought: 'Ask for the mood', tool: 'ask_user', input: { question: 'Which mood?' } },
    { thought: 'Done', final: 'A tense tanker caption' },
  ]);
  const asked = [];
  const statuses = {};
  const logs = [];
  const result = await executeWorkflow({ nodes, edges, request: model.request,
    screen: async (node, form) => { asked.push(form.prompt); return { answer: 'tense' }; },
    review: async () => true, onStep: (id, patch) => { if (patch.status) statuses[id] = patch.status; }, onLog: (entry) => logs.push(entry.message) });
  assert.equal(result.status, 'done');
  assert.equal(result.outputs.out, 'Final: A tense tanker caption');
  assert.equal(result.outputs.agent, 'A tense tanker caption');
  assert.deepEqual(asked, ['Which mood?']);
  assert.equal(statuses.caption, 'done');
  // The model saw the goal with the variable filled in, then each tool result.
  const sent = JSON.parse(model.calls[0].body);
  assert.equal(sent.model, 'qwen2.5:3b');
  assert.match(sent.messages[1].content, /Write a caption about a tanker at night/);
  assert.match(JSON.parse(model.calls[1].body).messages.at(-1).content, /Result of make_caption:\nCAPTION: tanker/);
  assert.match(JSON.parse(model.calls[2].body).messages.at(-1).content, /Result of ask_user:\ntense/);
  assert.ok(logs.some((line) => line.startsWith('🔧 make_caption')));
});

test('unknown tools and tools that are switched off are reported back to the model', async () => {
  const { nodes, edges } = agentFlow('');
  const model = scriptedModel([{ tool: 'ask_user', input: 'hi?' }, { final: 'ok' }]);
  const result = await executeWorkflow({ nodes, edges, request: model.request, screen: async () => { throw new Error('should not ask'); }, review: async () => true });
  assert.equal(result.status, 'done');
  assert.match(JSON.parse(model.calls[1].body).messages.at(-1).content, /no tool called "ask_user".*make_caption/);
});

test('an agent that never finishes stops at its step limit', async () => {
  const { nodes, edges } = agentFlow();
  const model = scriptedModel([{ thought: 'again', tool: 'make_caption', input: 'x' }]);
  const result = await executeWorkflow({ nodes, edges, request: model.request, screen: async () => ({}), review: async () => true });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /did not finish within 5 steps/);
  assert.equal(model.calls.length, 5);
});

test('programs need approval, and a refusal is told to the model', async () => {
  const { nodes, edges } = agentFlow('programs');
  const model = scriptedModel([{ tool: 'run_program', input: { command: 'python', args: ['x.py'] } }, { final: 'stopped' }]);
  let ran = false;
  const reviews = [];
  const result = await executeWorkflow({ nodes, edges, request: model.request, screen: async () => ({}),
    review: async (node, text) => { reviews.push(text); return false; }, runCommand: async () => { ran = true; return { stdout: '' }; } });
  assert.equal(result.status, 'done');
  assert.equal(ran, false);
  assert.match(reviews[0], /python x\.py/);
  assert.match(JSON.parse(model.calls[1].body).messages.at(-1).content, /did not allow/);
});

test('agent settings are validated', () => {
  const { nodes, edges } = agentFlow();
  nodes[1].data.execution.agentModel = 'gpt';
  assert.throws(() => validateExecution(nodes, edges), /Agent: Choose the agent/);
  nodes[1].data.execution.agentModel = 'ollama:qwen2.5:3b';
  nodes[1].data.execution.agentMaxSteps = 99;
  assert.throws(() => validateExecution(nodes, edges), /1 to 30/);
});

test('a question with no text falls back to what the agent was thinking', async () => {
  const { nodes, edges } = agentFlow();
  const model = scriptedModel([{ thought: 'I need to know the mood.', tool: 'ask_user', input: '' }, { final: 'ok' }]);
  const asked = [];
  await executeWorkflow({ nodes, edges, request: model.request, screen: async (node, form) => { asked.push(form.prompt); return { answer: 'calm' }; }, review: async () => true });
  assert.deepEqual(asked, ['I need to know the mood.']);
});

test('replies that name the tool as a key, or have neither tool nor answer, are handled', async () => {
  assert.deepEqual(parseAgentReply('{"thought":"t","ask_user":{"question":"q"}}', ['ask_user']), { thought: 't', tool: 'ask_user', input: { question: 'q' } });
  assert.deepEqual(parseAgentReply('{"thought":"hmm"}'), { thought: 'hmm', invalid: true });
  const { nodes, edges } = agentFlow();
  const model = scriptedModel([{ thought: 'thinking only' }, { final: 'done properly' }]);
  const result = await executeWorkflow({ nodes, edges, request: model.request, screen: async () => ({}), review: async () => true });
  assert.equal(result.outputs.agent, 'done properly');
  assert.match(JSON.parse(model.calls[1].body).messages.at(-1).content, /neither "tool" nor "final"/);
});

test('a final answer wrapped in an object with one text is unwrapped', () => {
  assert.deepEqual(parseAgentReply('{"final":{"logline":"Meera sees the last light."}}'), { thought: '', final: 'Meera sees the last light.' });
  assert.deepEqual(parseAgentReply('{"final":{"a":"1","b":"2"}}').final, { a: '1', b: '2' });
});

test('the bundled agent template runs: ask, tool step, approval, output', async () => {
  const { readFile } = await import('node:fs/promises');
  const { normalizeWorkflow } = await import('../src/workflow.mjs');
  const wf = normalizeWorkflow(JSON.parse(await readFile(new URL('../examples/ai-agent-logline.flow.json', import.meta.url), 'utf8')));
  const model = scriptedModel([{ tool: 'ask_user', input: { question: 'Mood?' } }, { tool: 'character_notes', input: 'Tom' },
    { final: 'Tom reads the bottle.' }]);
  const result = await executeWorkflow({ ...wf, request: model.request, screen: async () => ({ answer: 'tense' }), review: async () => true });
  assert.equal(result.status, 'done', result.message);
  assert.equal(result.outputs.out, 'Tom reads the bottle.');
  assert.match(result.outputs.notes, /Tom, 64/);
});
