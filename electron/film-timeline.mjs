// The cut as files an editor can open: FCPXML and OTIO for Resolve, EDL for Premiere. They point at the clips where they
// are, in order, and copy nothing. The timeline is 24 frames a second, and each clip is rounded to a whole frame.
import { mkdir, writeFile } from 'node:fs/promises';
import path, { join } from 'node:path';
import { pathToFileURL } from 'node:url';
// A Windows path (D:\... or \\server\...) is read as one on any system, so the files are the same when tests run on Linux (#175).
const isWindowsPath = (file) => /^[A-Za-z]:[\\/]|^\\\\/.test(String(file));
const pathFor = (file) => (isWindowsPath(file) ? path.win32 : path);

export const TIMELINE_FPS = 24;
const framesOf = (seconds) => Math.max(1, Math.round(seconds * TIMELINE_FPS));
const xml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const time = (frames) => `${frames}/${TIMELINE_FPS}s`;

function placed(parts) {
  let at = 0;
  return parts.map((part) => { const frames = framesOf(part.seconds); const clip = { ...part, frames, at, url: pathToFileURL(part.file, { windows: isWindowsPath(part.file) || undefined }).href, clipName: pathFor(part.file).basename(part.file) }; at += frames; return clip; });
}

export function fcpxmlText(name, parts) {
  const clips = placed(parts);
  const total = clips.reduce((sum, clip) => sum + clip.frames, 0);
  const assets = clips.map((clip, i) => `    <asset id="a${i + 1}" name="${xml(clip.clipName)}" start="0s" duration="${time(clip.frames)}" hasVideo="1"${clip.audio ? ' hasAudio="1" audioSources="1" audioChannels="2"' : ''} format="r1"><media-rep kind="original-media" src="${xml(clip.url)}"/></asset>`);
  const spine = clips.map((clip, i) => `          <asset-clip ref="a${i + 1}" name="${xml(clip.clipName)}" offset="${time(clip.at)}" start="0s" duration="${time(clip.frames)}" tcFormat="NDF"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
  <resources>
    <format id="r1" name="FFVideoFormat1080p24" frameDuration="1/${TIMELINE_FPS}s" width="1920" height="1080"/>
${assets.join('\n')}
  </resources>
  <library>
    <event name="${xml(name)}">
      <project name="${xml(name)}">
        <sequence format="r1" duration="${time(total)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
          <spine>
${spine.join('\n')}
          </spine>
        </sequence>
      </project>
    </event>
  </library>
</fcpxml>
`;
}

function timecode(frames, startHour = 0) {
  const pad = (n) => String(n).padStart(2, '0');
  const seconds = Math.floor(frames / TIMELINE_FPS);
  return `${pad(startHour + Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}:${pad(frames % TIMELINE_FPS)}`;
}

/** CMX3600. Editors find the clips by the name under each event, so keep the clips together when you link them. */
export function edlText(name, parts) {
  const title = String(name).replace(/[\r\n]+/g, ' ');
  const events = placed(parts).map((clip, i) => `${String(i + 1).padStart(3, '0')}  AX       AA/V  C        ${timecode(0)} ${timecode(clip.frames)} ${timecode(clip.at, 1)} ${timecode(clip.at + clip.frames, 1)}\n* FROM CLIP NAME: ${clip.clipName}`);
  return `TITLE: ${title}\nFCM: NON-DROP FRAME\n\n${events.join('\n\n')}\n`;
}

const rational = (value) => ({ OTIO_SCHEMA: 'RationalTime.1', rate: TIMELINE_FPS, value });
const range = (frames) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: rational(0), duration: rational(frames) });
const otioClip = (clip) => ({ OTIO_SCHEMA: 'Clip.2', name: clip.clipName, source_range: range(clip.frames), effects: [], markers: [], enabled: true, metadata: {}, media_references: { DEFAULT_MEDIA: { OTIO_SCHEMA: 'ExternalReference.1', name: clip.clipName, target_url: clip.url, available_range: null, available_image_bounds: null, metadata: {} } }, active_media_reference_key: 'DEFAULT_MEDIA' });
const otioGap = (frames) => ({ OTIO_SCHEMA: 'Gap.1', name: '', source_range: range(frames), effects: [], markers: [], enabled: true, metadata: {} });
const otioTrack = (name, kind, children) => ({ OTIO_SCHEMA: 'Track.1', name, kind, source_range: null, effects: [], markers: [], enabled: true, metadata: {}, children });

export function otioText(name, parts) {
  const clips = placed(parts);
  const tracks = [otioTrack('V1', 'Video', clips.map(otioClip))];
  if (clips.some((clip) => clip.audio)) tracks.push(otioTrack('A1', 'Audio', clips.map((clip) => (clip.audio ? otioClip(clip) : otioGap(clip.frames)))));
  return `${JSON.stringify({ OTIO_SCHEMA: 'Timeline.1', name, global_start_time: null, metadata: {}, tracks: { OTIO_SCHEMA: 'Stack.1', name: 'tracks', source_range: null, effects: [], markers: [], enabled: true, metadata: {}, children: tracks } }, null, 2)}\n`;
}

/** Writes all three beside the finished films. Old ones stay, so a re-export gets a new number. */
export async function writeTimeline(root, name, parts, exists) {
  if (!parts.length) throw new Error('This film has no finished clips yet.');
  const folder = join(root, '07-export');
  await mkdir(folder, { recursive: true });
  const safe = String(name || 'film').replace(/[^\w -]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'film';
  let base = '';
  for (let n = 1; n < 10000 && !base; n += 1) { const next = join(folder, `${safe}-timeline-v${String(n).padStart(3, '0')}`); if (!await exists(`${next}.fcpxml`)) base = next; }
  const files = { fcpxml: `${base}.fcpxml`, edl: `${base}.edl`, otio: `${base}.otio` };
  await writeFile(files.fcpxml, fcpxmlText(name, parts));
  await writeFile(files.edl, edlText(name, parts));
  await writeFile(files.otio, otioText(name, parts));
  return { ...files, folder, clips: parts.length };
}
