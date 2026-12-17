import { demoOutput } from './demo.mjs';
import { agentModelRequest, agentModelText, agentSystemPrompt, flattenMessages, parseAgentModel, parseAgentReply, toolName } from './agent.mjs';
import { plainError } from './plain-error.mjs';

const CHECK_ROUNDS = 2;
const WRITER_PROVIDERS = ['claude', 'openrouter', 'gemini', 'openai', 'sarvam', 'ollama', 'chatgpt'];
const VOICE_PROVIDERS = ['openai', 'elevenlabs', 'gemini', 'sarvam', 'chatterbox'];
const MUSIC_PROVIDERS = ['ace-step', 'elevenlabs', 'replicate'];

function parseWriter(value) {
  const text = String(value ?? '').trim();
  const at = text.indexOf(':');
  const provider = at > 0 ? text.slice(0, at) : '';
  const model = at > 0 ? text.slice(at + 1).trim() : '';
  if (!WRITER_PROVIDERS.includes(provider) || !model) throw new Error('Choose who writes the Short, like claude:claude-opus-5-5.');
  if (/^YOUR_/.test(model)) throw new Error(`Write the ${provider} model name in place of ${model}.`);
  return { provider, model };
}

function parseVoice(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const first = text.indexOf(':'); const last = text.lastIndexOf(':');
  const provider = first > 0 ? text.slice(0, first) : '';
  const model = last > first ? text.slice(first + 1, last).trim() : '';
  const voice = last > first ? text.slice(last + 1).trim() : '';
  if (!VOICE_PROVIDERS.includes(provider) || !model || !voice) throw new Error('Choose the voice like openai:gpt-4o-mini-tts:onyx (company:model:voice).');
  if (/^YOUR_/.test(model) || /^YOUR_/.test(voice)) throw new Error(`Write the ${provider} voice model and voice name.`);
  return { provider, model, voice };
}

function parseMusic(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const at = text.indexOf(':');
  const provider = at > 0 ? text.slice(0, at) : '';
  const model = at > 0 ? text.slice(at + 1).trim() : '';
  if (!MUSIC_PROVIDERS.includes(provider) || !model) throw new Error('Choose the music like elevenlabs:music_v1 or replicate:owner/model.');
  if (/^YOUR_/.test(model)) throw new Error(`Write the ${provider} music model name in place of ${model}.`);
  if (provider === 'replicate' && !/^[\w.-]+\/[\w.-]+$/.test(model)) throw new Error('Write the Replicate model as owner/model.');
  return { provider, model };
}

// Actions a regular (non-logic) step can perform.
export const ACTIONS = [
  { value: 'demo', label: 'Demo (no API needed)' },
  { value: 'text', label: 'Text / template' },
  { value: 'http', label: 'HTTP API request' },
  { value: 'chatgpt', label: 'ChatGPT account (text)' },
  { value: 'run', label: 'Run a program on my PC' },
  { value: 'motion', label: 'Motion Short: write and draw a video in code' },
  { value: 'review', label: 'Wait for approval' },
  { value: 'output', label: 'Collect output' },
];
// Actions that make sense for each step type, with plain labels. Steps not listed may use every action.
const MAKER_ACTIONS = [
  { value: 'demo', label: 'Try it offline (sample result)' },
  { value: 'http', label: 'Use a generator (on this PC or online)' },
  { value: 'run', label: 'Run a program on my PC' },
];
const TYPE_ACTIONS = {
  input: [{ value: 'text', label: 'Text I write' }],
  script: [{ value: 'text', label: 'Text I write' }, { value: 'http', label: 'Ask an AI (on this PC or online)' },
    { value: 'chatgpt', label: 'Ask my ChatGPT account' }, { value: 'run', label: 'Run a program on my PC' }],
  image: MAKER_ACTIONS, video: [...MAKER_ACTIONS, { value: 'motion', label: 'Write and draw a Short in code (no graphics card)' }], audio: MAKER_ACTIONS, upscale: MAKER_ACTIONS, game: MAKER_ACTIONS,
  review: [{ value: 'review', label: 'Wait for my approval' }],
  output: [{ value: 'output', label: 'Collect the results' }],
};

/** The actions to offer for a step: ones that fit its type and work here. The current action always stays listed. */
export function actionsFor(stepType, current, { desktop = false, chatgpt = false } = {}) {
  const list = (TYPE_ACTIONS[stepType] ?? ACTIONS).filter((action) =>
    action.value === current || ((desktop || !['run', 'motion'].includes(action.value)) && (chatgpt || action.value !== 'chatgpt')));
  if (!list.some((action) => action.value === current)) {
    const known = ACTIONS.find((action) => action.value === current);
    if (known) list.push(known);
  }
  return list;
}

// Logic elements (like Salesforce Flow) always use their own action.
export const CONTROL_ACTIONS = ['start', 'screen', 'assign', 'decision', 'loop', 'agent', 'end'];

export const CONDITION_OPS = [
  { value: 'equals', label: 'equals' },
  { value: 'not_equals', label: 'does not equal' },
  { value: 'contains', label: 'contains' },
  { value: 'greater', label: 'is greater than' },
  { value: 'less', label: 'is less than' },
  { value: 'empty', label: 'is empty' },
  { value: 'not_empty', label: 'is not empty' },
];
export const ASSIGN_OPS = [
  { value: 'set', label: 'equals' },
  { value: 'add', label: 'add (number)' },
  { value: 'append', label: 'add to list' },
  { value: 'split', label: 'split lines into list' },
];
export const FIELD_TYPES = ['text', 'long text', 'number', 'choice', 'picture'];

const DEFAULT_ACTION = { input: 'text', script: 'text', review: 'review', output: 'output' };
const CONTROL_DEFAULTS = {
  start: { variables: [] },
  screen: { prompt: '', fields: [{ name: 'answer', label: 'Your answer', type: 'text', options: '', value: '' }] },
  assign: { assignments: [{ variable: '', op: 'set', value: '' }] },
  decision: { outcomes: [{ id: 'outcome-1', label: 'Yes', left: '{{input}}', op: 'not_empty', right: '' }] },
  loop: { collection: '{{input}}' },
  agent: { prompt: '{{input}}', agentModel: 'ollama:qwen2.5:3b', agentTools: 'ask', agentMaxSteps: 8 },
  end: {},
};

