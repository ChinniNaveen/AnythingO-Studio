// Studio's chat panel: the person types, an AI answers with Studio's own film tools (the same list the plugin gives Claude
// Code and Codex). Two brains: Claude Code on this PC (claude -p, with Studio's plugin as its only tool server) or a Qwen
// model in Ollama (free, on this PC, through Ollama's tool calling). Everything here is plain logic; main.cjs runs it.

/** What the AI is told before the person's words. */
export function chatSystem({ page = '', film = '', memory = [] } = {}) {
  const remembered = memory.length ? memory.map((item) => item.text.replace(/[.!]?$/, '.')).join(' ') : '';
  return [
    'You are the chat panel inside AnythingO Studio, a desktop app for making films with AI on this PC.',
    page === '3D Studio' ? '' : film ? `The open film is in ${film}.` : 'No film is open yet.',
    page ? `The person is looking at the ${page} page.` : '',
    remembered && `The film's project brain (what the person decided and learned; follow it): ${remembered}`,
    page === '3D Studio' && 'For a 3D request use studio3d_context first. Use only its scene ID and revision for edits. Ask which object if the target is ambiguous. Report stand-ins honestly. Group commands in one reversible batch where possible. Do not use file tools for 3D scene edits.',
    page !== '3D Studio' && 'Use the anythingo-studio tools to look at the film and change it: list_shots, check_plan, set_shot, remake_list and the rest. Look before you answer a question about a shot.',
    'Tools that use the graphics card or money (start_scene, make_pictures, start_overnight, remake_shots) make Studio ask the person with an Allow button. Say what you are about to start and why, then call it. If they say no, accept that.',
    'This is fiction film-making. Stories can be dark: blood, wounds, fights, deaths, war and crime are normal parts of a film, the same as in any film made for cinema. Help with those scenes and their picture and video prompts like any other scene, and describe them the way a film crew would.',
    'Answer in short, plain sentences, the way you would talk to a filmmaker, not a programmer. No code, no JSON, no file paths unless asked.',
  ].filter(Boolean).join(' ');
}

/** The MCP settings that give Claude Code only Studio's plugin, run with Studio's own program as Node. */
export function chatMcpConfig({ node, server, dataDir, electron = true }) {
  return { mcpServers: { 'anythingo-studio': { command: node, args: [server, '--client', 'chat'], env: { ...(electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}), ANYTHINGO_DATA_DIR: dataDir } } } };
}

/** claude -p arguments for one turn. Only Studio's tools and Read (to look at frame pictures) are allowed. */
export function claudeChatArgs({ text, sessionId = '', mcpFile, system, sceneOnly = false }) {
  const args = ['-p', String(text), '--output-format', 'stream-json', '--verbose', '--mcp-config', mcpFile, '--strict-mcp-config',
    '--allowedTools', 'mcp__anythingo-studio__*', ...(sceneOnly ? [] : ['Read']), '--append-system-prompt', system];
  if (sceneOnly) args.push('--tools', '');
  if (sessionId) args.push('--resume', sessionId);
  return args;
}

