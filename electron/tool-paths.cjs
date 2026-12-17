// Tools on this PC (issue #66): voice and speech tools are found wherever they are installed, on any drive, instead of
// being fixed to one person's folders. A tool the user chose (Plugins > On this PC > Tools on this PC) wins; otherwise
// each tool's usual folder names are looked for in the home folder, AppData, Downloads, Documents and the root of every
// drive. Nothing here runs a tool; it only finds the files.
const path = require('node:path');

const win = (...parts) => path.win32.join(...parts);
/**
 * Each tool: what it is, what the user chooses (a program file or a folder), the folder names it is usually installed
 * under (relative to a root), and the files that must be inside a chosen folder.
 */
const TOOLS = [
  { id: 'voxcpm-python', name: 'VoxCPM2 (Voice Studio) Python', what: 'Designs a voice from words for film characters.', pick: 'file',
    rel: ['VoiceStudio/runtime/project/.venv/Scripts/python.exe'] },
  { id: 'voxcpm-model', name: 'VoxCPM2 model', what: 'The voice design model the Voice Studio Python loads.', pick: 'folder', snapshots: true,
    rel: ['VoiceStudio/models/hub/models--openbmb--VoxCPM2/snapshots', '.cache/huggingface/hub/models--openbmb--VoxCPM2/snapshots'] },
  { id: 'indextts', name: 'IndexTTS2', what: 'Speaks film lines with feeling in a character’s voice (run with uv).', pick: 'folder', needs: ['checkpoints_2/config.yaml'],
    rel: ['AI-Video/index-tts', 'AI-Voice/index-tts', 'index-tts', 'IndexTTS', 'IndexTTS2'] },
  { id: 'chatterbox-python', name: 'Chatterbox Python', what: 'Speaks Motion Short voiceovers and English voice tests on this PC.', pick: 'file',
    rel: ['AI-Voice/chatterbox/Scripts/python.exe', 'chatterbox/Scripts/python.exe', 'chatterbox/.venv/Scripts/python.exe', 'AI-Voice/chatterbox/.venv/Scripts/python.exe'] },
  { id: 'chatterbox-model', name: 'Chatterbox model', what: 'Keeps every narrated sentence in the narrator’s voice (Chatterbox VC, Sound > Voice > Narrate).', pick: 'folder', snapshots: true,
    rel: ['.cache/huggingface/hub/models--ResembleAI--chatterbox/snapshots', 'AI-Models/5 Voice (text to speech)/Chatterbox/models--ResembleAI--chatterbox/snapshots', 'AI-Models/Chatterbox/models--ResembleAI--chatterbox/snapshots'] },
  { id: 'maya2-python', name: 'Maya 2 Python', what: 'Narrates a script in a saved narrator’s voice, in English or Telugu (Sound > Voice > Narrate).', pick: 'file',
    rel: ['AI-Voice/maya2/.venv/Scripts/python.exe', 'maya2/.venv/Scripts/python.exe', 'Maya2/.venv/Scripts/python.exe', 'maya2-native/.venv/Scripts/python.exe'] },
  { id: 'maya2-model', name: 'Maya 2 Native model', what: 'The voice model Maya 2 Python loads (maya-research/maya2-native).', pick: 'folder', needs: ['maya3_config.json', 'model.safetensors.index.json'],
    rel: ['AI-Models/5 Voice (text to speech)/Maya2-Native', 'AI-Models/Maya2-Native', 'Maya2-Native', 'maya2-native'] },
  { id: 'whisper-python', name: 'Faster-Whisper Python', what: 'Hears what you say to the chat (talk instead of type).', pick: 'file',
    rel: ['VoiceStudio/runtime/project/.venv/Scripts/python.exe', 'AI-Voice/whisper/Scripts/python.exe', 'whisper/Scripts/python.exe', '.venv/Scripts/python.exe'] },
  { id: 'whisper-models', name: 'Faster-Whisper models folder', what: 'Where the speech-to-text models (model.bin) are kept.', pick: 'folder',
    rel: ['AI-Models/6 Speech to text & translation', 'AI-Models/Speech to text', 'AI-Models/whisper', 'whisper-models'] },
  // Song (Sound > Music, 16 Nov 2026): Demucs (MIT) finds where the voice starts and splits six stems; basic-pitch
  // (Apache-2.0) writes MIDI sketches from them. One Python with both, CPU is enough.
  { id: 'stems-python', name: 'Demucs and basic-pitch Python', what: 'Finds where a song’s voice starts, splits six stems and writes MIDI sketches for FL Studio (Sound > Music > Song).', pick: 'file',
    rel: ['AI-Video/tools/idea-pack-venv/Scripts/python.exe', 'AI-Music/stems/.venv/Scripts/python.exe', 'demucs/.venv/Scripts/python.exe', 'stems/.venv/Scripts/python.exe'] },
  { id: 'indicf5', name: 'IndicF5', what: 'Telugu and other Indian-language voices on this PC.', pick: 'folder', needs: ['venv/Scripts/python.exe', 'model/model.safetensors'],
    rel: ['IndicF5', 'AI-Voice/IndicF5'] },
  { id: 'indic-speak', name: 'Indic-Speak', what: 'Telugu preset voices on this PC.', pick: 'folder', needs: ['venv/Scripts/python.exe', 'model/model.safetensors'],
    rel: ['Indic-Speak', 'AI-Voice/Indic-Speak'] },
];
const toolInfo = (id) => TOOLS.find((t) => t.id === id);

