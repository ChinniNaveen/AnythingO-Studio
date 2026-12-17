// Shared by the desktop process and browser fallback. Limits keep results usable in the UI.
export async function requestHttp(config, signal, fetcher = fetch) {
  const url = new URL(config.url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP or HTTPS URL without embedded credentials.');
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(config.method)) throw new Error('Unsupported HTTP method.');
  if (!Number.isFinite(config.timeout) || config.timeout < 1 || config.timeout > 600) throw new Error('Invalid request timeout.');
  if (config.body !== undefined && (typeof config.body !== 'string' || config.body.length > 16_000_000)) throw new Error('Request body exceeds 16 MB.');
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, config.timeout * 1000);
  try {
    const headers = { Accept: 'application/json, text/plain' };
    if (config.body !== undefined) headers['Content-Type'] = 'application/json';
    if (config.token) headers.Authorization = `Bearer ${config.token}`;
    if (config.authHeaders && typeof config.authHeaders === 'object') Object.assign(headers, config.authHeaders);
    const response = await fetcher(url.href, { method: config.method, headers, body: config.body,
      signal: controller.signal, redirect: 'error', credentials: 'omit' });
    if (!response.ok) {
      await response.body?.cancel();
      const help = { 401: 'Check the API key in Plugins.', 403: 'Check your key permissions and model access.',
        402: 'Check your provider credits or billing.', 422: 'Check the model, voice, language and request fields.',
        429: 'Rate or quota limit reached. Check your provider dashboard before retrying.' }[response.status]
        || (response.status >= 500 ? 'The provider is unavailable. Try again later.' : 'Check the API URL and request settings.');
      // Do not echo provider error bodies: they can contain credentials or submitted text.
      throw new Error(`HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}. ${help}`); // other code reads this start
    }
    const contentType = response.headers.get('content-type') || '';
    // A picture, sound or video answer (a voice from ElevenLabs or OpenAI, say) comes back as a data: address, like
    // Sarvam's base64 audio, so the plugin list alone can add such a company. Anything else that isn't text is refused.
    const media = /^(audio|image|video)\/[\w.+-]+/i.exec(contentType)?.[0];
    if (contentType && !media && !/json|^text\//i.test(contentType)) {
      await response.body?.cancel();
      throw new Error('The API returned a binary file. Use an endpoint that returns JSON, text, a picture, a sound or a video.');
    }
    if (!response.body) return '';
    if (media) {
      const chunks = []; let bytes = 0; const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 20_000_000) { await reader.cancel(); throw new Error('API response exceeds 20 MB.'); }
          chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      const all = new Uint8Array(bytes); let at = 0;
      for (const c of chunks) { all.set(c, at); at += c.byteLength; }
      let binary = ''; for (let i = 0; i < all.length; i += 0x8000) binary += String.fromCharCode.apply(null, all.subarray(i, i + 0x8000));
      return `data:${media.toLowerCase()};base64,${btoa(binary)}`;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 20_000_000) { await reader.cancel(); throw new Error('API response exceeds 20 MB.'); }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally { reader.releaseLock(); }
    if (!text) return '';
    if (/json/i.test(contentType)) {
      try { return JSON.parse(text); } catch { throw new Error('The API returned invalid JSON.'); }
    }
    return text;
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Run stopped.', 'AbortError');
    if (timedOut) throw new Error(`Request timed out after ${config.timeout} seconds.`);
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