const TOOL_WORDS = {
  studio_status: 'Checking Studio', studio_batch: 'Running a batch edit', list_scenes: 'Reading the scenes', estimate_scene: 'Working out the cost', start_scene: 'Starting a scene',
  film_plan_format: 'Reading the plan format', create_film: 'Creating the film', add_media: 'Bringing media into the film', what_runs_unattended: 'Checking what runs by itself', stop: 'Stopping',
  read_morning_report: 'Reading the morning report', list_shots: 'Looking at the shots', check_plan: 'Checking the plan', set_shot: 'Changing a shot', set_shot_frames: 'Setting a shot\'s pictures', set_shot_note: 'Writing a card note', add_scene: 'Adding a scene', add_shot: 'Adding a shot', remove_shot: 'Taking a shot off the board', story_changes: 'Checking what the story changes touch', lines_need_voices: 'Checking which lines need voices', set_character_voice: 'Picking a voice',
  set_picture_size: 'Setting the picture size and shape', make_pictures: 'Making the pictures', start_overnight: 'Starting the night', remake_list: 'Reading the re-make list',
  remake_shots: 'Re-making shots', finish_film: 'Finishing the film', Read: 'Looking at a picture',
  cut_list: 'Listing the cuts', cut_new: 'Starting a cut', cut_read: 'Reading the cut', cut_edit: 'Editing the cut', cut_undo: 'Undoing a cut edit',
  cut_redo: 'Redoing a cut edit', cut_frame: 'Looking at a frame of the cut', cut_export: 'Exporting the cut', cut_export_status: 'Checking the export', cut_export_stop: 'Stopping the export',
  cut_from_film: 'Making a cut from the film', cut_thumbnail: 'Making a thumbnail', cut_audit: 'Auditing the cut', cut_search_footage: 'Searching the footage',
  cut_hybrid_retime: 'Fitting speech and picture',
  cut_multilang_build: 'Building multi-language audio tracks', cut_multilang_verify: 'Verifying multi-language tracks',
  code_short_preview: 'Rendering 12-frame Code Short preview', code_short_render: 'Rendering and mixing Code Short', code_short_verify: 'Verifying Code Short QA',
  music_under_narration_build: 'Building under-narration score',
  sound_list: 'Looking at the sounds', add_narrator: 'Saving a narrator', narrate: 'Narrating the script', tag_narrator: 'Tagging a narrator', suggest_narrators: 'Finding voices that fit the story', make_voice: 'Speaking a line',
  make_music: 'Making music', sound_status: 'Checking the sound', sound_stop: 'Stopping the sound',
};
/** "mcp__anythingo-studio__list_shots" -> "Looking at the shots". */
export function toolWords(name) {
  const short = String(name || '').replace(/^mcp__anythingo-studio__/, '');
  return TOOL_WORDS[short] || short.replace(/_/g, ' ');
}

/** One line of claude's stream-json output -> the events the panel shows. */
export function readClaudeLine(line) {
  let msg;
  try { msg = JSON.parse(line); } catch { return []; }
  if (msg.type === 'system' && msg.subtype === 'init') return [{ kind: 'session', sessionId: msg.session_id || '' }];
  if (msg.type === 'assistant') {
    return (msg.message?.content || []).flatMap((part) => {
      if (part.type === 'text' && part.text?.trim()) return [{ kind: 'text', text: part.text }];
      if (part.type === 'tool_use' && !String(part.name).replace(/^mcp__anythingo-studio__/, '').startsWith('studio3d_')) return [{ kind: 'tool', text: toolWords(part.name) }];
      return [];
    });
  }
  if (msg.type === 'result') return [{ kind: 'done', sessionId: msg.session_id || '', error: msg.is_error ? String(msg.result || 'Claude Code stopped with an error.') : '' }];
  return [];
}

const isDedicatedVision = (name) => /(?:^|[-_./\d])vl(?::|$|\b)|llava|moondream/i.test(String(name || ''));
const isEmbeddingModel = (m) => (m?.capabilities || []).includes('embedding') || /embed/i.test(String(m?.name || ''));

/** The Ollama model for the chat: the local writer chosen in Studio if it can call tools, otherwise a Qwen that can, else any tool-capable non-VL model that fits a 12 GB card. */
export function pickChatModel(models = [], chosen = '') {
  const tools = (m) => (m.capabilities || []).includes('tools');
  const usable = (m) => tools(m) && !isDedicatedVision(m.name) && !isEmbeddingModel(m) && (m.size || 0) <= 11e9;
  const bySize = (a, b) => (b.size || 0) - (a.size || 0);
  const picked = chosen && models.find((m) => m.name === String(chosen).replace(/^ollama:/, '') && tools(m));
  const qwenOk = models.filter((m) => /qwen/i.test(m.name) && usable(m)).sort(bySize);
  const anyOk = models.filter(usable).sort(bySize);
  const best = picked || qwenOk[0] || anyOk[0];
  return best ? { name: best.name, think: (best.capabilities || []).includes('thinking') ? false : undefined } : null;
}

