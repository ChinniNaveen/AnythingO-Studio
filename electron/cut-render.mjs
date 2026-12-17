// Studio Cut (#92): a cut (src/cut-model.mjs) made into ffmpeg work. exportArgs is the whole film as an MP4, frameArgs one
// composited frame as a PNG, so an agent can look at its own cut. Both build the picture the same way: the background,
// then each video item scaled into the frame and laid over it in time order (a dissolve is the later item fading in
// over the earlier one, which keeps playing underneath), then the titles and captions drawn with drawtext.
// The ffmpeg used is the one Studio already found; nothing here has a fixed path.
import { mkdir, readdir, readFile, mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROLE_LANE, laneRole, counterExpansion, cutLength, DUCK_RAMP, effectiveSpeed, fadeLevel, fitFilter, highlightAt, highlightWindows, highlightWords, rampSourceOffset, textAt, textMotionAt, textMotionExpr, duckRanges, itemDip, itemsAt, laneHeard, laneLevel, mixOf } from '../src/cut-model.mjs';
import { gradeFilterChain } from '../src/cut-color.mjs';
import { hasSpeedRamp, isRampedAudioMuted, speedRampAudioGraph, speedRampVideoFilter } from '../src/cut-speed-ramp.mjs';
import { cueSheet, cueSheetCsv, cueSheetText } from '../src/cut-cues.mjs';
import { textMeasurer } from './font-metrics.mjs';
import { flashCheck, flashText } from '../src/motion-check.mjs';
import { brightnessArguments, parseBrightness } from './motion-render.mjs';
import { videoCutPoints, checkBrightnessJumps, checkAudioJumps, formatSeamsNote, SEAM_PCM_RATE, SEAM_PCM_CHANNELS } from '../src/cut-seams.mjs';
import { atomicWrite, escapeFfmpegFilterPath, requireDiskSpace, safeRename } from './safe-fs.mjs';

const EPSILON = 0.001;
const r = (n) => Math.round(n * 1e4) / 1e4;
const end = (item) => item.start + item.length;
/** '#RRGGBB' or '#RRGGBBAA' -> ffmpeg's 0xRRGGBB@alpha. */
export const ffColour = (hex) => { const h = String(hex).replace('#', ''); return `0x${h.slice(0, 6)}${h.length === 8 ? `@${r(parseInt(h.slice(6), 16) / 255)}` : ''}`; };
/** A file path inside a filter graph: forward slashes, quoted, with : and ' escaped. */
export const filterPath = (file) => escapeFfmpegFilterPath(file);

const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });
/** The letters as a reader sees them: an accent, an emoji or an Indic conjunct stays one letter. */
export const graphemes = (text) => [...segmenter.segment(String(text))].map((g) => g.segment);

/** Breaks text into lines that fit the frame, from the font size (an average letter is about half its height wide). */
export function wrapText(text, fontPixels, frameWidth, spacing = 0) {
  const perLine = Math.max(8, Math.floor((frameWidth * 0.9) / (fontPixels * 0.55 + Math.max(0, spacing))));
  const lines = [];
  for (const paragraph of String(text).split(/\r?\n/)) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && (line + ' ' + word).length > perLine) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines.filter((line, i) => line || i < lines.length - 1);
}

/** An outline thin enough to vanish is drawn at least this wide (#244): 2 px, or 1/400 of the frame height. */
export const outlinePixels = (outline, h) => (outline > 0 ? Math.max(2, Math.round(h / 400), Math.round(outline * h)) : 0);
const measureText = textMeasurer();
/**
 * #299: the soft halo round the letters as drawtext edges: widest and faintest first, so the glow fades outwards like a
 * blur. [] with no halo. Each pass is { width, colour } with the halo colour's own see-through scaled down.
 */
export function haloPasses(style, h) {
  const reach = Math.round((style.halo || 0) * h);
  if (reach < 1) return [];
  const hex = String(style.haloColour || '#000000B3').replace('#', '');
  const alpha = hex.length === 8 ? parseInt(hex.slice(6), 16) / 255 : 1;
  const tint = (share) => `#${hex.slice(0, 6)}${Math.max(1, Math.round(alpha * share * 255)).toString(16).padStart(2, '0').toUpperCase()}`;
  return [[1, 0.25], [0.66, 0.35], [0.33, 0.55]].map(([part, share]) => ({ width: Math.max(1, Math.round(reach * part)), colour: tint(share) }));
}
/**
 * One title or caption drawn on the picture: graph statements from `picture` to `[${label}]` (#244).
 * io: { fontFile(name), textFile(text) -> a file drawtext reads (so nothing needs escaping), measure(font, text, px) }.
 * at: seconds on the timeline for one frame (cut_frame): the counter's number, the motion and the lit word are worked
 * out here with the same sums as Play (src/cut-model.mjs). Left out (the export), ffmpeg works them out on every frame
 * from t, and each part shows only while it runs.
 *   The box is drawn by us, round the whole block, with padding and round corners (drawtext's own box hugged each line).
 *   The lines are centred by their measured width, so a lit word can be drawn again in place: the line up to and
 *   including the word in the highlight colour, then the line up to the word in the text colour over it.
 */
