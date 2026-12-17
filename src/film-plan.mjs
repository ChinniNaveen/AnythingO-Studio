// A new film from one idea: the AI writes the characters, places and scenes first, then each scene's shots with every
// field filled in, so the film can be made without typing anything else. Nothing here is specific to one film.
import { parseAgentModel } from './agent.mjs';
import { breakdownRequest, splitScenes } from './story-breakdown.mjs';
import { composeLook } from './character-look.mjs';
import { DIRECTING_PLAN_RULES_TEXT } from './directing-rules.mjs';

export { splitScenes };

export const FILM_LENGTHS = [[1, '1 minute'], [3, '3 minutes'], [5, '5 minutes'], [10, '10 minutes']];
export const CLIP_SECONDS = 5;
export const FILM_STYLES = [['', 'Let the AI choose'], ['Photoreal live-action film, natural colour', 'Real film, in colour'], ['Photoreal live-action film, black and white', 'Real film, black and white'], ['3D animated film, soft light, rich colour', '3D animation'], ['Hand-drawn 2D animation, clean lines, flat colour', 'Drawn animation']];

/** How a length turns into scenes and shots. A shot is one clip of 3 or 5 seconds. */
export function filmSize(minutes) {
  const total = Math.max(1, Math.round((Number(minutes) || 1) * 60 / CLIP_SECONDS));
  const scenes = Math.max(2, Math.min(40, Math.round((Number(minutes) || 1) * (Number(minutes) <= 1 ? 2 : 1.2))));
  return { scenes, shotsPerScene: Math.max(2, Math.round(total / scenes)) };
}

// One good plan to learn from, for a different story, so its people and places never get copied.
const EXAMPLE_PLAN = 'For the level of detail wanted, here is one person, one object, one place and one scene from a different film. Learn the detail, and copy none of it. Person: "subject": "woman of 45, square face, dark brown skin, strong build, a burn scar on her right forearm", "hair": "short black curls going grey", "wardrobe": "dark green fishing jacket with brass buttons, rolled grey trousers, black rubber boots". Object: "net": "old orange fishing net with white floats". Place: "Harbour wall": "a long wall of pale stone with rusty iron rings, stacked blue crates, flat grey sea beyond". Scene: "look": "Calm.", "time": "dawn", "weather": "clear and cold", "light": "soft low sun from frame left", "wind": "light wind from the sea", "colours": "pale stone, dark green, orange, slate blue, cream". It has one person because the idea needs one, and one place in the scene.';

const OUTLINE_SHAPE = '{"description": "two sentences on what the film is about", "look": "a few words naming only the medium and colour treatment, such as Real film, natural colour. Never name light, time of day, weather, mood, people or story: each scene sets those", "characters": [{"name": "short name", "kind": "person, robot, animal or creature", "subject": "man, woman, boy or girl, then age, face, skin and build, ending with one or two features that set them apart, such as a scar or a habit, always in the same words", "hair": "length, shape, finish and colour, or empty if they have none", "wardrobe": "their usual clothes, shoes and accessories, naming the exact colour of each, such as faded khaki shirt with two chest pockets, khaki trousers, worn brown sandals", "voice": "how they sound: man, woman, boy or girl, age, pitch and manner, such as a 7-year-old girl, high and soft, a little shy", "personality": "how they feel and behave"}], "objects": [{"name": "short name", "look": "exact colour, size and material, so every picture of it matches"}], "places": [{"name": "short name", "description": "what it looks like, naming fixed things and their colours, such as old whitewashed houses with blue doors and a low stone step, so every picture of it matches"}], "scenes": [{"title": "a few words", "description": "what happens in this scene and why it matters", "place": "one place name", "look": "one short sentence on the mood here", "time": "the time of day, such as late afternoon", "weather": "such as just after rain", "light": "the main light: its source, direction and warmth, such as low warm sun from frame right", "wind": "the wind direction and strength, such as light wind from the left, or still air", "colours": "4-6 colours for this scene, such as amber, slate, moss, cream", "outfits": "empty, unless someone wears something different from their usual clothes in this scene; then one line for each such person, like Sam: wet grey hoodie, torn sleeve", "characters": ["names"]}]}';

