// The finished film: every shot's chosen clip in order, with its sound, optional music that drops under speech, and
// subtitles from the dialogue. Clips, music and earlier exports are never changed.
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readFilmBoard } from './film-board.mjs';
import { readSoundPlan, resolveSoundCues, soundAssembly, soundView } from './film-sound.mjs';
import { writeTimeline } from './film-timeline.mjs';
import { shapeSizes } from '../src/film-shape.mjs';
import { isEditOnly } from '../src/edit-only.mjs';
import { atomicWrite, requireDiskSpace, safeFilename } from './safe-fs.mjs';

const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const safe = (name) => safeFilename(String(name || 'film').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim(), 'film', 60);

/** Writes long -filter_complex graphs to a script file so Windows command lines never breach 32,767 chars. */
export async function scriptedArgs(args, dir, limit = 4000) {
  const at = args.indexOf('-filter_complex');
  if (at < 0 || String(args[at + 1]).length <= limit) return args;
  const file = join(dir, `graph-${randomUUID().slice(0, 8)}.txt`);
  await writeFile(file, args[at + 1], 'utf8');
  return [...args.slice(0, at), '-filter_complex_script', file, ...args.slice(at + 2)];
}

/** Removes stale sound-review-* preview directories under <root>/07-export older than maxAgeMs. */
export async function cleanSoundReviews(root, { maxAgeMs = 2 * 3600 * 1000, keep = '' } = {}) {
  const folder = join(root, '07-export');
  let entries = [];
  try { entries = await readdir(folder, { withFileTypes: true }); } catch { return 0; }
  let removed = 0;
  const cutoff = Date.now() - Math.max(0, maxAgeMs);
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('sound-review-')) continue;
    const full = join(folder, entry.name);
    if (keep && full.toLowerCase() === keep.toLowerCase()) continue;
    try {
      const info = await stat(full);
      if (maxAgeMs === 0 || info.mtimeMs < cutoff) {
        await rm(full, { recursive: true, force: true });
        removed += 1;
      }
    } catch { /* gone meanwhile */ }
  }
  return removed;
}
// Talking clips start their voice this far in, from joinVoice.
const VOICE_START = 0.4;

const stamp = (seconds) => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const pad = (n, size = 2) => String(n).padStart(size, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
};

/** Subtitles from the plan: each line sits in its shot, sized by how long it takes to say. */
export function subtitleText(parts) {
  let count = 0; const rows = [];
  for (const part of parts) {
    let at = part.start + (part.talking ? VOICE_START : 0);
    for (const line of part.lines) {
      if (at >= part.start + part.seconds) break;
      const length = line.seconds || Math.max(1.2, line.line.split(/\s+/).length * 0.4);
      const end = Math.min(at + length, part.start + part.seconds);
      count += 1;
      rows.push(`${count}\n${stamp(at)} --> ${stamp(end)}\n${line.line.replace(/\r?\n/g, ' ')}\n`);
      at = end;
    }
  }
  return rows.join('\n');
}

