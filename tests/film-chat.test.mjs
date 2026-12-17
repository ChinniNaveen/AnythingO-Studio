import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  chatSystem, chatMcpConfig, claudeChatArgs, toolWords, readClaudeLine, pickChatModel, chatModels, modelLabel, pickApiModel, trimHistory, runOllamaTurn, runApiTurn,
} from '../electron/film-chat.mjs';
import { TOOLS, ASKS_FIRST } from '../integrations/agent-plugin/server/tools.mjs';

const { createAgentBridge } = createRequire(import.meta.url)('../electron/agent-bridge.cjs');
const TOOL = [{ name: 'list_shots', description: 'The shots', inputSchema: { type: 'object', properties: {} } }];

test('the chat is told about the film, the page and the Allow button', () => {
  const words = chatSystem({ page: 'Films', film: 'D:\\Films\\The Last Light' });
  assert.match(words, /The Last Light/);
  assert.match(words, /Films page/);
  assert.match(words, /Allow/);
  assert.match(chatSystem(), /No film is open yet/);
  assert.match(chatSystem(), /fiction film-making/); // blood and fight scenes are normal work, so models don't refuse them
});

test('Claude Code gets only Studio\'s tools and Read, and carries on its own conversation', () => {
  const config = chatMcpConfig({ node: 'C:\\Studio.exe', server: 'C:\\plugin\\mcp-server.mjs', dataDir: 'C:\\data' });
  assert.deepEqual(Object.keys(config.mcpServers), ['anythingo-studio']);
  assert.deepEqual(config.mcpServers['anythingo-studio'].args, ['C:\\plugin\\mcp-server.mjs', '--client', 'chat']);
  assert.equal(config.mcpServers['anythingo-studio'].env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(chatMcpConfig({ node: 'node', server: 's', dataDir: 'd', electron: false }).mcpServers['anythingo-studio'].env.ELECTRON_RUN_AS_NODE, undefined);
  const args = claudeChatArgs({ text: 'hi', mcpFile: 'm.json', system: 'sys' });
  assert.ok(args.includes('--strict-mcp-config'));
  assert.deepEqual(args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--allowedTools') + 3), ['mcp__anythingo-studio__*', 'Read']);
  assert.equal(args.includes('--resume'), false);
  const again = claudeChatArgs({ text: 'and?', sessionId: 'abc', mcpFile: 'm.json', system: 'sys' });
  assert.equal(again[again.indexOf('--resume') + 1], 'abc');
});

test('tool names become plain words', () => {
  assert.equal(toolWords('mcp__anythingo-studio__list_shots'), 'Looking at the shots');
  assert.equal(toolWords('Read'), 'Looking at a picture');
  assert.equal(toolWords('something_new'), 'something new');
  for (const tool of TOOLS) assert.doesNotMatch(toolWords(tool.name), /_/, tool.name);
});

test('the tools that use the graphics card ask first, and they all exist', () => {
  const names = new Set(TOOLS.map((t) => t.name));
  assert.deepEqual([...ASKS_FIRST].sort(), ['make_music', 'make_pictures', 'make_voice', 'narrate', 'remake_shots', 'start_overnight', 'start_scene']);
  for (const name of ASKS_FIRST) assert.ok(names.has(name), name);
});

test('Claude Code\'s stream becomes what the panel shows', () => {
  assert.deepEqual(readClaudeLine(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1' })), [{ kind: 'session', sessionId: 's1' }]);
  assert.deepEqual(readClaudeLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Shot 1.1 has three people.' }, { type: 'tool_use', name: 'mcp__anythingo-studio__check_plan' }, { type: 'text', text: '  ' }] } })),
    [{ kind: 'text', text: 'Shot 1.1 has three people.' }, { kind: 'tool', text: 'Checking the plan' }]);
  assert.deepEqual(readClaudeLine(JSON.stringify({ type: 'result', session_id: 's1', is_error: true, result: 'Out of usage' })), [{ kind: 'done', sessionId: 's1', error: 'Out of usage' }]);
  assert.deepEqual(readClaudeLine('not json'), []);
  assert.deepEqual(readClaudeLine(JSON.stringify({ type: 'user' })), []);
});

test('the local model picks chosen, else biggest Qwen with tools, else any tool-capable non-VL model fitting 12 GB', () => {
  const pick = pickChatModel([
    { name: 'llama3:8b', size: 5e9, capabilities: ['tools'] },
    { name: 'qwen3:4b', size: 2.5e9, capabilities: ['completion', 'tools', 'thinking'] },
    { name: 'qwen3:8b', size: 5.2e9, capabilities: ['completion', 'tools', 'thinking'] },
    { name: 'qwen2.5vl:7b', size: 6e9, capabilities: ['completion', 'vision'] },
    { name: 'qwen3-vl:8b', size: 6e9, capabilities: ['completion', 'vision', 'tools'] },
    { name: 'qwen3:32b', size: 20e9, capabilities: ['tools'] },
  ]);
  assert.deepEqual(pick, { name: 'qwen3:8b', think: false });
  assert.equal(pickChatModel([{ name: 'qwen2.5:7b', size: 4.7e9, capabilities: ['tools'] }]).think, undefined);
  assert.equal(pickChatModel([{ name: 'qwen3.5:9b', size: 6e9, capabilities: ['completion', 'vision', 'tools', 'thinking'] }, { name: 'cmp-b:latest', size: 5e9, capabilities: ['tools'] }], 'ollama:cmp-b:latest').name, 'cmp-b:latest');
  assert.equal(pickChatModel([{ name: 'qwen3.5:9b', size: 6e9, capabilities: ['completion', 'vision', 'tools', 'thinking'] }, { name: 'cmp-b:latest', size: 5e9, capabilities: [] }], 'cmp-b:latest').name, 'qwen3.5:9b');
  assert.deepEqual(pickChatModel([{ name: 'llama3:8b', size: 5e9, capabilities: ['tools'] }, { name: 'mistral:7b', size: 4e9, capabilities: ['tools'] }]), { name: 'llama3:8b', think: undefined });
  assert.equal(pickChatModel([{ name: 'qwen3-vl:8b', size: 6e9, capabilities: ['tools', 'vision'] }, { name: 'llama3:70b', size: 40e9, capabilities: ['tools'] }, { name: 'gemma:2b', size: 1.5e9, capabilities: ['completion'] }]), null);
});

test('GPT is the newest main mini model and Gemini the newest Flash', () => {
  assert.equal(pickApiModel('openai', ['gpt-4o-mini', 'gpt-5-mini', 'gpt-5-mini-2025-08-07', 'gpt-5-nano', 'gpt-5', 'gpt-realtime-mini', 'gpt-4o-mini-tts', 'o3-mini', 'dall-e-3']), 'gpt-5-mini');
  assert.equal(pickApiModel('openai', ['gpt-4.1', 'gpt-5']), 'gpt-5');
  assert.equal(pickApiModel('openai', []), '');
  assert.equal(pickApiModel('gemini', ['models/gemini-2.5-flash', 'models/gemini-3-flash', 'models/gemini-3-flash-preview', 'models/gemini-3-flash-lite', 'models/gemini-3-pro', 'models/gemini-2.5-flash-image', 'models/embedding-001']), 'gemini-3-flash');
  assert.equal(pickApiModel('gemini', ['models/gemini-2.5-pro']), 'gemini-2.5-pro');
});

test('a cut conversation always starts at something the person said', () => {
  const openai = [
    { role: 'user', content: 'one' }, { role: 'assistant', content: null, tool_calls: [{ id: 'a' }] }, { role: 'tool', tool_call_id: 'a', content: '{}' }, { role: 'assistant', content: 'done' },
    { role: 'user', content: 'two' }, { role: 'assistant', content: 'ok' },
  ];
  assert.deepEqual(trimHistory(openai, 4).map((m) => m.content), ['two', 'ok']);
  assert.equal(trimHistory(openai, 40).length, 6);
  const gemini = [{ role: 'user', parts: [{ text: 'hi' }] }, { role: 'model', parts: [{ functionCall: { name: 'x' } }] }, { role: 'user', parts: [{ functionResponse: { name: 'x' } }] }, { role: 'model', parts: [{ text: 'ok' }] }];
  assert.deepEqual(trimHistory(gemini, 3), [], 'a tool answer alone is dropped');
  assert.deepEqual(trimHistory('nonsense'), []);
});

test('Ollama: it calls tools until it answers in words', async () => {
  const events = []; const ran = []; const bodies = [];
  const answers = [
    { message: { content: '', tool_calls: [{ function: { name: 'list_shots', arguments: '{"scene":"1"}' } }, { function: { name: 'rm_rf', arguments: {} } }] } },
    { message: { content: 'There are four shots in scene 1.' } },
  ];
  const history = await runOllamaTurn({
    chat: async (body) => { bodies.push(body); return answers.shift(); }, model: { name: 'qwen3:8b', think: false },
    messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'how many shots?' }], tools: TOOL,
    runTool: async (name, args) => { ran.push([name, args]); return { shots: 4 }; }, emit: (e) => events.push(e),
  });
  assert.deepEqual(ran, [['list_shots', { scene: '1' }]], 'an unknown tool is never run');
  assert.equal(bodies[0].think, false);
  assert.equal(bodies[0].tools[0].function.name, 'list_shots');
  assert.deepEqual(events, [{ kind: 'tool', text: 'Looking at the shots' }, { kind: 'tool', text: 'rm rf' }, { kind: 'text', text: 'There are four shots in scene 1.' }]);
  assert.match(history.find((m) => m.tool_name === 'rm_rf').content, /no tool called rm_rf/);
  assert.equal(history.at(-1).content, 'There are four shots in scene 1.');
});

test('Ollama: a refused Allow goes back to the model, and it stops after too many steps', async () => {
  const events = [];
  const history = await runOllamaTurn({
    chat: async () => ({ message: { content: '', tool_calls: [{ function: { name: 'list_shots', arguments: {} } }] } }), model: { name: 'qwen' },
    messages: [], tools: TOOL, runTool: async () => { throw new Error('The person said no, so it was not started.'); }, emit: (e) => events.push(e), rounds: 2,
  });
  assert.match(history.find((m) => m.role === 'tool').content, /said no/);
  assert.match(events.at(-1).text, /a lot of steps/);
});

test('GPT: the OpenAI format, tool answers matched by id', async () => {
  const events = []; const bodies = [];
  const answers = [
    { choices: [{ message: { content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'list_shots', arguments: '{}' } }] } }] },
    { choices: [{ message: { content: 'Four shots.' } }] },
  ];
  const turns = await runApiTurn({
    provider: 'openai', model: 'gpt-5-mini', system: 'sys', history: [{ role: 'user', content: 'before' }, { role: 'assistant', content: 'yes' }], text: 'how many?', tools: TOOL,
    call: async (body) => { bodies.push(structuredClone(body)); return answers.shift(); }, runTool: async () => ({ shots: 4 }), emit: (e) => events.push(e),
  });
  assert.equal(bodies[0].model, 'gpt-5-mini');
  assert.deepEqual(bodies[0].messages[0], { role: 'system', content: 'sys' });
  assert.equal(bodies[0].messages.at(-1).content, 'how many?');
  assert.deepEqual(bodies[1].messages.at(-1), { role: 'tool', tool_call_id: 'call_1', content: '{"shots":4}' });
  assert.equal(turns.length, 6);
  assert.equal(turns.some((m) => m.role === 'system'), false, 'the instructions are not kept in the history');
  assert.deepEqual(events.at(-1), { kind: 'text', text: 'Four shots.' });
});

