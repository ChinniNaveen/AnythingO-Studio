// Motion Short (issue #61): a writer model turns an idea into a story and one page that draws every frame in code
// (window.seek), with its sound made in code (window.sound). electron/motion-render.mjs then renders the page to an mp4.
// The writer works with any model from Plugins; the page is checked here and once more by actually rendering it, and a
// broken page goes back to the writer once with the reason. The prompt is explained in docs/guides/motion-short.md.
import { MODEL_PROFILES, priceText } from './model-profiles.mjs';
import { parseNarration } from './motion-sound.mjs';
import { CHECK_ROUNDS, LOGO_RULE, captionRule, postFromReply } from './motion-check.mjs';
import { formatMotionShortStyleLock } from './forensic-style.mjs';

export const MOTION_FORMATS = [
  { value: 'vertical', label: 'Vertical 1080x1920 (YouTube Shorts, Reels)', width: 1080, height: 1920 },
  { value: 'wide', label: 'Wide 1920x1080 (YouTube)', width: 1920, height: 1080 },
];
export const motionFormat = (value) => MOTION_FORMATS.find((f) => f.value === value) || MOTION_FORMATS[0];
export const SHORTEST = 15;
export const LONGEST = 60;

export const MOTION_WRITERS = [
  { value: 'claude:claude-opus-5-5', label: 'Claude Opus 5.5 (best pictures and story)' },
  { value: 'claude:claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (good, cheaper)' },
  { value: 'openrouter:YOUR_OPENROUTER_MODEL', label: 'OpenRouter (Kimi K3.1 Pro and others): write the model name' },
  { value: 'gemini:gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
  { value: 'openai:YOUR_OPENAI_MODEL', label: 'OpenAI: write the model name' },
  { value: 'ollama:YOUR_OLLAMA_MODEL', label: 'Ollama on this PC (free; small models often fail)' },
  { value: 'sarvam:sarvam-105b-conversations', label: 'Sarvam 105B' },
  { value: 'chatgpt:YOUR_CHATGPT_MODEL', label: 'ChatGPT account: write the model name' },
];
// Every writer Plugins has a key for. "Other" in the step takes any model name from any of them.
const PROVIDERS = ['claude', 'openrouter', 'gemini', 'openai', 'sarvam', 'ollama', 'chatgpt'];

/** "openrouter:moonshotai/kimi" -> { provider, model }. */
export function parseWriter(value) {
  const text = String(value ?? '').trim();
  const at = text.indexOf(':');
  const provider = at > 0 ? text.slice(0, at) : '';
  const model = at > 0 ? text.slice(at + 1).trim() : '';
  if (!PROVIDERS.includes(provider) || !model) throw new Error('Choose who writes the Short, like claude:claude-opus-5-5.');
  if (/^YOUR_/.test(model)) throw new Error(`Write the ${provider} model name in place of ${model}.`);
  return { provider, model };
}

/** The rules every page must follow; the look check (src/motion-check.mjs) sends them again with the page. */
export function pageRules({ format, voice = false, music = false, captions = '', logo = false, styleJson = null, brandKit = null } = {}) {
  const { width, height, value } = motionFormat(format);
  const vertical = value === 'vertical';
  const styleRule = formatMotionShortStyleLock(styleJson || brandKit?.styleJson || null);
  const extra = [captionRule(captions), logo ? LOGO_RULE : '', styleRule].filter(Boolean);
  return [
    `You make a ${SHORTEST}-${LONGEST} second video as ONE self-contained HTML page that draws every frame in code.`,
    `1. One <canvas width="${width}" height="${height}">. Set window.DUR (seconds). window.seek(t) clears and draws the whole moment t from scratch: the same t always gives the same picture. No timers, requestAnimationFrame, Date or Math.random (use a seeded random such as mulberry32).`,
    `2. window.sound(sampleRate) returns [left, right] Float32Arrays of DUR*sampleRate samples from -1 to 1. Build ${music ? 'only sound effects (whooshes, hits, ambience; NO music, a music model adds it)' : 'music and effects'} from sine waves, envelopes and filtered noise. No audio files.`,
    '3. No network at all: no web addresses, fetch, images, fonts or scripts from outside. Fonts: Georgia, Arial or Consolas. For 3D scenes, Three.js is bundled offline via <script type="module">import * as THREE from \'three\';</script> (pass { antialias: true, preserveDrawingBuffer: true } and render synchronously inside window.seek(t)). For 2D timelines, superposed springs, campaign variants, and hand-drawn sketch graphics, vendored MIT libs are bundled offline at ./__studio-libs/anime.min.js, ./__studio-libs/rough.js, and ./__studio-libs/motion-kit.js (exposing window.MotionKit v1.1: createSeekTimeline, createRough, withRevealClip, twoEdgeRect, springStep, springSuperpose, springFollow, springStretchRect, resolveCampaignVariant, listCampaignVariants, and optional window.CAMPAIGN — drive everything from window.seek(t) with fixed seeds).',
    `4. Story: a hook in the first 1.5 s, at most 6 short captions that never overlap${vertical ? ', kept between 20% and 80% of the height (the phone app covers the top and bottom)' : ''}, a payoff, and ${logo ? 'an end card (below)' : 'an ending that leads back into the first frame so it loops'}.`,
    '5. Look & motion: one big clear subject, depth, glow/soft bloom, grounded contact shadows, slow eased camera moves (avoid robotic linear interpolation; use anticipation and settle). Never flash the whole screen more than 3 times a second.',
    ...(voice ? ['6. A narrator speaks over the video. Each caption shows the words being spoken, at the same time. Speak at most 2.5 words a second, start by 0.5 s, finish 2 s before the end.'] : []),
    ...extra.map((rule, i) => `${6 + voice + i}. ${rule}`),
  ].join('\n');
}

export function motionMessages({ idea, seconds, format, voice = false, music = false, captions = '', logo = false, styleJson = null, brandKit = null }) {
  const { width, height, value } = motionFormat(format);
  const system = [pageRules({ format, voice, music, captions, logo, styleJson, brandKit }),
    `Reply with exactly ${2 + voice + music} fenced blocks and nothing else: \`\`\`markdown (title, logline, timed beats, and as its last line POST: then one line of JSON for YouTube: {"title": "under 70 characters, makes people curious", "description": "2-3 sentences", "hashtags": [5, the first #Shorts], "tags": [up to 10 search words], "thumbnail": ["2 short lines", "for the thumbnail headline"], "thumbAt": seconds of the most striking frame}) then \`\`\`html (the page)${
      voice ? ', then ```voice (one spoken line per caption, as: start seconds | words)' : ''}${music ? ', then ```music (one line for a music model: genre, mood, instruments, tempo, no vocals)' : ''}.`,
  ].join('\n');
  const user = `Idea: ${String(idea).trim()}\nLength: ${seconds} seconds.\nFormat: ${value === 'vertical' ? 'vertical' : 'wide'} ${width}x${height}.`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/** The writer's reply -> { story, html }. Takes the fenced blocks, or a bare page if the model left the fences out. */
export function parseMotionReply(text) {
  const reply = String(text ?? '');
  const fenced = (lang) => new RegExp('```' + lang + '[^\\n]*\\n([\\s\\S]*?)```', 'i').exec(reply)?.[1]?.trim() || '';
  let html = fenced('html');
  if (!html) html = /<!doctype html[\s\S]*<\/html>|<html[\s\S]*<\/html>/i.exec(reply)?.[0] || '';
  const story = fenced('markdown') || fenced('md') || reply.split(/```html|<!doctype html|<html/i)[0].replace(/```\w*/g, '').trim();
  return { story, html, voice: fenced('voice'), music: fenced('music').split('\n')[0].trim() };
}

/** What is wrong with a page before it is even tried. An empty list means it may render. */
export function pageProblems(html) {
  const page = String(html ?? '');
  const problems = [];
  if (!page.trim()) return ['The reply had no HTML page.'];
  if (!/<canvas/i.test(page)) problems.push('The page has no <canvas>.');
  if (!/\bseek\b/.test(page)) problems.push('The page does not set window.seek(t).');
  if (!/\bDUR\b/.test(page)) problems.push('The page does not set window.DUR.');
  const withoutNamespaces = page.replace(/https?:\/\/www\.w3\.org\/[^\s'"`)]*/g, '');
  if (/https?:\/\//i.test(withoutNamespaces) || /\b(fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|importScripts|import\s*\()/.test(page)) problems.push('The page uses the network; it must not.');
  if (/\b(setTimeout|setInterval|requestAnimationFrame)\s*\(/.test(page)) problems.push('The page uses timers; seek(t) must draw each moment by itself.');
  if (/Math\.random\s*\(/.test(page)) problems.push('The page uses Math.random; use a seeded random so the same t gives the same picture.');
  return problems;
}

/** The HTTP request for one writer turn, or null for the ChatGPT account (its own connection). Long answers: no JSON mode. */
export function writerRequest(value, messages) {
  const { provider, model } = parseWriter(value);
  const system = messages.find((m) => m.role === 'system')?.content ?? '';
  const chat = messages.filter((m) => m.role !== 'system');
  // A message may carry pictures (the look check's contact sheet): { images: [{ mime, data (base64) }] }. Each company wants them its own way.
  const pics = (m) => m.images || [];
  const plain = (list) => list.map(({ role, content }) => ({ role, content }));
  const openaiStyle = (list) => list.map((m) => (pics(m).length ? { role: m.role, content: [{ type: 'text', text: m.content },
    ...pics(m).map((p) => ({ type: 'image_url', image_url: { url: `data:${p.mime};base64,${p.data}` } }))] } : { role: m.role, content: m.content }));
  switch (provider) {
    case 'claude': return { url: 'https://api.anthropic.com/v1/messages', method: 'POST', timeout: 600, provider: 'claude',
      body: JSON.stringify({ model, max_tokens: 32000, system, messages: chat.map((m) => (pics(m).length ? { role: m.role, content: [
        ...pics(m).map((p) => ({ type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } })), { type: 'text', text: m.content }] } : { role: m.role, content: m.content })) }) };
    case 'openrouter': return { url: 'https://openrouter.ai/api/v1/chat/completions', method: 'POST', timeout: 600, provider: 'openrouter',
      body: JSON.stringify({ model, messages: openaiStyle(messages), max_tokens: 32000 }) };
    case 'openai': return { url: 'https://api.openai.com/v1/chat/completions', method: 'POST', timeout: 600, provider: 'openai',
      body: JSON.stringify({ model, messages: openaiStyle(messages) }) };
    case 'sarvam': return { url: 'https://api.sarvam.ai/v1/chat/completions', method: 'POST', timeout: 600, provider: 'sarvam',
      body: JSON.stringify({ model, messages: plain(messages), max_tokens: 32000 }) };
    case 'gemini': return { url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, method: 'POST', timeout: 600,
      provider: 'gemini', body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] },
        contents: chat.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content },
          ...pics(m).map((p) => ({ inline_data: { mime_type: p.mime, data: p.data } }))] })) }) };
    case 'ollama': return { url: 'http://localhost:11434/api/chat', method: 'POST', timeout: 1800,
      body: JSON.stringify({ model, messages: messages.map((m) => ({ role: m.role, content: m.content, ...(pics(m).length ? { images: pics(m).map((p) => p.data) } : {}) })),
        stream: false, options: { temperature: 0.6, num_ctx: 32768 } }) };
    default: return null;
  }
}

