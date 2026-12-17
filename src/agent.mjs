// AI agent step: a model works toward a goal by choosing tools one at a time until it gives a final answer.
// The model is asked to reply with one JSON object per turn, which works with small local models too.

export const AGENT_TOOL_OPTIONS = [
  { value: 'ask', label: 'Ask me questions', hint: 'Pauses the run and shows the question in the run panel.' },
  { value: 'web', label: 'Read web pages', hint: 'Fetches a web address and reads the text.' },
  { value: 'programs', label: 'Run programs on this PC', hint: 'Asks for your approval before every program it runs.' },
];

export const AGENT_MODEL_SUGGESTIONS = [
  { value: 'ollama:qwen2.5:3b', label: 'Ollama on this PC: qwen2.5:3b (free)' },
  { value: 'openai:gpt-4o-mini', label: 'OpenAI: gpt-4o-mini' },
  { value: 'sarvam:sarvam-105b-conversations', label: 'Sarvam: sarvam-105b-conversations' },
  { value: 'claude:YOUR_CLAUDE_MODEL', label: 'Claude: write the model name' },
  { value: 'gemini:YOUR_GEMINI_MODEL', label: 'Gemini: write the model name' },
  { value: 'chatgpt:YOUR_CHATGPT_MODEL', label: 'ChatGPT account: write the model name' },
];

const PROVIDERS = ['ollama', 'openai', 'sarvam', 'claude', 'gemini', 'chatgpt'];

/** Splits "ollama:qwen2.5:3b" into the provider and model name. */
export function parseAgentModel(value) {
  const text = String(value ?? '').trim();
  const at = text.indexOf(':');
  const provider = at > 0 ? text.slice(0, at) : '';
  const model = at > 0 ? text.slice(at + 1).trim() : '';
  if (!PROVIDERS.includes(provider) || !model) {
    throw new Error('Choose the agent\'s AI model, like ollama:qwen2.5:3b or openai:gpt-4o-mini.');
  }
  if (/^YOUR_/.test(model)) throw new Error(`Write the ${provider} model name in place of ${model}.`);
  return { provider, model };
}

/** A tool name the model can type, made from a step title: "Make a picture!" -> "make_a_picture". */
export function toolName(title, taken = new Set()) {
  const base = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'step';
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
  taken.add(name);
  return name;
}

export function agentSystemPrompt(tools) {
  const list = tools.length
    ? tools.map((tool) => `- ${tool.name}: ${tool.description} Input: ${tool.input}`).join('\n')
    : '- (no tools: answer from what you know and the input)';
  return [
    'You are an AI agent inside AnythingO Studio, a workflow app. Work toward the goal one step at a time.',
    'Reply with exactly ONE JSON object and nothing else.',
    'To use a tool: {"thought": "<one short sentence>", "tool": "<tool name>", "input": <input for the tool>}',
    'When the goal is done: {"thought": "<one short sentence>", "final": "<the finished result>"}',
    '',
    'Tools:',
    list,
    '',
    'Rules: use only the tools above, one per reply. Never invent a tool result; wait for it.',
    'Finish with "final" as soon as the goal is met.',
  ].join('\n');
}

function firstJsonObject(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

/** Reads one model reply: { thought, tool, input } or { thought, final }. Plain text counts as the final answer;
 * JSON with neither a tool nor a final answer comes back as { thought, invalid: true } so the model can be asked again.
 * `toolNames` lets a reply name the tool as a key, like {"ask_user": {"question": "..."}}, which small models often do. */
export function parseAgentReply(text, toolNames = []) {
  const raw = String(text ?? '').trim();
  const json = firstJsonObject(raw);
  if (!json || typeof json !== 'object') return { thought: '', final: raw };
  const thought = String(json.thought ?? json.reasoning ?? '').trim();
  const final = json.final ?? json.answer ?? json.result;
  const named = String(json.tool ?? json.action ?? json.tool_name ?? '').trim();
  if (named && named !== 'final') return { thought, tool: named, input: json.input ?? json.args ?? json.arguments ?? json.parameters ?? '' };
  if (final !== undefined) {
    // {"final": {"logline": "..."}}: one text inside an object is the answer itself.
    const values = final && typeof final === 'object' && !Array.isArray(final) ? Object.values(final) : [];
    return { thought, final: values.length === 1 && typeof values[0] === 'string' ? values[0] : final };
  }
  const keyed = toolNames.find((name) => Object.hasOwn(json, name));
  if (keyed) return { thought, tool: keyed, input: json[keyed] };
  return { thought, invalid: true };
}

/** HTTP request for one model turn. Returns null for the ChatGPT account, which has its own connection. */
export function agentModelRequest(modelValue, messages) {
  const { provider, model } = parseAgentModel(modelValue);
  const system = messages.find((m) => m.role === 'system')?.content ?? '';
  const chat = messages.filter((m) => m.role !== 'system');
  switch (provider) {
    case 'ollama':
      return { url: 'http://localhost:11434/api/chat', method: 'POST', timeout: 300,
        body: JSON.stringify({ model, messages, stream: false, format: 'json', options: { temperature: 0.2 } }) };
    case 'openai':
      return { url: 'https://api.openai.com/v1/chat/completions', method: 'POST', timeout: 120, provider: 'openai',
        body: JSON.stringify({ model, messages, response_format: { type: 'json_object' } }) };
    case 'sarvam':
      return { url: 'https://api.sarvam.ai/v1/chat/completions', method: 'POST', timeout: 120, provider: 'sarvam',
        body: JSON.stringify({ model, messages, max_tokens: 1024 }) };
    case 'claude':
      return { url: 'https://api.anthropic.com/v1/messages', method: 'POST', timeout: 120, provider: 'claude',
        body: JSON.stringify({ model, max_tokens: 1024, system, messages: chat }) };
    case 'gemini':
      return { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, method: 'POST', timeout: 120,
        provider: 'gemini', body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] },
          contents: chat.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
          generationConfig: { responseMimeType: 'application/json' } }) };
    default:
      return null;
  }
}

/** The reply text inside a provider's response. */
export function agentModelText(modelValue, response) {
  const { provider } = parseAgentModel(modelValue);
  const text = provider === 'ollama' ? response?.message?.content
    : provider === 'claude' ? response?.content?.find?.((part) => part.type === 'text')?.text
      : provider === 'gemini' ? response?.candidates?.[0]?.content?.parts?.[0]?.text
        : provider === 'chatgpt' ? response
          : response?.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new Error(`The ${provider} model gave no answer.`);
  return text;
}

/** One transcript as plain text, for connections that take a single prompt. */
export const flattenMessages = (messages) => messages.map((m) => `${m.role.toUpperCase()}:\n${m.content}`).join('\n\n');