test('Gemini: function calls and answers in Google\'s format', async () => {
  const events = []; const bodies = [];
  const answers = [
    { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'list_shots', args: {} } }] } }] },
    { candidates: [{ content: { role: 'model', parts: [{ text: 'Four ' }, { text: 'shots.' }] } }] },
  ];
  const turns = await runApiTurn({
    provider: 'gemini', model: 'gemini-3-flash', system: 'sys', text: 'how many?', tools: TOOL,
    call: async (body, model) => { bodies.push([structuredClone(body), model]); return answers.shift(); }, runTool: async () => ({ shots: 4 }), emit: (e) => events.push(e),
  });
  assert.equal(bodies[0][1], 'gemini-3-flash');
  assert.deepEqual(bodies[0][0].systemInstruction, { parts: [{ text: 'sys' }] });
  assert.equal(bodies[0][0].tools[0].functionDeclarations[0].parametersJsonSchema.type, 'object');
  assert.deepEqual(bodies[1][0].contents.at(-1), { role: 'user', parts: [{ functionResponse: { name: 'list_shots', response: { result: '{"shots":4}' } } }] });
  assert.equal(turns.length, 4);
  assert.deepEqual(events, [{ kind: 'tool', text: 'Looking at the shots' }, { kind: 'text', text: 'Four shots.' }]);
});