export function executionConfig(data) {
  const type = data.stepType;
  const control = CONTROL_ACTIONS.includes(type);
  const text = data.description || (['input', 'script'].includes(type) ? '' : '{{input}}');
  return { action: DEFAULT_ACTION[type] ?? 'demo', text, url: '', method: 'POST',
    body: '{\n  "prompt": "{{input}}"\n}', timeout: 60,
    checkUrl: '', readyPath: '', checkEvery: 3, maxWait: 300, resultTemplate: '',
    command: '', args: '', cwd: '', provider: '', estimateUsd: '', chatgptModel: '',
    motionWriter: 'claude:claude-opus-5-5', motionSeconds: 30, motionFormat: 'vertical', motionFolder: '', motionName: '', motionVoice: '', motionMusic: '', motionCaptions: '', motionLogo: '', motionCheck: CHECK_ROUNDS,
    ...CONTROL_DEFAULTS[type], ...data.execution, ...(control ? { action: type } : {}) };
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const NAME = /^[A-Za-z_]\w*$/;
const STRING_KEYS = ['action', 'text', 'url', 'method', 'body', 'checkUrl', 'readyPath', 'resultTemplate', 'collection', 'prompt', 'command', 'args', 'cwd', 'provider', 'estimateUsd', 'chatgptModel', 'agentModel', 'agentTools', 'motionWriter', 'motionFormat', 'motionFolder', 'motionName', 'motionVoice', 'motionMusic', 'motionCaptions', 'motionLogo'];
const NUMBER_KEYS = ['timeout', 'checkEvery', 'maxWait', 'agentMaxSteps', 'motionSeconds', 'motionCheck'];
const LIST_KEYS = ['variables', 'assignments', 'outcomes', 'fields'];

function sanitizeExecution(source) {
  const execution = {};
  for (const key of [...STRING_KEYS, ...NUMBER_KEYS]) {
    if (source[key] === undefined) continue;
    if (typeof source[key] !== 'string' && !(NUMBER_KEYS.includes(key) && typeof source[key] === 'number')) {
      throw new Error(`Invalid execution field: ${key}.`);
    }
    execution[key] = source[key];
  }
  for (const key of LIST_KEYS) {
    if (source[key] === undefined) continue;
    if (!Array.isArray(source[key])) throw new Error(`Invalid execution field: ${key}.`);
    execution[key] = source[key].filter(isObject).map((item) =>
      Object.fromEntries(Object.entries(item).map(([k, v]) => [k, String(v ?? '')])));
  }
  return execution;
}

export function normalizeWorkflow(value) {
  if (!isObject(value) || !Array.isArray(value.nodes) || !Array.isArray(value.edges)) {
    throw new Error('A workflow must contain nodes and edges arrays.');
  }
  const ids = new Set();
  const nodes = value.nodes.map((node) => {
    if (!isObject(node) || typeof node.id !== 'string' || !node.id || ids.has(node.id) ||
        !isObject(node.position) || !Number.isFinite(node.position.x) || !Number.isFinite(node.position.y) || !isObject(node.data)) {
      throw new Error('Every step needs a unique ID, a position, and step data.');
    }
    ids.add(node.id);
    const d = node.data;
    if (d.execution !== undefined && !isObject(d.execution)) throw new Error('Invalid step execution settings.');
    return { id: node.id, type: 'step', position: node.position, data: {
      stepType: typeof d.stepType === 'string' ? d.stepType : 'custom',
      title: typeof d.title === 'string' ? d.title : 'Untitled step',
      description: typeof d.description === 'string' ? d.description : '',
      status: ['todo', 'doing', 'done'].includes(d.status) ? d.status : 'todo',
      details: Array.isArray(d.details) ? d.details.filter(isObject).map((item) => ({ key: String(item.key ?? ''), value: String(item.value ?? '') })) : [],
      files: Array.isArray(d.files) ? d.files.filter(isObject).filter((file) => typeof file.name === 'string').map((file) => ({
        name: file.name, path: typeof file.path === 'string' ? file.path : '', size: Number.isFinite(file.size) ? file.size : 0,
      })) : [],
      ...(d.execution ? { execution: sanitizeExecution(d.execution) } : {}),
    } };
  });
  const edgeIds = new Set();
  const edges = value.edges.map((edge, index) => {
    if (!isObject(edge) || !ids.has(edge.source) || !ids.has(edge.target)) throw new Error('A connection refers to a missing step.');
    const id = typeof edge.id === 'string' && edge.id ? edge.id : `edge-${index}`;
    if (edgeIds.has(id)) throw new Error('Connection IDs must be unique.');
    edgeIds.add(id);
    return { id, source: edge.source, target: edge.target,
      ...(typeof edge.sourceHandle === 'string' ? { sourceHandle: edge.sourceHandle } : {}),
      ...(typeof edge.targetHandle === 'string' ? { targetHandle: edge.targetHandle } : {}) };
  });
  return { name: typeof value.name === 'string' ? value.name : 'Workflow', nodes, edges };
}

// ---- Flow structure ----
// Arrows into a Loop's "Next item" dot go back to the loop. Every other arrow must point forward.

// Steps that hold other steps, and the dot those steps hang from.
const CONTAINER_HANDLE = { loop: 'each', agent: 'tools' };

export const isBackEdge = (edge, byId) => edge.targetHandle === 'next' && byId.get(edge.target)?.data.stepType === 'loop';
const handleOf = (edge) => edge.sourceHandle || 'default';

function sortReady(a, b) {
  const startA = a.data.stepType === 'start' ? 0 : 1;
  const startB = b.data.stepType === 'start' ? 0 : 1;
  return startA - startB || a.position.x - b.position.x || a.position.y - b.position.y;
}

function topoSort(members, links) {
  const incoming = new Map(members.map((node) => [node.id, 0]));
  const outgoing = new Map(members.map((node) => [node.id, []]));
  for (const [source, target] of links) {
    incoming.set(target, incoming.get(target) + 1);
    outgoing.get(source).push(target);
  }
  const byId = new Map(members.map((node) => [node.id, node]));
  const ready = members.filter((node) => incoming.get(node.id) === 0);
  const order = [];
  while (ready.length) {
    ready.sort(sortReady);
    const node = ready.shift();
    order.push(node);
    for (const target of outgoing.get(node.id)) {
      incoming.set(target, incoming.get(target) - 1);
      if (incoming.get(target) === 0) ready.push(byId.get(target));
    }
  }
  return order;
}

export function analyzeFlow(nodes, edges) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (byId.size !== nodes.length) throw new Error('Step IDs must be unique.');
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target)) throw new Error('A connection refers to a missing step.');
  }
  const forward = edges.filter((edge) => !isBackEdge(edge, byId));
  const back = edges.filter((edge) => isBackEdge(edge, byId));
  const cycleError = 'This workflow has a cycle. To repeat steps, use a Loop and connect back into its "Next item" dot.';
  const links = forward.map((edge) => [edge.source, edge.target]);
  if (links.some(([a, b]) => a === b) || topoSort(nodes, links).length !== nodes.length) throw new Error(cycleError);

  // Loop bodies: everything reachable from a loop's "For each item" dot. An agent's tools (everything reachable
  // from its "Tools" dot) are kept the same way: they run only when the agent calls them.
  const bodies = new Map();
  for (const loop of nodes.filter((node) => CONTAINER_HANDLE[node.data.stepType])) {
    const body = new Set();
    const queue = forward.filter((edge) => edge.source === loop.id && edge.sourceHandle === CONTAINER_HANDLE[loop.data.stepType]).map((edge) => edge.target);
    while (queue.length) {
      const id = queue.shift();
      if (body.has(id)) continue;
      body.add(id);
      forward.filter((edge) => edge.source === id).forEach((edge) => queue.push(edge.target));
    }
    bodies.set(loop.id, body);
  }
  const owner = new Map();
  for (const node of nodes) {
    const loops = [...bodies].filter(([, body]) => body.has(node.id)).sort((a, b) => a[1].size - b[1].size);
    for (let i = 0; i + 1 < loops.length; i++) {
      if (!loops[i + 1][1].has(loops[i][0])) throw new Error(`"${node.data.title}" can't be inside two separate loops or agents.`);
    }
    owner.set(node.id, loops[0]?.[0] ?? null);
  }
  for (const edge of back) {
    if (!bodies.get(edge.target).has(edge.source)) {
      throw new Error(`Only steps inside "${byId.get(edge.target).data.title}" can connect to its "Next item" dot.`);
    }
  }
  // The direct child of `scope` that contains `id`, or null when id is outside scope.
  const rep = (id, scope) => {
    let current = id;
    while (owner.get(current) !== scope) {
      current = owner.get(current);
      if (current == null) return null;
    }
    return current;
  };
  const orders = new Map();
  const orderFor = (scope) => {
    if (orders.has(scope)) return orders.get(scope);
    const members = nodes.filter((node) => owner.get(node.id) === scope);
    const scoped = [];
    const connected = new Set();
    for (const edge of forward) {
      const a = rep(edge.source, scope);
      const b = rep(edge.target, scope);
      if (b != null) connected.add(b);
      if (a != null) connected.add(a);
      if (a != null && b != null && a !== b) scoped.push([a, b]);
    }
    for (const edge of back) {
      const a = rep(edge.source, scope);
      if (a != null) connected.add(a);
    }
    const order = topoSort(members, scoped);
    if (order.length !== members.length) throw new Error(cycleError);
    const result = scope == null
      ? order.filter((node) => connected.has(node.id)).concat(order.filter((node) => !connected.has(node.id)))
      : order;
    orders.set(scope, result);
    return result;
  };
  const flatten = (scope) => orderFor(scope).flatMap((node) => CONTAINER_HANDLE[node.data.stepType] ? [node, ...flatten(node.id)] : [node]);
  return { byId, forward, back, bodies, owner, orderFor, flat: flatten(null) };
}

