// The plugin list: which companies Flows can use, their addresses, models and settings. It comes with the app and is
// refreshed from the backend, so when a company changes something we update one file and every customer gets it.
// A customer's API key goes only to the host a plugin names, so a list is used only if it's signed with our key.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const bundled = require('../src/plugin-catalog.json');

const PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAonc6sKp1Jf8BTVx6uC4ny5NbUE811XbM9gooEz6HM34=\n-----END PUBLIC KEY-----';
// Optional remote signed catalog URL (set ANYTHINGO_CATALOG_URL for self-hosted deployments; offline/bundled by default in OSS).
const CATALOG_URL = process.env.ANYTHINGO_CATALOG_URL || '';
// How a company wants its key sent. A plugin names one of these, or gives its own { header, prefix, extra } in the list,
// so a new company needs only a list update, not a new app.
const AUTH_STYLES = {
  bearer: { header: 'Authorization', prefix: 'Bearer ' },
  claude: { header: 'x-api-key', extra: { 'anthropic-version': '2023-06-01' } },
  gemini: { header: 'x-goog-api-key' },
  fal: { header: 'Authorization', prefix: 'Key ' },
  sarvam: { header: 'api-subscription-key' },
  elevenlabs: { header: 'xi-api-key' },
};
const HEADER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
// Headers a list may never set: they change where or how the request goes, not how the key is sent.
const FORBIDDEN_HEADER = /^(host|cookie|content-length|content-type|connection|transfer-encoding|origin|referer|te|upgrade|expect|keep-alive|proxy-.*|sec-.*)$/i;
const SAFE_VALUE = /^[\x20-\x7e]{0,200}$/;

/** A plugin's sign-in -> { header, prefix, extra }, or null when it is not one Flows can send safely. */
function authStyle(auth) {
  if (typeof auth === 'string') return AUTH_STYLES[auth] || null;
  if (!auth || typeof auth !== 'object' || Array.isArray(auth)) return null;
  const { header, prefix = '', extra = {} } = auth;
  if (!HEADER_NAME.test(String(header)) || FORBIDDEN_HEADER.test(header) || !SAFE_VALUE.test(String(prefix))) return null;
  if (!extra || typeof extra !== 'object' || Array.isArray(extra) || Object.keys(extra).length > 4) return null;
  for (const [name, value] of Object.entries(extra)) {
    if (!HEADER_NAME.test(name) || FORBIDDEN_HEADER.test(name) || name.toLowerCase() === String(header).toLowerCase() || typeof value !== 'string' || !SAFE_VALUE.test(value)) return null;
  }
  return { header, prefix: String(prefix), extra: { ...extra } };
}

/** The headers that carry a key, in the plugin's own style. */
function authHeaders(auth, key) {
  const style = authStyle(auth);
  if (!style) throw new Error('This plugin has a sign-in Flows cannot send.');
  return { ...(style.extra || {}), [style.header]: `${style.prefix || ''}${key}` };
}
// A plugin's store picture: only from the configured pictures folder (the same rule as src/model-addons.mjs pictureOk; a test keeps the two the same).
const PICTURE_BASE = process.env.ANYTHINGO_PICTURE_BASE || 'https://studio-assets.example.invalid/pictures/';
const pictureOk = (picture) => !!picture && typeof picture === 'object' && !Array.isArray(picture) && ['sample', 'illustration', 'logo'].includes(picture.kind) && typeof picture.url === 'string'
  && picture.url.startsWith(PICTURE_BASE) && /^[a-z0-9][a-z0-9-]{0,60}\.(png|jpg|jpeg|webp)$/.test(picture.url.slice(PICTURE_BASE.length));
