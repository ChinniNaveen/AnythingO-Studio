// Studio Cut beat grid and scene marks (#153). Pure, and safe in the browser (no Node modules).

/** Beat times between from and to for a tempo, starting at offset. Every 4th beat is a bar. */
export function beatTimes(bpm, from, to, offset = 0) {
  const step = 60 / Number(bpm);
  if (!(step > 0) || !(to > from) || (to - from) / step > 4000) return [];
  const out = [];
  const first = Math.ceil((from - offset) / step - 1e-9);
  for (let n = first; offset + n * step <= to + 1e-9; n += 1) out.push({ time: Math.round((offset + n * step) * 1e4) / 1e4, bar: ((n % 4) + 4) % 4 === 0 });
  return out;
}

const same = (a, b) => String(a || '').replace(/\\/g, '/').toLowerCase() === String(b || '').replace(/\\/g, '/').toLowerCase();

/** For each video clip, the film shot it came from (number, scene, title); and a mark where the scene changes. */
export function clipShots(videoItems, shots) {
  const sorted = [...(videoItems || [])].sort((a, b) => a.start - b.start);
  const found = new Map(); const marks = [];
  let last = null;
  for (const item of sorted) {
    const shot = (shots || []).find((s) => (s.takes || []).some((t) => same(t.file, item.path)) || same(s.file, item.path));
    if (!shot) continue;
    found.set(item.id, { number: shot.number, scene: shot.scene ?? '', ...(shot.title ? { title: String(shot.title) } : {}) });
    const scene = String(shot.scene ?? '');
    if (scene && scene !== last) marks.push({ time: item.start, scene });
    if (scene) last = scene;
  }
  return { byClip: found, marks };
}

/** The tempo of the film's chosen music, from its Music tab record, or 0 when it is not known. */
export const tempoOf = (cues, chosen) => {
  const cue = (cues || []).find((c) => same(c.file, chosen) || same(c.raw, chosen));
  const bpm = Number(cue?.bpm);
  return bpm >= 40 && bpm <= 240 ? bpm : 0;
};