test('Stop: no tool runs after the person pressed Stop', async () => {
  let stop = false; const ran = [];
  await runApiTurn({
    provider: 'openai', model: 'm', system: 's', text: 't', tools: TOOL, stopped: () => stop,
    call: async () => { stop = true; return { choices: [{ message: { content: null, tool_calls: [{ id: '1', function: { name: 'list_shots', arguments: '{}' } }] } }] }; },
    runTool: async (name) => { ran.push(name); return {}; }, emit: () => {},
  });
  assert.deepEqual(ran, []);
});

const send = ({ port, token, client }) => new Promise((resolve, reject) => {
  const req = request({ host: '127.0.0.1', port, method: 'POST', path: '/tool', headers: { Host: `127.0.0.1:${port}`, Authorization: `Bearer ${token}`, 'X-AnythingO-Client': client } }, (res) => {
    let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ code: res.statusCode, body: text ? JSON.parse(text) : null }));
  });
  req.on('error', reject);
  req.end(JSON.stringify({ name: 'list_shots', args: {} }));
});

test('the chat panel opens its own door to Studio only while it is answering', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'chat-bridge-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const seen = [];
  const bridge = createAgentBridge({ folder, run: async (name, args, client) => { seen.push(client); return { ok: true }; } });
  await bridge.resume();
  assert.equal(bridge.running(), false, 'nothing is listening with every switch off');
  const chatToken = await bridge.openChat();
  const { port, token } = JSON.parse(readFileSync(join(folder, 'agent-bridge.json'), 'utf8'));
  assert.equal((await send({ port, token, client: 'chat' })).code, 401, 'an external credential cannot impersonate chat');
  assert.equal((await send({ port, token: chatToken, client: 'chat' })).code, 200);
  assert.deepEqual(seen, ['chat'], 'Studio knows the request came from the chat, so it can ask first');
  assert.equal((await send({ port, token, client: 'claude' })).code, 403, 'Claude Code outside the chat still needs its own switch');
  bridge.closeChat();
  assert.equal(bridge.running(), false, 'closing the chat closes the door');
  await bridge.set('claude', true);
  bridge.closeChat();
  assert.equal(bridge.running(), true, 'it stays open for a switched-on plugin');
  const again = JSON.parse(readFileSync(join(folder, 'agent-bridge.json'), 'utf8'));
  assert.equal((await send({ port: again.port, token: again.token, client: 'chat' })).code, 403, 'but not for the chat once it has answered');
  bridge.stop();
});