function textGraph(item, label, picture, cut, io, at) {
  const { w, h } = cut.size; const style = item.style; const frame = at !== undefined;
  const measure = io.measure || measureText;
  const size = Math.max(8, Math.round(style.size * h));
  // Build order item 4: letter spacing (a share of the text height, added after each letter) and line spacing (the
  // distance from one line to the next, as a share of the text height; 1.3 if left out).
  const counted = !!item.counter;
  const spacing = counted ? 0 : Math.round((style.letterSpacing || 0) * size); // a counting number changes as it plays
  const lines = wrapText(item.counter && !item.text.includes('{n}') ? '{n}' : item.text, size, w, spacing);
  const step = Math.round(size * (style.lineSpacing > 0 ? style.lineSpacing : 1.3));
  // The block is centred on y: the steps between lines plus one line (1.3 text heights, as before line spacing), so
  // changing the line spacing never moves a single line.
  const block = (lines.length - 1) * step + Math.round(size * 1.3);
  // A drop shadow: the words again, offset down and right, in the shadow colour (drawtext's own shadow).
  const shadow = Math.round((style.shadow || 0) * h);
  const font = io.fontFile(style.font);
  const motion = frame ? textMotionAt(item, at) : textMotionExpr(item);
  const scale = frame ? (motion.scale === 1 ? null : r(motion.scale)) : motion.scale;
  const alpha = frame ? (motion.alpha === 1 ? null : r(motion.alpha)) : motion.alpha;
  const border = outlinePixels(style.outline, h);
  const showing = (from, to) => (frame ? '' : `:enable='gte(t,${r(from - EPSILON)})*lt(t,${r(to - EPSILON)})'`);
  const cx = r(style.x * w); const cy = r(style.y * h);
  const shownText = (line) => (item.counter && line.includes('{n}') ? line.replaceAll('{n}', textAt({ ...item, text: '{n}' }, frame ? at : item.start)) : line);
  const spaced = (text) => measure(font, text, size) + (spacing ? spacing * Math.max(0, [...text].length - 1) : 0);
  const widths = lines.map((line) => spaced(shownText(line)));
  // A counter's box is as wide as its widest number (its first or its last), so the export's one box fits them all.
  const boxWidths = item.counter ? lines.map((line) => Math.max(...[item.start, end(item) - EPSILON * 2].map((t) => measure(font, line.replaceAll('{n}', textAt({ ...item, text: '{n}' }, t)), size)))) : widths;
  const out = [];
  let pic = picture;
  // The box: one rounded rectangle round the block, made once and shown for the item's time.
  if (style.box) {
    const pad = Math.round((style.boxPadding ?? 0.4) * size);
    const bw = Math.max(2, Math.ceil((Math.max(...boxWidths) + pad * 2) / 2) * 2); const bh = Math.max(2, Math.ceil(((lines.length - 1) * step + size + pad * 2) / 2) * 2);
    const rr = Math.min(Math.round((style.boxRadius ?? 0.3) * size), Math.floor(Math.min(bw, bh) / 2));
    const hex = String(style.boxColour).replace('#', ''); const [cr, cg, cb] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)); const ca = hex.length === 8 ? parseInt(hex.slice(6), 16) : 255;
    const fade = frame ? (alpha !== null ? Number(alpha) : 1) : 1;
    const corner = rr > 0 ? `*clip(${rr}+0.5-hypot(max(max(${rr}-X,X-${bw - 1 - rr}),0),max(max(${rr}-Y,Y-${bh - 1 - rr}),0)),0,1)` : '';
    const shape = `color=c=black:s=${bw}x${bh}:r=${cut.fps},trim=end_frame=1,format=rgba,geq=r=${cr}:g=${cg}:b=${cb}:a='${r(ca * fade)}${corner}'`;
    const x = Math.round(style.x * w - bw / 2); const y = Math.round(style.y * h - block / 2 - pad);
    if (frame) out.push(`${shape}[${label}b]`);
    else {
      // The box fades with the words (a pop's quick fade too); it keeps its size while the words spring.
      const fades = [];
      if (item.textIn) fades.push(`fade=t=in:st=${r(item.start)}:d=${r(item.textIn.kind === 'pop' ? item.textIn.length / 2.5 : item.textIn.length)}:alpha=1`);
      if (item.textOut) { const d = item.textOut.kind === 'pop' ? item.textOut.length / 2.5 : item.textOut.length; fades.push(`fade=t=out:st=${r(end(item) - d)}:d=${r(d)}:alpha=1`); }
      out.push(`${shape},loop=loop=-1:size=1,trim=duration=${r(item.length)},setpts=PTS-STARTPTS+${r(item.start)}/TB${fades.map((f) => `,${f}`).join('')}[${label}b]`);
    }
    out.push(`${pic}[${label}b]overlay=x=${x}:y=${y}:format=auto${frame ? '' : ':eof_action=pass'}[${label}o]`);
    pic = `[${label}o]`;
  }
  const lit = item.highlight ? (frame ? highlightAt(item, at) : null) : -1;
  const windows = item.highlight ? highlightWindows(item) : [];
  let word = 0; // the place of each line's first word among all the words
  const draws = []; const halos = [];
  lines.forEach((line, i) => {
    const counting = item.counter && line.includes('{n}');
    const words = !counting ? line : frame ? shownText(line) : counterExpansion(item, line);
    const offset = r(i * step - block / 2);
    const left = item.highlight ? (scale !== null ? `'${cx}-${r(widths[i] / 2)}*${scale}'` : r(cx - widths[i] / 2)) : `${cx}-text_w/2`;
    const one = (text, colour, when = '', edge = { width: border, colour: style.outlineColour }, x = left, drop = false) => [
      `drawtext=fontfile=${filterPath(font)}:textfile=${filterPath(io.textFile(text))}:expansion=${counting && !frame ? 'normal' : 'none'}`,
      scale !== null ? `:fontsize='max(1,round(${size}*${scale}))'` : `:fontsize=${size}`,
      `:fontcolor=${ffColour(colour)}`,
      edge.width ? `:borderw=${edge.width}:bordercolor=${ffColour(edge.colour)}` : '',
      alpha !== null ? `:alpha='${alpha}'` : '', // 0 too: a fade's first frame is clear
      // A lit line is placed by its baseline (the font's own ascent, the same for any words), so "one" sits where it
      // sits in "one two"; drawtext otherwise puts the top of the tallest letter of each string at y.
      // Spaced letters are drawn one by one, so they sit on the baseline the same way.
      item.highlight || spacing ? `:y='${scale !== null ? `${cy}+${r(offset + size * 0.8)}*${scale}` : r(style.y * h + offset + size * 0.8)}-ascent'`
        : `:y=${scale !== null ? `'${cy}+${offset}*${scale}'` : r(style.y * h + offset)}`,
      `:x=${x}`,
      drop && shadow ? `:shadowx=${shadow}:shadowy=${shadow}:shadowcolor=${ffColour(style.shadowColour || '#000000A6')}` : '',
      when || showing(item.start, end(item)),
    ].join('');
    // With letter spacing each letter (a whole grapheme, so an accent or a conjunct stays with its letter) is drawn on
    // its own, placed by the width of the line up to it plus the spacing (drawtext has no spacing of its own).
    // from: draw only the letters from that one on (a lit word is the line up to it, so it lands on the same letters).
    // An outline is drawn for every letter before any letter's fill, as drawtext does for a whole line, so a letter's
    // outline never covers the letter before it.
    const startX = r(cx - widths[i] / 2);
    const draw = (text, colour, when = '', edge, drop = false, from = 0) => {
      if (!spacing) return one(text, colour, when, edge, left, drop);
      const letters = graphemes(text);
      const placed = letters.map((ch, j) => (j < from || /^\s+$/.test(ch) ? null : { ch, at: r(measure(font, letters.slice(0, j).join(''), size) + j * spacing) })).filter(Boolean);
      const x = (at) => (scale !== null ? `'${cx}+(${r(at - widths[i] / 2)})*${scale}'` : r(startX + at));
      const outlined = edge === undefined && border > 0;
      const first = placed.map((l) => one(l.ch, colour, when, edge, x(l.at), drop));
      return (outlined ? [...first, ...placed.map((l) => one(l.ch, colour, when, { width: 0 }, x(l.at)))] : first).join(',');
    };
    // #299: a soft halo, not a box: the words in the halo colour with three widening, fainter edges. Every line's halo
    // goes under all the words, so a wrapped line's halo never covers the line above it.
    for (const pass of haloPasses(style, h)) halos.push(draw(words, pass.colour, '', pass));
    draws.push(draw(words, style.colour, '', undefined, true));
    if (!item.highlight) return;
    const mine = highlightWords(line);
    mine.forEach((_, k) => {
      const g = word + k;
      if (frame && g !== lit) return;
      const when = frame ? '' : showing(windows[g].from, windows[g].to);
      if (!frame && windows[g].to - windows[g].from <= EPSILON) return;
      // Spaced letters are each their own drawtext, so only the lit word's letters are drawn again.
      if (spacing) { draws.push(draw(mine.slice(0, k + 1).join(' '), item.highlight.colour, when, undefined, false, graphemes(mine.slice(0, k).join(' ') + (k > 0 ? ' ' : '')).length)); return; }
      draws.push(draw(mine.slice(0, k + 1).join(' '), item.highlight.colour, when));
      // Twice, so the faint edge of the lit colour round the earlier words is covered too.
      if (k > 0) { const before = draw(mine.slice(0, k).join(' '), style.colour, when); draws.push(before, before); }
    });
    word += mine.length;
  });
  out.push(`${pic}${[...halos, ...draws].join(',')}[${label}]`);
  return out;
}

