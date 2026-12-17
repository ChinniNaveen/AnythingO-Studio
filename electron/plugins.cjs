const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { authHeaders } = require('./plugin-catalog.cjs');

const PROVIDERS = {};
/** Sets the companies Flows can use, from the plugin list. */
function applyPluginList(plugins) {
  for (const id of Object.keys(PROVIDERS)) delete PROVIDERS[id];
  for (const [id, plugin] of Object.entries(plugins)) { const { description: _about, ...rest } = plugin; PROVIDERS[id] = rest; }
}
applyPluginList(require('../src/plugin-catalog.json').plugins);
const MICROS = 1_000_000;
const defaults = () => ({ version: 1, keys: {}, enabled: {}, installed: {}, budget: { enabled: false, limitMicros: 0, reservedMicros: 0 } });
// A plugin counts as installed when the user installed it, or (for settings saved before the marketplace) when it has a key
// or is a local tool, so upgrading never hides a service someone already set up.
const isInstalled = (state, id) => id === 'gemini-account' ? state.installed?.gemini !== false // Google sign-in is managed separately.
  : (state.installed?.[id] ?? (!!state.keys[id] || !!PROVIDERS[id]?.local));

function createPluginStore({ directory, safeStorage }) {
  const file = path.join(directory, 'plugins.json');
  const lock = path.join(directory, 'plugins.lock');
  function read() {
    try {
      const state = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (state.version !== 1 || !state.budget || !state.keys || !state.enabled ||
          !Number.isSafeInteger(state.budget.limitMicros) || state.budget.limitMicros < 0 ||
          !Number.isSafeInteger(state.budget.reservedMicros) || state.budget.reservedMicros < 0) throw new Error('Invalid plugin settings.');
      return state;
    } catch (error) {
      if (error.code === 'ENOENT') return defaults();
      throw new Error('Plugin settings cannot be read. The existing file was preserved.');
    }
  }
  function update(fn) {
    fs.mkdirSync(directory, { recursive: true });
    let handle;
    try { handle = fs.openSync(lock, 'wx'); }
    catch (error) {
      if (error.code === 'EEXIST') {
        try { if (Date.now() - fs.statSync(lock).mtimeMs > 120000) { fs.unlinkSync(lock); handle = fs.openSync(lock, 'wx'); } } catch {}
        if (handle === undefined) throw new Error('Plugin settings are busy. Try again.');
      } else throw error;
    }
    let temp;
    try {
      const state = read();
      const result = fn(state);
      temp = `${file}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(state, null, 2), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, file);
      return result;
    } finally {
      if (temp) try { fs.unlinkSync(temp); } catch {}
      fs.closeSync(handle);
      try { fs.unlinkSync(lock); } catch {}
    }
  }
  function descriptor(state) {
    return { encryptionAvailable: safeStorage.isEncryptionAvailable(), providers: Object.entries(PROVIDERS).filter(([, p]) => !p.hidden).map(([id, p]) => ({ id, name: p.name,
      local: !!p.local, keyless: !!p.keyless, installed: isInstalled(state, id), enabled: state.enabled[id] !== false, hasKey: !!state.keys[id] })),
      budget: { enabled: !!state.budget.enabled, limit: state.budget.limitMicros / MICROS, reserved: state.budget.reservedMicros / MICROS } };
  }
  function amount(value, label, allowZero = true) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1_000_000 || (!allowZero && value === 0)) throw new Error(`${label} must be a valid positive USD amount.`);
    const micros = Math.ceil(value * MICROS - 1e-8);
    if ((!allowZero && micros <= 0) || !Number.isSafeInteger(micros)) throw new Error(`${label} must be at least $0.000001.`);
    return micros;
  }
  return {
    status: () => descriptor(read()),
    install(id) {
      if (!PROVIDERS[id] || PROVIDERS[id].hidden) throw new Error('Invalid plugin.');
      return update((state) => { state.installed = { ...state.installed, [id]: true }; return descriptor(state); });
    },
    uninstall(id) {
      if (!PROVIDERS[id] || PROVIDERS[id].hidden) throw new Error('Invalid plugin.');
      // Uninstalling also removes the saved key, like removing an extension removes its credentials.
      return update((state) => { state.installed = { ...state.installed, [id]: false }; delete state.keys[id]; return descriptor(state); });
    },
    setEnabled(id, enabled) {
      if (!PROVIDERS[id] || typeof enabled !== 'boolean') throw new Error('Invalid provider.');
      return update((state) => { state.enabled[id] = enabled; return descriptor(state); });
    },
    setKey(id, key) {
      if (!PROVIDERS[id] || (PROVIDERS[id].local || PROVIDERS[id].keyless) || typeof key !== 'string' || !key.trim() || key.length > 4096 || /[\r\n]/.test(key)) throw new Error('Enter a valid API key.');
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Encrypted key storage is unavailable on this device.');
      const encrypted = safeStorage.encryptString(key.trim()).toString('base64');
      return update((state) => { state.keys[id] = encrypted; return descriptor(state); });
    },
    deleteKey(id) {
      if (!PROVIDERS[id] || PROVIDERS[id].local) throw new Error('Invalid provider.');
      return update((state) => { delete state.keys[id]; return descriptor(state); });
    },
    setBudget(enabled, limit) {
      if (typeof enabled !== 'boolean') throw new Error('Invalid budget setting.');
      const limitMicros = amount(limit, 'Budget', !enabled);
      return update((state) => { state.budget.enabled = enabled; state.budget.limitMicros = limitMicros; return descriptor(state); });
    },
    resetBudget() { return update((state) => { state.budget.reservedMicros = 0; return descriptor(state); }); },
    prepareRequest({ provider = '', url, estimateUsd, recovery = false }) {
      let parsed;
      try { parsed = new URL(url); } catch { throw new Error('Enter a valid API URL.'); }
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('Use an HTTP or HTTPS URL without embedded credentials.');
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname.toLowerCase());
      const info = provider ? PROVIDERS[provider] : null;
      if (provider && !info) throw new Error('Unknown plugin.');
      if (info?.local && !local) throw new Error('The local plugin only permits localhost URLs.');
      if (info && !info.local && (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== info.host || (parsed.port && parsed.port !== '443'))) throw new Error(`The ${info.name} key can only be used with https://${info.host}.`);
      // Reserve before sending. Failed or cancelled requests may still incur provider charges.
      return update((state) => {
        if (provider && !isInstalled(state, provider)) throw new Error(`Install ${info.name} in Plugins first.`);
        if (provider && (state.enabled[provider] === false || (provider === 'gemini-account' && state.enabled.gemini === false))) throw new Error(`${info.name} is disabled in Plugins.`);
        let key;
        if (info && !info.local && !info.account) {
          if (!state.keys[provider]) throw new Error(`Add a key for ${info.name} in Plugins.`);
          if (!safeStorage.isEncryptionAvailable()) throw new Error('Encrypted key storage is unavailable on this device.');
          try { key = safeStorage.decryptString(Buffer.from(state.keys[provider], 'base64')); }
          catch { throw new Error(`Could not decrypt the ${info.name} key. Replace it in Plugins.`); }
        }
        const recoveryPoll = recovery === true && /\/requests\/[^/]+(?:\/status)?$/i.test(parsed.pathname);
        if (state.budget.enabled && !local && !recoveryPoll) {
          const cost = amount(estimateUsd, 'Estimated cost per request', false);
          if (state.budget.reservedMicros + cost > state.budget.limitMicros) throw new Error('Estimated budget cap reached. Increase the cap or lower the estimate in Plugins.');
          state.budget.reservedMicros += cost;
        }
        if (!key) return {};
        return authHeaders(info.auth || 'bearer', key);
      });
    },
  };
}
module.exports = { createPluginStore, PROVIDERS, applyPluginList };