/** Every Ollama model the chat can use (it can call tools, isn't a dedicated vision-only or embedding model, and fits a 12 GB card), biggest first. */
export function chatModels(models = []) {
  const ok = models.filter((m) => (m.capabilities || []).includes('tools') && !isDedicatedVision(m.name) && !isEmbeddingModel(m) && (m.size || 0) <= 11e9);
  ok.sort((a, b) => (b.size || 0) - (a.size || 0));
  const family = (name) => (/deepseek|(^|[^a-z])ds-?v\d/i.test(name) ? 'DeepSeek' : /qwen/i.test(name) ? 'Qwen' : /llama/i.test(name) ? 'Llama' : /gemma/i.test(name) ? 'Gemma' : /mistral/i.test(name) ? 'Mistral' : '');
  return ok.map((m) => ({ name: m.name, size: m.size || 0, family: family(m.name), uncensored: /heretic|abliterat|uncensor/i.test(m.name) }));
}

/** A model's name for people: "hf.co/someone/Qwen3.5-9B-heretic:Q6_K" becomes "Qwen3.5-9B-heretic". */
export function modelLabel(name = '') {
  return String(name).replace(/^hf\.co\/[^/]+\//, '').replace(/:(latest|Q\d\w*|q\d\w*)$/, '') || String(name);
}

/** Studio's tools in Ollama's format. */
export const ollamaTools = (tools) => tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } }));

/**
 * The last `max` messages of a conversation, starting at one of the person's own messages, so a cut never leaves a tool
 * answer without the call it answers (OpenAI and Gemini refuse that). Works for Ollama, OpenAI and Gemini history.
 */
export function trimHistory(history, max = 40) {
  const list = Array.isArray(history) ? history.filter((m) => m && typeof m === 'object') : [];
  const said = (m) => m.role === 'user' && (typeof m.content === 'string' || (Array.isArray(m.parts) && m.parts.some((p) => typeof p?.text === 'string')));
  let start = Math.max(0, list.length - max);
  while (start < list.length && !said(list[start])) start += 1;
  return list.slice(start);
}

const clip = (value, size = 6000) => { const text = typeof value === 'string' ? value : JSON.stringify(value); return text.length > size ? `${text.slice(0, size)}… (cut)` : text; };

/**
 * One turn with Ollama: the model calls tools until it answers in words, at most `rounds` times.
 * chat(body) -> Ollama's /api/chat answer; runTool(name, args) -> result; emit(event); stopped() -> bool.
 * Returns the messages to keep for the next turn.
 */
export async function runOllamaTurn({ chat, model, messages, tools, runTool, emit, stopped = () => false, rounds = 8 }) {
  const history = [...messages];
  for (let round = 0; round < rounds && !stopped(); round += 1) {
    const body = { model: model.name, messages: history, tools: ollamaTools(tools), stream: false, options: { temperature: 0.3 } };
    if (model.think === false) body.think = false;
    const answer = await chat(body);
    const message = answer?.message || {};
    history.push({ role: 'assistant', content: message.content || '', ...(message.tool_calls ? { tool_calls: message.tool_calls } : {}) });
    const calls = message.tool_calls || [];
    if (!calls.length) { if (message.content?.trim()) emit({ kind: 'text', text: message.content.trim() }); return history; }
    for (const call of calls) {
      if (stopped()) break;
      const name = call.function?.name || '';
      let args = call.function?.arguments || {};
      if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = {}; } }
      if (!name.startsWith('studio3d_')) emit({ kind: 'tool', text: toolWords(name) });
      let result;
      try { result = tools.some((t) => t.name === name) ? await runTool(name, args) : { error: `There is no tool called ${name}.` }; } catch (error) { result = { error: String(error?.message || error) }; }
      history.push({ role: 'tool', tool_name: name, content: clip(result) });
    }
  }
  if (!stopped()) emit({ kind: 'text', text: 'I used a lot of steps and stopped there. Ask again, or ask something smaller.' });
  return history;
}

// GPT (OpenAI) and Gemini, with the person's own keys from Plugins. The same loop as Ollama, in each company's format.