/**
 * #301: the ffmpeg input of an item on the overlay lane. A picture loops; a see-through video is read from its `in`
 * point (VP9 through libvpx, the only decoder that reads its see-through part). at: the frame's time into the item.
 */
export function overlayInput(item, cut, at) {
  if (isStill(item)) return at !== undefined ? ['-loop', '1', '-i', item.path] : ['-loop', '1', '-framerate', String(cut.fps), '-t', String(r(item.length)), '-i', item.path];
  // ffmpeg's own VP8 and VP9 decoders drop the see-through part, so the libvpx ones read them.
  const decoder = item.codec === 'vp9' ? ['-c:v', 'libvpx-vp9'] : item.codec === 'vp8' ? ['-c:v', 'libvpx'] : [];
  return at !== undefined ? [...decoder, '-ss', String(r(item.in + at)), '-i', item.path] : [...decoder, '-ss', String(r(item.in)), '-t', String(r(item.length)), '-i', item.path];
}
/** A picture on the overlay lane sized and made see-through (#244): its width a share of the frame's, its shape kept. */
const overlayPicture = (item, cut) => `format=rgba,scale=${Math.max(2, Math.round(item.place.width * cut.size.w))}:-1,setsar=1${item.place.opacity < 1 ? `,colorchannelmixer=aa=${r(item.place.opacity)}` : ''}`;
/** Where it is laid: its centre at place.x, place.y of the frame. */
const overlayAt = (item, cut) => `overlay=x='${r(item.place.x * cut.size.w)}-overlay_w/2':y='${r(item.place.y * cut.size.h)}-overlay_h/2':format=auto`;
const isStill = (item) => item.sourceLength === null;
/**
 * Where a clip is read from in its own file (#241): from `in`, `speed` seconds of file per second of cut. into: seconds
 * into the item on the timeline (0 for its start). The export reads [from, from + seconds); a frame reads `from` with
 * into set, kept a little before the file's end. One function for both, so the frame shows what the export shows.
 */
export function sourceSpan(item, into = 0) {
  const clampedInto = Math.max(0, into);
  const offset = hasSpeedRamp(item) && item.length > 0
    ? rampSourceOffset(item.speedRamp, Math.min(clampedInto, item.length), item.length)
    : clampedInto * item.speed;
  const from = item.in + offset;
  const seconds = item.length * effectiveSpeed(item);
  return { from: into > 0 && item.sourceLength > 0 ? Math.min(from, Math.max(0, item.sourceLength - 0.05)) : from, seconds };
}
/**
 * The ffmpeg input for a video item. A still loops; a clip is seeked to its source time. at: the frame's time into the
 * item (frames only); with no at, the whole item (export).
 */
function clipInput(item, cut, at) {
  const frame = at !== undefined;
  if (isStill(item)) return frame ? ['-loop', '1', '-i', item.path] : ['-loop', '1', '-framerate', String(cut.fps), '-t', String(r(item.length)), '-i', item.path];
  const { from, seconds } = sourceSpan(item, frame ? at : 0);
  return frame ? ['-ss', String(r(from)), '-i', item.path] : ['-ss', String(r(from)), '-t', String(r(seconds)), '-i', item.path];
}
/**
 * The start of a video item's picture, the same in the export and in a frame: timestamps from 0 (a seek that does not
 * land on a key frame starts a little after 0, and the frame then showed only the background: black, #241), then
 * placed in the frame. The export adds its speed change and frame rate in between.
 */
// #270: a clip on an upper video lane is padded with nothing (see-through), so the lanes under it show round it.
// Stage 1 (0.6.288): colour grading runs before fitFilter so letterbox bars / transparent pads stay untouched.
// Stage 2 (0.6.289): speedRampVideoFilter replaces constant setpts/fps when a clip has a keyframed speed ramp.
const placed = (n, cut, item, retime = '', at, upper = false) => {
  const grade = gradeFilterChain(item.grade, { escapePath: filterPath, label: `gr${n}` });
  const graded = grade ? `,${grade}` : '';
  const timing = at === undefined && hasSpeedRamp(item)
    ? speedRampVideoFilter(item.speedRamp, item.length, cut.fps)
    : `setpts=(PTS-STARTPTS)${retime}`;
  return `[${n}:v]${timing}${graded},${fitFilter(item.fit, cut.size, { length: item.length, at, background: upper ? 'black@0' : ffColour(cut.background), label: `fit${n}`, fps: cut.fps })},format=yuva420p`;
};
/** The video lanes, bottom to top (#270): in the cut's order, the first one at the bottom. */
const videoLanes = (cut) => cut.lanes.filter((l) => l.kind === 'video');
/** Audio speed: atempo takes 0.5 to 2, so other speeds are a chain. */
function tempo(speed) {
  const parts = []; let left = speed;
  while (left > 2) { parts.push('atempo=2'); left /= 2; }
  while (left < 0.5) { parts.push('atempo=0.5'); left /= 0.5; }
  if (Math.abs(left - 1) > EPSILON) parts.push(`atempo=${r(left)}`);
  return parts;
}

/**
 * The music dip as an ffmpeg volume filter on timeline time t: the same curve as duckLevel in cut-model.mjs (down over
 * DUCK_RAMP before each range, back up over DUCK_RAMP after it).
 */
