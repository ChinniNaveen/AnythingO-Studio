// #166 part D: versions of a music cue and its stems, for the Editor. Browser-safe: the files are found by the screen
// tool cut_versions (electron/cut-tools.mjs), and these rules decide which files count.
//
// A version is another file of the same cue in the same folder, named from the same base: Studio's own pieces
// (scene-2-v001.mp3, scene-2-v002.mp3) or a remix named after the cue (blackout.mp3, blackout-rock-bass-remix.mp3).
// Stems are the parts of one cue (drums, bass, melody…) in a folder named after it: <name>-stems/, <name>_stems/,
// "<name> stems/" or stems/<name>/ beside the file.

export const SOUND_FILE = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i;
const SEPARATORS = ['-', '_', ' '];

const nameOf = (file) => String(file || '').split(/[\\/]/).pop();
/** A file's name without its folder and extension. */
export const stemName = (file) => nameOf(file).replace(/\.[^.]+$/, '');

/** The cue a file belongs to: its name in lower case, without the extension, a "-v002" number or a "(remix)" note. */
export function cueBase(file) {
  return stemName(file).toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').replace(/[-_ ]?v\d{1,4}$/, '').trim();
}

/** True when two files are versions of one cue: the same base, or one base is the other plus more words. */
export function isVersionName(a, b) {
  const x = cueBase(a); const y = cueBase(b);
  if (x.length < 3 || y.length < 3) return x === y && x.length > 0;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return SEPARATORS.some((sep) => long.startsWith(short + sep));
}

/** The folders where a cue's stems may be, relative to the cue's own folder. */
export function stemFolders(file) {
  const name = stemName(file); const base = cueBase(file);
  return [...new Set([`${name}-stems`, `${name}_stems`, `${name} stems`, `stems/${name}`, `${base}-stems`, `${base}_stems`, `stems/${base}`])];
}

/** Rhythm parts keep playing at full level under talking; the melody and the rest dip (the stems' own words). */
export const RHYTHM_STEM = /(^|[-_ .])(drums?|perc|percussion|beat|beats|kick|snare|hats?|hihats?|808|bass|bassline|sub)([-_ .]|$)/i;

/**
 * The cue item replaced by its stems on the same lane, each with the cue's start, in point, volume, fades and tie.
 * stems: [{ file, seconds }]. Rhythm stems get duck: false, so only the melody (and the rest) dips under talking.
 * The first stem keeps the cue's id, so a selection stays on it. One command, so one undo puts the mixed file back.
 */
export function stemsCommand(item, stems) {
  const parts = stems.filter((s) => s.seconds > (item.in || 0));
  if (!parts.length) throw new Error('These stems are too short for this cue.');
  const adds = parts.map((stem, i) => {
    const add = { command: 'addItem', lane: item.lane, start: item.start, path: stem.file, in: item.in || 0, length: Math.round(Math.min(item.length, (stem.seconds - (item.in || 0)) / (item.speed || 1)) * 1e6) / 1e6 };
    if (i === 0) add.id = item.id;
    if (item.speed && item.speed !== 1) add.speed = item.speed;
    if (item.volume !== undefined && item.volume !== 1) add.volume = item.volume;
    for (const key of ['fadeIn', 'fadeOut']) if (item[key] > 0) add[key] = Math.min(item[key], add.length);
    if (item.follows) add.follows = item.follows;
    if (item.duck === false || RHYTHM_STEM.test(stemName(stem.file))) add.duck = false;
    return add;
  });
  return { command: 'batch', commands: [{ command: 'remove', id: item.id }, ...adds] };
}

/**
 * Rows for sounds that play at the same time on one lane (a cue's stems, a song over a theme), so each can be seen and
 * picked: { rows, row: Map(id -> row) }. Each sound takes the first row that is free at its start.
 */
export function stackRows(items) {
  const ends = []; const row = new Map();
  for (const item of [...items].sort((a, b) => a.start - b.start || String(a.id).localeCompare(String(b.id)))) {
    let r = ends.findIndex((e) => e <= item.start + 0.001);
    if (r < 0) { r = ends.length; ends.push(0); }
    ends[r] = item.start + item.length; row.set(item.id, r);
  }
  return { rows: Math.max(1, ends.length), row };
}

