// The music a film's own plan names (#155, night-run E1), used by the Editor when nothing is picked in Sound > Music.
// A card film (made from shot cards) names it in project.json ("music": "07-edit/song.mp3"), and its edit notes say
// it in a line such as "Music: song.mp3, 150 BPM, one bar = 1.6 s." in 01-story/*.md. The tempo comes from that line.
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const SOUND = /\.(mp3|wav|m4a|ogg|flac|aac)$/i;
const isFile = async (file) => { try { return (await stat(file)).isFile(); } catch { return false; } };

/** "Music: song.mp3, 150 BPM, ..." -> { file: 'song.mp3', bpm: 150 }, or null. */
export function musicLine(text) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*(?:[-*]\s*)?(?:\*\*)?music(?:\*\*)?\s*:\s*(?:\*\*)?\s*([^,\n]*?\.(?:mp3|wav|m4a|ogg|flac|aac))\b(.*)$/i.exec(line);
    if (!m) continue;
    const bpm = /(\d{2,3}(?:\.\d+)?)\s*bpm/i.exec(m[2]);
    return { file: m[1].trim().replace(/^[`"']|[`"']$/g, ''), bpm: bpm ? Number(bpm[1]) : 0 };
  }
  return null;
}

/**
 * The plan's music for a film folder: { file, bpm } with file an existing full path, or { file: '', bpm } when none is
 * named or found. A bare file name is looked for in 07-edit, 01-story, 05-voice and the film folder, in that order.
 */
export async function planMusic(root) {
  if (!root) return { file: '', bpm: 0 };
  const names = []; let bpm = 0;
  try { const project = JSON.parse(await readFile(path.join(root, 'project.json'), 'utf8')); if (typeof project.music === 'string' && SOUND.test(project.music)) names.push(project.music); if (Number(project.bpm) > 0) bpm = Number(project.bpm); } catch { /* no project.json */ }
  try {
    const story = path.join(root, '01-story');
    const notes = (await readdir(story)).filter((n) => /\.md$/i.test(n)).sort((a, b) => Number(!/edit/i.test(a)) - Number(!/edit/i.test(b)) || a.localeCompare(b));
    for (const name of notes) { const found = musicLine(await readFile(path.join(story, name), 'utf8')); if (found) { names.push(found.file); bpm ||= found.bpm; break; } }
  } catch { /* no 01-story */ }
  for (const name of names) {
    const tries = path.isAbsolute(name) ? [name] : [name, ...['07-edit', '01-story', '05-voice', ''].map((dir) => path.join(dir, path.basename(name)))];
    for (const rel of tries) { const full = path.resolve(root, rel); if (await isFile(full)) return { file: full, bpm }; }
  }
  return { file: '', bpm };
}
