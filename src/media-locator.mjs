// Shows pictures, video, sound and demo games found anywhere inside a step's result.
const IMAGE = /^data:image\/|\.(png|jpe?g|gif|webp|svg|bmp)(\?|&|#|$)/i;
const VIDEO = /^data:video\/|\.(mp4|webm|mov|m4v)(\?|&|#|$)/i;
const AUDIO = /^data:audio\/|\.(mp3|wav|ogg|flac|m4a)(\?|&|#|$)/i;

export function findMedia(value, found = [], depth = 0, hint = '') {
  if (found.length >= 8 || depth > 6 || value == null) return found;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const candidates = /^(data:|https?:|file:)/i.test(trimmed) && !/\s/.test(trimmed)
      ? [trimmed] : [...value.matchAll(/https?:\/\/[^\s"'<>]+/gi)].map((m) => m[0].replace(/[),.;\]}]+$/, ''));
    for (const src of candidates) {
      const kind = VIDEO.test(src) ? 'video' : AUDIO.test(src) ? 'audio' : IMAGE.test(src) ? 'image' : hint;
      if (kind && !found.some((m) => m.src === src) && found.length < 8) found.push({ kind, src });
    }
    return found;
  }
  if (typeof value === 'object') {
    if (value.type === 'game' && typeof value.html === 'string') found.push({ kind: 'game', html: value.html });
    const mime = String(value.content_type || value.mime_type || value.mimeType || '');
    const parentHint = /^image\//i.test(mime) ? 'image' : /^video\//i.test(mime) ? 'video' : /^audio\//i.test(mime) ? 'audio' : hint;
    for (const [key, item] of Object.entries(value)) {
      if (key === 'html') continue;
      const childHint = /^(images?|pictures?|photos?|image_url|image_urls)$/i.test(key) ? 'image'
        : /^(videos?|clips?|video_url|video_urls)$/i.test(key) ? 'video'
        : /^(audios?|audio_url|audio_urls)$/i.test(key) ? 'audio' : parentHint;
      findMedia(item, found, depth + 1, childHint);
    }
  }
  return found;
}

// Pictures for a step's tile: its attached images, then what its last run made. Local paths become file:// addresses.
const LOCAL = /^([a-zA-Z]:[\\/]|\/)/;
const LOCAL_FILE = /(?:(?<![\w/])[a-zA-Z]:[\\/]|(?<=^|[\s"'(=])\/(?!\/))[^\r\n"'<>|*?]*?\.(?:png|jpe?g|gif|webp|bmp|mp4|webm|mov|m4v|mp3|wav|ogg|flac|m4a)(?=$|[\s"',;)\]])/gim;
export const fileUrl = (p) => LOCAL.test(p) ? encodeURI(`file:///${p.replace(/\\/g, '/').replace(/^\//, '')}`).replace(/#/g, '%23') : p;
export function localMedia(value, found = [], depth = 0) {
  if (found.length >= 8 || depth > 6 || value == null) return found;
  if (typeof value === 'string') {
    // A program's output often says "Saved D:\\...\\shot.png" among other lines, so look for paths inside each line.
    for (const match of value.matchAll(LOCAL_FILE)) {
      if (found.length >= 8) break;
      const file = match[0].trim();
      const src = fileUrl(file);
      if (found.some((m) => m.src === src)) continue;
      found.push({ kind: VIDEO.test(file) ? 'video' : AUDIO.test(file) ? 'audio' : 'image', src });
    }
    return found;
  }
  if (typeof value === 'object') for (const [key, item] of Object.entries(value)) if (key !== 'html') localMedia(item, found, depth + 1);
  return found;
}
// The picture a detail value points at (a local path or a web link), or null.
export function detailPicture(value) {
  const text = typeof value === 'string' ? value.trim().replace(/^"|"$/g, '') : '';
  if (!IMAGE.test(text)) return null;
  if (/^https?:/i.test(text)) return text;
  return /^[a-z]:[\\/]/i.test(text) ? fileUrl(text) : null;
}

export function tilePictures(files = [], output, details = []) {
  // A start picture named in a detail (such as "still") shows too, so video steps show their still before a run.
  const named = details.map((d) => ({ src: detailPicture(d?.value), label: d?.key })).filter((d) => d.src).map((d) => ({ kind: 'image', ...d }));
  const attached = files.filter((f) => IMAGE.test(f.name) && f.path).map((f) => ({ kind: 'image', src: fileUrl(f.path), label: f.name }));
  const made = output === undefined ? [] : [...findMedia(output), ...localMedia(output)].filter((m) => m.kind === 'image' || m.kind === 'video');
  return [...made.map((m) => ({ ...m, label: 'Made by the last run' })), ...named, ...attached];
}


// Only treat a whole input value as media; ordinary prompts mentioning a path stay text fields.
export function inputMedia(value, hint = '') {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || !/^(?:[a-z]:[\\/]|\/(?!\/)|https?:\/\/|file:\/\/|data:(?:image|video)\/)/i.test(text)) return null;
  if (VIDEO.test(text)) return { kind: 'video', src: fileUrl(text) };
  if (IMAGE.test(text)) return { kind: 'image', src: fileUrl(text) };
  if (/^https?:\/\//i.test(text) && ['image', 'video'].includes(hint)) return { kind: hint, src: text };
  return null;
}
