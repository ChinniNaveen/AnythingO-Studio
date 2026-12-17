import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile, readFile, copyFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';

const exec = promisify(execFile);
const python = process.env.ANYTHINGOFLOW_TEST_PYTHON || 'D:/AI-Video/ComfyUI_windows_portable/python_embeded/python.exe';
const repoRoot = resolve(import.meta.dirname, '..');
const ffmpegBin = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const ffmpeg = [
  resolve(repoRoot, '.tools/media-runtime/node_modules/ffmpeg-static', ffmpegBin),
  resolve(repoRoot, 'node_modules/ffmpeg-static', ffmpegBin),
].find((p) => existsSync(p)) || resolve(repoRoot, 'node_modules/ffmpeg-static', ffmpegBin);
const ffprobeBin = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
const ffprobe = [
  resolve(repoRoot, '.tools/media-runtime/node_modules/ffprobe-static/bin/win32/x64', ffprobeBin),
  resolve(repoRoot, 'node_modules/ffprobe-static/bin/win32/x64', ffprobeBin),
].find((p) => existsSync(p)) || resolve(repoRoot, 'node_modules/ffprobe-static/bin/win32/x64', ffprobeBin);
const available = async (file) => access(file).then(() => true, () => false);

test('manually picking a still also creates and records the end still', async (t) => {
  if (!await available(python)) return t.skip('Set ANYTHINGOFLOW_TEST_PYTHON to run the pipeline integration test.');
  const root = await mkdtemp(join(tmpdir(), 'film-pick-'));
  const app = join(root, 'app');
  for (const dir of ['src', 'scripts', 'pipeline']) await mkdir(join(app, dir), { recursive: true });
  for (const file of ['src/film-project.mjs', 'src/shot-card.mjs', 'src/art-bible.mjs', 'src/gates.mjs', 'src/cast-kind.mjs', 'scripts/film.mjs']) await copyFile(resolve(file), join(app, file));
  await writeFile(join(app, 'pipeline/shot_still.py'), `import os,sys\nshot,out=sys.argv[2],sys.argv[6]\nos.makedirs(out,exist_ok=True)\nfor seed in sys.argv[7:]:\n open(os.path.join(out,shot[6:]+'_flux2_seed'+seed+'_00001.png'),'wb').write(b'end still')\n`);
  await writeFile(join(app, 'pipeline/frames.py'), `import shutil,sys\nshutil.copyfile(sys.argv[2],sys.argv[3])\n`);
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (part) => { body += part; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/generate') {
        const data = JSON.parse(body), fields = data.format?.properties || {};
        const response = Object.fromEntries(Object.entries(fields).map(([name, spec]) => [name,
          name === 'people_count' ? 0 : name === 'quality' ? 10 : name.startsWith('avoid_') ? false : spec.type === 'boolean']));
        res.end(JSON.stringify({ response: JSON.stringify(response) }));
      } else res.end('{}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const film = join(root, 'film'), video = join(film, '06-video', 'scene-14');
    await mkdir(video, { recursive: true });
    await mkdir(join(film, '03-stills', 'scenes'), { recursive: true });
    const chosen = join(root, 'chosen.png');
    await writeFile(chosen, 'start still');
    await writeFile(join(video, 'shot-log.json'), JSON.stringify({ shots: { 'scene-14-1': { still: { attempts: [[{ file: chosen }]] } } } }));
    const project = join(film, 'project.json');
    const url = `http://127.0.0.1:${server.address().port}`;
    await writeFile(project, JSON.stringify({ comfy_python: python, comfy_url: url, ollama_url: url, review: { stills: 'ask' } }));
    const plan = { id: 'scene-14-1', scene: 14, number: '14.1', title: 'Test', endPrompt: 'End pose', endState: 'End pose',
      stillPrompt: 'Start', refLabels: '', avoid: '', cast: [], continuity: '', location: 'room', videoOptions: '', unresolved: [] };
    await exec(process.execPath, [join(app, 'scripts/film.mjs'), 'pick', '--project', project, '--plan', JSON.stringify(plan), '--take', '1']);
    assert.equal(await readFile(join(film, '03-stills/scenes/scene-14-1.png'), 'utf8'), 'start still');
    assert.equal(await readFile(join(film, '03-stills/scenes/scene-14-1-end.png'), 'utf8'), 'end still');
    const log = JSON.parse(await readFile(join(video, 'shot-log.json'), 'utf8'));
    assert.match(log.shots['scene-14-1'].still.reason, /picked by hand/);
    assert.ok(log.shots['scene-14-1'].end.chosen);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test('rough cut muxes an optional soundtrack and keeps picture duration', async (t) => {
  if (!await available(python) || !await available(ffmpeg) || !await available(ffprobe)) return t.skip('Local PyAV and FFmpeg tools are required.');
  const root = await mkdtemp(join(tmpdir(), 'film-audio-'));
  const video = join(root, 'picture.mp4'), audio = join(root, 'sound.wav'), output = join(root, 'rough.mp4');
  await exec(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=24:d=2', '-c:v', 'libx264', video]);
  await exec(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', audio]);
  await exec(python, ['-I', resolve('pipeline/join_clips.py'), output, '0', '--audio', audio, '--ffmpeg', ffmpeg, video]);
  const result = JSON.parse((await exec(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output])).stdout);
  assert.ok(result.streams.some((s) => s.codec_type === 'video' && s.codec_name === 'h264'));
  assert.ok(result.streams.some((s) => s.codec_type === 'audio' && s.codec_name === 'aac'));
  assert.ok(Math.abs(Number(result.format.duration) - 2) < 0.1);
});
