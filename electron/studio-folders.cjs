// Every folder and file AnythingO Studio writes outside a film, named in one place (#224). main.cjs takes its paths
// from here, docs/folders.md shows the same list, and tests/studio-folders.test.mjs fails when the three disagree.
// Nothing here moves a file: every name is the one Studio already used in 0.6.191, plus the new ones added since.
const fs = require('node:fs');
const path = require('node:path');

/**
 * Inside the settings folder. group: the heading it is shown under. keep: 'yes' = deleting it loses something the
 * person set (keys, sign-ins, choices); 'no' = Studio makes it again by itself.
 */
const SETTINGS = [
  { key: 'plugins', name: 'plugins.json', group: 'Keys and sign-ins', what: 'Your plugin keys (encrypted), which plugins are on, and the spending limit', keep: 'yes' },
  { key: 'pluginsLock', name: 'plugins.lock', group: 'Keys and sign-ins', what: 'Stops two Studio windows writing the keys at once', keep: 'no' },
  { key: 'pluginVersions', name: 'plugin-versions.bin', group: 'Keys and sign-ins', what: 'Which plugin updates you accepted', keep: 'yes' },
  { key: 'chatgptAccount', name: 'chatgpt-account.bin', group: 'Keys and sign-ins', what: 'Your ChatGPT sign-in (encrypted)', keep: 'yes' },
  { key: 'chatgptHost', name: 'chatgpt-host.json', group: 'Keys and sign-ins', what: 'The id of this computer for the ChatGPT sign-in', keep: 'yes' },
  { key: 'googleAccount', name: 'google-account.bin', group: 'Keys and sign-ins', what: 'Your Google sign-in (encrypted)', keep: 'yes' },
  { key: 'youtubeAccount', name: 'youtube-account.bin', group: 'Keys and sign-ins', what: 'Your YouTube sign-in (encrypted)', keep: 'yes' },
  { key: 'flowsAccount', name: 'flows-account.bin', group: 'Keys and sign-ins', what: 'Your AnythingO account sign-in (encrypted)', keep: 'yes' },
  { key: 'agentBridgeSettings', name: 'agent-bridge-settings.json', group: 'Keys and sign-ins', what: 'Whether AI agents may use Studio', keep: 'yes' },
  { key: 'agentBridge', name: 'agent-bridge.json', group: 'Keys and sign-ins', what: 'The address agents connect to while Studio is open', keep: 'no' },
  { key: 'cutRoots', name: 'cut-roots.json', group: 'Keys and sign-ins', what: 'The folders agents may use in Studio Cut', keep: 'yes' },

  { key: 'studio', name: 'studio.json', group: 'Your choices', what: 'Studio settings', keep: 'yes' },
  { key: 'defaultFolders', name: 'folders.json', group: 'Your choices', what: 'The default folders you chose for projects, films, pictures, videos and sound', keep: 'yes' },
  { key: 'recentFiles', name: 'recent-files.json', group: 'Your choices', what: 'The Recent list', keep: 'yes' },
  { key: 'toolPaths', name: 'tool-paths.json', group: 'Your choices', what: 'Where the voice and music tools on this computer are', keep: 'yes' },
  { key: 'localWriter', name: 'local-writer.json', group: 'Your choices', what: 'The writing model on this computer', keep: 'yes' },
  { key: 'soundFolder', name: 'sound-folder.json', group: 'Your choices', what: 'Where Sound saves its files', keep: 'yes' },
  { key: 'youtubeQueue', name: 'youtube-queue.json', group: 'Your choices', what: 'Videos waiting to go to YouTube', keep: 'yes' },
  { key: 'overnightFilm', name: 'overnight-film.json', group: 'Your choices', what: 'The film Make it overnight is working on', keep: 'yes' },
  { key: 'brain', name: 'brain', dir: true, group: 'Your choices', what: 'What Studio has learned across your films (the Studio brain)', keep: 'yes' },
  { key: 'chats', name: 'chats', dir: true, group: 'Your choices', what: 'Chats that are not about a film', keep: 'yes' },
  { key: 'brands', name: 'brands', dir: true, group: 'Your choices', what: 'Your saved Studio brand kits (colours, fonts, logos and caption styles)', keep: 'yes' },

  { key: 'models', name: 'models', dir: true, group: 'Models', what: 'One record for each model Studio installed: the files it downloaded, so Remove deletes exactly those', keep: 'yes' },
  { key: 'modelLicences', name: 'model-licences.json', group: 'Models', what: 'The model licences you accepted, with the date and the words shown (#226)', keep: 'yes' },
  { key: 'modelsFolder', name: 'models-folder.json', group: 'Models', what: 'The folder you chose for models (#228)', keep: 'yes' },
  { key: 'comfyModelPaths', name: 'comfyui-model-paths.yaml', group: 'Models', what: 'Tells ComfyUI to save new models in that folder; made again from your choice', keep: 'no' },
  { key: 'pluginCatalog', name: 'plugin-catalog.json', group: 'Models', what: 'The latest plugin list from online', keep: 'no' },
  { key: 'pluginCatalogSig', name: 'plugin-catalog.sig', group: 'Models', what: 'The signature that proves the plugin list is ours', keep: 'no' },
  { key: 'modelList', name: 'model-addons.json', group: 'Models', what: 'The latest list of local models from online', keep: 'no' },
  { key: 'modelListSig', name: 'model-addons.sig', group: 'Models', what: 'The signature that proves the model list is ours', keep: 'no' },
  { key: 'musicSkill', name: path.join('tools', 'music-skill'), dir: true, group: 'Models', what: 'The music tool Studio set up', keep: 'no' },
  { key: 'polyhavenModels', name: 'polyhaven-models', dir: true, group: 'Models', what: 'Downloaded CC0 3D models from Poly Haven', keep: 'yes' },

  { key: 'updateSource', name: 'update-source.json', group: 'Updates', what: 'The folder Update now builds from', keep: 'yes' },
  { key: 'sourceUpdate', name: 'source-update.json', group: 'Updates', what: 'How the last update went', keep: 'no' },
  { key: 'upgrades', name: 'upgrades', dir: true, group: 'Updates', what: 'Downloaded Studio installers', keep: 'no' },

  { key: 'logs', name: 'logs', dir: true, group: 'Cache', what: 'Logs: each tool Studio starts writes its output to a file named after the tool id (such as tool-1.log), with the two runs before as tool-1.1.log and tool-1.2.log, at most 2 MB a run (#239); and logs when Studio is started with its own folder for a test', keep: 'no' },
  { key: 'filmTools', name: 'film-tools', dir: true, group: 'Cache', what: 'Short-lived files for a running job', keep: 'no' },
  { key: 'mediaLengths', name: 'media-lengths.json', group: 'Cache', what: 'Remembered clip lengths, so they are not measured twice', keep: 'no' },
  { key: 'chatMcp', name: 'chat-mcp.json', group: 'Cache', what: 'Connection details for the chat, written each time it starts', keep: 'no' },
  { key: 'onlineJobs', name: 'online-jobs.json', group: 'Cache', what: 'Pending paid online jobs so Studio can finish or save them after a close or restart', keep: 'no' },
];

