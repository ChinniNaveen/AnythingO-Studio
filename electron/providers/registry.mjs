// Data-driven Provider Adapter Registry for AnythingO Studio (Toonflow-inspired).
// Every provider adapter declares `{ id, name, kind, local, commercial, licenceGate, capabilities, buildGraph, submit, poll, cost }`
// so `film-scene.mjs`, `film-board.mjs`, and online runners share one dispatch & policy table
// while preserving DPAPI key gates, Plugins budget caps, commercial-licence routing, and "On this PC" defaults.

const REQUIRED_ID = /^[a-z0-9][a-z0-9._-]{1,63}$/i;

export function validateAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') throw new Error('Provider adapter must be an object.');
  if (typeof adapter.id !== 'string' || !REQUIRED_ID.test(adapter.id)) {
    throw new Error(`Invalid provider adapter id: "${adapter.id}".`);
  }
  if (!['image', 'video', 'audio', 'multimodal'].includes(adapter.kind)) {
    throw new Error(`Provider adapter "${adapter.id}" must specify kind: image | video | audio | multimodal.`);
  }
  if (!Array.isArray(adapter.capabilities) || !adapter.capabilities.length) {
    throw new Error(`Provider adapter "${adapter.id}" must declare at least one capability.`);
  }
  if (typeof adapter.cost !== 'function') {
    throw new Error(`Provider adapter "${adapter.id}" must provide a cost(params) function.`);
  }
  if (typeof adapter.submit !== 'function' && typeof adapter.buildGraph !== 'function') {
    throw new Error(`Provider adapter "${adapter.id}" must provide buildGraph() and/or submit().`);
  }
  return Object.freeze({
    id: adapter.id,
    name: String(adapter.name || adapter.id),
    kind: adapter.kind,
    provider: String(adapter.provider || (adapter.local ? 'local' : adapter.id)),
    local: adapter.local !== false,
    commercial: adapter.commercial !== false,
    licenceGate: adapter.licenceGate || '',
    requiresKey: Boolean(adapter.requiresKey ?? !adapter.local),
    maxRefs: Number.isFinite(Number(adapter.maxRefs)) ? Number(adapter.maxRefs) : 0,
    capabilities: Object.freeze([...new Set(adapter.capabilities.map(String))]),
    buildGraph: adapter.buildGraph || null,
    submit: adapter.submit || null,
    poll: adapter.poll || null,
    cost: adapter.cost,
  });
}

export function createProviderRegistry(initialAdapters = []) {
  const adapters = new Map();

  function register(adapter) {
    const clean = validateAdapter(adapter);
    adapters.set(clean.id, clean);
    return clean;
  }

  function get(id) {
    return adapters.get(String(id || '')) || null;
  }

  function has(id) {
    return adapters.has(String(id || ''));
  }

  function list(filter = {}) {
    const out = [];
    for (const adapter of adapters.values()) {
      if (filter.kind && adapter.kind !== filter.kind && adapter.kind !== 'multimodal') continue;
      if (filter.local !== undefined && adapter.local !== Boolean(filter.local)) continue;
      if (filter.commercial === true && !adapter.commercial) continue;
      if (filter.capability && !adapter.capabilities.includes(filter.capability)) continue;
      if (filter.provider && adapter.provider !== filter.provider) continue;
      out.push(adapter);
    }
    return out;
  }

  function capabilities(id) {
    return get(id)?.capabilities || [];
  }

  function estimateCost(id, params = {}) {
    const adapter = get(id);
    if (!adapter) return 0;
    const raw = Number(adapter.cost(params));
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }

  /**
   * Resolves the right adapter under AnythingO's standing rules:
   * - "On this PC" (`local: true`) is ALWAYS the default unless an explicit online maker is selected.
   * - Commercial-safe mode routes local pictures to Apache-2.0 `comfy-qwen-image-2512` / `comfy-qwen-image-edit-2511`.
   * - Online paid adapters always carry `requiresKey: true` so DPAPI + Plugins budget checks are enforced.
   */
  function resolve({ kind = 'image', mode = 'first', maker = '', commercial = false, online = null, h3Mode = '' } = {}) {
    const explicit = String(maker || '').trim();
    if (explicit && adapters.has(explicit)) {
      const chosen = adapters.get(explicit);
      if (commercial && !chosen.commercial && chosen.local && kind === 'image') {
        return adapters.get(mode === 'edit' ? 'comfy-qwen-image-edit-2511' : 'comfy-qwen-image-2512') || chosen;
      }
      return chosen;
    }

    if (kind === 'image') {
      if (online?.image) {
        return adapters.get(online.imageModel || '') || adapters.get('flows-account') || adapters.get('fal-nano-banana-21');
      }
      if (mode === 'edit') return adapters.get('comfy-qwen-image-edit-2511');
      return adapters.get(commercial ? 'comfy-qwen-image-2512' : 'comfy-qwen-image-21');
    }

    if (kind === 'video') {
      if (mode === 'h3' || h3Mode === 'fl2va' || h3Mode === 'ref2va' || h3Mode === 'pih3-hd' || h3Mode === 'pih3-hd-35mm') {
        return adapters.get('comfy-minimax-h3');
      }
      if (mode === 'talk') {
        return adapters.get(h3Mode === 'talk-h3' ? 'comfy-minimax-h3' : 'comfy-infinitetalk');
      }
      if (online && (online.makesVideo ?? online.video)) {
        return adapters.get(online.videoModel || '') || adapters.get('flows-account') || adapters.get('fal-wan3');
      }
      return adapters.get('comfy-wan22');
    }

    return null;
  }

  /** Runs an adapter's submit + poll lifecycle cleanly, enforcing DPAPI/budget `headers` for paid adapters. */
  async function execute(id, params = {}, runtime = {}) {
    const adapter = get(id);
    if (!adapter) throw new Error(`Unknown provider adapter: "${id}".`);
    if (adapter.requiresKey && !adapter.local && !runtime.headers && !runtime.online && !runtime.token) {
      throw new Error(`${adapter.name} requires a configured key or sign-in through Plugins before sending paid requests.`);
    }
    const graph = adapter.buildGraph ? adapter.buildGraph(params) : null;
    const submitted = adapter.submit
      ? await adapter.submit({ ...params, graph, costUsd: estimateCost(id, params) }, runtime)
      : { graph };
    if (adapter.poll) {
      return adapter.poll(submitted, runtime);
    }
    return submitted;
  }

  for (const adapter of initialAdapters) register(adapter);

  return {
    register,
    get,
    has,
    list,
    capabilities,
    estimateCost,
    resolve,
    execute,
  };
}