/** The model to use from a company's list: the newest main GPT "mini" (cheap and good with tools), or the newest Gemini Flash. */
export function pickApiModel(provider, ids = []) {
  const version = (id) => { const m = /(\d+(?:\.\d+)?)/.exec(id); return m ? Number(m[1]) : 0; };
  const newest = (list) => [...list].sort((a, b) => version(b) - version(a) || a.length - b.length)[0] || '';
  if (provider === 'openai') {
    const main = ids.filter((id) => /^gpt-\d/.test(id) && !/audio|realtime|image|search|transcribe|tts|codex|nano|chat|instruct|\d{4}-\d{2}-\d{2}/.test(id));
    return newest(main.filter((id) => /-mini$/.test(id))) || newest(main);
  }
  const names = ids.map((id) => String(id).replace(/^models\//, ''));
  const main = names.filter((id) => /^gemini-\d/.test(id) && !/lite|image|tts|live|audio|embedding|exp|preview|thinking|\d{3}$/.test(id));
  return newest(main.filter((id) => /flash/.test(id))) || newest(main);
}

/**
 * One turn with GPT or Gemini. call(body) -> the company's answer. history is in that company's own format and comes back
 * longer. Same events and rules as runOllamaTurn.
 */
export async function runApiTurn({ provider, call, model, system, history = [], text, tools, runTool, emit, stopped = () => false, rounds = 8 }) {
  const turns = [...history];
  const useTool = async (name, args) => {
    if (!name.startsWith('studio3d_')) emit({ kind: 'tool', text: toolWords(name) });
    try { return tools.some((t) => t.name === name) ? await runTool(name, args) : { error: `There is no tool called ${name}.` }; } catch (error) { return { error: String(error?.message || error) }; }
  };
  const parse = (value) => { if (value && typeof value === 'object') return value; try { return JSON.parse(value || '{}'); } catch { return {}; } };
  if (provider === 'openai') {
    turns.push({ role: 'user', content: String(text) });
    for (let round = 0; round < rounds && !stopped(); round += 1) {
      const answer = await call({ model, messages: [{ role: 'system', content: system }, ...turns], tools: ollamaTools(tools) });
      const message = answer?.choices?.[0]?.message || {};
      turns.push({ role: 'assistant', content: message.content || null, ...(message.tool_calls?.length ? { tool_calls: message.tool_calls } : {}) });
      if (!message.tool_calls?.length) { if (message.content?.trim()) emit({ kind: 'text', text: message.content.trim() }); return turns; }
      for (const tc of message.tool_calls) {
        const result = stopped() ? { error: 'Stopped.' } : await useTool(tc.function?.name, parse(tc.function?.arguments));
        turns.push({ role: 'tool', tool_call_id: tc.id, content: clip(result) });
      }
    }
  } else {
    turns.push({ role: 'user', parts: [{ text: String(text) }] });
    const declarations = tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.inputSchema }));
    for (let round = 0; round < rounds && !stopped(); round += 1) {
      const answer = await call({ systemInstruction: { parts: [{ text: system }] }, contents: turns, tools: [{ functionDeclarations: declarations }] }, model);
      const content = answer?.candidates?.[0]?.content || { role: 'model', parts: [] };
      turns.push({ role: 'model', parts: content.parts || [] });
      const calls = (content.parts || []).filter((p) => p.functionCall);
      if (!calls.length) { const words = (content.parts || []).map((p) => p.text || '').join('').trim(); if (words) emit({ kind: 'text', text: words }); return turns; }
      const replies = [];
      for (const part of calls) {
        const result = stopped() ? { error: 'Stopped.' } : await useTool(part.functionCall.name, parse(part.functionCall.args));
        replies.push({ functionResponse: { name: part.functionCall.name, response: { result: clip(result) } } });
      }
      turns.push({ role: 'user', parts: replies });
    }
  }
  if (!stopped()) emit({ kind: 'text', text: 'I used a lot of steps and stopped there. Ask again, or ask something smaller.' });
  return turns;
}
