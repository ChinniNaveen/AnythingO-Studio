// A film project is a folder with project.json, a film bible and shot cards. Nothing here is specific to one film.
import path, { join } from 'node:path';

// A Windows project file (D:\... or \\server\...) keeps Windows paths on any system, so tests agree on Linux (#175).
const pathFor = (file) => (/^[A-Za-z]:[\\/]|^\\\\/.test(String(file || '')) ? path.win32 : path);

export const FOLDERS = ['01-story/script', '01-story/shots', '02-look/characters', '02-look/locations', '03-stills/scenes',
  '03-stills/variants', '04-layout', '05-voice', '06-video', '07-edit', 'tools'];

export const DEFAULT_PROJECT = {
  name: 'My film',
  python: 'python',
  comfy_python: 'python',
  comfy_url: 'http://127.0.0.1:8188',
  comfy_dir: '',
  ollama_url: 'http://127.0.0.1:11434',
  llm_model: 'qwen2.5:3b',
  vision_model: 'qwen2.5vl:3b',
  stills: { takes: 2, retries: 2 },
  video: { options: 'mode=hero', takes: 1, retries: 1 },
  review: { stills: 'auto', takes: 'auto' },
  gates: { min_score: 60 },
  paths: { bible: '01-story/bible.json', shots: '01-story/shots', script: '01-story/script', stills: '03-stills/scenes',
    variants: '03-stills/variants', video: '06-video', edit: '07-edit' },
};

export const EMPTY_BIBLE = {
  about: 'Film bible: shot cards resolve CHARACTERS, LOCATION and REFERENCE against these entries. Descriptions are copied word for word into every still prompt.',
  look: { style: 'Cinematic film still, 35mm photo, photorealistic, 16:9, no text, no watermark', lighting: 'natural light', texture: 'subtle film grain' },
  avoid_always: ['comic styling', 'extra people', 'changed clothing', 'text'],
  characters: {},
  locations: {},
};

export const SHOT_CARD_TEMPLATE = `SHOT: <scene>.<shot> — <short title>

LOCATION:
TIME AND WEATHER:
LIGHTING:
CHARACTERS:
CHARACTER POSITIONS AT START:
ACTION:
DIALOGUE:
EMOTION:
FACIAL EXPRESSION AND VOICE:
OBJECT CONTINUITY:
CHARACTER POSITIONS AT END:
CAMERA:
CAMERA MOVE: static / slow push-in / handheld / pan
DURATION: 5
SOUND:
CONTINUES FROM:
TAKES: 2
REFERENCE:
AVOID:
`;

const deepMerge = (base, extra) => Object.fromEntries([...new Set([...Object.keys(base), ...Object.keys(extra ?? {})])].map((key) => {
  const a = base[key];
  const b = extra?.[key];
  return [key, a && typeof a === 'object' && !Array.isArray(a) && b && typeof b === 'object' ? deepMerge(a, b) : b ?? a];
}));

/** Fills defaults and turns the project's relative paths into absolute ones. */
export function resolveProject(raw, projectFile) {
  const project = deepMerge(DEFAULT_PROJECT, raw);
  const p = pathFor(project.root || projectFile);
  const root = project.root || p.dirname(projectFile);
  const abs = (v) => (p.isAbsolute(v) ? v : p.join(root, v));
  return { ...project, root, file: projectFile, paths: Object.fromEntries(Object.entries(project.paths).map(([k, v]) => [k, abs(v)])) };
}

/** Folder and file names for one scene. */
export function scenePaths(project, scene) {
  const tag = `scene-${String(scene).padStart(2, '0')}`;
  return {
    tag,
    cards: join(project.paths.shots, tag),
    variants: join(project.paths.variants, tag),
    video: join(project.paths.video, tag),
    log: join(project.paths.video, tag, 'shot-log.json'),
    rough: join(project.paths.video, tag, `${tag}-rough.mp4`),
  };
}