/** The first draft of the script. */
export function scriptMessages({ name, idea, minutes }) {
  const { scenes } = filmSize(minutes);
  return [{ role: 'system', content: `You are a screenwriter helping someone write a short film that an AI will make. Write exactly ${scenes} scenes with a clear beginning, middle and end. Each scene moves the story on and never repeats an earlier one. Use only the people the idea needs, and add nobody it does not ask for. Keep to one place in a scene where you can. Start each scene with a heading on its own line, exactly like: SCENE 1: The title. Under it write what we see in plain present tense, and any dialogue as Name: "line". Use the writer's own idea and language. Reply with the script only.` },
    { role: 'user', content: `Film name: ${name}\nLength: ${minutes} minute(s)\nIdea: ${idea}` }];
}

/** A change the writer asks for. Everything else in the script stays as it is. */
export function reviseMessages(script, request) {
  return [{ role: 'system', content: 'You are a screenwriter helping someone with their short film script. Make the change they ask for and keep everything else the same. Keep the headings exactly like: SCENE 1: The title. Reply with the whole script only.' },
    { role: 'user', content: `The script:\n\n${script}\n\nThe change I want: ${request}` }];
}

/** The call for a script, which is plain writing rather than JSON. */
export function scriptRequest(modelValue, messages) {
  const call = breakdownRequest(modelValue, messages);
  if (!call) return null;
  const { format: _json, response_format: _object, ...body } = JSON.parse(call.body);
  if (body.generationConfig) { const { responseMimeType: _mime, ...settings } = body.generationConfig; body.generationConfig = settings; } // Gemini's own way of asking for JSON
  return { ...call, body: JSON.stringify(body) };
}

