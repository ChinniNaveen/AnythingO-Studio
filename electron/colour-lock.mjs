// Keeps a shot's light steady between frames. A picture edit told to keep everything still drifts brighter or darker, and the
// video between two such frames pulses. This moves the whole edit back to the first frame's light and overall colour.
// It's the same shift for every pixel on purpose: changing colours area by area also repainted things that really changed,
// such as a sleeve taking the blue of a boat that used to be there (tested on The Paper Boat, 5 Nov 2026).
const SCALE = 16;
const median = (list) => { const sorted = [...list].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)]; };

function blockMeans(data, width, height, offset) {
  const w = Math.ceil(width / SCALE); const h = Math.ceil(height / SCALE);
  const sum = new Float64Array(w * h); const count = new Uint32Array(w * h);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = Math.floor(y / SCALE) * w + Math.floor(x / SCALE);
    sum[at] += data[(y * width + x) * 4 + offset]; count[at] += 1;
  }
  return Array.from(sum, (v, i) => v / count[i]);
}

/** The shift for one channel, from the middle of all the blocks, so what really changed doesn't sway it. */
export function toneShift(first, edit, width, height, offset) {
  const a = blockMeans(first, width, height, offset); const b = blockMeans(edit, width, height, offset);
  return median(a.map((v, i) => v - b[i]));
}

/** Returns the edit with the first frame's light, or null if the pictures can't be compared. Alpha is left alone. */
export function toneLock(first, edit, width, height, limit = 40) {
  if (first.length !== edit.length || first.length !== width * height * 4) return null;
  const shifts = [0, 1, 2].map((offset) => toneShift(first, edit, width, height, offset));
  if (shifts.some((s) => Math.abs(s) > limit)) return null; // a shift that large is a real change of light, so leave it
  const out = new Uint8Array(edit);
  for (let i = 0; i < out.length; i += 4) for (let c = 0; c < 3; c += 1) out[i + c] = Math.max(0, Math.min(255, Math.round(edit[i + c] + shifts[c])));
  return out;
}