/** m:ss.s for the cue sheet. */
const timecode = (s) => `${Math.floor(s / 60)}:${(Math.round((s % 60) * 10) / 10).toFixed(1).padStart(4, '0')}`;
const LANE_TITLES = { sound: 'Score', songs: 'Songs' };
// #270: an added music or songs lane is listed as Score or Songs too (its role), as Studio's own one is.
const ROLE_TITLES = { music: 'Score', songs: 'Songs' };
const laneTitle = (lane) => LANE_TITLES[lane.id] || (lane.kind === 'sound' && !['dialogue', 'effects', 'ambience'].includes(lane.id) ? ROLE_TITLES[lane.role || 'music'] : '');
/** A stem's cue: the folder it is in ("blackout-stems", "stems/blackout"), or '' when it is not a stem. */
function stemCue(file) {
  const parts = String(file || '').split(/[\\/]/);
  const folder = parts.at(-2) || ''; const above = parts.at(-3) || '';
  const m = /^(.+?)[-_ ]stems$/i.exec(folder);
  if (m) return m[1];
  return /^stems$/i.test(above) ? folder : '';
}
const prettyName = (name) => name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The cue sheet (#166 part E): every music cue heard in the cut (the score and songs lanes), in time order, with its
 * title, lane, start, end and length. The stems of one cue are one row. titles: { [file]: title } from the film's music.
 */
export function cueSheet(cut, titles = {}) {
  const rows = [];
  for (const lane of cut.lanes.filter((l) => laneTitle(l))) {
    if (lane.muted || (cut.lanes.some((l) => l.solo) && !lane.solo)) continue;
    for (const item of lane.items) {
      if (!item.path || (item.volume ?? 1) <= 0) continue;
      const group = stemCue(item.path);
      const start = item.start; const finish = item.start + item.length;
      const same = group && rows.find((row) => row.group === group && row.lane === laneTitle(lane) && Math.abs(row.startSeconds - start) < 0.01);
      if (same) { same.endSeconds = Math.max(same.endSeconds, finish); continue; }
      if (!group && rows.some((row) => row.path === item.path && row.lane === laneTitle(lane) && Math.abs(row.startSeconds - start) < 0.01)) continue; // the same file twice in one place is one cue
      rows.push({ group, path: item.path, title: titles[item.path] || prettyName(group || stemName(item.path)), lane: laneTitle(lane), file: group ? `${group} (stems)` : String(item.path).split(/[\\/]/).pop(), startSeconds: start, endSeconds: finish });
    }
  }
  return rows.sort((a, b) => a.startSeconds - b.startSeconds || a.lane.localeCompare(b.lane)).map(({ group, path, ...row }, i) => ({
    cue: i + 1, ...row, start: timecode(row.startSeconds), end: timecode(row.endSeconds), length: timecode(row.endSeconds - row.startSeconds),
  }));
}

/** The cue sheet as plain text, for the credits. */
export function cueSheetText(rows, name = 'the cut') {
  if (!rows.length) return `Cue sheet: ${name}\n\nNo music in this cut.\n`;
  const total = rows.reduce((t, row) => t + row.endSeconds - row.startSeconds, 0);
  return [`Cue sheet: ${name}`, '', ...rows.map((row) => `${row.cue}. ${row.title} (${row.lane}): ${row.start} to ${row.end}, ${row.length} long. File: ${row.file}`), '', `${rows.length} cue${rows.length === 1 ? '' : 's'}, ${timecode(total)} of music in all.`, ''].join('\n');
}

/** The cue sheet as a table (CSV), for a spreadsheet. */
export function cueSheetCsv(rows) {
  const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [['Cue', 'Title', 'Lane', 'Starts', 'Ends', 'Length', 'File'], ...rows.map((row) => [row.cue, row.title, row.lane, row.start, row.end, row.length, row.file])].map((line) => line.map(cell).join(',')).join('\r\n') + '\r\n';
}