// Steps in the order they first run. Loop contents follow their loop.
export function runOrder(nodes, edges) {
  return analyzeFlow(nodes, edges).flat;
}

// ---- Templates ----

export function displayOutput(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? '';
  return text.replace(/data:[\w/+.-]+;base64,[A-Za-z0-9+/=]{200,}/g, (match) => `${match.slice(0, 60)}… (${Math.round(match.length / 1024)} KB)`);
}

function lookup(path, context) {
  let value = context;
  for (const key of path.trim().split('.')) {
    if (value == null || !Object.hasOwn(Object(value), key)) throw new Error(`Unknown template value: {{${path}}}`);
    value = value[key];
  }
  return value;
}

function tryLookup(path, value) {
  try { return path.trim() ? lookup(path, value) : value; } catch { return undefined; }
}

export function renderTemplate(text, context, preserveType = false) {
  if (typeof text !== 'string') throw new Error('Template must be text.');
  const exact = text.match(/^\{\{\s*([^{}]+?)\s*\}\}$/);
  if (preserveType && exact) return lookup(exact[1], context);
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, path) => displayOutput(lookup(path, context)));
}

export function renderBody(body, context) {
  const visit = (value) => {
    if (typeof value === 'string') return renderTemplate(value, context, true);
    if (Array.isArray(value)) return value.map(visit);
    if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, visit(item)]));
    return value;
  };
  return JSON.stringify(visit(JSON.parse(body)));
}

const isEmpty = (value) => value == null || value === '' ||
  (Array.isArray(value) && !value.length) || (isObject(value) && !Object.keys(value).length);