// A model's price and limits (#233). The same rules as src/model-profiles.mjs `priceOk` and `profileEntryOk`; a test keeps the two the same.
const PRICE_PER = ['image', 'clip', 'second', 'tokens', 'characters', ''];
const COUNTED_PER = ['image', 'clip', 'second'];
const isDate = (text) => typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;
const isHttps = (text) => { try { const url = new URL(text); return typeof text === 'string' && text.length <= 300 && url.protocol === 'https:' && !url.username && !url.password; } catch { return false; } };
const isAmount = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0.001 && value <= 1000;
// The words must name the amount that is counted, so a list can't show one price and count another.
const namesAmount = (text, usd) => Number(/[$₹€£]\s?(\d+(?:\.\d+)?)/.exec(text)?.[1]) === usd; // the first amount with a money sign
const plainText = (value, most) => typeof value === 'string' && value.length <= most && !/[\u0000-\u001f\u007f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/.test(value); // no control, hidden or direction-changing characters
function priceOk(price) {
  if (!price || typeof price !== 'object' || Array.isArray(price)) return false;
  if (!PRICE_PER.includes(price.per)) return false;
  if (price.usd !== null && !(isAmount(price.usd) && COUNTED_PER.includes(price.per))) return false;
  if (price.usd === null && COUNTED_PER.includes(price.per)) return false;
  if (!plainText(price.text, 120) || !price.text.trim()) return false;
  if (price.usd !== null && !namesAmount(price.text, price.usd)) return false;
  if (!isDate(price.checked) || price.checked < '2026-01-01') return false;
  if (!isHttps(price.source)) return false;
  if (price.note !== undefined && !plainText(price.note, 200)) return false;
  if (price.realUsd !== undefined && !isAmount(price.realUsd)) return false;
  return true;
}
/** What one request counts as: one picture, or one 5-second clip (the same as `jobUsd` in src/model-profiles.mjs). null when not confirmed. */
const jobUsd = (price) => (typeof price?.usd !== 'number' ? null : price.per === 'second' ? Number((price.usd * 5).toFixed(6)) : price.usd);
const wholeOrNull = (value, most) => value === null || (Number.isInteger(value) && value >= 0 && value <= most);
function profileEntryOk(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !priceOk(entry.price)) return false;
  if (!wholeOrNull(entry.references, 20) || !wholeOrNull(entry.promptLimit, 100000)) return false;
  if (entry.endFrame !== null && typeof entry.endFrame !== 'boolean') return false;
  if (entry.longestClip !== null && !(typeof entry.longestClip === 'number' && entry.longestClip >= 1 && entry.longestClip <= 3600)) return false;
  return true;
}
const LOCAL_HOST = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//;

/** Throws unless the list is safe to use: every generator may only talk to its own plugin's host, or to this PC. */
function checkCatalog(catalog) {
  if (catalog?.format !== 1 || !Number.isSafeInteger(catalog.version) || !catalog.plugins || !Array.isArray(catalog.generators)) throw new Error('This plugin list is in the wrong form.');
  for (const [id, plugin] of Object.entries(catalog.plugins)) {
    if (!/^[a-z0-9-]+$/.test(id) || !plugin.name) throw new Error(`Bad plugin: ${id}`);
    if (plugin.keyUrl && new URL(plugin.keyUrl).protocol !== 'https:') throw new Error(`Bad key page for ${id}`);
    if (plugin.picture != null && !pictureOk(plugin.picture)) throw new Error(`Bad picture for ${id}`);
    if (plugin.local || plugin.account) continue;
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(plugin.host || '') || (!plugin.keyless && !authStyle(plugin.auth))) throw new Error(`Bad address or sign-in for ${id}`);
  }
  for (const generator of catalog.generators) {
    const plugin = catalog.plugins[generator.provider];
    if (!plugin || !generator.key || !generator.config?.url) throw new Error(`Bad generator: ${generator.key}`);
    const urls = [generator.config.url, ...Object.values(generator.byType || {}).map((c) => c.url)].filter(Boolean);
    for (const url of urls) {
      if (plugin.local) { if (!LOCAL_HOST.test(url)) throw new Error(`${generator.key} must stay on this PC.`); continue; }
      if (new URL(url).protocol !== 'https:' || new URL(url).hostname !== plugin.host) throw new Error(`${generator.key} points at the wrong company.`);
    }
  }
  if (catalog.account?.supabaseUrl && !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(catalog.account.supabaseUrl)) throw new Error('Bad account address.');
  if (catalog.account?.api && !/^https:\/\/[a-z0-9.-]+$/.test(catalog.account.api)) throw new Error('Bad account address.');
  if (catalog.account?.broker && !/^https:\/\/[a-z0-9.-]+$/.test(catalog.account.broker)) throw new Error('Bad account address.');
  // #219: the free tools' own download pages (the first-run screen links to them; Studio never downloads them itself).
  if (catalog.tools != null) {
    if (typeof catalog.tools !== 'object' || Array.isArray(catalog.tools) || Object.keys(catalog.tools).length > 20) throw new Error('The tools in this list are in the wrong form.');
    for (const [id, tool] of Object.entries(catalog.tools)) {
      let ok = false; try { ok = new URL(tool?.download).protocol === 'https:'; } catch { ok = false; }
      if (!/^[a-z0-9-]+$/.test(id) || !ok) throw new Error(`Bad download page for ${id}`);
    }
  }
  if (catalog.app) {
    const urls = Array.isArray(catalog.app.parts) && catalog.app.parts.length ? catalog.app.parts : [catalog.app.url];
    if (!/^\d+\.\d+\.\d+$/.test(String(catalog.app.version)) || !/^[a-f0-9]{64}$/.test(String(catalog.app.sha256)) || urls.length > 40 ||
      !urls.every((u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } })) throw new Error('Bad upgrade entry.');
  }
  if (catalog.profiles !== undefined) {
    if (!catalog.profiles || typeof catalog.profiles !== 'object' || Array.isArray(catalog.profiles) || Object.keys(catalog.profiles).length > 200) throw new Error('The prices in this list are in the wrong form.');
    for (const [id, entry] of Object.entries(catalog.profiles)) {
      if (!/^[a-z0-9][a-z0-9.-]{0,60}$/.test(id) || !profileEntryOk(entry)) throw new Error(`Bad price or limits for ${id}`);
    }
  }
  for (const generator of catalog.generators) {
    if (generator.profile !== undefined && !(typeof generator.profile === 'string' && catalog.profiles && Object.hasOwn(catalog.profiles, generator.profile))) throw new Error(`${generator.key} names a price that is not in the list.`);
  }
  for (const writer of catalog.writers || []) {
    if (!catalog.plugins[writer.provider] || !String(writer.model).startsWith(`${writer.provider}:`)) throw new Error(`Bad writer: ${writer.model}`);
  }
  return catalog;
}

