// Motion Short voice and music: after the page is drawn (electron/motion-render.mjs), a voiceover from any voice model
// and music from any music model are added under it. Spoken lines are made one by one, measured, placed so they never
// overlap, and the music and the page's own sound are lowered while someone speaks. The video is never drawn again:
// the picture is copied and only the sound is mixed. A voice or music that fails leaves the Short as it was, with a note.
import path from 'node:path';
import { musicRequest, parseMusic, parseVoice, placeLines, replicateResult, voiceRequest } from '../src/motion-sound.mjs';
import { finishArgs, missingForMusic, musicGraph, cueRequest } from './film-music.mjs';

/** 16-bit PCM bytes (mono or stereo) with a WAV header, for voices that come back as raw PCM (Gemini). */
export function pcmWav(pcm, rate = 24000, channels = 1) {
  const data = Buffer.from(pcm);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8, 'ascii');
  head.write('fmt ', 12, 'ascii'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * channels * 2, 28); head.writeUInt16LE(channels * 2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii'); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** A voice model's answer -> audio file bytes. */
export function voiceBytes(request, reply) {
  if (request.reply === 'bytes') { if (!reply?.length) throw new Error(`The ${request.provider} voice came back empty.`); return Buffer.from(reply); }
  if (request.provider === 'sarvam') {
    const audio = reply?.audios?.[0];
    if (typeof audio !== 'string' || !audio) throw new Error('Sarvam gave no voice.');
    return Buffer.from(audio, 'base64');
  }
  const part = reply?.candidates?.[0]?.content?.parts?.find?.((p) => p.inlineData?.data);
  if (!part) throw new Error(`The ${request.provider} voice came back empty.`);
  const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType || '')?.[1]) || 24000;
  return /wav/i.test(part.inlineData.mimeType || '') ? Buffer.from(part.inlineData.data, 'base64') : pcmWav(Buffer.from(part.inlineData.data, 'base64'), rate);
}

const FORMAT = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';

/**
 * ffmpeg arguments that keep the picture as it is and mix: the page's sound (effects, or its music), a music track
 * (looped if short, faded out at the end), and the spoken lines at their places. Music and effects duck under the voice.
 * The result is levelled for YouTube (-14 LUFS) and is exactly the video's length.
 */
export function mixArguments({ video, pageSound = true, voices = [], music = '', duration, output }) {
  const d = Number(duration);
  const inputs = ['-i', video];
  const filters = []; let n = 1;
  const voiceLabels = voices.map((v, i) => {
    inputs.push('-i', v.file);
    const ms = Math.max(0, Math.round(v.start * 1000));
    filters.push(`[${n++}:a]${FORMAT},adelay=${ms}|${ms}[v${i}]`);
    return `[v${i}]`;
  });
  // The voice track runs the whole length (silence after the last line), or the ducked music would stop with it.
  if (voiceLabels.length > 1) filters.push(`${voiceLabels.join('')}amix=inputs=${voiceLabels.length}:normalize=0:duration=longest,apad,atrim=0:${d}[voice]`);
  else if (voiceLabels.length) filters.push(`${voiceLabels[0]}apad,atrim=0:${d}[voice]`);
  const bed = [];
  if (pageSound) { filters.push(`[0:a]${FORMAT},volume=${music ? 0.8 : voices.length ? 0.7 : 1}[fx]`); bed.push('[fx]'); }
  if (music) {
    inputs.push('-stream_loop', '-1', '-i', music);
    const fade = d >= 10 ? 2 : 1;
    filters.push(`[${n++}:a]${FORMAT},atrim=0:${d},asetpts=N/SR/TB,afade=t=out:st=${d - fade}:d=${fade},volume=0.5[mus]`);
    bed.push('[mus]');
  }
  if (bed.length > 1) filters.push(`${bed.join('')}amix=inputs=${bed.length}:normalize=0:duration=longest[bed]`);
  else if (bed.length) filters.push(`${bed[0]}anull[bed]`);
  if (voices.length && bed.length) {
    filters.push('[voice]asplit=2[vkey][vout]', '[bed][vkey]sidechaincompress=threshold=0.02:ratio=6:attack=15:release=350[duck]',
      '[duck][vout]amix=inputs=2:normalize=0:duration=longest[mix]');
  } else filters.push(`${voices.length ? '[voice]' : '[bed]'}anull[mix]`);
  filters.push(`[mix]apad,atrim=0:${d},loudnorm=I=-14:TP=-1.5:LRA=11,${FORMAT}[out]`);
  return ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', filters.join(';'),
    '-map', '0:v', '-map', '[out]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-t', String(d), '-movflags', '+faststart', output];
}

const reason = (error) => String(error?.message || error).replace(/^Error: /, '').slice(0, 200);