/** Where to look, in order: the user's own folders first, then the root of every drive. */
function searchRoots({ home = '', appData = '', localAppData = '', downloads = '', documents = '', drives = [] } = {}) {
  return [...new Set([home, appData, localAppData, downloads, documents, ...drives].filter(Boolean))];
}

/** Drive roots that exist (Windows), C: to Z:. exists(path) is injected so it can be tested. */
const driveRoots = (exists, platform = process.platform) =>
  (platform === 'win32' ? 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((d) => `${d}:\\`).filter((root) => exists(root)) : []);

/** True when this path is what the tool needs: the program file, or a folder holding the tool's files. */
function isTool(tool, file, { exists, list = () => [] }) {
  if (!file || !exists(file)) return false;
  if (tool.snapshots) return list(file).length > 0;
  return (tool.needs || []).every((need) => exists(win(file, need)));
}

/** The path to use: a snapshot folder resolves to its first snapshot. */
const resolved = (tool, file, list) => (tool.snapshots ? win(file, list(file)[0]) : file);

/**
 * Finds one tool. Returns { id, path, from: 'chosen' | 'found' | '', problem }.
 * chosen is the user's saved choice for this tool; a choice that is no longer there falls back to looking.
 */
function findTool(id, { chosen = '', roots = [], exists, list = () => [] }) {
  const tool = toolInfo(id);
  if (!tool) throw new Error(`Unknown tool ${id}.`);
  if (chosen && isTool(tool, chosen, { exists, list })) return { id, path: resolved(tool, chosen, list), from: 'chosen', problem: '' };
  for (const root of roots) for (const rel of tool.rel) {
    const file = win(root, ...rel.split('/'));
    if (isTool(tool, file, { exists, list })) return { id, path: resolved(tool, file, list), from: 'found', problem: '' };
  }
  const where = tool.pick === 'file' ? 'its python.exe' : 'its folder';
  return { id, path: '', from: '', problem: `${tool.name} was not found on this PC${chosen ? ' (the one you chose is gone)' : ''}. Choose ${where} in Plugins > On this PC > Tools on this PC.` };
}

/** The same, but throws the plain problem when the tool is missing. */
function needTool(id, options) {
  const found = findTool(id, options);
  if (!found.path) throw new Error(found.problem);
  return found.path;
}

/** Checks a path the user picked before it is saved. */
function checkChoice(id, file, { exists, list = () => [] }) {
  const tool = toolInfo(id);
  if (!tool) throw new Error(`Unknown tool ${id}.`);
  if (!isTool(tool, file, { exists, list })) {
    if (tool.snapshots) throw new Error(`That folder has no ${tool.name} in it. Choose the "snapshots" folder of the model.`);
    if (tool.needs?.length) throw new Error(`That folder is not ${tool.name}: it needs ${tool.needs.join(' and ')} inside.`);
    throw new Error(`Choose the python.exe of ${tool.name}.`);
  }
  return file;
}

module.exports = { TOOLS, toolInfo, searchRoots, driveRoots, isTool, findTool, needTool, checkChoice };