function verified(text, signature, publicKey = PUBLIC_KEY) {
  try { return crypto.verify(null, Buffer.from(text), crypto.createPublicKey(publicKey), Buffer.from(String(signature).trim(), 'base64')); } catch { return false; }
}

/** The newest good list: the saved copy if it's signed and newer than the one in the app. */
function loadCatalog(directory, { publicKey = PUBLIC_KEY, inApp = bundled } = {}) {
  try {
    const text = fs.readFileSync(path.join(directory, 'plugin-catalog.json'), 'utf8');
    const signature = fs.readFileSync(path.join(directory, 'plugin-catalog.sig'), 'utf8');
    if (!verified(text, signature, publicKey)) return inApp;
    const saved = checkCatalog(JSON.parse(text));
    return saved.version > inApp.version ? saved : inApp;
  } catch { return inApp; }
}

/** Fetches the latest list. Any failure keeps what's there: Flows must always open, online or not. */
async function refreshCatalog(directory, { url = CATALOG_URL, fetcher = fetch, publicKey = PUBLIC_KEY, inApp = bundled } = {}) {
  const current = loadCatalog(directory, { publicKey, inApp });
  if (!url) return { catalog: current, updated: false };
  try {
    const signal = AbortSignal.timeout(15000);
    const [listRes, sigRes] = await Promise.all([fetcher(url, { signal }), fetcher(`${url}.sig`, { signal })]);
    if (!listRes.ok || !sigRes.ok) return { catalog: current, updated: false };
    const [text, signature] = await Promise.all([listRes.text(), sigRes.text()]);
    if (!verified(text, signature, publicKey)) return { catalog: current, updated: false, problem: 'The plugin list online is not signed by us, so it was ignored.' };
    const next = checkCatalog(JSON.parse(text));
    if (next.version <= current.version) return { catalog: current, updated: false }; // an old list can't undo a fix
    fs.mkdirSync(directory, { recursive: true });
    const tag = crypto.randomUUID();
    const sigFile = path.join(directory, 'plugin-catalog.sig');
    const jsonFile = path.join(directory, 'plugin-catalog.json');
    const tempSig = `${sigFile}.${tag}.tmp`;
    const tempJson = `${jsonFile}.${tag}.tmp`;
    try {
      fs.writeFileSync(tempSig, signature);
      fs.writeFileSync(tempJson, text);
      fs.renameSync(tempSig, sigFile);
      fs.renameSync(tempJson, jsonFile);
    } catch (writeErr) {
      try { fs.rmSync(tempSig, { force: true }); } catch {}
      try { fs.rmSync(tempJson, { force: true }); } catch {}
      throw writeErr;
    }
    return { catalog: next, updated: true };
  } catch (error) { return { catalog: current, updated: false, problem: error.message }; }
}

const versionOf = (plugin) => Number(plugin?.version) || 1;
const part = (list, id) => (list.plugins[id] ? { plugin: list.plugins[id], generators: list.generators.filter((g) => g.provider === id) } : null);