// Start values: JSON lists, objects and numbers are understood; anything else stays text.
function parseValue(text) {
  const trimmed = String(text).trim();
  if (/^[[{]/.test(trimmed) || /^-?\d+(\.\d+)?$/.test(trimmed) || ['true', 'false'].includes(trimmed)) {
    try { return JSON.parse(trimmed); } catch { /* keep text */ }
  }
  return text;
}

export function toList(value) {
  if (Array.isArray(value)) return value;
  if (value == null || value === '') return [];
  if (typeof value === 'number') return Array.from({ length: Math.max(0, Math.floor(value)) }, (_, i) => i + 1);
  if (typeof value === 'string') {
    const parsed = parseValue(value);
    if (Array.isArray(parsed)) return parsed;
    if (typeof parsed === 'number') return toList(parsed);
    return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  }
  return [value];
}

export function testCondition({ left = '', op, right = '' }, context) {
  const a = renderTemplate(left, context);
  const b = renderTemplate(right, context);
  switch (op) {
    case 'equals': return a.trim() === b.trim();
    case 'not_equals': return a.trim() !== b.trim();
    case 'contains': return a.toLowerCase().includes(b.toLowerCase());
    case 'greater': return Number(a) > Number(b);
    case 'less': return Number(a) < Number(b);
    case 'empty': return !a.trim() || a.trim() === '[]' || a.trim() === '{}';
    case 'not_empty': return !!a.trim() && a.trim() !== '[]' && a.trim() !== '{}';
    default: throw new Error(`Unknown condition: ${op}`);
  }
}

// ---- Validation ----

function runErrorMessage(error) {
  const said = String(error?.message || error || '').replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, '');
  if (/^(fetch failed|failed to fetch|networkerror)/i.test(said)) return 'AnythingO Studio could not reach the service. Check that it is running and that its address is correct.';
  const message = plainError(said);
  const status = /^HTTP (\d{3})\b/.exec(message);
  if (status) {
    const help = {
      401: 'The service could not verify your API key. Check the key in Plugins and try again.',
      403: 'Your account cannot use this model. Check model access in your provider account.',
      402: 'The service needs more credits. Check your provider balance before retrying.',
      429: 'The service reached its usage limit. Check your quota before trying again.',
      404: 'The service could not find this endpoint. Check the address in this step’s settings.',
    };
    return help[status[1]] || (Number(status[1]) >= 500
      ? 'The service could not finish this request. Try running the step again in a moment.'
      : 'The service could not accept this request. Check the selected model and the fields in this step.');
  }
  if (/^(fetch failed|failed to fetch|networkerror)/i.test(message)) return 'AnythingO Studio could not reach the service. Check that it is running and that its address is correct.';
  return message;
}

export function validateExecution(nodes, edges) {
  if (!nodes.length) throw new Error('Add at least one step before running.');
  const flow = analyzeFlow(nodes, edges);
  if (nodes.filter((node) => node.data.stepType === 'start').length > 1) throw new Error('Use only one Start element.');
  for (const node of flow.flat) {
    const config = executionConfig(node.data);
    try {
      if (!ACTIONS.some((action) => action.value === config.action) && !CONTROL_ACTIONS.includes(config.action)) {
        throw new Error('Choose a supported execution action.');
      }
      if (['text', 'demo'].includes(config.action) && typeof config.text !== 'string') throw new Error('Enter a text template.');
      if (config.action === 'http') {
        const url = new URL(config.url);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP or HTTPS URL without embedded credentials.');
        if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(config.method)) throw new Error('Choose a supported HTTP method.');
        if (!Number.isFinite(Number(config.timeout)) || Number(config.timeout) < 1 || Number(config.timeout) > 600) throw new Error('Timeout must be between 1 and 600 seconds.');
        if (config.method !== 'GET') {
          let body;
          try { body = JSON.parse(config.body); } catch {
            throw new Error('This step’s request is incomplete or incorrectly formatted. Choose its quick setup again, or correct the request body in advanced settings.');
          }
          if (['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname) && url.port === '11434' && /^\/api\/(generate|chat)\/?$/.test(url.pathname) && (typeof body?.model !== 'string' || !body.model.trim())) throw new Error('Choose an installed Ollama model.');
        }
        if (config.checkUrl) {
          if (!(Number(config.checkEvery) >= 1 && Number(config.checkEvery) <= 60)) throw new Error('Check every must be between 1 and 60 seconds.');
          if (!(Number(config.maxWait) >= 1 && Number(config.maxWait) <= 3600)) throw new Error('Maximum wait must be between 1 and 3600 seconds.');
        }
      }
      if (config.action === 'run') {
        if (!config.command.trim()) throw new Error('Choose a program to run, for example python.');
        if (!(Number(config.timeout) >= 1 && Number(config.timeout) <= 86400)) throw new Error('Time limit must be between 1 and 86400 seconds.');
      }
      if (config.action === 'chatgpt' && (!config.chatgptModel.trim() || !config.text.trim())) throw new Error('Choose a ChatGPT model and enter a prompt.');
      if (config.action === 'motion') {
        if (!String(config.text).trim()) throw new Error('Write the idea for the Short.');
        parseWriter(config.motionWriter);
        if (!(Number(config.motionSeconds) >= 15 && Number(config.motionSeconds) <= 60)) throw new Error('The Short must be 15 to 60 seconds long.');
        if (!String(config.motionFolder).trim()) throw new Error('Choose the folder the Short is saved in.');
        parseVoice(config.motionVoice);
        parseMusic(config.motionMusic);
        if (String(config.motionLogo ?? '').trim() && !/\{\{/.test(config.motionLogo) && !/\.(png|jpe?g|webp)$/i.test(String(config.motionLogo).trim())) throw new Error('The logo must be a PNG, JPG or WebP picture.');
      }
      if (config.action === 'start' && config.variables.some((v) => !NAME.test(v.name))) throw new Error('Variable names use letters, numbers and _ only, like topic or scene_count.');
      if (config.action === 'assign') {
        if (!config.assignments.length) throw new Error('Add at least one assignment.');
        if (config.assignments.some((a) => !NAME.test(a.variable))) throw new Error('Variable names use letters, numbers and _ only.');
        if (config.assignments.some((a) => !ASSIGN_OPS.some((op) => op.value === a.op))) throw new Error('Choose an assignment operator.');
      }
      if (config.action === 'screen') {
        if (!config.fields.length) throw new Error('Add at least one field.');
        if (config.fields.some((f) => !NAME.test(f.name))) throw new Error('Field names use letters, numbers and _ only.');
      }
      if (config.action === 'decision') {
        if (!config.outcomes.length) throw new Error('Add at least one outcome.');
        if (config.outcomes.some((o) => !CONDITION_OPS.some((op) => op.value === o.op))) throw new Error('Choose a condition for every outcome.');
      }
      if (config.action === 'loop' && !config.collection.trim()) throw new Error('Choose the list to loop over.');
      if (config.action === 'agent') {
        if (!config.prompt.trim()) throw new Error('Write the goal for the agent.');
        parseAgentModel(config.agentModel);
        if (!(Number.isInteger(Number(config.agentMaxSteps)) && Number(config.agentMaxSteps) >= 1 && Number(config.agentMaxSteps) <= 30)) {
          throw new Error('Maximum steps must be a whole number from 1 to 30.');
        }
      }
    } catch (error) {
      throw new Error(`${node.data.title}: ${error.message}`);
    }
  }
  return flow;
}

// ---- Running ----

function checkCancelled(signal) {
  if (signal?.aborted) throw new DOMException('Run stopped.', 'AbortError');
}

const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
  const abort = () => { clearTimeout(timer); reject(new DOMException('Run stopped.', 'AbortError')); };
  signal?.addEventListener('abort', abort, { once: true });
});

const snapshot = (value) => { try { return structuredClone(value); } catch { return JSON.parse(JSON.stringify(value)); } };

// Runs a frozen flow one element at a time, following the paths that Decisions and Loops choose.
// A failure stops the whole run.
// Steps that run programs on this PC. The app asks before running a flow that has any.
export const programSteps = (nodes) => nodes.filter((node) => executionConfig(node.data).action === 'run');

// One argument per line; blank lines are ignored.
export const renderArgs = (args, context) => args.split(/\r?\n/).filter((line) => line.trim())
  .map((line) => renderTemplate(line.trim(), context));

export async function executeWorkflow({ nodes, edges, brain = '', signal, request, review, screen, beforeStep, runCommand, requestChatgpt, jobProgress, renderMotion, saveMotion, soundMotion, checkMotion, finishMotion,
  onStep = () => {}, onLog = () => {}, sleep = defaultSleep }) {
  const flow = validateExecution(nodes, edges);
  const outputs = Object.create(null);
  const vars = {};
  const live = new Set();
  const touched = new Set();
  const completed = new Set();
  const loops = [];
  const activeLoops = [];
  let current = null;
  const log = (node, message) => onLog({ at: Date.now(), id: node.id, title: node.data.title, message, vars: snapshot(vars) });

  async function runHttp(node, config, context) {
    const response = await request({ url: config.url, method: config.method, provider: config.provider, estimateUsd: config.estimateUsd === '' ? undefined : Number(config.estimateUsd),
      body: config.method === 'GET' ? undefined : renderBody(config.body, context), timeout: Number(config.timeout) }, signal, node.id);
    let ready;
    if (config.checkUrl) {
      const deadline = Date.now() + Number(config.maxWait) * 1000;
      for (let attempt = 1; ; attempt++) {
        checkCancelled(signal);
        const pollContext = { ...context, response };
        const poll = await request({ url: renderTemplate(config.checkUrl, pollContext), method: 'GET', timeout: Number(config.timeout), provider: config.provider,
          estimateUsd: config.estimateUsd === '' ? undefined : Number(config.estimateUsd) }, signal, node.id);
        // ComfyUI records failed jobs in history with no outputs. Surface the
        // failure instead of polling an empty output until the timeout.
        const comfyStatus = response?.prompt_id && poll?.[response.prompt_id]?.status;
        if (comfyStatus?.status_str === 'error') {
          const failure = comfyStatus.messages?.find((item) => item?.[0] === 'execution_error')?.[1];
          throw new Error(`ComfyUI generation failed${failure?.exception_message ? `: ${failure.exception_message}` : '.'}`);
        }
        if (config.provider === 'seedance' && ['failed', 'cancelled', 'expired'].includes(poll?.status)) {
          throw new Error(`Seedance job ${poll.status}: ${poll?.error?.message || 'No video was produced.'}`);
        }
        // fal queue: poll status_url until COMPLETED, then fetch the result once.
        if (config.provider === 'fal' && poll?.status === 'COMPLETED') {
          if (poll.error) throw new Error(`fal job failed: ${poll.error}`);
          ready = await request({ url: response.response_url, method: 'GET', timeout: Number(config.timeout), provider: 'fal' }, signal, node.id);
          break;
        }
        if (config.provider === 'fal' && poll?.status && !['IN_QUEUE', 'IN_PROGRESS'].includes(poll.status)) {
          throw new Error(`fal job ${poll.status}: ${poll?.error || 'No video was produced.'}`);
        }
        const value = config.provider === 'fal' ? undefined : tryLookup(config.readyPath ? renderTemplate(config.readyPath, pollContext) : '', poll);
        if (!isEmpty(value)) { ready = value; break; }
        if (Date.now() >= deadline) throw new Error(`Result was not ready after ${config.maxWait} seconds.`);
        const liveText = response?.prompt_id && jobProgress ? await jobProgress(String(response.prompt_id)).catch(() => '') : '';
        onStep(node.id, { status: 'running', progress: liveText || (response?.prompt_id ? 'Waiting in ComfyUI…' : `Waiting for result (check ${attempt})`) });
        await sleep(Number(config.checkEvery) * 1000, signal);
      }
    }
    if (config.resultTemplate.trim()) return renderTemplate(config.resultTemplate.trim(), { ...context, response, ready }, true);
    return config.checkUrl ? ready : response;
  }

  async function runLoop(node, config, context) {
    const items = toList(renderTemplate(config.collection, context, true));
    if (items.length > 1000) throw new Error('Loops are limited to 1000 items.');
    const body = flow.bodies.get(node.id);
    const results = [];
    activeLoops.push(node);
    for (let index = 0; index < items.length; index++) {
      checkCancelled(signal);
      for (const edge of flow.forward) {
        if (body.has(edge.source) || (edge.source === node.id && edge.sourceHandle === 'each')) live.delete(edge.id);
      }
      for (const id of body) delete outputs[id];
      outputs[node.id] = items[index];
      current = node;
      onStep(node.id, { status: 'running', progress: `Item ${index + 1} of ${items.length}` });
      log(node, `Item ${index + 1} of ${items.length}: ${displayOutput(items[index]).slice(0, 120)}`);
      flow.forward.filter((edge) => edge.source === node.id && edge.sourceHandle === 'each').forEach((edge) => live.add(edge.id));
      loops.push({ item: items[index], index });
      try { await runScope(node.id); } finally { loops.pop(); }
      const values = flow.back.filter((edge) => edge.target === node.id && Object.hasOwn(outputs, edge.source)).map((edge) => outputs[edge.source]);
      results.push(values.length === 1 ? values[0] : values.length ? values : items[index]);
    }
    activeLoops.pop();
    current = node;
    return results;
  }

  // Runs one of an agent's tools (and any steps chained after it) with `input`, and returns what it produced.
  async function runAgentTool(agent, tool, input) {
    const body = flow.bodies.get(agent.id);
    for (const edge of flow.forward) {
      if (body.has(edge.source) || (edge.source === agent.id && edge.sourceHandle === 'tools')) live.delete(edge.id);
    }
    for (const id of body) delete outputs[id];
    outputs[agent.id] = input;
    flow.forward.filter((edge) => edge.source === agent.id && edge.sourceHandle === 'tools' && edge.target === tool.id).forEach((edge) => live.add(edge.id));
    try { await runScope(agent.id, true); } finally { current = agent; }
    const ran = flow.orderFor(agent.id).filter((node) => Object.hasOwn(outputs, node.id));
    return ran.length ? outputs[ran.at(-1).id] : '';
  }

  async function runAgent(node, config, context) {
    const max = Number(config.agentMaxSteps);
    const enabled = new Set(String(config.agentTools).split(',').map((t) => t.trim()).filter(Boolean));
    const taken = new Set(['ask_user', 'read_web_page', 'run_program']);
    const short = (value, n = 160) => { const text = displayOutput(value).replace(/\s+/g, ' ').trim(); return text.length > n ? `${text.slice(0, n)}…` : text; };
    const tools = [];
    for (const edge of flow.forward.filter((e) => e.source === node.id && e.sourceHandle === 'tools')) {
      const step = flow.byId.get(edge.target);
      const what = step.data.description.trim() || `Runs the "${step.data.title}" step.`;
      tools.push({ name: toolName(step.data.title, taken), description: `${what.slice(0, 300)} (AnythingO Studio step "${step.data.title}")`,
        input: 'text the step works on', run: (input) => runAgentTool(node, step, input) });
    }
    if (enabled.has('ask')) tools.push({ name: 'ask_user', description: 'Ask the person running this workflow a question and get their answer.', input: '{"question": "..."}',
      run: async (input, reply) => {
        onStep(node.id, { status: 'waiting', progress: 'Waiting for your answer' });
        // Small models sometimes leave the question out; their thought then says what they want to know.
        const asked = typeof input === 'object' && input ? input.question ?? input.text ?? Object.values(input).find((v) => typeof v === 'string') : input;
        const question = String(asked ?? '').trim() || reply?.thought || 'The agent has a question for you.';
        const answers = await screen(node, { prompt: String(question), input: '', fields: [{ name: 'answer', label: 'Your answer', type: 'long text', options: '', value: '' }] }, signal);
        onStep(node.id, { status: 'running' });
        return String(answers?.answer ?? '');
      } });
    if (enabled.has('web')) tools.push({ name: 'read_web_page', description: 'Read a web page (http or https address).', input: '{"url": "https://..."}',
      run: async (input) => {
        const url = new URL(typeof input === 'object' && input ? input.url : String(input));
        if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only http and https pages can be read.');
        const page = await request({ url: url.href, method: 'GET', timeout: 60 }, signal, node.id);
        return displayOutput(page).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 6000);
      } });
    if (enabled.has('programs')) tools.push({ name: 'run_program', description: 'Run a program on this PC. The person approves every run first.', input: '{"command": "python", "args": ["script.py"]}',
      run: async (input) => {
        if (!runCommand) throw new Error('Running programs only works in the desktop app.');
        const command = String(input?.command ?? '').trim();
        const args = Array.isArray(input?.args) ? input.args.map(String) : [];
        if (!command) throw new Error('Give the program to run as "command".');
        onStep(node.id, { status: 'waiting', progress: 'Waiting for your approval' });
        const approved = await review(node, `The agent wants to run this program:\n\n${command} ${args.join(' ')}\n\nApprove to let it run, or reject to say no.`, signal);
        onStep(node.id, { status: 'running' });
        if (!approved) return 'The person did not allow this program to run.';
        const result = await runCommand({ command, args, cwd: renderTemplate(config.cwd.trim(), context), timeout: 600 }, signal, node.id,
          (line) => onStep(node.id, { progress: line }));
        return result;
      } });

    const goal = renderTemplate(config.prompt, context);
    const messages = [{ role: 'system', content: [agentSystemPrompt(tools), brain].filter(Boolean).join('\n\n') },
      { role: 'user', content: `Goal: ${goal}${isEmpty(context.input) || config.prompt.includes('{{input}}') ? '' : `\n\nInput:\n${displayOutput(context.input).slice(0, 4000)}`}` }];
    log(node, `Goal: ${short(goal, 300)}`);
    for (let turn = 1; turn <= max; turn++) {
      checkCancelled(signal);
      onStep(node.id, { status: 'running', progress: `Thinking (step ${turn} of ${max})` });
      const call = agentModelRequest(config.agentModel, messages);
      let response;
      if (call) {
        response = await request({ ...call, estimateUsd: config.estimateUsd === '' ? undefined : Number(config.estimateUsd) }, signal, node.id);
      } else {
        if (!requestChatgpt) throw new Error('ChatGPT account sign-in is only available in the desktop app.');
        response = await requestChatgpt({ model: parseAgentModel(config.agentModel).model, input: flattenMessages(messages) }, signal);
      }
      checkCancelled(signal);
      const text = agentModelText(config.agentModel, response);
      const reply = parseAgentReply(text, tools.map((t) => t.name));
      messages.push({ role: 'assistant', content: text });
      if (reply.thought) log(node, `💭 ${short(reply.thought, 300)}`);
      if (reply.invalid) {
        log(node, '↩ The reply had no tool and no final answer; asking again.');
        messages.push({ role: 'user', content: 'Your reply had neither "tool" nor "final". Reply again with one JSON object: {"thought": "...", "tool": "<tool name>", "input": ...} or {"thought": "...", "final": "..."}.' });
        continue;
      }
      if (Object.hasOwn(reply, 'final')) {
        log(node, `✅ Done after ${turn} step${turn === 1 ? '' : 's'}: ${short(reply.final)}`);
        return { output: reply.final, turns: turn };
      }
      const tool = tools.find((t) => t.name === reply.tool);
      let result;
      if (!tool) result = `There is no tool called "${reply.tool}". Use one of: ${tools.map((t) => t.name).join(', ') || 'none (give the final answer)'}.`;
      else {
        onStep(node.id, { progress: `Using ${tool.name} (step ${turn} of ${max})` });
        try { result = await tool.run(reply.input, reply); }
        catch (error) { if (signal?.aborted) throw error; result = `Error: ${error.message || error}`; }
      }
      log(node, `🔧 ${reply.tool}(${short(reply.input, 80)}) → ${short(result)}`);
      messages.push({ role: 'user', content: `Result of ${reply.tool}:\n${displayOutput(result).slice(0, 6000)}` });
    }
    throw new Error(`The agent did not finish within ${max} steps. Raise "Maximum steps" or make the goal smaller.`);
  }

  async function runNode(node, liveIn) {
    current = node;
    touched.add(node.id);
    if (beforeStep) { onStep(node.id, { status: 'paused' }); await beforeStep(node, signal); checkCancelled(signal); }
    onStep(node.id, { status: 'running', startedAt: Date.now(), progress: '' });
    const inputs = Object.fromEntries(liveIn.map((edge) => [edge.source, outputs[edge.source]]));
    const values = Object.values(inputs);
    const input = values.length === 1 ? values[0] : values.length ? values : '';
    const loop = loops.at(-1);
    const context = { input, inputs, steps: outputs, vars, brain, ...(loop ? { item: loop.item, index: loop.index } : {}),
      details: Object.fromEntries(node.data.details.map((d) => [d.key, d.value])), files: node.data.files };
    const config = executionConfig(node.data);
    let output;
    let handles = null;
    let note = '';
    switch (config.action) {
      case 'start':
        for (const variable of config.variables) vars[variable.name] = parseValue(renderTemplate(variable.value ?? '', context));
        output = { ...vars };
        note = config.variables.length ? `Set ${config.variables.map((v) => v.name).join(', ')}` : 'Started';
        break;
      case 'text': output = renderTemplate(config.text, context); break;
      case 'demo': output = demoOutput(node.data.stepType, renderTemplate(config.text, context) || node.data.title); break;
      case 'http': output = await runHttp(node, config, context); break;
      case 'chatgpt': {
        if (!requestChatgpt) throw new Error('ChatGPT account sign-in is only available in the desktop app.');
        output = await requestChatgpt({ model: config.chatgptModel, input: renderTemplate(config.text, context) }, signal);
        note = 'Used your ChatGPT plan';
        break;
      }
      case 'run': {
        if (!runCommand) throw new Error('Running programs only works in the desktop app.');
        const result = await runCommand({ command: renderTemplate(config.command.trim(), context), args: renderArgs(config.args, context),
          cwd: renderTemplate(config.cwd.trim(), context), timeout: Number(config.timeout) }, signal, node.id,
          (line) => onStep(node.id, { progress: line }));
        output = config.resultTemplate.trim() ? renderTemplate(config.resultTemplate.trim(), { ...context, result }, true) : result.stdout;
        note = 'Program finished';
        break;
      }
      case 'motion': {
        if (!renderMotion) throw new Error('Motion Shorts are made in the desktop app.');
        const [
          { isPageError, pageProblems, pageRules, writeMotionShort, writerRequest, writerText },
          { SEES_PICTURES, checkShort, flashText, postJson },
        ] = await Promise.all([import('./motion-short.mjs'), import('./motion-check.mjs')]);
        const idea = renderTemplate(config.text, context);
        const outDir = renderTemplate(String(config.motionFolder).trim(), context);
        const name = renderTemplate(String(config.motionName).trim(), context) || idea.replace(/[^\w]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).toLowerCase() || 'motion-short';
        const ask = async (messages) => {
          const call = writerRequest(config.motionWriter, messages);
          let response;
          if (call) response = await request({ ...call, estimateUsd: config.estimateUsd === '' ? undefined : Number(config.estimateUsd) }, signal, node.id);
          else {
            if (!requestChatgpt) throw new Error('ChatGPT account sign-in is only available in the desktop app.');
            response = await requestChatgpt({ model: parseWriter(config.motionWriter).model, input: flattenMessages(messages) }, signal);
          }
          checkCancelled(signal);
          return writerText(config.motionWriter, response);
        };
        const voice = !!parseVoice(config.motionVoice); const music = !!parseMusic(config.motionMusic);
        if ((voice || music) && !soundMotion) throw new Error('Voice and music for a Short are added in the desktop app.');
        const logo = renderTemplate(String(config.motionLogo ?? '').trim(), context);
        const captions = String(config.motionCaptions ?? '').trim();
        const seconds = Number(config.motionSeconds);
        const renderPage = async (html) => {
          const result = await renderMotion({ html, outDir, name, format: config.motionFormat, ...(logo ? { logo } : {}) }, signal,
            (p) => onStep(node.id, { progress: p.stage === 'frames' ? `Frame ${p.frame} of ${p.frames}` : p.stage === 'sound' ? 'Making the sound' : p.stage === 'encode' ? 'Joining the video' : 'Done' }));
          if (result?.stopped) throw new Error('Stopped.');
          return result;
        };
        const made = await writeMotionShort({ idea, seconds, format: config.motionFormat, voice, music, captions, logo: !!logo, ask,
          onProgress: (progress) => onStep(node.id, { progress }), tryPage: renderPage });
        // Issue #62: the flashing check and the look check (the writer scores its own contact sheet and fixes the worst spots).
        let check = null;
        if (checkMotion) {
          const rounds = Math.max(0, Math.min(CHECK_ROUNDS, Number(config.motionCheck ?? CHECK_ROUNDS)));
          check = await checkShort({ html: made.html, video: made.result.output, seconds, rounds,
            rules: pageRules({ format: config.motionFormat, voice, music, captions, logo: !!logo }),
            canSee: SEES_PICTURES.includes(parseWriter(config.motionWriter).provider),
            measure: async () => { checkCancelled(signal); return checkMotion({ outDir, name }); },
            ask, render: renderPage, problems: pageProblems, isPageError, stopped: () => !!signal?.aborted,
            onProgress: (progress) => onStep(node.id, { progress }) });
          made.html = check.html;
          checkCancelled(signal);
        }
        if (saveMotion) await saveMotion({ outDir, name, story: made.story, html: made.html });
        let added = { voice: false, music: false, note: '' };
        if (voice || music) {
          added = await soundMotion({ outDir, name, duration: made.result.frames ? made.result.frames / 30 : Number(config.motionSeconds), pageSound: !!made.result.sound,
            voice: config.motionVoice, lines: made.lines, music: config.motionMusic, musicPrompt: made.music }, signal,
            (text) => onStep(node.id, { progress: text }));
          checkCancelled(signal);
        }
        let finished = null;
        if (finishMotion && made.post) {
          onStep(node.id, { progress: 'Making the thumbnail and post text' });
          finished = await finishMotion({ outDir, name, format: config.motionFormat, at: made.post.thumbAt, lines: made.post.thumbnail,
            post: postJson({ post: made.post, flash: check?.flash, check, captions }) });
          checkCancelled(signal);
        }
        const fixes = check ? check.rounds.filter((r) => r.fixed).length : 0;
        const lookNote = !check ? '' : [check.score !== null ? `Look check ${check.score}/10${fixes ? `, fixed ${fixes === 1 ? 'once' : 'twice'}` : ''}` : '', check.note].filter(Boolean).join('. ');
        const flashNote = check && !check.flash.ok ? `NOT SAFE TO POST: ${flashText(check.flash)}` : '';
        output = { video: made.result.output, story: made.story, page: made.html, sound: made.result.sound, voice: !!added.voice, music: !!added.music, tries: made.tries,
          ...(check ? { safeToPost: check.flash.ok, score: check.score, worst: check.worst } : {}),
          ...(finished ? { thumbnail: finished.thumbnail, post: finished.post, title: made.post.title } : {}) };
        note = [flashNote, `Written in ${made.tries === 1 ? 'one try' : `${made.tries} tries`}`, lookNote, made.result.note, added.note].filter(Boolean).join('. ');
        log(node, `🎬 ${made.result.output}`);
        break;
      }
      case 'review':
        onStep(node.id, { status: 'waiting', input });
        if (!await review(node, input, signal)) throw new Error('Review rejected.');
        output = input;
        break;
      case 'screen': {
        onStep(node.id, { status: 'waiting', input });
        const answers = await screen(node, { prompt: renderTemplate(config.prompt || '', context), input,
          fields: config.fields.map((field) => ({ ...field, value: renderTemplate(field.value || '', context) })) }, signal);
        output = {};
        for (const field of config.fields) {
          const raw = answers?.[field.name] ?? '';
          output[field.name] = field.type === 'number' ? Number(raw) : String(raw);
        }
        Object.assign(vars, output);
        note = `Answered ${Object.keys(output).join(', ')}`;
        break;
      }
      case 'assign':
        output = {};
        for (const { variable, op, value } of config.assignments) {
          const rendered = renderTemplate(value ?? '', context, true);
          if (op === 'set') vars[variable] = typeof rendered === 'string' ? parseValue(rendered) : rendered;
          if (op === 'add') vars[variable] = Number(vars[variable] || 0) + Number(rendered);
          if (op === 'append') vars[variable] = [...toList(vars[variable] ?? []), rendered];
          if (op === 'split') vars[variable] = toList(typeof rendered === 'string' ? rendered : displayOutput(rendered));
          output[variable] = vars[variable];
        }
        note = `Set ${Object.keys(output).join(', ')}`;
        break;
      case 'decision': {
        const outcome = config.outcomes.find((item) => testCondition(item, context));
        handles = [outcome?.id ?? 'default'];
        output = input;
        note = `Took path: ${outcome?.label || 'Otherwise'}`;
        break;
      }
      case 'loop':
        output = await runLoop(node, config, context);
        handles = ['done', 'default'];
        note = `Finished ${output.length} item${output.length === 1 ? '' : 's'}`;
        break;
      case 'agent': {
        const result = await runAgent(node, config, context);
        output = result.output;
        handles = ['default'];
        note = `Finished in ${result.turns} step${result.turns === 1 ? '' : 's'}`;
        break;
      }
      default: output = input;
    }
    checkCancelled(signal);
    outputs[node.id] = output;
    completed.add(node.id);
    onStep(node.id, { status: 'done', output, outcome: note, progress: '', finishedAt: Date.now() });
    log(node, note || 'Done');
    for (const edge of flow.forward) {
      if (edge.source === node.id && (!handles || handles.includes(handleOf(edge)))) live.add(edge.id);
    }
  }

  // `quiet`: an agent calling one tool does not mark its other tools as skipped.
  async function runScope(scope, quiet = false) {
    for (const node of flow.orderFor(scope)) {
      checkCancelled(signal);
      const incoming = flow.forward.filter((edge) => edge.target === node.id);
      const liveIn = incoming.filter((edge) => live.has(edge.id));
      if (incoming.length && !liveIn.length) {
        if (!quiet) { touched.add(node.id); onStep(node.id, { status: 'skipped' }); }
        continue;
      }
      await runNode(node, liveIn);
    }
  }

  try {
    await runScope(null);
  } catch (error) {
    const cancelled = !!signal?.aborted;
    const message = cancelled ? 'Run stopped.' : runErrorMessage(error);
    if (current) {
      onStep(current.id, { status: cancelled ? 'cancelled' : 'failed', error: message, progress: '', finishedAt: Date.now() });
      log(current, `${cancelled ? 'Stopped' : 'Failed'}: ${message}`);
    }
    for (const loop of activeLoops) if (loop !== current) onStep(loop.id, { status: cancelled ? 'cancelled' : 'failed', progress: '' });
    for (const node of nodes) if (!touched.has(node.id)) onStep(node.id, { status: 'skipped' });
    delete outputs[current?.id];
    return { status: cancelled ? 'cancelled' : 'failed', outputs, vars, message: `${current?.data.title}: ${message}` };
  }
  const count = completed.size;
  return { status: 'done', outputs, vars, message: `Completed ${count} step${count === 1 ? '' : 's'}.` };
}

// ---- Values a step can use ----

/** Template values that really exist for a step: the previous result, variables set anywhere in the flow,
 * results of steps that run before it, and the current item inside a Loop. Used for the editor's pickers. */
export function availableValues(nodes, edges, nodeId) {
  const values = [];
  const add = (value, label, group) => { if (!values.some((v) => v.value === value)) values.push({ value, label, group }); };
  let order = [];
  let owner = new Map();
  try { const flow = analyzeFlow(nodes, edges); order = flow.flat; owner = flow.owner; } catch { order = nodes; }
  const node = nodes.find((n) => n.id === nodeId);
  if (node && edges.some((e) => e.target === nodeId)) add('{{input}}', 'Result of the step before', 'Previous step');
  for (let loopId = owner.get(nodeId); loopId; loopId = owner.get(loopId)) {
    const loop = nodes.find((n) => n.id === loopId);
    if (loop?.data.stepType === 'loop') {
      add('{{item}}', `Current item of "${loop.data.title}"`, 'Loop');
      add('{{index}}', 'Item number (starts at 0)', 'Loop');
      break;
    }
  }
  for (const n of nodes) {
    const config = executionConfig(n.data);
    const names = config.action === 'start' ? config.variables.map((v) => v.name)
      : config.action === 'screen' ? config.fields.map((f) => f.name)
        : config.action === 'assign' ? config.assignments.map((a) => a.variable) : [];
    // People see the question (or a readable name), not the variable name used in templates.
    const labels = config.action === 'screen' ? Object.fromEntries(config.fields.map((f) => [f.name, f.label])) : {};
    const readable = (name) => labels[name]?.trim() || name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
    for (const name of names) if (NAME.test(name ?? '')) add(`{{vars.${name}}}`, `${readable(name)} (from "${n.data.title}")`, 'Variables');
    // A question with fixed choices: remember them, so comparisons can offer exactly those answers.
    for (const field of config.action === 'screen' ? config.fields : []) {
      const choices = field.type === 'choice' && !field.source ? String(field.options).split(',').map((c) => c.trim()).filter(Boolean) : [];
      const entry = values.find((v) => v.value === `{{vars.${field.name}}}`);
      if (entry && choices.length) entry.choices = choices;
    }
  }
  const position = order.findIndex((n) => n.id === nodeId);
  for (const n of position < 0 ? [] : order.slice(0, position)) {
    if (n.data.stepType === 'start') continue;
    add(`{{steps.${n.id}}}`, `Result of "${n.data.title}"`, 'Earlier steps');
  }
  return values;
}