export function duckFilter(ranges, amountDb) {
  const low = r(10 ** (-Math.abs(amountDb) / 20));
  const one = ({ from, to }) => `clip(min((t-(${r(from - DUCK_RAMP)}))/${DUCK_RAMP}\\,(${r(to + DUCK_RAMP)}-t)/${DUCK_RAMP})\\,0\\,1)`;
  const dip = ranges.map(one).reduce((a, b) => `max(${a}\\,${b})`);
  return `volume=1-${r(1 - low)}*${dip}:eval=frame`;
}

/**
 * The last step of the picture for an export preset (#155): resized to the preset's frame. 'bars' keeps the whole
 * picture with bars of the background colour, 'fill' fills the frame from the centre and cuts off the edges. Empty
 * when the frame is the cut's own.
 */
export function outputFit(cut, plan) {
  if (!plan || (plan.w === cut.size.w && plan.h === cut.size.h)) return '';
  const { w, h } = plan;
  if (plan.fit === 'fill') return `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h},setsar=1,`;
  if (plan.fit === 'bars') return `scale=${w}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=${ffColour(cut.background).split('@')[0]},setsar=1,`;
  return `scale=${w}:${h}:flags=lanczos,setsar=1,`;
}

/**
 * loudnorm to -14 LUFS. 'measure' prints the measurements (the first of two passes); measured values from that pass
 * give the exact, linear second pass (#155); without either it is one pass, close but not exact on short cuts.
 */
export function loudnormFilter(measured) {
  const base = 'loudnorm=I=-14:TP=-1.5:LRA=11';
  if (measured === 'measure') return `${base}:print_format=json`;
  if (measured) return `${base}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true`;
  return base;
}

/**
 * #245: loudnorm alone let true peak through (a drum track came out at +0.9 dBFS; Shorts asks for at most -1.5).
 * A limiter on loudnorm's 192 kHz output catches the peaks between samples too. Its ceiling is -2 dBFS, 0.5 dB kept
 * for the AAC encoder, which lifts a sharp sound's peaks; exportCut lowers the ceiling when the file is still over.
 */
export const truePeakLimit = (ceiling = -2) => `alimiter=limit=${Math.round(10 ** (ceiling / 20) * 1000) / 1000}:level=0:attack=1:release=50`;

/** The most a levelled export's true peak may be (#245): YouTube Shorts, Reels and TikTok ask for -1.5 dBFS or lower. */
export const TRUE_PEAK_MAX = -1.5;