export function writerText(value, response) {
  const { provider } = parseWriter(value);
  const text = provider === 'ollama' ? response?.message?.content
    : provider === 'claude' ? response?.content?.filter?.((part) => part.type === 'text').map((part) => part.text).join('')
      : provider === 'gemini' ? response?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('')
        : provider === 'chatgpt' ? response
          : response?.choices?.[0]?.message?.content;
  if (typeof text !== 'string' || !text) throw new Error(`The ${provider} writer gave no answer.`);
  return text;
}

/** About how many tokens one try uses: the prompt, and a page that grows with the length. */
export const writerTokens = (seconds) => ({ input: 1500, output: 3000 + Math.round(Number(seconds) * 300) });

/** Words for the cost before the run, from the model's price in MODEL_PROFILES when there is one. */
export function writerCostText(value, seconds, checks = 0) {
  let parsed;
  try { parsed = parseWriter(value); } catch { return 'Choose who writes it to see the cost.'; }
  if (parsed.provider === 'ollama') return 'Free: it runs on this PC.';
  if (parsed.provider === 'chatgpt') return 'Uses your ChatGPT plan.';
  const { input, output } = writerTokens(seconds);
  const profile = MODEL_PROFILES.find((p) => p.id === parsed.model);
  const price = profile?.price?.text || '';
  const match = /\$([\d.]+) in, \$([\d.]+) out, per million tokens/.exec(price);
  if (!match) return `About ${Math.round((input + output) / 1000)}k tokens a try (up to 2 tries); price not known for ${parsed.model}.`;
  const usd = (input * Number(match[1]) + output * Number(match[2])) / 1e6;
  // A look check sends the page and the contact sheet (about 1,600 tokens) and gets the whole page back.
  const check = ((input + output + 1600) * Number(match[1]) + output * Number(match[2])) / 1e6;
  const rounds = Math.max(0, Math.min(CHECK_ROUNDS, Number(checks) || 0));
  return `About $${usd.toFixed(2)} a try, up to $${(usd * 2).toFixed(2)} if it has to fix the page (${parsed.model}, ${priceText(profile)}).${
    rounds ? ` The look check adds up to $${(check * rounds).toFixed(2)} (${rounds} round${rounds === 1 ? '' : 's'}).` : ''}`;
}