/** A script has scene headings. An error message or chat from the model does not. */
export const looksLikeScript = (text) => !/^\s*[{[]/.test(String(text)) && /^\s*(?:#+\s*)?(?:\*\*)?\s*scene\s+\d+/im.test(String(text));

/** Takes away code fences and chat around the script. */
export function cleanScript(answer) {
  const text = String(answer ?? '').replace(/^\s*```[a-z]*\s*$/gim, '').trim();
  const start = text.search(/^\s*(?:#+\s*)?(?:\*\*)?\s*scene\s+\d/im);
  return (start > 0 ? text.slice(start) : text).trim();
}

export function outlineMessages({ name, script, minutes, style = '' }) {
  const count = splitScenes(script).length;
  return [{ role: 'system', content: `You are a film's producer listing what a short film needs, from its script. Write exactly ${count} scenes, one for each scene in the script, in the same order and with the same titles. List everyone who appears and every place, with looks detailed enough that every picture of them matches. Use only people and places in the script, and only the people the story needs. Keep to one place in a scene where you can. Keep each scene's main light motivated by a real source and direction (never flat sourceless glow) and keep each place's floor plan fixed across angles. ${EXAMPLE_PLAN} Under "objects", list the few things the story depends on, plus any furniture or prop seen in more than one shot, each with its exact colour and material, or [] if there are none. ${style ? `The picture style is fixed: ${style}. Use exactly that as "look". ` : ''}Reply with one JSON object only, in this shape: ${OUTLINE_SHAPE}` },
    { role: 'user', content: `Film name: ${name}\nLength: ${minutes} minute(s)\n\nScript:\n${script}` }];
}

const SHOTS_SHAPE = '{"shots": [{"title": "a few words", "characters": "names of everyone visible, or none", "location": "the place", "lighting": "empty, unless the light in this shot differs from the main light of the scene", "camera": "the framing, such as Wide shot or Close-up of his hands", "cameraMove": "static, or a slow move in plain words", "emotion": "the feeling of the shot in a few words, understated, never theatrical", "brief": "what each person feels and hides, and what the viewer should feel. Not theatrical", "sound": "ambience and effects", "duration": 5, "action": "one sentence: what happens", "dialogue": [{"speaker": "name", "screen": "on-screen or voice-over", "line": "what they say", "emotion": "exactly how this line is said: the feeling, how loud and how fast, such as terrified, shouting, voice breaking", "strength": "soft, normal or strong"}], "firstFrame": "exactly what the first picture shows: where each person and thing is", "lastFrame": "exactly what the last picture shows, a clear change from the first", "mustKeep": "what must not change in this shot, such as the camera and the clothes", "setting": "inside or outside", "neverShow": "only things likely to appear by mistake, such as text, logos or extra people. Never name something that is simply elsewhere, because a named thing gets drawn", "stillPrompt": "the very first moment of the shot as a picture, naming each person", "videoPrompt": "0-2s: one movement or small face change. 2-5s: what changes by the end.", "inFrame": "who may appear, and what must not, such as only his right hand enters and his face never appears", "physics": "one short line on how hair and fabric move and settle in the wind of the scene, such as hair moves at the roots first and the tips follow, heavy knit slides with the shoulders. Write none if nothing there moves"}]}';

export function sceneMessages(outline, index, { name, shots, sceneText = '' }) {
  const scene = outline.scenes[index];
  const before = outline.scenes.slice(0, index).map((s, i) => `${i + 1}. ${s.title}: ${s.description}`).join('\n') || '(this is the first scene)';
  const after = outline.scenes[index + 1] ? `${outline.scenes[index + 1].title}: ${outline.scenes[index + 1].description}` : '(this is the last scene: end the story)';
  const people = outline.characters.map((c) => `- ${c.name}: ${c.appearance}`).join('\n') || '(nobody named)';
  const places = outline.places.map((p) => `- ${p.name}: ${p.description}`).join('\n') || '(no place named)';
  const objects = (outline.objects || []).map((o) => `- ${o.name}: ${o.look}`).join('\n') || '(none)';
  return [{ role: 'system', content: `You are a film's director writing shots for an AI video model. Write exactly ${shots} shots for this one scene, in story order.
Rules:
- One action per shot. "duration" is 3 or 5 seconds only.
- "videoPrompt" uses time marks that add up to the duration, such as "0-2s: ... 2-5s: ...". Say only what is seen and what changes between the first and last second. Never mention sound, voices or music in it. Keep it short.
- Give two or three small linked movements, not one vague verb: "walks to the window, stops, rests her fingers on the glass", never just "walks".
- A turn of the head or body stays modest and says where it stops, such as "the turn stops at her shoulder", or the model turns too far.
- "cameraMove" is one move for the clip, or static if nothing moves.
- Acting is small, never theatrical. When a face is in view, give one or two small beats in order in "videoPrompt", such as eyes meet then lower, a breath, a swallow, one corner of the mouth loosens, instead of big gestures.
- "stillPrompt" and "videoPrompt" stay plain and visible, and the feelings go only in "brief". In an over-the-shoulder or point-of-view shot, "inFrame" says exactly who may enter the frame. "inFrame" always agrees with "characters", and everyone in "characters" may appear.
- "mustKeep" names only what is visible in this shot, and never anything that moves, changes or leaves during it.
- "stillPrompt" and "videoPrompt" name each person exactly as listed, and describe what the camera sees in plain present tense. No plot, thoughts or feelings that cannot be seen.
- "firstFrame" and "lastFrame" each describe one moment, and the action of the shot happens between them. "lastFrame" says only what has changed by then, and never describes the things that stay the same. Whatever the action needs must already be in "firstFrame": if he lifts a robot from the sand, the robot starts on the sand.
- "camera" says the framing. If only part of someone shows, write it in "characters" like: Name (hand).
- Use only the listed people, objects and places, and call each object by its listed name. The scene's time, weather, main light, wind and colours are already set for every shot, so follow them and never repeat them.
- Cover only this scene, and stop where it ends. Never show what the next scene is for.
- "characters" names only who is visible in that shot. Someone only heard is written like: Name (voice).
- An over-the-shoulder shot needs both people in "characters": the one whose shoulder we see and the one we look at. With one person, use another framing.
- The camera, the movement and the last frame agree with the action: from behind never shows a face, and someone moving left ends further left.
- Never write what is absent, such as "no cars" or "without people", in any field but "neverShow": a picture model draws every thing it reads.
- Keep every line of dialogue from the scene text, word for word.
- Dialogue is short and goes only in "dialogue". Leave it [] when nobody speaks. Most shots have no dialogue.
- Directing continuity & craft: ${DIRECTING_PLAN_RULES_TEXT}
Reply with one JSON object only, in this shape: ${SHOTS_SHAPE}` },
  { role: 'user', content: `Film: ${name}. ${outline.description}\nLook: ${outline.look}\n\nPeople:\n${people}\n\nObjects:\n${objects}\n\nPlaces:\n${places}\n\nEarlier scenes:\n${before}\n\nTHIS SCENE ${index + 1}: ${scene.title}\n${scene.description}\nPlace: ${scene.place}\nMood: ${scene.look}\nTime: ${scene.setting?.time || ''}\nWeather: ${scene.setting?.weather || ''}\nMain light: ${scene.setting?.light || ''}\nWind: ${scene.setting?.wind || ''}\nColours: ${scene.setting?.colours || ''}${sceneText ? `\nScene text:\n${sceneText}` : ''}\n\nNext scene, which you must not show: ${after}` }];
}

/** The model call. Local models are told to answer in JSON, which they keep to far better. */
export function planRequest(modelValue, messages) {
  const call = breakdownRequest(modelValue, messages);
  if (!call) return null;
  if (parseAgentModel(modelValue).provider !== 'ollama') return call;
  return { ...call, body: JSON.stringify({ ...JSON.parse(call.body), format: 'json' }) };
}

/** Every text model Ollama has on this PC, biggest first, as `ollama:<name>`. Vision and embedding models are left out. */
export function localWriters(tags) {
  const usable = (Array.isArray(tags?.models) ? tags.models : []).filter((m) => (m?.name || m?.model) && !/embed|vl:|vision/i.test(m.name || m.model));
  usable.sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0));
  return [...new Set(usable.map((m) => `ollama:${m.name || m.model}`))];
}

/** The local writer: the model chosen in Studio while Ollama still has it, otherwise the largest, which usually writes best. */
export function bestLocalWriter(tags, chosen = '') {
  const all = localWriters(tags);
  const want = chosen ? `ollama:${String(chosen).replace(/^ollama:/, '')}` : '';
  return all.includes(want) ? want : all[0] || '';
}

const text = (v) => (Array.isArray(v) ? v.join(', ') : v == null ? '' : String(v)).replace(/\s+/g, ' ').trim();

function json(answer) {
  const raw = String(answer ?? '');
  const start = raw.indexOf('{'); const end = raw.lastIndexOf('}');
  try { return JSON.parse(raw.slice(start, end + 1)); } catch { throw new Error('The AI did not answer in the right form. Try again, or choose a bigger writer in AI models and keys.'); }
}

export function parseOutline(answer) {
  const data = json(answer);
  const scenes = (Array.isArray(data.scenes) ? data.scenes : []).map((s, i) => ({ title: text(s.title) || `Scene ${i + 1}`, description: text(s.description), place: text(s.place), look: text(s.look), setting: { time: text(s.time), weather: text(s.weather), light: text(s.light), wind: text(s.wind), colours: text(s.colours), outfits: (Array.isArray(s.outfits) ? s.outfits : [s.outfits]).filter((row) => typeof row === 'string').join('\n').trim() }, characters: Array.isArray(s.characters) ? s.characters.map(text) : [] }));
  if (!scenes.length) throw new Error('The AI wrote no scenes. Try again with a little more detail in your idea.');
  const seen = new Set();
  const characters = (Array.isArray(data.characters) ? data.characters : []).map((c) => ({ name: text(c.name), kind: text(c.kind), voice: text(c.voice), subject: text(c.subject) || text(c.appearance), hair: text(c.hair), wardrobe: text(c.wardrobe), appearance: composeLook({ subject: text(c.subject) || text(c.appearance), hair: text(c.hair), wardrobe: text(c.wardrobe) }), personality: text(c.personality) }))
    .filter((c) => c.name && !seen.has(c.name.toLowerCase()) && seen.add(c.name.toLowerCase()));
  return { description: text(data.description), look: text(data.look), characters, objects: (Array.isArray(data.objects) ? data.objects : []).map((o) => ({ name: text(o.name).replace(/:/g, ' '), look: text(o.look) })).filter((o) => o.name && o.look), places: (Array.isArray(data.places) ? data.places : []).map((p) => ({ name: text(p.name), description: text(p.description) })).filter((p) => p.name), scenes };
}

export function parseShots(answer) {
  const data = json(answer);
  const shots = Array.isArray(data) ? data : data.shots;
  if (!Array.isArray(shots) || !shots.length) throw new Error('The AI wrote no shots for this scene. Try again.');
  return shots.map((s, i) => {
    const duration = Number.parseFloat(s.duration) <= 3 ? 3 : 5;
    const action = text(s.action);
    const spoken = (Array.isArray(s.dialogue) ? s.dialogue : []).filter((l) => text(l.speaker) && text(l.line));
    const lines = spoken.map((l) => ({ speaker: text(l.speaker), screen: /voice|off/i.test(text(l.screen)) ? 'voice-over' : 'on-screen', line: text(l.line) }));
    const lineFeels = spoken.map((l) => ({ emotion: text(l.emotion), strength: ['soft', 'strong'].includes(text(l.strength).toLowerCase()) ? text(l.strength).toLowerCase() : 'normal' }));
    const written = text(s.videoPrompt);
    return { title: text(s.title) || `Shot ${i + 1}`, characters: text(s.characters), location: text(s.location), lighting: text(s.lighting), camera: text(s.camera) || 'Medium shot', cameraMove: text(s.cameraMove) || 'static', emotion: text(s.emotion), sound: text(s.sound), duration, action, lines, lineFeels,
      firstFrame: text(s.firstFrame), lastFrame: text(s.lastFrame), mustKeep: text(s.mustKeep), setting: /^\s*in/i.test(text(s.setting)) ? 'inside' : /^\s*out/i.test(text(s.setting)) ? 'outside' : '', neverShow: text(s.neverShow), physics: /^(none|n\/a|nothing)\b/i.test(text(s.physics)) ? '' : text(s.physics), brief: text(s.brief), inFrame: text(s.inFrame), stillPrompt: text(s.stillPrompt) || action, videoPrompt: /\d\s*-\s*\d+\s*s\s*:/.test(written) ? written : `0-${duration}s: ${written || action}` };
  });
}

/** The film as files: the storyboard, and each scene's words for the film's details. */
/**
 * #243: a film with no plan, for cutting footage that already exists. It has no scenes, shots, cast or places, opens in
 * the Editor, and keeps its footage in media/. shape: 'tall' (9:16) or 'wide'.
 */
export function editOnlyFiles(name, { shape = 'wide', description = '' } = {}) {
  return { storyboard: { name, scenes: [], shots: [], cast: [], sets: [] }, script: '', description, sceneDetails: [], characters: [], editOnly: true, shape: shape === 'tall' ? 'tall' : 'wide' };
}

export function filmFiles(name, outline, sceneShots, script = '') {
  const scenes = outline.scenes.map((s, i) => ({ scene: String(i + 1), title: s.title }));
  const shots = sceneShots.flatMap((list, i) => list.map((shot, n) => ({ ...shot, id: `${i + 1}.${n + 1}`, number: `${i + 1}.${n + 1}`, scene: String(i + 1), takes: [], otherStills: [], audio: [] })));
  const cast = outline.characters.map((c) => ({ key: c.name, name: c.name, kind: c.kind, description: c.appearance, subject: c.subject, hair: c.hair, wardrobe: c.wardrobe }));
  const sets = outline.places.map((p) => ({ key: p.name, name: p.name, description: p.description }));
  return { storyboard: { name, scenes, shots, cast, sets }, script,
    description: outline.description,
    objects: (outline.objects || []).map((o) => `${o.name}: ${o.look}`).join('\n'),
    sceneDetails: outline.scenes.map((s, i) => ({ scene: String(i + 1), title: s.title, description: s.description, look: [outline.look, s.look].filter(Boolean).map((bit) => (/[.!?]$/.test(bit) ? bit : `${bit}.`)).join(' '), note: '', setting: s.setting || {} })),
    characters: outline.characters.map((c) => ({ key: c.name, name: c.name, kind: c.kind, description: c.appearance, subject: c.subject, hair: c.hair, wardrobe: c.wardrobe, profileEmotion: c.personality, voicePick: c.voice })) };
}