/** ffmpeg arguments that print a file's true peak (ebur128 with peak=true), sound only. */
export const truePeakArgs = (file) => ['-hide_banner', '-nostats', '-v', 'info', '-i', file, '-vn', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-'];

/** The true peak in dBFS from ebur128's summary, or null when it can't be read (no sound, silence). */
export function readTruePeak(text) {
  const m = /True peak:\s*Peak:\s*(-?[\d.]+)\s*dBFS/.exec(String(text || '').split('Summary:').pop());
  return m ? Number(m[1]) : null;
}

/** loudnorm's measurements from the first pass's output, or null when they can't be read (silence, no sound). */
export function readLoudness(text) {
  const m = /\{[^{}]*"input_i"[^{}]*\}/.exec(String(text || ''));
  if (!m) return null;
  try {
    const v = JSON.parse(m[0]);
    const keys = ['input_i', 'input_tp', 'input_lra', 'input_thresh', 'target_offset'];
    return keys.every((k) => Number.isFinite(Number(v[k]))) ? Object.fromEntries(keys.map((k) => [k, Number(v[k])])) : null;
  } catch { return null; }
}

/** The encoders tried for a fast export, best first (#155). x264 on the processor is the fallback that always works. */
export const FAST_ENCODERS = ['h264_nvenc', 'h264_amf', 'h264_qsv'];

/** ffmpeg's video codec arguments for an encoder, from one quality number on the x264 CRF scale (lower is better). */
export function videoCodecArgs(encoder, quality = 18) {
  const q = Math.round(quality);
  if (encoder === 'h264_nvenc') return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', String(q + 1), '-b:v', '0', '-spatial-aq', '1', '-profile:v', 'high'];
  if (encoder === 'h264_amf') return ['-c:v', 'h264_amf', '-quality', 'quality', '-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q + 2), '-profile:v', 'high'];
  if (encoder === 'h264_qsv') return ['-c:v', 'h264_qsv', '-preset', 'medium', '-global_quality', String(q + 2), '-profile:v', 'high'];
  return ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(q)];
}

/** A 1 s test of an encoder: ffmpeg fails when the encoder or its graphics driver is missing. */
export const encoderTestArgs = (encoder) => ['-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:r=30:d=1', '-frames:v', '30', '-pix_fmt', 'yuv420p', ...videoCodecArgs(encoder, 23), '-f', 'null', '-'];

/** The ffmpeg arguments for the whole cut. Returns { args, total }. tools: { fontFile(name), textFile(text) } */
export function exportArgs(cut, out, { fontFile, textFile, measure }, opts = {}) {
  const { plan = null, encoder = 'libx264', measured = null, audioOnly: probing = false, stem = null, ceiling = -2 } = opts;
  // A stem (#166 part E) is sound only too: one lane's sound (stem.lanes) as a WAV, or the whole mix (stem.lanes null).
  const audioOnly = probing || !!stem;
  const total = cutLength(cut);
  if (!(total > 0)) throw new Error('This cut is empty. Add clips or text first.');
  // A muted lane (#154), or one left out by another lane's solo (#166), still shows its pictures but adds no sound.
  const heard = (kind) => cut.lanes.filter((l) => l.kind === kind && laneHeard(cut, l)).flatMap((l) => l.items);
  const laneOfItem = (item) => cut.lanes.find((l) => l.items.includes(item));
  const mix = mixOf(cut); const dips = duckRanges(cut); // the dips come from the whole cut, so a score stem still dips
  const inStem = (item) => !stem?.lanes || stem.lanes.includes(laneOfItem(item)?.id);
  const inputs = []; const filters = []; let n = 0;
  // The loudness pass (#155) needs only the sound, so the picture filters are left out of it.
  const pic = (filter) => { if (!audioOnly) filters.push(filter); };
  pic(`color=c=${ffColour(cut.background)}:s=${cut.size.w}x${cut.size.h}:r=${cut.fps}:d=${r(total)},format=yuva420p[base]`);
  let picture = '[base]';
  const sounds = [];
  // #270: each video lane in turn, bottom to top; a dissolve is from the clip before it on its own lane. A hidden lane
  // draws nothing but its clips' sound is still used.
  let i = 0;
  videoLanes(cut).forEach((track, depth) => {
    const video = [...track.items].sort((a, b) => a.start - b.start);
    const usesSound = laneHeard(cut, track);
    for (const item of video) {
      const sound = item.audio && item.volume > 0 && usesSound && inStem(item) && !isRampedAudioMuted(item);
      const drawn = !track.hidden;
      if ((audioOnly || !drawn) && !sound) continue; // sound only: a clip whose sound isn't used is not read at all
      inputs.push(...clipInput(item, cut));
      if (drawn) {
        const t = item.transitionIn;
        const fade = t ? (t.kind === 'dissolve' || depth ? `,fade=t=in:st=0:d=${r(t.length)}:alpha=1` : `,fade=t=in:st=0:d=${r(t.length)}:color=${ffColour(cut.background).split('@')[0]}`) : '';
        pic(`${placed(n, cut, item, `/${r(item.speed)},fps=${cut.fps}`, undefined, depth > 0)},trim=duration=${r(item.length)}${fade},setpts=PTS+${r(item.start)}/TB[v${i}]`);
        pic(`${picture}[v${i}]overlay=eof_action=pass:format=auto[p${i}]`);
        picture = `[p${i}]`;
        i += 1;
      }
      if (sound) sounds.push({ input: n, item, next: video.find((o) => o !== item && o.transitionIn?.kind === 'dissolve' && o.start > item.start && o.start < end(item)) });
      n += 1;
    }
  });
  // #244: pictures on the overlay lane, above the video and below the words.
  if (!audioOnly) for (const item of cut.lanes.filter((l) => l.kind === 'overlay' && !l.hidden).flatMap((l) => l.items)) {
    inputs.push(...overlayInput(item, cut));
    // A trim can leave a fade longer than the picture: clamp it, as the sound fades do, so the export never fails.
    const fadeIn = Math.min(item.fadeIn || 0, item.length); const fadeOut = Math.min(item.fadeOut || 0, item.length);
    const fades = [fadeIn > 0 && `fade=t=in:st=0:d=${r(fadeIn)}:alpha=1`, fadeOut > 0 && `fade=t=out:st=${r(item.length - fadeOut)}:d=${r(fadeOut)}:alpha=1`].filter(Boolean);
    const retime = isStill(item) ? '' : `setpts=PTS-STARTPTS,fps=${cut.fps},trim=duration=${r(item.length)},`; // a video: its own frames at the cut's rate
    pic(`[${n}:v]${retime}${overlayPicture(item, cut)}${fades.map((f) => `,${f}`).join('')},setpts=PTS-STARTPTS+${r(item.start)}/TB[ov${n}]`);
    pic(`${picture}[ov${n}]${overlayAt(item, cut)}:eof_action=pass[po${n}]`);
    picture = `[po${n}]`;
    n += 1;
  }
  for (const item of heard('sound')) {
    if (item.volume <= 0 || !inStem(item)) continue;
    inputs.push('-ss', String(r(item.in)), '-t', String(r(item.length * item.speed)), '-i', item.path);
    sounds.push({ input: n, item, dip: itemDip(cut, laneOfItem(item), item) });
    n += 1;
  }
  const shown = (kind) => cut.lanes.filter((l) => l.kind === kind && !l.hidden).flatMap((l) => l.items);
  [...shown('title'), ...shown('caption')].forEach((item, i) => { for (const line of textGraph(item, `tx${i}`, picture, cut, { fontFile, textFile, measure }, undefined)) pic(line); picture = `[tx${i}]`; });
  pic(`${picture}${outputFit(cut, plan)}format=yuv420p[vout]`);
  const parts = ['[silence]'];
  filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${r(total)}[silence]`);
  sounds.forEach(({ input, item, next, dip }, i) => {
    const fades = [];
    if (item.transitionIn) fades.push(`afade=t=in:st=0:d=${r(item.transitionIn.length)}`);
    if (next) fades.push(`afade=t=out:st=${r(next.start - item.start)}:d=${r(end(item) - next.start)}`);
    // The item's own fades (#154), the same ones Play uses (fadeLevel).
    if (item.fadeIn > 0) fades.push(`afade=t=in:st=0:d=${r(Math.min(item.fadeIn, item.length))}`);
    if (item.fadeOut > 0) { const d = Math.min(item.fadeOut, item.length); fades.push(`afade=t=out:st=${r(item.length - d)}:d=${r(d)}`); }
    const ms = Math.round(item.start * 1000);
    const duck = dip > 0 && dips.length ? [duckFilter(dips, dip)] : [];
    if (hasSpeedRamp(item)) {
      const ramped = speedRampAudioGraph(input, item.speedRamp, item.length, { label: `ra${i}` });
      filters.push(...ramped.statements);
      filters.push([`${ramped.output}atrim=duration=${r(item.length)}`, ...fades, `volume=${r(item.volume * laneLevel(laneOfItem(item)))}`, `adelay=${ms}|${ms}`, ...duck].join(',') + `[a${i}]`);
    } else {
      filters.push([`[${input}:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS`, ...tempo(item.speed), `atrim=duration=${r(item.length)}`, ...fades, `volume=${r(item.volume * laneLevel(laneOfItem(item)))}`, `adelay=${ms}|${ms}`, ...duck].join(',') + `[a${i}]`);
    }
    parts.push(`[a${i}]`);
  });
  // Levelled to about -14 LUFS for online posts (#154), unless the cut turns it off.
  const loud = plan ? plan.loudness : mix.loudness;
  const level = loud ? `,${loudnormFilter(probing ? 'measure' : measured)}${probing ? '' : `,${truePeakLimit(ceiling)}`},aresample=48000` : '';
  if (stem?.lanes) {
    // One lane: no limiter and no loudnorm of its own, only the gain the mix got, so the stems add up to the mix.
    filters.push(`${parts.join('')}amix=inputs=${parts.length}:normalize=0:duration=first${stem.gain ? `,volume=${r(stem.gain)}dB` : ''}[aout]`);
  } else filters.push(parts.length > 1 ? `${parts.join('')}amix=inputs=${parts.length}:normalize=0:duration=first,alimiter=limit=0.95:level=0${level}[aout]` : '[silence]anull[aout]');
  if (stem) return { args: ['-hide_banner', '-v', 'error', '-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[aout]', '-t', String(r(total)), '-c:a', 'pcm_s24le', '-ar', '48000', out], total, sounds: sounds.length };
  // The loudness pass prints loudnorm's measurements (at info level) and writes nothing.
  if (audioOnly) return { args: ['-hide_banner', '-nostats', '-v', 'info', ...inputs, '-filter_complex', filters.join(';'), '-map', '[aout]', '-t', String(r(total)), '-f', 'null', '-'], total, loud: !!loud && parts.length > 1 };
  const args = ['-hide_banner', '-v', 'error', '-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[vout]', '-map', '[aout]',
    ...videoCodecArgs(encoder, plan?.quality ?? 18), '-pix_fmt', 'yuv420p', '-r', String(cut.fps), '-c:a', 'aac', '-b:a', plan?.audio || '192k',
    '-t', String(r(total)), '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', out];
  return { args, total, loud: !!loud && parts.length > 1 };
}

/** The lanes that become stems (#166 part E), in order, with their file names. video is the clips' own sound. */
export const STEM_LANES = [['video', 'clips'], ['sound', 'score'], ['songs', 'songs'], ['dialogue', 'dialogue'], ['effects', 'effects'], ['ambience', 'ambience']];
/**
 * #270: the lanes in each stem. Added lanes join the stem of what they hold: every video lane is in clips, and an added
 * sound lane is in the stem of its role (a second voice lane in dialogue). [[lane ids], file name].
 */
export function stemGroups(cut) {
  const own = Object.fromEntries(Object.entries(ROLE_LANE).map(([role, id]) => [id, role]));
  return STEM_LANES.map(([id, name]) => [cut.lanes.filter((l) => (id === 'video' ? l.kind === 'video' : l.kind === 'sound' && laneRole(l) === own[id])).map((l) => l.id), name]);
}

/**
 * The gain the second loudness pass should give the mix (linear mode: a fixed gain to -14 LUFS, plus loudnorm's offset).
 * Only a fallback: the export measures the gain the mix really got. 0 with loudness off.
 */
export const mixGain = (measured) => (measured ? Math.round((-14 - measured.input_i + measured.target_offset) * 100) / 100 : 0);

/** The ffmpeg arguments for the one frame on screen at time t, as a PNG. */
export function frameArgs(cut, t, out, { fontFile, textFile, measure }) {
  const total = cutLength(cut);
  const at = Number(t);
  if (!Number.isFinite(at) || at < 0 || (total > 0 && at > total)) throw new Error(`Choose a time between 0 and ${r(total)} s.`);
  const inputs = []; const filters = []; let n = 0;
  filters.push(`color=c=${ffColour(cut.background)}:s=${cut.size.w}x${cut.size.h}:r=${cut.fps}:d=1,format=yuva420p[base]`);
  let picture = '[base]';
  const active = itemsAt(cut, Math.min(at, Math.max(0, total - EPSILON * 2)));
  const layers = active.filter(({ lane }) => lane.kind === 'video').map(({ lane, items }, depth) => ({ lane, depth, items: [...items].sort((a, b) => a.start - b.start) })).filter(({ lane }) => !lane.hidden);
  let i = 0;
  for (const { depth, items } of layers) for (const item of items) {
    const into = Math.max(0, at - item.start);
    inputs.push(...clipInput(item, cut, into));
    const t = item.transitionIn; const amount = t && into < t.length ? r(into / t.length) : 1;
    const alpha = amount < 1 ? `,colorchannelmixer=aa=${amount}` : '';
    if (t?.kind === 'fade' && amount < 1 && !depth) {
      filters.push(`${placed(n, cut, item, '', into)}${alpha}[x${i}]`, `color=c=${ffColour(cut.background)}:s=${cut.size.w}x${cut.size.h}:d=1,format=yuva420p[plate${i}]`, `[plate${i}][x${i}]overlay=eof_action=repeat[v${i}]`);
    } else filters.push(`${placed(n, cut, item, '', into, depth > 0)}${alpha}[v${i}]`);
    filters.push(`${picture}[v${i}]overlay=eof_action=repeat:format=auto[p${i}]`);
    picture = `[p${i}]`;
    n += 1; i += 1;
  }
  for (const item of active.filter(({ lane }) => lane.kind === 'overlay' && !lane.hidden).flatMap(({ items }) => items)) {
    inputs.push(...overlayInput(item, cut, Math.max(0, at - item.start)));
    const fade = fadeLevel(item, at);
    filters.push(`[${n}:v]${overlayPicture(item, cut)}${fade < 1 ? `,colorchannelmixer=aa=${r(fade)}` : ''}[ov${n}]`, `${picture}[ov${n}]${overlayAt(item, cut)}:eof_action=repeat[po${n}]`);
    picture = `[po${n}]`;
    n += 1;
  }
  const texts = active.filter(({ lane }) => (lane.kind === 'title' || lane.kind === 'caption') && !lane.hidden).flatMap(({ items }) => items);
  texts.forEach((item, i) => { filters.push(...textGraph(item, `tx${i}`, picture, cut, { fontFile, textFile, measure }, at)); picture = `[tx${i}]`; });
  filters.push(`${picture}format=rgb24[out]`);
  return ['-hide_banner', '-v', 'error', '-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[out]', '-frames:v', '1', '-c:v', 'png', '-f', 'image2', out];
}

/** #299: the fonts that come with Studio (Inter, JetBrains Mono, Orbitron), looked in before the PC's own. */
export const studioFontFolder = () => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'fonts');
/** Packaged builds ship Studio fonts once inside Vite's dist/assets (avoiding a duplicate src/fonts copy). */
export const distAssetsFolder = () => path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'assets');
/** Font files to look in: Studio's own fonts (dev src/fonts, then packaged dist/assets), then the PC's font folders. */
export function fontFolders(env = process.env, platform = process.platform) {
  return [studioFontFolder(), distAssetsFolder(), ...pcFontFolders(env, platform)];
}
function pcFontFolders(env, platform) {
  if (platform === 'win32') return [path.join(env.WINDIR || env.SystemRoot || 'C:\\Windows', 'Fonts'), env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Microsoft', 'Windows', 'Fonts')].filter(Boolean);
  if (platform === 'darwin') return ['/System/Library/Fonts', '/Library/Fonts', env.HOME && path.join(env.HOME, 'Library', 'Fonts')].filter(Boolean);
  return ['/usr/share/fonts', '/usr/local/share/fonts', env.HOME && path.join(env.HOME, '.fonts'), env.HOME && path.join(env.HOME, '.local', 'share', 'fonts')].filter(Boolean);
}

async function fontList(folders) {
  const found = [];
  const walk = async (dir, depth) => {
    let entries; try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 4) await walk(full, depth + 1);
      else if (/\.(ttf|otf|ttc)$/i.test(entry.name)) found.push(full);
    }
  };
  for (const folder of folders) await walk(folder, 0);
  return found;
}

const FAMILY_FILES = { arial: ['arial'], 'segoe ui': ['segoeui'], impact: ['impact'], verdana: ['verdana'], 'times new roman': ['times'], georgia: ['georgia'], 'comic sans ms': ['comic'], tahoma: ['tahoma'], calibri: ['calibri'], consolas: ['consola'] };
/** Finds a font file by family name, falling back to a common sans font. Throws a plain sentence when there is none. */
export async function fontFinder(folders = fontFolders()) {
  const files = await fontList(folders);
  const base = (file) => path.basename(file).replace(/\.(ttf|otf|ttc)$/i, '').toLowerCase().replace(/[\s_-]+/g, '');
  const baseNoViteHash = (file) => path.basename(file).replace(/\.(ttf|otf|ttc)$/i, '').replace(/-[A-Za-z0-9_-]{8}$/, '').toLowerCase().replace(/[\s_-]+/g, '');
  const pick = (name) => {
    const key = String(name || '').toLowerCase().trim();
    const wanted = [...(FAMILY_FILES[key] || []), key.replace(/[\s_-]+/g, ''), `${key.replace(/[\s_-]+/g, '')}regular`];
    for (const stem of wanted) { const hit = files.find((file) => base(file) === stem); if (hit) return hit; }
    // Packaged builds ship fonts once inside Vite's dist/assets with an 8-char content hash suffix.
    for (const stem of wanted) { const hit = files.find((file) => baseNoViteHash(file) === stem); if (hit) return hit; }
    return null;
  };
  const fallback = ['Arial', 'Segoe UI', 'DejaVuSans', 'LiberationSans-Regular', 'Helvetica', 'NotoSans-Regular', 'Inter SemiBold'].map(pick).find(Boolean) || files.find((f) => /\.ttf$/i.test(f));
  return (name) => pick(name) || fallback || (() => { throw new Error('No font was found on this PC to draw the titles with.'); })();
}

/** Reads ffmpeg -progress lines into a fraction done. */
export function progressReader(total, onProgress) {
  let buffer = '';
  return (chunk) => {
    buffer += String(chunk);
    const lines = buffer.split('\n'); buffer = lines.pop();
    for (const line of lines) {
      const m = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim());
      if (m) onProgress(Math.max(0, Math.min(1, Number(m[1]) / 1e6 / total)));
      if (line.trim() === 'progress=end') onProgress(1);
    }
  };
}

/**
 * A long filter graph read from a file (#244): lit words add many drawtexts, and one command line is at most 32,767
 * characters on Windows (128 KB per argument on Linux). dir: the temp folder the text files are in.
 */
export function scripted(args, dir, limit = 4000) {
  const at = args.indexOf('-filter_complex');
  if (at < 0 || String(args[at + 1]).length <= limit) return args;
  const file = path.join(dir, `graph-${++graphs}.txt`);
  writeFileSync(file, args[at + 1]);
  return [...args.slice(0, at), '-filter_complex_script', file, ...args.slice(at + 2)];
}
let graphs = 0;

/** A temp folder for the text files drawtext reads, removed afterwards. */
async function withTexts(work) {
  const dir = await mkdtemp(path.join(tmpdir(), 'studio-cut-'));
  let count = 0; const writes = [];
  const textFile = (text) => { const file = path.join(dir, `text-${++count}.txt`); writes.push(writeFile(file, text)); return file; };
  try { return await work(textFile, () => Promise.all(writes), dir); }
  finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

/**
 * Exports the cut to out (written as <out>.part.mp4, then renamed, so a stopped export leaves no half file).
 * tools: { ffmpeg(args, onStdout) -> Promise, fontFile(name) }. onProgress(fraction).
 */
export async function exportCut(cut, out, onProgress = () => {}, tools, { plan = null, encoder = 'libx264', signal, onStep = () => {}, stems = false, titles = {} } = {}) {
  return withTexts(async (textFile, written, dir) => {
    const ffmpeg = (args, ...rest) => tools.ffmpeg(scripted(args, dir), ...rest);
    const part = out.replace(/\.mp4$/i, '') + '.part.mp4';
    const text = { fontFile: tools.fontFile, textFile };
    // Pass 1 (#155): measure the mix's loudness, sound only, so pass 2 levels it exactly to -14 LUFS.
    let measured = null;
    const probe = exportArgs(cut, null, text, { plan, audioOnly: true });
    await requireDiskSpace(path.dirname(out), Math.max(50 * 1024 * 1024, Math.ceil(probe.total * 2 * 1024 * 1024)), { label: 'exporting this cut' });
    await written();
    if (probe.loud) {
      onStep('loudness');
      measured = readLoudness(await ffmpeg(probe.args, null, { signal }));
    }
    const run = async (codec) => {
      onStep('picture', codec);
      const { args, total } = exportArgs(cut, part, text, { plan, encoder: codec, measured });
      await written();
      await ffmpeg(args, progressReader(total, onProgress), { signal });
      return total;
    };
    let used = encoder; let total; let peak = null; let ceiling = -2; let flash = null; let seamCheck = { seams: [], seams_note: '' };
    const fixed = `${part}.fixed.mp4`;
    try {
      try { total = await run(encoder); }
      catch (error) {
        // A graphics card that passed the 1 s test can still fail on a real job (an old driver, the card busy):
        // the export goes on with x264 rather than failing.
        if (signal?.aborted || encoder === 'libx264') throw error;
        used = 'libx264'; total = await run('libx264');
      }
      // #245: the AAC encoder can lift a sharp sound's peaks past the limiter (0.1 to 2 dB on drum hits). Measured on
      // the file; when over -1.5 dBFS, only the sound is made again with the limiter's ceiling lower by the excess and
      // 0.5 dB more, and the picture is copied. A ceiling lowers only the peaks, so the loudness moves less than a gain
      // would. Up to three rounds; still over, the result says so.
      if (probe.loud) {
        peak = readTruePeak(await ffmpeg(truePeakArgs(part), null, { signal }));
        for (let round = 0; peak !== null && peak > TRUE_PEAK_MAX && round < 3; round += 1) {
          onStep('peak');
          ceiling = Math.round((ceiling - (peak - TRUE_PEAK_MAX) - 0.5) * 10) / 10;
          const sound = path.join(dir, 'sound.m4a');
          const mix = exportArgs(cut, sound, text, { plan, measured, ceiling, stem: { lanes: null } }).args;
          await ffmpeg([...mix.slice(0, mix.indexOf('-c:a')), '-c:a', 'aac', '-b:a', plan?.audio || '192k', sound], null, { signal });
          await ffmpeg(['-hide_banner', '-v', 'error', '-y', '-i', part, '-i', sound, '-map', '0:v', '-map', '1:a', '-c', 'copy', '-movflags', '+faststart', fixed], null, { signal });
          await safeRename(fixed, part);
          peak = readTruePeak(await ffmpeg(truePeakArgs(part), null, { signal }));
        }
      }
      // Build order item 4: the finished picture is checked for flashing (more than 3 flashes in any second), with the
      // same rule as Motion Shorts. It only warns: the file is kept, and a check that cannot run says so.
      onStep('flash');
      const flashMeasured = await measureFlashing(part, ffmpeg, { signal, seconds: total, fps: cut.fps });
      flash = { flash: flashMeasured.flash, flash_note: flashMeasured.flash_note };
      if (videoCutPoints(cut).length > 0) {
        seamCheck = await checkCutSeams(part, cut, ffmpeg, { lumas: flashMeasured.lumas, fps: flashMeasured.rate, seconds: total, hasAudio: probe.loud, dir, signal });
      }
      await safeRename(part, out);
    } catch (error) {
      await rm(fixed, { force: true }).catch(() => {});
      await rm(part, { force: true }).catch(() => {});
      throw error;
    }
    const result = { file: out, seconds: total, encoder: used, loudness: measured ? 'two-pass' : (probe.loud ? 'one-pass' : 'off'), ...(peak !== null ? { true_peak: peak } : {}), ...(ceiling !== -2 ? { peak_ceiling: ceiling } : {}), ...(peak !== null && peak > TRUE_PEAK_MAX ? { peak_note: `The sound's true peak is ${peak} dBFS, over the ${TRUE_PEAK_MAX} that Shorts asks for, after three tries: lower the loudest sounds.` } : {}), ...flash, ...(seamCheck.seams.length ? seamCheck : {}) };
    if (stems) {
      // #166 part E: one WAV per sound lane, the whole mix as a WAV and a cue sheet, in "<name> stems" beside the MP4.
      onStep('stems');
      const folder = `${out.replace(/\.mp4$/i, '')} stems`;
      try {
        await mkdir(folder, { recursive: true });
        const files = [];
        const mixFile = path.join(folder, 'mix.wav');
        await ffmpeg(exportArgs(cut, mixFile, text, { plan, measured, ceiling, stem: { lanes: null } }).args, null, { signal }); files.push('mix.wav'); // the MP4's own ceiling (#245)
        // The stems get the gain the levelling really gave the mix (measured on mix.wav), so they add up to it.
        let gain = 0;
        if (measured) {
          const after = readLoudness(await ffmpeg(['-hide_banner', '-nostats', '-v', 'info', '-i', mixFile, '-af', loudnormFilter('measure'), '-f', 'null', '-'], null, { signal }));
          gain = after ? Math.round((after.input_i - measured.input_i) * 100) / 100 : mixGain(measured);
        }
        for (const [lanes, name] of stemGroups(cut)) {
          const stem = exportArgs(cut, path.join(folder, `${name}.wav`), text, { plan, stem: { lanes, gain } });
          if (!stem.sounds) continue;
          await ffmpeg(stem.args, null, { signal }); files.push(`${name}.wav`);
        }
        const rows = cueSheet(cut, titles);
        const title = path.basename(out, path.extname(out));
        await atomicWrite(path.join(folder, 'cue sheet.txt'), cueSheetText(rows, title));
        await atomicWrite(path.join(folder, 'cue sheet.csv'), cueSheetCsv(rows));
        Object.assign(result, { stems: folder, stem_files: [...files, 'cue sheet.txt', 'cue sheet.csv'], cues: rows.length, gain });
      } catch (error) { await rm(folder, { recursive: true, force: true }).catch(() => {}); throw error; }
    }
    onProgress(1);
    return result;
  });
}

