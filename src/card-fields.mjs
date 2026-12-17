// What a step's card asks for. Every step gets the same treatment, so this works for any flow:
// what a person must decide goes on the card's Fill in tab; models, seeds, paths and other tool
// settings go on its Advanced tab. App.jsx saves an edit with applyCardField.
import { executionConfig } from './workflow.mjs';
import { stepHint } from './hints.mjs';

function detailsUsed(body = '') {
  return [...new Set([...String(body).matchAll(/\{\{\s*details\.([A-Za-z_]\w*)\s*\}\}/g)].map((match) => match[1]))];
}

const PROMPT_LIKE = /prompt|idea|text|change|story/i;
const PICTURE_LIKE = /still|image|picture|photo|video|clip|frame|reference/i;
const TECHNICAL = /model|seed|path|folder|dir|file|python|tool|url|lora|checkpoint|ckpt|sampler|scheduler|cfg|steps|fps|width|height|workflow|command|negative/i;
const LOOKS_LIKE_ADDRESS = /^(?:[A-Za-z]:[\\/]|\\\\|\/|https?:\/\/)/;
const FROM_BEFORE = /^\s*\{\{\s*input\s*\}\}\s*$/;
const ANY_TEMPLATE = /^\s*\{\{[^{}]+\}\}\s*$/;
const USES_BEFORE = 'Uses the result of the step before. Type here to change it.';
const CHIPS = [
  [/size|resolution/i, [['Wide', '1280x720'], ['Tall', '720x1280'], ['Square', '1024x1024']]],
  [/seconds|duration|length/i, [['3 s', '3'], ['5 s', '5'], ['8 s', '8']]],
];

