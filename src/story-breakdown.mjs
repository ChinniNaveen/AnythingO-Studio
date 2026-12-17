// Story breakdown: an AI model reads one scene of a script and splits it into one-action shots, written as shot cards
// with the film bible's own names for people and places. Works with any model Flows can call (local Ollama or a plugin).
// Nothing here is specific to one film.
import { agentModelRequest, parseAgentModel } from './agent.mjs';
import { SHOT_CARD_HEADINGS } from './shot-card.mjs';

/** Splits a script into scenes on headings like "SCENE 14", "## Scene 14: The tanker", "14. INT. FLAT - NIGHT". */
export function splitScenes(script) {
  const lines = String(script ?? '').split(/\r?\n/);
  const heading = /^\s*(?:#+\s*)?(?:\*\*)?\s*(?:scene\s+(\d+[a-z]?)|(\d+[a-z]?)[.)]\s+(?=(?:int|ext|i\/e)\b))\s*[:.—–-]*\s*(.*?)(?:\*\*)?\s*$/i;
  const scenes = [];
  for (const line of lines) {
    const m = line.match(heading);
    if (m) scenes.push({ scene: (m[1] || m[2]).toUpperCase(), title: m[3].replace(/\*+/g, '').trim(), lines: [] });
    else if (scenes.length) scenes.at(-1).lines.push(line);
  }
  if (!scenes.length && String(script ?? '').trim()) return [{ scene: '1', title: '', text: String(script).trim() }];
  return scenes.map(({ lines: l, ...s }) => ({ ...s, text: l.join('\n').trim() }));
}

const list = (bible, kind) => Object.entries(bible?.[kind] || {}).map(([key, v]) => `- ${v.name || key}${v.description ? `: ${String(v.description).slice(0, 160)}` : ''}`).join('\n');

/** The messages asking the model for this scene's shots as JSON. */
export function breakdownMessages(scene, bible = {}, { maxSeconds = 5 } = {}) {
  const system = `You are a film's first assistant director. Split one scene into shots for an AI video model.
Rules:
- One action per shot. The video model can animate one thing in ${maxSeconds} seconds or less, so split anything longer.
- Use exactly these names for people: ${Object.values(bible.characters || {}).map((c) => c.name).filter(Boolean).join(', ') || 'the names in the script'}. Name everyone visible; say "nobody else" when the frame is empty of others.
- Use these place names where they fit: ${Object.values(bible.locations || {}).map((l) => l.name).filter(Boolean).join(', ') || 'the places in the script'}.
- Write what the camera sees, in plain present tense. Dialogue goes only in "dialogue", as Name: "line".
- Keep the script's order and keep every line of dialogue.
Reply with one JSON object only: {"shots": [{"title", "location", "time", "lighting", "characters", "start", "action", "dialogue", "emotion", "camera", "cameraMove", "duration", "end", "sound", "avoid"}]}. "duration" is seconds as a number.`;
  const user = `Scene ${scene.scene}${scene.title ? `: ${scene.title}` : ''}\n\nPeople in the film bible:\n${list(bible, 'characters') || '(none yet)'}\n\nPlaces:\n${list(bible, 'locations') || '(none yet)'}\n\nScene text:\n${scene.text}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/** The HTTP request for one breakdown, with room for a long answer. */
export function breakdownRequest(modelValue, messages) {
  const call = agentModelRequest(modelValue, messages);
  if (!call) return null;
  const body = JSON.parse(call.body);
  const { provider } = parseAgentModel(modelValue);
  if (provider === 'claude' || provider === 'sarvam') body.max_tokens = 8000;
  // think: false stops thinking models (Qwen3.5 and similar) writing out their reasoning before the answer.
  if (provider === 'ollama') { body.options = { ...body.options, num_ctx: 16384 }; body.think = false; }
  return { ...call, timeout: 600, body: JSON.stringify(body) };
}

/** Reads the model's answer into shots, numbered 14.1, 14.2, … Forgiving about code fences and stray text. */
export function parseBreakdown(text, scene) {
  const raw = String(text ?? '');
  const start = raw.indexOf('{'); const end = raw.lastIndexOf('}');
  let data;
  try { data = JSON.parse(raw.slice(start, end + 1)); } catch { throw new Error('The AI did not answer with shots. Try again, or try a bigger model.'); }
  const shots = Array.isArray(data) ? data : data.shots;
  if (!Array.isArray(shots) || !shots.length) throw new Error('The AI found no shots in this scene.');
  const str = (v) => (Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v)).trim();
  return shots.map((s, i) => ({
    number: `${scene}.${i + 1}`, title: str(s.title) || `Shot ${i + 1}`, location: str(s.location), timeWeather: str(s.time ?? s.timeWeather),
    lighting: str(s.lighting), characters: str(s.characters), start: str(s.start), action: str(s.action), dialogue: str(s.dialogue),
    emotion: str(s.emotion), camera: str(s.camera), cameraMove: str(s.cameraMove) || 'static',
    duration: String(Math.min(5, Math.max(1, Math.round(Number.parseFloat(s.duration) || 4)))), end: str(s.end), sound: str(s.sound), avoid: str(s.avoid),
  }));
}

/** One shot as shot-card text, in the same headings Flows reads back. */
export function shotCardText(shot) {
  const value = { ...shot, shot: `${shot.number} — ${shot.title}`, takes: '2' };
  return SHOT_CARD_HEADINGS.map(([key, heading]) => `${heading}: ${value[key] ?? ''}`.trimEnd()).join('\n') + '\n';
}

/** File name for a card: "14.3 — The wall falls" → "14.3-the-wall-falls.md". */
export const cardFileName = (shot) => `${shot.number}-${shot.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'shot'}.md`;

/** Ollama's /api/tags answer as [value, label] choices, leaving out models already in `known` and embedding-only models. */
export function ollamaChoices(tags, known = []) {
  const have = new Set(known.map(([v]) => v));
  return (Array.isArray(tags?.models) ? tags.models : [])
    .map((m) => String(m?.name || m?.model || ''))
    .filter((name) => name && !/embed/i.test(name) && !have.has(`ollama:${name}`))
    .map((name) => [`ollama:${name}`, `Free, on this PC (Ollama ${name.replace(/^hf\.co\/[^/]+\//, '')})`]);
}