// The brightness of every frame is read the same way as for Motion Shorts (electron/motion-render.mjs).
export { brightnessArguments as flashArgs, parseBrightness as readBrightness };
/**
 * Build order item 4: the flashing check of a finished video. ffmpeg(args, onStdout, { signal }). The frame rate is the
 * frames counted over the seconds (the cut's own when that cannot be told). Returns { flash: { ok, worst, at },
 * flash_note } or, when it cannot be done, { flash: null, flash_note } saying so; a stop is passed on.
 */
async function measureFlashing(file, ffmpeg, { signal, seconds = 0, fps = 30 } = {}) {
  let text = '';
  try { await ffmpeg(brightnessArguments(file), (chunk) => { text += chunk; }, { signal }); }
  catch (error) {
    if (signal?.aborted) throw error;
    return { flash: null, flash_note: `The flashing check could not be done (${String(error.message || error).slice(0, 200)}). Watch the video for flashing before posting it.`, lumas: [], rate: fps };
  }
  const lumas = parseBrightness(text);
  if (lumas.length < 2) return { flash: null, flash_note: 'The flashing check could not read the frames. Watch the video for flashing before posting it.', lumas: [], rate: fps };
  const rate = seconds > 0 ? Math.max(1, Math.round(lumas.length / seconds)) : fps;
  const { ok, worst, at } = flashCheck(lumas, rate);
  return { flash: { ok, worst, at }, flash_note: ok ? 'No flashing: at most 3 flashes in any second.' : `${flashText({ ok, worst, at })} Change that part before posting it.`, lumas, rate };
}