const isTechnical = (name, value) => TECHNICAL.test(name) || LOOKS_LIKE_ADDRESS.test(String(value ?? '').trim());
const pretty = (name) => { const text = String(name || '').replace(/_/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };

// The JSON path of a request's prompt or model, when it is plain text.
const BODY_PATHS = { prompt: [['prompt'], ['input', 'prompt'], ['text']], model: [['model']] };
function readBody(body) { try { return JSON.parse(body); } catch { return null; } }
function bodyPath(parsed, part) {
  return BODY_PATHS[part].find((path) => typeof path.reduce((at, key) => at?.[key], parsed) === 'string');
}

// A box whose text is only {{input}} shows empty with a hint; emptying it goes back to {{input}}.
function promptField(id, label, raw, stepType, extra = {}) {
  const fromBefore = FROM_BEFORE.test(raw);
  return { id, label, type: 'long text', raw, value: fromBefore ? '' : raw, prompt: true, blank: '{{input}}',
    hint: fromBefore ? USES_BEFORE : stepHint(stepType), advanced: !fromBefore && ANY_TEMPLATE.test(raw), ...extra };
}

function detailFields(data, config) {
  const used = new Set([...detailsUsed(config.body), ...detailsUsed(config.text), ...detailsUsed(config.args), ...detailsUsed(config.prompt)]);
  return (data.details || []).flatMap((d, i) => {
    if (!d.key) return [];
    const chips = CHIPS.find(([re]) => re.test(d.key))?.[1];
    if (chips) return [{ id: `detail:${i}`, label: pretty(d.key), type: 'chips', value: d.value, options: chips }];
    const promptLike = PROMPT_LIKE.test(d.key);
    const picture = PICTURE_LIKE.test(d.key);
    const main = !TECHNICAL.test(d.key) && (promptLike || picture || used.has(d.key));
    return [{ id: `detail:${i}`, name: d.key, label: pretty(d.key), type: promptLike ? 'long text' : 'text', value: d.value, raw: d.value,
      prompt: promptLike, required: main && used.has(d.key) && !picture, advanced: !main }];
  });
}

function actionFields(data, config, hasPromptDetail) {
  const type = data.stepType;
  const prompt = (id, label, raw, extra = {}) => promptField(id, label, raw, type, { required: !FROM_BEFORE.test(raw), ...extra, ...(hasPromptDetail ? { advanced: true, prompt: false } : {}) });
  const tech = (id, label, value, extra = {}) => ({ id, label, type: 'text', value: value ?? '', advanced: true, ...extra });
  switch (config.action) {
    case 'screen': return config.fields.map((f, i) => ({ ...f, id: `field:${i}`, label: f.label || pretty(f.name), required: f.required !== false }))
      .concat(tech('exec:prompt', 'Message on the form', config.prompt, { type: 'long text' }));
    case 'start': return config.variables.flatMap((v, i) => v.name ? [{ id: `var:${i}`, name: v.name, label: pretty(v.name), type: 'text', value: v.value ?? '',
      required: !isTechnical(v.name, v.value), advanced: isTechnical(v.name, v.value) }] : []);
    case 'assign': return config.assignments.flatMap((a, i) => a.variable ? [{ id: `assign:${i}`, name: a.variable, label: pretty(a.variable), type: 'text', value: a.value ?? '',
      advanced: isTechnical(a.variable, a.value) || ANY_TEMPLATE.test(a.value ?? '') }] : []);
    case 'loop': return [tech('exec:collection', 'List to repeat for', config.collection, { required: true })];
    case 'agent': return [prompt('exec:prompt', 'Goal', config.prompt),
      tech('exec:agentModel', 'AI model', config.agentModel, { required: true }),
      tech('exec:agentMaxSteps', 'Maximum steps', config.agentMaxSteps, { type: 'number' })];
    case 'text': return [prompt('exec:text', type === 'input' ? 'Your idea' : 'Text', config.text, { blank: '' })];
    case 'demo': return [prompt('exec:text', 'Describe it', config.text)];
    case 'motion': return [prompt('exec:text', 'Idea', config.text),
      tech('exec:motionFolder', 'Save in folder', config.motionFolder, { required: true, advanced: false }),
      tech('exec:motionSeconds', 'Length (seconds)', config.motionSeconds, { type: 'number' }),
      tech('exec:motionWriter', 'Written by', config.motionWriter, { required: true }),
      tech('exec:motionVoice', 'Voiceover', config.motionVoice),
      tech('exec:motionMusic', 'Music', config.motionMusic),
      tech('exec:motionCaptions', 'Caption languages', config.motionCaptions),
      tech('exec:motionLogo', 'Your logo (end card)', config.motionLogo),
      tech('exec:motionCheck', 'Look check rounds (0-2)', config.motionCheck, { type: 'number' })];
    case 'chatgpt': return [prompt('exec:text', 'Prompt', config.text),
      tech('exec:chatgptModel', 'ChatGPT model', config.chatgptModel, { required: true })];
    case 'run': return [tech('exec:command', 'Program', config.command, { required: true }),
      tech('exec:args', 'Arguments (one per line)', config.args, { type: 'long text' }),
      tech('exec:cwd', 'Run in folder', config.cwd),
      tech('exec:timeout', 'Time limit (seconds)', config.timeout, { type: 'number' })];
    case 'http': {
      const parsed = readBody(config.body);
      const read = (part) => { const path = parsed && bodyPath(parsed, part); return path ? path.reduce((at, key) => at[key], parsed) : null; };
      const bodyPrompt = read('prompt');
      const bodyModel = read('model');
      return [...(bodyPrompt === null ? [] : [prompt('body:prompt', 'Prompt', bodyPrompt)]),
        ...(bodyModel === null ? [] : [tech('body:model', 'AI model', bodyModel, { required: true })]),
        tech('exec:url', 'Address', config.url, { required: true }),
        tech('exec:body', 'Request', config.body, { type: 'long text' }),
        tech('exec:timeout', 'Time limit (seconds)', config.timeout, { type: 'number' })];
    }
    default: return [];
  }
}

/** Every box on a step's card, in order. A box with `advanced` belongs on the Advanced tab. */
export function cardFields(data) {
  if (data.stepType === 'end') return [];
  const config = executionConfig(data);
  const details = detailFields(data, config);
  const hasPromptDetail = details.some((f) => f.prompt && !f.advanced);
  return [...actionFields(data, config, hasPromptDetail), ...details,
    { id: 'description', label: 'Notes', type: 'long text', value: data.description ?? '', advanced: true }];
}

/** A box that must have an answer and has none. */
export const isMissing = (field) => !!field.required && !String(field.value ?? '').trim();

/** The change to a step's data when a card box is edited. */
export function applyCardField(data, id, value) {
  const field = cardFields(data).find((f) => f.id === id);
  if (!field) return {};
  const next = value === '' && field.blank !== undefined ? field.blank : value;
  if (id === 'description') return { description: next };
  const [kind, key] = id.split(':');
  const index = Number(key);
  const config = executionConfig(data);
  const execution = (patch) => ({ execution: { ...data.execution, ...patch } });
  const list = (items, name) => items.map((item, i) => i === index ? { ...item, [name]: next } : item);
  switch (kind) {
    case 'detail': return { details: list(data.details, 'value') };
    case 'field': return execution({ fields: list(config.fields, 'value') });
    case 'var': return execution({ variables: list(config.variables, 'value') });
    case 'assign': return execution({ assignments: list(config.assignments, 'value') });
    case 'exec': return execution({ [key]: field.type === 'number' ? Number(next) : next });
    case 'body': {
      const parsed = readBody(config.body);
      const path = parsed && bodyPath(parsed, key);
      if (!path) return {};
      path.slice(0, -1).reduce((at, part) => at[part], parsed)[path.at(-1)] = next;
      return execution({ body: JSON.stringify(parsed, null, 2) });
    }
    default: return {};
  }
}

/** The answers already on a Screen step's card, or null while any is missing or must be read from this PC. */
export function cardAnswers(screen) {
  if (!screen || screen.input) return null;
  if (screen.fields.some((f) => f.source || !String(f.value ?? '').trim())) return null;
  return { id: screen.id, answers: Object.fromEntries(screen.fields.map((f) => [f.name, f.value])) };
}
