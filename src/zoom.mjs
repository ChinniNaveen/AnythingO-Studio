// The picture preview's zoom (src/MediaZoom.jsx), as plain numbers so it can be tested. scale 1 is the picture fitted
// to the window; x and y move the zoomed picture from the middle, in screen pixels.
export const MAX_ZOOM = 8;

/** The picture's size fitted inside the window (w x h), never made bigger than its real pixels. */
export function fitSize(naturalW, naturalH, roomW, roomH) {
  if (!(naturalW > 0 && naturalH > 0)) return { w: 0, h: 0 };
  const by = Math.min(1, Math.max(0, roomW) / naturalW, Math.max(0, roomH) / naturalH);
  return { w: Math.floor(naturalW * by), h: Math.floor(naturalH * by) };
}

/** Keep a zoomed picture covering the window: it can't be dragged past its own edges. */
export function clampPan({ scale = 1, x = 0, y = 0 }, { boxW = 0, boxH = 0, imgW = 0, imgH = 0 } = {}) {
  const maxX = Math.max(0, (imgW * scale - boxW) / 2);
  const maxY = Math.max(0, (imgH * scale - boxH) / 2);
  const keep = (v, max) => (Math.abs(v) <= max ? v : Math.sign(v) * max) || 0;
  return { x: keep(x, maxX), y: keep(y, maxY) };
}

/** Zoom to `target` keeping the picture point under `at` (pixels from the window's middle) where it is. */
export function zoomAt(now, target, at = { x: 0, y: 0 }, sizes = {}) {
  const scale = Math.min(MAX_ZOOM, Math.max(1, Number.isFinite(target) ? target : 1));
  if (scale === 1) return { ...now, scale: 1, x: 0, y: 0 };
  const from = now.scale || 1;
  const x = at.x - ((at.x - (now.x || 0)) / from) * scale;
  const y = at.y - ((at.y - (now.y || 0)) / from) * scale;
  return { ...now, scale, ...clampPan({ scale, x, y }, sizes) };
}