/** What's in use: each plugin stays at its version until someone presses Update. Plugins nobody has yet come in at their latest. */
function effectiveCatalog(inApp, latest, applied = {}, now = Date.now()) {
  const plugins = {}; let generators = [];
  for (const id of new Set([...Object.keys(latest.plugins), ...Object.keys(inApp.plugins)])) {
    const options = [applied[id], part(inApp, id)].filter((o) => o?.plugin);
    const chosen = options.sort((a, b) => versionOf(b.plugin) - versionOf(a.plugin))[0] || part(latest, id);
    plugins[id] = chosen.plugin; generators = generators.concat(chosen.generators);
  }
  // #233: prices are not held behind Update. They come from the newest list, with the app's own for any model it leaves
  // out, and a ready-made step counts what its model's price says, so the amount held and the price shown agree.
  // The newer list's entry is taken by the same three rules as `applyProfiles` in src/model-profiles.mjs (not read before
  // the app's own, not dated ahead, not under a fifth of the app's own), so a step never counts a price the screens refuse.
  const profiles = { ...(inApp.profiles || {}) };
  const tomorrow = new Date(now + 86400000).toISOString().slice(0, 10);
  for (const [id, entry] of Object.entries(latest.profiles || {})) {
    const own = Object.hasOwn(profiles, id) ? profiles[id]?.price : null;
    const price = entry?.price;
    if (own && price && (!(price.checked >= own.checked) || !(price.checked <= tomorrow) || (typeof own.usd === 'number' && typeof price.usd === 'number' && price.usd < own.usd * 0.2))) continue;
    profiles[id] = entry;
  }
  generators = generators.map((generator) => {
    if (generator.profile === undefined) return generator;
    const price = Object.hasOwn(profiles, generator.profile) ? profiles[generator.profile]?.price : null;
    if (!price) { const { profile, ...rest } = generator; return rest; } // a step whose price left the list keeps its own amount
    const usd = jobUsd(price);
    return usd === null ? generator : { ...generator, config: { ...generator.config, estimateUsd: String(usd) } };
  });
  return checkCatalog({ ...latest, version: Math.max(latest.version, inApp.version), plugins, generators, profiles });
}

/** Plugins with a newer version waiting, and what changed. */
function pendingUpdates(inUse, latest) {
  return Object.entries(latest.plugins).filter(([id, plugin]) => inUse.plugins[id] && versionOf(plugin) > versionOf(inUse.plugins[id]))
    .map(([id, plugin]) => ({ id, name: plugin.name, from: versionOf(inUse.plugins[id]), version: versionOf(plugin), changes: plugin.changes || '' }));
}

const appliedFile = (directory) => path.join(directory, 'plugin-versions.bin');
const plainBox = { seal: (text) => Buffer.from(text), open: (data) => data.toString() };
function readApplied(directory, box = plainBox) { try { return JSON.parse(box.open(fs.readFileSync(appliedFile(directory)))); } catch { return {}; } }
/** Takes a plugin to its latest version. */
function applyUpdate(directory, id, latest, box = plainBox) {
  const chosen = part(latest, id);
  if (!chosen) throw new Error('This plugin is not on the list.');
  const applied = { ...readApplied(directory, box), [id]: chosen };
  fs.mkdirSync(directory, { recursive: true });
  const temp = `${appliedFile(directory)}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, box.seal(JSON.stringify(applied)));
  fs.renameSync(temp, appliedFile(directory));
  return applied;
}

/**
 * The list in use, whatever goes wrong: the newer list with the saved Updates; if those can't be put together, the newer
 * list without them; if that fails too, the list that came with the app. Returns { list, inUse }.
 */
function listInUse(inApp, latest, readSaved = () => ({}), say = () => {}) {
  try { checkCatalog(latest); } catch (error) { say(`The newer plugin list is not in the right form, so the one that came with the app is used: ${error.message}`); return { list: inApp, inUse: effectiveCatalog(inApp, inApp, {}) }; }
  try { return { list: latest, inUse: effectiveCatalog(inApp, latest, readSaved()) }; } catch (error) { say(`The plugin list could not be used with the saved updates: ${error.message}`); }
  try { return { list: latest, inUse: effectiveCatalog(inApp, latest, {}) }; } catch (error) { say(`The newer plugin list could not be used, so the one that came with the app is: ${error.message}`); }
  return { list: inApp, inUse: effectiveCatalog(inApp, inApp, {}) };
}

/** Hands the prices and limits of the list in use to the models, in this process. Returns the ids taken from the list. */
async function useProfiles(inUse) {
  const { applyProfiles } = await import('../src/model-profiles.mjs');
  return applyProfiles(inUse?.profiles);
}

module.exports = { listInUse, useProfiles, jobUsd, priceOk, profileEntryOk, pictureOk, PICTURE_BASE, authHeaders, authStyle, bundled, checkCatalog, loadCatalog, refreshCatalog, verified, effectiveCatalog, pendingUpdates, readApplied, applyUpdate, PUBLIC_KEY, CATALOG_URL };