/**
 * Asks the writer, checks the page and tries it. A page that is wrong (pageProblems) or fails when tried (tryPage throws)
 * goes back to the writer once with the reason. ask(messages) -> reply text; tryPage(html) -> result of rendering.
 * Returns { story, html, result, tries }.
 */
export async function writeMotionShort({ idea, seconds, format, voice = false, music = false, captions = '', logo = false, styleJson = null, brandKit = null, ask, tryPage, onProgress = () => {} }) {
  if (!String(idea ?? '').trim()) throw new Error('Write the idea for the Short.');
  const length = Number(seconds);
  if (!(length >= SHORTEST && length <= LONGEST)) throw new Error(`The Short must be ${SHORTEST} to ${LONGEST} seconds long.`);
  const messages = motionMessages({ idea, seconds: length, format, voice, music, captions, logo, styleJson, brandKit });
  for (let tries = 1; ; tries++) {
    onProgress(tries === 1 ? 'Writing the story and the page' : 'Fixing the page');
    const reply = await ask(messages);
    const parts = parseMotionReply(reply);
    const { story, html } = parts;
    const lines = voice ? parseNarration(parts.voice) : [];
    let problem = [...pageProblems(html),
      ...(voice && !lines.length ? ['The reply had no ```voice block with timed lines (start seconds | words).'] : []),
      ...(music && !parts.music ? ['The reply had no ```music block describing the music.'] : [])].join(' ');
    let result = null;
    if (!problem) {
      onProgress('Making the video');
      try { result = await tryPage(html); }
      catch (error) { if (!isPageError(error)) throw error; problem = String(error?.message || error); }
    }
    if (!problem) return { story: story.replace(/^\s*\**POST:?\**\s*\{.*\}\s*$/im, '').trim(), html, result, tries, lines, music: parts.music, post: postFromReply(reply, story, length) };
    if (tries >= 2) throw new Error(`The writer's page still doesn't work after one fix: ${problem}`);
    messages.push({ role: 'assistant', content: reply }, { role: 'user', content: `The page failed: ${problem}\nFix it and send every block again, complete.` });
  }
}

/** Errors that mean the page itself is wrong (worth one fix by the writer), not that the PC or ffmpeg failed. */
export const isPageError = (error) => /window\.seek|window\.DUR|no canvas|took longer than|did not give a picture|length \(window\.DUR\)|Script failed|is not defined|is not a function|Cannot read|Unexpected token|SyntaxError|ReferenceError|TypeError/i
  .test(String(error?.message || error));