/**
 * Adds the voice and music to a made Short. All side effects come in, so it can be tested without Electron:
 * send(request) -> JSON or bytes (with the Plugins key), fetchFile(url) -> bytes, seconds(file), ffmpeg(args),
 * writeFile, rename, makeDir, chatterbox(texts, dir) -> files, aceStep(cue, file), onProgress(text), stopped().
 * Returns { output, voice, music, note }.
 */
export async function addSound({ video, dir, duration, pageSound = true, voice = '', lines = [], music = '', musicPrompt = '', tools }) {
  const { send, fetchFile, seconds, ffmpeg, writeFile, rename, makeDir, chatterbox, aceStep, onProgress = () => {}, stopped = () => false,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = tools;
  const notes = []; let voices = []; let musicFile = '';
  if (parseVoice(voice) && lines.length) {
    try {
      await makeDir(path.join(dir, 'voice'));
      let files;
      if (parseVoice(voice).provider === 'chatterbox') {
        onProgress(`Speaking ${lines.length} lines on this PC`);
        files = await chatterbox(lines.map((l) => l.text), path.join(dir, 'voice'));
      } else {
        files = [];
        for (const [i, line] of lines.entries()) {
          if (stopped()) throw new Error('Stopped.');
          onProgress(`Speaking line ${i + 1} of ${lines.length}`);
          const request = voiceRequest(voice, line.text);
          const file = path.join(dir, 'voice', `line-${String(i + 1).padStart(2, '0')}.${request.ext}`);
          await writeFile(file, voiceBytes(request, await send(request)));
          files.push(file);
        }
      }
      const lengths = [];
      for (const file of files) lengths.push(await seconds(file));
      const { placed, note } = placeLines(lines, lengths, duration);
      voices = placed.map((line, i) => ({ file: files[i], start: line.start }));
      if (note) notes.push(note);
    } catch (error) { if (stopped()) throw error; notes.push(`The voice could not be made (${reason(error)}), so the Short has no voice`); voices = []; }
  } else if (parseVoice(voice)) notes.push('The writer gave no lines to speak, so the Short has no voice');
  if (parseMusic(music)) {
    try {
      if (stopped()) throw new Error('Stopped.');
      onProgress('Making the music');
      await makeDir(dir);
      const request = musicRequest(music, musicPrompt, duration);
      if (request.local === 'ace-step') {
        musicFile = path.join(dir, 'music.mp3');
        await aceStep(cueRequest({ target: 'custom', seconds: Math.max(5, Math.ceil(duration)), style: request.style, seed: 7 }), musicFile);
      } else if (request.provider === 'replicate') {
        let found = replicateResult(await send(request));
        for (let i = 0; found.poll && i < 300; i++) { if (stopped()) throw new Error('Stopped.'); await wait(2000); found = replicateResult(await send({ ...request, url: found.poll, method: 'GET', body: undefined, estimateUsd: 0.000001 })); }
        if (!found.url) throw new Error('Replicate is taking too long.');
        musicFile = path.join(dir, `music${path.extname(new URL(found.url).pathname) || '.mp3'}`);
        await writeFile(musicFile, Buffer.from(await fetchFile(found.url)));
      } else {
        musicFile = path.join(dir, `music.${request.ext}`);
        await writeFile(musicFile, Buffer.from(await send(request)));
      }
    } catch (error) { if (stopped()) throw error; notes.push(`The music could not be made (${reason(error)}), so the Short keeps its own sound`); musicFile = ''; }
  }
  if (!voices.length && !musicFile) return { output: video, voice: false, music: false, note: notes.join('. ') };
  if (stopped()) throw new Error('Stopped.');
  onProgress('Mixing the voice and music');
  const picture = path.join(dir, 'picture-and-code-sound.mp4'); // kept, so the sound can be mixed again without drawing
  await rename(video, picture);
  try { await ffmpeg(mixArguments({ video: picture, pageSound, voices, music: musicFile, duration, output: video })); }
  catch (error) {
    let restored = false;
    for (let attempt = 0; attempt < 4 && !restored; attempt += 1) {
      try { await rename(picture, video); restored = true; }
      catch (rbErr) {
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(rbErr?.code) || attempt === 3) break;
        await wait(50 * 2 ** attempt);
      }
    }
    if (stopped()) throw error;
    notes.push(restored
      ? `The voice and music could not be mixed in (${reason(error)}), so the Short keeps its own sound`
      : `The voice and music could not be mixed in (${reason(error)}), and the original video stayed saved at ${picture}`);
    return { output: restored ? video : picture, voice: false, music: false, note: notes.join('. ') };
  }
  return { output: video, voice: voices.length > 0, music: !!musicFile, note: notes.join('. ') };
}

export { finishArgs, missingForMusic, musicGraph };
