/** Installed text models, smallest first to make the initial choice practical. */
export function localOllamaModels(response) {
  const data = typeof response === 'string' ? JSON.parse(response) : response;
  const seen = new Set();
  return (Array.isArray(data?.models) ? data.models : []).map((m) => ({ name: String(m?.name || m?.model || '').trim(), size: Number(m?.size) || Infinity }))
    .filter((m) => m.name && !/embed/i.test(m.name) && !seen.has(m.name) && seen.add(m.name))
    .sort((a,b) => a.size - b.size || a.name.localeCompare(b.name)).map((m) => m.name);
}
export function ollamaModelFromBody(body) { try { const data=JSON.parse(body); return typeof data.model === 'string' ? data.model : ''; } catch { return ''; } }
export function withOllamaModel(body, model) { const data=JSON.parse(body); if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Request body must be a JSON object.'); return JSON.stringify({ ...data, model }, null, 2); }
