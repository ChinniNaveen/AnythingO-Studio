// Smooth slow motion for any shot, whatever made it (Naveen, 19 Nov 2026, build order item 3: "Smooth slow motion (RIFE)
// for H3 clips. Studio only has it on the Wan route", then "generalize them"). One switch per shot with a film default,
// for every way a video is made: Wan, MiniMax H3, and the online makers. New frames are drawn in between with RIFE in
// ComfyUI where it is set up, else with ffmpeg's motion interpolation on the processor, so it works with no ComfyUI too.
// A slowed clip plays longer (2x: a 5 s clip becomes 10 s) and has no sound. Talking shots keep normal speed.

export const SLOW_CHOICES = [
  { value: 1, label: 'Normal speed', short: 'Normal' },
  { value: 2, label: 'Slow motion: half speed, twice as long', short: 'Slow 2×' },
  { value: 4, label: 'Very slow: quarter speed, four times as long', short: 'Slow 4×' },
];
export const SLOW_VALUES = SLOW_CHOICES.map((c) => c.value);
/**
 * The most memory a RIFE slow-down may take: ComfyUI holds the whole clip it reads (at the film's size) and every new
 * frame (at work size) until the clip is saved, each pixel 3 numbers of 4 bytes. Studio asks for 14 GB of RAM, so past
 * this the processor way is used instead.
 */
export const RIFE_MEMORY_GB = 12;
/** Whether RIFE can slow a clip of this length in memory: new frames at size { width, height }, read in at size input. */
export function rifeFits(seconds, factor, size, fps = 32, input = null) {
  const frames = Math.ceil((Number(seconds) || 5) * fps);
  const bytes = frames * factor * size.width * size.height * 12 + (input ? frames * input.width * input.height * 12 : 0);
  return bytes <= RIFE_MEMORY_GB * 1024 ** 3;
}

/** A slow setting as saved: 1, 2 or 4, or 0 for "the film's" (a shot) / normal (the film). Anything else is refused. */
export function cleanSlow(value) {
  if (value === '' || value === null || value === undefined || value === 'film' || value === 'auto') return 0;
  const n = Number(String(value).replace(/x$/i, ''));
  if (n === 0 || SLOW_VALUES.includes(n)) return n;
  throw new Error('Slow motion is 1 (normal speed), 2 (half speed) or 4 (quarter speed), or "" for the film\'s.');
}

/** How slow a shot is made: its own setting, else the film's (Made with), else normal. { factor, from }. */
export function slowOf(shot = {}, board = {}) {
  const own = Number(shot.slow) || 0;
  if (SLOW_VALUES.includes(own)) return { factor: own, from: 'shot' };
  const film = Number(board.makers?.slow) || 0;
  if (SLOW_VALUES.includes(film) && film > 1) return { factor: film, from: 'film' };
  return { factor: 1, from: 'normal' };
}

/** How slow a shot is really made: slowOf, but a talking shot is at normal speed, with the reason. { factor, from, why }. */
export function slowFor(shot = {}, board = {}) {
  const asked = slowOf(shot, board);
  const why = slowBlock(shot, asked.factor);
  return why ? { factor: 1, from: 'talking', why } : asked;
}

/** The slow motion a made clip has, from its name (-slow2x): 1 for a clip at normal speed. */
export const slowOfFile = (file) => Number(/-slow([24])x(?:-1080p32)?\.mp4$/i.exec(String(file || ''))?.[1] || 1);
/** The clip at normal speed that a slowed clip was made from. */
export const normalOf = (file) => String(file).replace(/-slow[24]x((?:-1080p32)?\.mp4)$/i, '$1');

/** Why a shot stays at normal speed although slow motion is asked for, or '' when it can be slowed. */
export function slowBlock(shot = {}, factor) {
  if (factor <= 1) return '';
  if ((shot.lines || []).length) return 'Talking shots keep normal speed, so the voice still matches the mouths.';
  return '';
}

/**
 * The ComfyUI graph: the finished clip in, drawn at work size, new frames drawn in between with RIFE, saved at the same
 * frame rate, so the motion is factor times slower and stays smooth. It is scaled back to the film's size by ffmpeg
 * afterwards (slowScaleArgs), so no frame is ever held in memory at full size.
 */
export function slowGraph({ video, factor, fps = 32, prefix, work }) {
  return {
    load: { class_type: 'LoadVideo', inputs: { file: video } },
    parts: { class_type: 'GetVideoComponents', inputs: { video: ['load', 0] } },
    down: { class_type: 'ImageScale', inputs: { image: ['parts', 0], upscale_method: 'lanczos', width: work.width, height: work.height, crop: 'center' } },
    rife: { class_type: 'RIFE VFI', inputs: { frames: ['down', 0], ckpt_name: 'rife49.pth', clear_cache_after_n_frames: 10, multiplier: factor,
      fast_mode: true, ensemble: true, scale_factor: 1, dtype: 'float32', torch_compile: false, batch_size: 1 } },
    made: { class_type: 'CreateVideo', inputs: { images: ['rife', 0], fps } },
    save: { class_type: 'SaveVideo', inputs: { video: ['made', 0], format: 'mp4', filename_prefix: `flows/${prefix}` } },
  };
}

/** The RIFE clip back at the film's size, with no sound. */
export function slowScaleArgs(input, output, { width, height }) {
  return ['-v', 'error', '-y', '-i', input, '-vf', `scale=${width}:${height}:flags=lanczos`, '-an', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', output];
}

/** The same with ffmpeg on the processor (no ComfyUI, or RIFE not installed): stretched in time, frames made by motion. */
export function slowFfmpegArgs(input, output, factor, fps = 32) {
  return ['-v', 'error', '-y', '-i', input, '-vf', `setpts=${factor}*PTS,minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1`,
    '-an', '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', output];
}

/** The slowed clip's file name: next to the clip, saying how slow. */
export const slowName = (file, factor) => String(file).replace(/(-1080p32)?\.mp4$/i, (_m, tag) => `-slow${factor}x${tag || ''}.mp4`);
