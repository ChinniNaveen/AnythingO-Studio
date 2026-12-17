// Studio Cut export presets (#155): one plain question, "where is it going?". Pure and browser-safe: the editor lists
// them, the export turns the chosen one into ffmpeg arguments (electron/cut-render.mjs). A preset never changes the
// cut: a different shape is fitted at the end, with bars or filled from the centre.

/** quality is a constant-quality number on the x264 CRF scale (lower is better); each encoder maps it to its own. */
export const PRESETS = [
  { id: 'youtube', name: 'YouTube', note: 'Wide 16:9, levelled to -14 LUFS.', size: { w: 1920, h: 1080 }, quality: 18, audio: '192k', loudness: true },
  { id: 'shorts', name: 'Shorts / Reels', note: 'Tall 9:16 for Shorts, Reels and TikTok, levelled to -14 LUFS.', size: { w: 1080, h: 1920 }, quality: 18, audio: '192k', loudness: true },
  { id: 'best', name: 'Best quality', note: 'The cut\'s own size, the most detail, for keeping or editing again. Loudness as set in the cut.', size: null, quality: 14, audio: '320k', loudness: null },
  { id: 'small', name: 'Small file', note: 'At most 720 on the short side, a smaller file for sending, levelled to -14 LUFS.', size: 'small', quality: 26, audio: '128k', loudness: true },
];

/** The preset that fits the cut's shape: Shorts / Reels for a tall cut, YouTube for a wide one. */
export const defaultPreset = (cut) => (cut?.size && cut.size.h > cut.size.w ? 'shorts' : 'youtube');

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/**
 * What an export makes: { preset, w, h, fit, quality, audio, loudness }. fit is 'none' when the shape matches the cut
 * (a plain resize), else 'bars' (the whole picture with bars, the default) or 'fill' (filled from the centre, the
 * edges cut off). loudness: true levels to -14 LUFS; null (Best quality) follows the cut's own Level for posting.
 */
export function presetPlan(cut, id = defaultPreset(cut), fit = 'bars') {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) throw new Error(`There is no export preset "${id}". The presets are ${PRESETS.map((p) => p.id).join(', ')}.`);
  if (!['bars', 'fill'].includes(fit)) throw new Error('fit must be "bars" or "fill".');
  const own = cut.size;
  let { w, h } = own;
  if (preset.size === 'small') { const scale = Math.min(1, 720 / Math.min(own.w, own.h)); w = even(own.w * scale); h = even(own.h * scale); }
  else if (preset.size) ({ w, h } = preset.size);
  const sameShape = Math.abs(w / h - own.w / own.h) < 0.01;
  const loudness = preset.loudness ?? (cut.mix?.loudness !== false);
  return { preset: preset.id, w, h, fit: sameShape ? 'none' : fit, quality: preset.quality, audio: preset.audio, loudness };
}

/** True when the preset's shape differs from the cut's, so the person chooses bars or fill. */
export const needsFit = (cut, id) => presetPlan(cut, id).fit !== 'none';

/** The words for an encoder, for the export bar. */
export const ENCODER_WORDS = { h264_nvenc: 'on the graphics card (NVIDIA NVENC)', h264_amf: 'on the graphics card (AMD AMF)', h264_qsv: 'on the graphics chip (Intel Quick Sync)', libx264: 'on the processor (x264)' };
