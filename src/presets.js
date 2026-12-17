// "Quick setup" choices for generation steps. Each fills in the HTTP settings; everything stays editable.
import catalog from './plugin-catalog.json' with { type: 'json' };
import { pictureOk } from './model-addons.mjs';
import { applyProfiles } from './model-profiles.mjs';

// Any company can be reached by hand. This one stays in the app because it isn't a company's setting.
const CUSTOM = { key: 'custom', label: 'Any other web API', config: () => ({
  url: '', method: 'POST', timeout: 60, body: '{\n  "prompt": "{{input}}"\n}',
}) };

export const PRESETS = [];
export const PRESET_PROVIDERS = {};
const PRESET_MAKES = {};
export const PLUGIN_DESCRIPTIONS = {};
/** What the plugin list says about each plugin besides its description: { version, changes, host, picture }. */
export const PLUGIN_INFO = {};
export const WRITERS = [];

/** Fills the generators from the plugin list, which the backend can update without a new release. */
export function applyCatalog(list) {
  PRESETS.length = 0;
  for (const object of [PRESET_PROVIDERS, PRESET_MAKES, PLUGIN_DESCRIPTIONS, PLUGIN_INFO]) for (const key of Object.keys(object)) delete object[key];
  for (const generator of list.generators) {
    PRESETS.push({ key: generator.key, label: generator.label, config: (type) => ({ ...generator.config, ...(generator.byType?.[type] || {}) }) });
    PRESET_PROVIDERS[generator.key] = generator.provider;
    PRESET_MAKES[generator.key] = generator.makes || [];
  }
  PRESETS.push(CUSTOM);
  WRITERS.length = 0;
  for (const writer of list.writers || []) if (list.plugins[writer.provider]) WRITERS.push([writer.model, writer.label]);
  for (const [id, plugin] of Object.entries(list.plugins)) {
    if (plugin.description) PLUGIN_DESCRIPTIONS[id] = plugin.description;
    PLUGIN_INFO[id] = { version: Number(plugin.version) || 0, changes: typeof plugin.changes === 'string' ? plugin.changes : '', host: typeof plugin.host === 'string' ? plugin.host : '', picture: pictureOk(plugin.picture) ? { url: plugin.picture.url, kind: plugin.picture.kind } : null };
  }
  applyProfiles(list.profiles); // #233: prices and model limits follow the list in use
}
applyCatalog(catalog);

export function configuredProviders(providers = []) {
  return providers.filter((provider) => provider.installed !== false && provider.enabled && (provider.local || provider.hasKey));
}

/** The ready-made generator a request was made from, recognised by its address, so Step details can hide the request. */
export function presetForUrl(url) {
  if (!url) return null;
  return PRESETS.find((preset) => preset.key !== 'custom' && preset.config().url === url) || null;
}

/** The step details a request reads, such as still or ref1, so Step details can list the pictures it sends. */
export function detailsUsed(body = '') {
  return [...new Set([...String(body).matchAll(/\{\{\s*details\.([A-Za-z_]\w*)\s*\}\}/g)].map((match) => match[1]))];
}

export function presetBody(body, prompt) {
  // Escape newlines, backslashes and quotes as JSON, rather than interpolating raw prompt text.
  return body.replaceAll('"{{input}}"', JSON.stringify(prompt));
}

/** What a plugin's generators can make, for the Plugins marketplace. */
export function pluginMakes(providerId) {
  const kinds = Object.entries(PRESET_PROVIDERS).filter(([, id]) => id === providerId).flatMap(([key]) => PRESET_MAKES[key] || []);
  return [...new Set(kinds)];
}
/** The ready-made models a plugin brings, by the names shown in a step, for its page in Plugins. */
export function pluginGenerators(providerId) {
  return PRESETS.filter((preset) => PRESET_PROVIDERS[preset.key] === providerId).map((preset) => ({ key: preset.key, label: preset.label, makes: PRESET_MAKES[preset.key] || [] }));
}
const STEP_MAKES = { image: 'image', video: 'video', audio: 'audio', upscale: 'upscale', script: 'text', input: 'text', game: 'text' };

/**
 * Generators that fit this step type. In the desktop app, `connections` (enabled plugins with a key, plus local tools)
 * limits the list to services that are set up; "Any other web API" is always offered last.
 */
export function presetsFor(stepType, connections) {
  const makes = STEP_MAKES[stepType];
  return PRESETS.filter((preset) => {
    const provider = PRESET_PROVIDERS[preset.key];
    if (!provider) return true;
    if (makes && !PRESET_MAKES[preset.key]?.includes(makes)) return false;
    return !connections || connections.some((c) => c.id === provider);
  });
}