export async function checkFlashing(file, ffmpeg, opts = {}) {
  const { flash, flash_note } = await measureFlashing(file, ffmpeg, opts);
  return { flash, flash_note };
}

/** Non-blocking post-export seam check across hard video cuts (brightness pops + >10 dB audio level jumps). */
export async function checkCutSeams(file, cut, ffmpeg, { lumas = [], fps = 30, seconds = 0, hasAudio = false, dir = '', signal } = {}) {
  const cuts = videoCutPoints(cut);
  if (!cuts.length) return { seams: [], seams_note: '' };
  const seams = checkBrightnessJumps(lumas, cuts, { fps });
  if (hasAudio && dir) {
    const pcmFile = path.join(dir, 'seams.pcm');
    try {
      await ffmpeg(['-hide_banner', '-v', 'error', '-y', '-i', file, '-vn', '-ac', String(SEAM_PCM_CHANNELS), '-ar', String(SEAM_PCM_RATE), '-f', 's16le', pcmFile], null, { signal });
      const buf = await readFile(pcmFile);
      seams.push(...checkAudioJumps(buf, cuts, { totalSeconds: seconds }));
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  seams.sort((a, b) => a.at - b.at);
  return { seams, seams_note: formatSeamsNote(seams) };
}

/** The composited frame at time t as PNG bytes. tools: { ffmpeg(args), fontFile(name) } */
export async function frameAt(cut, t, tools) {
  return withTexts(async (textFile, written, dir) => {
    const out = path.join(dir, 'frame.png');
    const args = frameArgs(cut, t, out, { fontFile: tools.fontFile, textFile });
    await written();
    await tools.ffmpeg(scripted(args, dir));
    await stat(out);
    return readFile(out);
  });
}
