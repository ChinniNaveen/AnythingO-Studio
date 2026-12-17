// The AI button on text boxes: which boxes get it, what each box asks the model for, and how the answer is cleaned.
// Nothing here calls a model, so all of it can be tested without one.

/** Boxes where a model would do harm: file paths, keys and code. */
const NOT_FOR = /\b(path|paths|url|address|api key|token|password|json|code|duration|seconds|file name|filename|search|one path per line)\b/i;

/** Which boxes get the button. Every text area does, and a one-line box only if it asks for it. */
export function wantsHelp({ tag = '', type = '', disabled = false, readOnly = false, label = '', placeholder = '', className = '', optedIn = false, optedOut = false }) {
  if (disabled || readOnly || optedOut) return false;
  if (/\bcode-input\b/.test(className)) return false;
  if (NOT_FOR.test(`${label} ${placeholder}`)) return false;
  if (tag === 'TEXTAREA') return true;
  return tag === 'INPUT' && optedIn && (!type || type === 'text');
}

// Order matters: the first match wins, so the more exact names come first.
const KINDS = [
  [/script/i, 'The whole script, from start to end. Every scene starts with a heading on its own line, exactly like: SCENE 1: The title. Under it, what we see in plain present tense, and any dialogue as Name: "line". Keep every scene and line unless they ask you to change it.'],
  [/film about|your idea|^\s*idea/i, 'The idea for the film in two or three sentences: who it is about, what happens and how it ends.'],
  [/^\s*outfits?\b/i, 'One line for each person whose clothes differ in this scene, like Sam: wet grey hoodie, torn sleeve. Leave out everyone else.'],
  [/^\s*subject\b/i, 'Kind, age, face, skin and build. Never the hair or the clothes.'],
  [/^\s*hair\b/i, 'The hair only: length, shape, finish and colour.'],
  [/^\s*wardrobe\b/i, 'The usual clothes, shoes and accessories only, with exact colours.'],
  [/how hair|physics|hair and cloth/i, 'One short line on how hair and fabric move and settle, such as: hair moves at the roots first and the tips follow. Do not describe anything else.'],
  [/scene look|film look|look of/i, 'One or two sentences on the picture style, light, colours and mood only. Never name people or say what happens.'],
  [/^\s*wind\b/i, 'One short line on the wind direction and strength, or still air.'],
  [/^\s*weather\b/i, 'A few words on the weather.'],
  [/^\s*time\b/i, 'A few words on the time of day.'],
  [/colou?rs?\b/i, 'A list of 4 to 6 colours, separated by commas, and nothing else.'],
  [/main light|^\s*light|lighting/i, 'One short line on the light: its source, direction and warmth, such as low warm sun from frame right.'],
  [/^\s*brief|feel and hide/i, 'What each person feels and hides, and what the viewer should feel, in one or two sentences. Understated, never theatrical.'],
  [/who may appear|in frame/i, 'One short line on who may appear in the frame and what must not, such as only his right hand enters and his face never appears.'],
  [/must stay the same/i, 'A short list of what is visible in this shot and must not change. Never name anything that moves or leaves during the shot.'],
  [/never show|avoid/i, 'A short list of things that must not appear, such as text, logos or extra people.'],
  [/first frame|last frame/i, 'Exactly what this one picture shows: where each person and thing is. Plain present tense.'],
  [/video prompt|movement and action|motion|she lifts the boat/i, 'What we see move, with time marks that fit the clip, such as 0-2s: one movement or small face change. 2-5s: what changes by the end. Small acting, such as a breath or the eyes lowering. Never mention sound, voices or music. Under 60 words.'],
  [/still prompt|picture|image|describe|instruction/i, 'One moment as a picture: the framing first, then who and what we see, in plain present tense. Only what can be seen. Never mention sound or feelings that cannot be seen. Under 60 words.'],
  [/camera/i, 'The camera in plain words: type, direction and speed. Keep it still unless there is a reason to move.'],
  [/what happens|action/i, 'One sentence on what happens, only what can be seen.'],
  [/emotion|delivery|voice|performance/i, 'Exactly how this is said: the feeling, how loud and how fast, in a few words.'],
  [/appearance|looks?\b|clothing|character/i, 'How they look: age, face, hair, skin and exact clothes, so that every picture of them matches.'],
];

export const boxRule = (label, placeholder = '') => {
  const named = KINDS.find(([test]) => test.test(label));
  const hinted = named || KINDS.find(([test]) => test.test(placeholder));
  return hinted?.[1] || 'Write what this box asks for, clearly and briefly.';
};

/** The call for one box. The other boxes around it tell the model what film and shot this is. */
export function helperMessages({ label = '', placeholder = '', text = '', around = '', ask = '' }) {
  const job = text.trim() ? 'Improve the text in this box, and keep its meaning and every name in it.' : 'Write the text for this box.';
  return [{ role: 'system', content: `You help someone fill in one text box in an app that makes films with AI. ${job} ${boxRule(label, placeholder)} Use only people, places and things already mentioned. Write in the language they use. Reply with the text for the box only: no heading, no label, no quotes and no explanation.` },
    { role: 'user', content: `The box: ${label || placeholder || 'Text'}${placeholder && label ? `\nExample of what goes in it: ${placeholder}` : ''}${around ? `\n\nWhat else is filled in nearby:\n${around.slice(0, 2500)}` : ''}${text.trim() ? `\n\nThe text now:\n${text.slice(0, /script/i.test(label) ? 60000 : 4000)}` : ''}${ask.trim() ? `\n\nWhat they want: ${ask.trim().slice(0, 500)}` : ''}` }];
}

/** A long text that comes back much shorter has lost its middle, so it is never offered. */
export const lostText = (before, after) => before.trim().length > 500 && after.length < before.trim().length / 3;

/** Takes away chat around the answer. An empty answer stays empty, so the box is never wiped. */
export function cleanSuggestion(answer, label = '') {
  let text = String(answer ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^\s*```[a-z]*\s*$/gim, '').trim();
  const name = String(label).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (name) text = text.replace(new RegExp(`^\\**${name}\\**\\s*:\\s*`, 'i'), '');
  if (text.length > 1 && /^["“].*["”]$/s.test(text) && !/["“”]/.test(text.slice(1, -1))) text = text.slice(1, -1);
  return text.trim();
}

/** The models to offer: this PC's best first, then online ones with a key, then accounts that are signed in. */
export function helperModels(local, writers = [], keys = [], { google = false, chatgptModel = '' } = {}) {
  const gemini = writers.find(([value]) => value.startsWith('gemini:'))?.[0];
  return [...(local ? [[local, 'Free, on this PC']] : []), ...writers.filter(([value]) => keys.includes(value.split(':')[0])),
    ...(google && gemini ? [[`gemini-account:${gemini.slice('gemini:'.length)}`, 'Gemini, using your Google account']] : []),
    ...(chatgptModel ? [[`chatgpt:${chatgptModel}`, 'ChatGPT, using your account']] : [])];
}

/** A Google account uses Gemini's own call, with the account's sign-in in place of a key. */
export const googleAccountCall = (value) => value.startsWith('gemini-account:') ? { model: `gemini:${value.slice('gemini-account:'.length)}`, provider: 'gemini-account' } : { model: value };