/** Inside Documents: where new work goes unless the person picks another folder. */
const DOCUMENTS = [
  { key: 'films', name: 'AnythingO Studio Films', what: 'New films, one folder each' },
  { key: 'projects', name: 'AnythingO Studio Projects', what: 'New projects, one folder each' },
  { key: 'flows', name: 'AnythingO Studio Flows', what: 'New workflows' },
  { key: 'cuts', name: 'AnythingO Studio Cuts', what: 'New Studio Cut edits' },
];

/** Inside the Music folder: where Sound saves unless the person picks another folder. */
const MUSIC = [
  { key: 'sound', name: 'AnythingO Studio', what: 'Music, voices and narration made on the Sound page with no film open' },
];

/** Inside Pictures: where Image & Video saves pictures when no project is open. */
const PICTURES = [
  { key: 'pictures', name: 'AnythingO Studio', what: 'Pictures edited or generated on Image & Video with no project open' },
];

/** Inside Videos: where Image & Video saves videos when no project is open. */
const VIDEOS = [
  { key: 'videos', name: 'AnythingO Studio', what: 'Videos generated or joined on Image & Video with no project open' },
];

/** The settings folder on each system (the folder name is still AnythingOFlow, so settings from older versions are found). */
const SETTINGS_PLACE = {
  win32: '%APPDATA%\\AnythingOFlow',
  darwin: '~/Library/Application Support/AnythingOFlow',
  linux: '~/.config/AnythingOFlow',
};

const OVERRIDE_KEYS = new Set(['projects', 'films', 'flows', 'cuts', 'pictures', 'videos', 'sound']);
const isUncPath = (value) => {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^[\\/]{2}\?[\\/]UNC[\\/]/i.test(trimmed)) return true;
  if (/^\\\\\?\\[A-Za-z]:\\/.test(trimmed)) return false;
  return /^[\\/]{2}/.test(trimmed);
};

function readFolderOverrides(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (!OVERRIDE_KEYS.has(k) || typeof v !== 'string') continue;
      const trimmed = v.trim();
      if (!trimmed || isUncPath(trimmed) || !path.isAbsolute(trimmed)) continue;
      out[k] = path.resolve(trimmed);
    }
    return out;
  } catch {
    return {};
  }
}