test('the chat menu offers multimodal and text tool-capable models while rejecting dedicated VL, embedding, non-tool, and oversize models', () => {
  const list = chatModels([
    { name: 'qwen2.5vl:3b', size: 3.0e9, capabilities: ['vision', 'completion', 'tools'] },
    { name: 'qwen3-vl:8b', size: 6.0e9, capabilities: ['vision', 'completion', 'tools'] },
    { name: 'llava:7b', size: 4.7e9, capabilities: ['vision', 'tools'] },
    { name: 'moondream:latest', size: 1.7e9, capabilities: ['vision', 'tools'] },
    { name: 'qwen3-embedding:0.6b', size: 6.4e8, capabilities: ['tools', 'thinking', 'embedding'] },
    { name: 'cmp-dsv4pro-heretic-q4km', size: 5.2e9, capabilities: ['tools', 'thinking', 'completion'] },
    { name: 'hf.co/saidutta69/Qwen3.5-9B-heretic:Q6_K', size: 6.9e9, capabilities: ['completion', 'vision', 'tools', 'thinking'] },
    { name: 'qwen2.5:3b', size: 1.8e9, capabilities: ['tools', 'completion'] },
    { name: 'llama3:70b', size: 40e9, capabilities: ['tools'] }, // too big for a 12 GB card
    { name: 'gemma:2b', size: 1.5e9, capabilities: ['completion'] }, // can't use tools
  ]);
  assert.deepEqual(list.map((m) => m.name), ['hf.co/saidutta69/Qwen3.5-9B-heretic:Q6_K', 'cmp-dsv4pro-heretic-q4km', 'qwen2.5:3b']);
  assert.deepEqual(list.map((m) => m.uncensored), [true, true, false]);
  assert.deepEqual(list.map((m) => m.family), ['Qwen', 'DeepSeek', 'Qwen']);
});

test('model names read well in the menu', () => {
  assert.equal(modelLabel('hf.co/saidutta69/Qwen3.5-9B-heretic:Q6_K'), 'Qwen3.5-9B-heretic');
  assert.equal(modelLabel('cmp-dsv4pro-heretic-q4km'), 'cmp-dsv4pro-heretic-q4km');
  assert.equal(modelLabel('qwen2.5:3b'), 'qwen2.5:3b');
  assert.equal(modelLabel('mistral:latest'), 'mistral');
});