/** The ffmpeg job. Clips differ in size, speed and sound, so each is brought to one form before joining. */
// vertical: a 1080x1920 cut for Shorts and Reels, filled from the centre of each clip (the sides are cut off).
// shape 'tall' (issue #125): the film is already 9:16, so it is fitted whole into 1080x1920 and nothing is cut off.
const fitFrame = ({ width, height }) => `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`;
export function exportArgs(parts, { music, musicLevel = 0.18, subtitles, out, total, vertical = false, cues = [], preview = false, shape = 'wide' }) {
  const { final } = shapeSizes(shape);
  const tall = final.height > final.width;
  const inputs = parts.flatMap((p) => ['-i', p.file]);
  const filters = [];
  parts.forEach((p, i) => {
    const frame = vertical && !tall ? 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920' : fitFrame(final);
    filters.push(`[${i}:v]${preview ? fitFrame(tall ? { width: 540, height: 960 } : { width: 960, height: 540 }) : frame},setsar=1,fps=32,format=yuv420p[v${i}]`);
    filters.push(p.audio ? `[${i}:a]aresample=48000,aformat=channel_layouts=stereo,apad,atrim=0:${p.seconds},asetpts=N/SR/TB[a${i}]` : `anullsrc=r=48000:cl=stereo,atrim=0:${p.seconds},asetpts=N/SR/TB[a${i}]`);
  });
  filters.push(`${parts.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${parts.length}:v=1:a=1[video][sound]`);
  let extra = parts.length;
  const more = [];
  let audio = '[sound]';
  if (music) {
    more.push('-stream_loop', '-1', '-i', music);
    const fade = Math.max(0, total - 2);
    filters.push(`[sound]asplit=2[say][key]`);
    filters.push(`[${extra}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${total},afade=t=out:st=${fade}:d=2,volume=${musicLevel}[bed]`);
    filters.push(`[bed][key]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[low]`);
    filters.push(`[say][low]amix=inputs=2:duration=first:normalize=0[mix]`);
    audio = '[mix]';
    extra += 1;
  }
  if (cues.length) {
    const tracks = cues.map((cue, index) => {
      more.push('-i', cue.path);
      filters.push(`[${extra++}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=start=${cue.inMs / 1000}:end=${cue.outMs / 1000},asetpts=PTS-STARTPTS,volume=${cue.volume},adelay=${cue.startMs}:all=1[cue${index}]`);
      return `[cue${index}]`;
    });
    filters.push(`${audio}${tracks.join('')}amix=inputs=${tracks.length + 1}:duration=first:normalize=0,alimiter=limit=0.95:level=0:latency=1[soundMix]`);
    audio = '[soundMix]';
  }
  if (subtitles) more.push('-i', subtitles);
  return ['-v', 'error', '-y', ...inputs, ...more, '-filter_complex', filters.join(';'), '-map', '[video]', '-map', audio, ...(subtitles ? ['-map', `${extra}:0`, '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng'] : []), '-c:v', 'libx264', '-preset', preview ? 'veryfast' : 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', out];
}

/** The cut for an editor: FCPXML, EDL and OTIO. No encoding, so it takes moments. tools: { info(file) } */
export async function exportTimeline(root, tools) {
  const board = await readFilmBoard(root);
  const parts = []; const missing = [];
  for (const shot of board.shots) {
    if (isEditOnly(shot)) continue;
    if (!shot.picked || !await exists(shot.picked)) { missing.push(shot.number); continue; }
    const info = await tools.info(shot.picked);
    if (!(info.seconds > 0)) throw new Error(`Shot ${shot.number}'s clip could not be read. Make it again or choose another.`);
    parts.push({ file: shot.picked, seconds: info.seconds, audio: info.audio });
  }
  return { ...await writeTimeline(root, board.name, parts, exists), missing };
}

async function pictureCut(board, tools) {
  const parts = []; const missing = [];
  let start = 0;
  for (const shot of board.shots) {
    if (isEditOnly(shot)) continue;
    if (!shot.picked || !await exists(shot.picked)) { missing.push(shot.number); continue; }
    const info = await tools.info(shot.picked);
    if (!(info.seconds > 0)) throw new Error(`Shot ${shot.number}'s clip could not be read. Make it again or choose another.`);
    parts.push({ id: shot.id, number: shot.number, scene: shot.scene, file: shot.picked, seconds: info.seconds, audio: info.audio,
      start, talking: !!shot.audio?.length && /talk/.test(shot.picked), lines: shot.lines || [] });
    start += info.seconds;
  }
  if (!parts.length) throw new Error('This film has no finished clips yet.');
  return { parts, missing, total: start };
}

async function cutWithSound(root, board, plan, tools, requireComplete) {
  const cut = await pictureCut(board, requireComplete && tools.soundInfo ? { ...tools, info: tools.soundInfo } : tools);
  if (requireComplete && cut.missing.length) throw new Error('Choose the missing picture takes before reviewing or exporting timed sound. Missing shots: ' + cut.missing.join(', '));
  if (!plan.pictureSound) for (const part of cut.parts) { part.audio = false; part.talking = false; }
  const sound = plan.cues.length ? await soundView(root, plan) : plan;
  return { ...cut, cues: resolveSoundCues(sound, cut.parts) };
}

/** tools: { ffmpeg(args), info(file) -> { seconds, audio } } */
export async function exportFilm(root, { music = '', musicLevel, subtitles: wantSubtitles = true, vertical = false, preview = false, revision } = {}, tools) {
  const board = await readFilmBoard(root);
  const plan = await readSoundPlan(root);
  if (revision !== undefined && plan.revision !== revision) throw new Error('The sound plan changed. Reload it and try again.');
  const { parts, missing, total, cues } = await cutWithSound(root, board, plan, tools, preview || !!plan.cues.length);
  if (music && !await exists(music)) throw new Error('That music file could not be found. Choose it again.');
  const folder = join(root, '07-export');
  await requireDiskSpace(folder, Math.max(preview ? 25 * 1024 * 1024 : 50 * 1024 * 1024, Math.ceil(total * (preview ? 1 : 2) * 1024 * 1024)), { label: 'exporting the film' });
  await mkdir(folder, { recursive: true });
  await cleanSoundReviews(root, { maxAgeMs: 2 * 3600 * 1000 });
  const reviewDir = preview ? await mkdtemp(join(folder, 'sound-review-')) : '';
  let out = preview ? join(reviewDir, 'review.mp4') : '';
  for (let n = 1; n < 10000 && !out; n += 1) { const file = join(folder, `${safe(board.name)}${vertical ? '-vertical' : ''}-v${String(n).padStart(3, '0')}.mp4`); if (!await exists(file)) out = file; }
  let subtitles = '';
  const text = wantSubtitles ? subtitleText(parts) : '';
  if (text) { subtitles = out.replace(/\.mp4$/, '.srt'); await atomicWrite(subtitles, text); }
  await mkdir(dirname(out), { recursive: true });
  const scriptDir = await mkdtemp(join(tmpdir(), 'studio-film-export-'));
  try {
    const rawArgs = exportArgs(parts, { music, musicLevel, subtitles, out, total, vertical, preview, cues, shape: board.shape });
    await tools.ffmpeg(await scriptedArgs(rawArgs, scriptDir));
  } catch (error) {
    if (preview && reviewDir) await rm(reviewDir, { recursive: true, force: true }).catch(() => {});
    else {
      await rm(out, { force: true }).catch(() => {});
      if (subtitles) await rm(subtitles, { force: true }).catch(() => {});
    }
    throw error;
  } finally {
    await rm(scriptDir, { recursive: true, force: true }).catch(() => {});
  }
  return { file: out, subtitles, seconds: total, clips: parts.length, missing, vertical, cueCount: cues.length, ...(preview ? { placements: cues.map(({ path, ...placement }) => placement) } : {}) };
}

export async function exportSoundAssembly(root, tools, revision) {
  const board = await readFilmBoard(root);
  const plan = await readSoundPlan(root);
  if (plan.revision !== revision) throw new Error('The sound plan changed. Reload it and try again.');
  const { parts, cues } = await cutWithSound(root, board, plan, tools, true);
  if (cues.length > 31) throw new Error('The Editor supports up to 31 separate audio cues per handoff.');
  return soundAssembly(board.name, parts, cues, plan.pictureSound);
}