async function writeFolderOverrides(file, patch = {}, { replace = false } = {}) {
  const base = replace ? {} : readFolderOverrides(file);
  const next = { ...base };
  for (const [k, v] of Object.entries(patch || {})) {
    if (!OVERRIDE_KEYS.has(k)) continue;
    if (v === null || v === undefined || String(v).trim() === '') {
      delete next[k];
      continue;
    }
    const trimmed = String(v).trim();
    if (isUncPath(trimmed)) throw new Error('Network folders (\\\\server\\share) are not supported. Choose a folder on this computer.');
    if (!path.isAbsolute(trimmed)) throw new Error('Choose a full folder path on this computer.');
    next[k] = path.resolve(trimmed);
  }
  const { atomicWrite } = await import('./safe-fs.mjs');
  await atomicWrite(file, JSON.stringify(next, null, 2), { backup: true });
  return next;
}

const entry = (list, key) => { const found = list.find((item) => item.key === key); if (!found) throw new Error(`Studio has no folder named "${key}". Add it to electron/studio-folders.cjs and docs/folders.md.`); return found; };

/**
 * Paths for this computer. settings: the settings folder (app.getPath('userData')). documents, music, pictures and
 * videos: the folder, or a function that gives it; they are only asked for when one of their paths is needed, so a
 * computer whose Documents folder can't be found still reads its settings.
 */
function studioFolders({ settings, documents, music, pictures, videos }) {
  const place = (value, name) => { const folder = typeof value === 'function' ? value() : value; if (!folder) throw new Error(`The ${name} folder could not be found on this computer.`); return folder; };
  const overridesFile = path.join(settings, entry(SETTINGS, 'defaultFolders').name);
  let cachedOverrides = null;
  const loadOverrides = () => {
    if (cachedOverrides === null) cachedOverrides = readFolderOverrides(overridesFile);
    return cachedOverrides;
  };
  const safeDefault = (fn) => { try { return fn(); } catch { return ''; } };
  return {
    settings,
    /** A named file or folder inside the settings folder, with more parts under it if given. */
    in: (key, ...more) => path.join(settings, entry(SETTINGS, key).name, ...more),
    /** A named folder inside Documents (or its user-chosen override in folders.json). */
    documents: (key) => {
      const item = entry(DOCUMENTS, key);
      const custom = loadOverrides()[key];
      return custom || path.join(place(documents, 'Documents'), item.name);
    },
    /** A named folder inside Music (or its user-chosen override in folders.json). */
    music: (key) => {
      const item = entry(MUSIC, key);
      const custom = loadOverrides()[key];
      return custom || path.join(place(music, 'Music'), item.name);
    },
    /** A named folder inside Pictures (or its user-chosen override in folders.json). */
    pictures: (key = 'pictures') => {
      const item = entry(PICTURES, key);
      const custom = loadOverrides()[key];
      return custom || path.join(place(pictures, 'Pictures'), item.name);
    },
    /** A named folder inside Videos (or its user-chosen override in folders.json). */
    videos: (key = 'videos') => {
      const item = entry(VIDEOS, key);
      const custom = loadOverrides()[key];
      return custom || path.join(place(videos, 'Videos'), item.name);
    },
    /** Default (un-overridden) paths for each root. */
    defaults: () => ({
      projects: safeDefault(() => path.join(place(documents, 'Documents'), entry(DOCUMENTS, 'projects').name)),
      films: safeDefault(() => path.join(place(documents, 'Documents'), entry(DOCUMENTS, 'films').name)),
      flows: safeDefault(() => path.join(place(documents, 'Documents'), entry(DOCUMENTS, 'flows').name)),
      cuts: safeDefault(() => path.join(place(documents, 'Documents'), entry(DOCUMENTS, 'cuts').name)),
      pictures: safeDefault(() => path.join(place(pictures, 'Pictures'), entry(PICTURES, 'pictures').name)),
      videos: safeDefault(() => path.join(place(videos, 'Videos'), entry(VIDEOS, 'videos').name)),
      sound: safeDefault(() => path.join(place(music, 'Music'), entry(MUSIC, 'sound').name)),
    }),
    /** Currently active overrides from folders.json. */
    overrides: () => ({ ...loadOverrides() }),
    /** Reloads folders.json from disk. */
    reload: () => {
      cachedOverrides = readFolderOverrides(overridesFile);
      return { ...cachedOverrides };
    },
  };
}

module.exports = {
  SETTINGS,
  DOCUMENTS,
  MUSIC,
  PICTURES,
  VIDEOS,
  SETTINGS_PLACE,
  OVERRIDE_KEYS,
  readFolderOverrides,
  writeFolderOverrides,
  studioFolders,
};
