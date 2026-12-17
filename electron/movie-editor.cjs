const fs = require('node:fs/promises');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const runFile = promisify(execFile);
const root = path.join(__dirname, '..');
const toolsRoot = path.join(root, '.tools');
const model = () => import('./movie-project.mjs');

async function exists(file) { try { return (await fs.stat(file)).isFile(); } catch { return false; } }
// The media tools: .tools/media-runtime (npm run setup:media) in a checkout, or the copies inside the installed app.
function runtimePaths() {
  const bundled = (name, usual) => { const inside = process.resourcesPath ? path.join(process.resourcesPath, 'tools', `${name}.exe`) : ''; return !existsSync(usual) && inside && existsSync(inside) ? inside : usual; };
  return {
    ffprobe: bundled('ffprobe', path.join(toolsRoot, 'media-runtime/node_modules/ffprobe-static/bin', process.platform, process.arch, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')),
    ffmpeg: bundled('ffmpeg', path.join(toolsRoot, 'media-runtime/node_modules/ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')),
  };
}
async function inspectMedia(file, expectedKind) {
  const { MOVIE_FORMATS } = await model();
  const format = expectedKind ? [expectedKind] : MOVIE_FORMATS[path.extname(file).slice(1).toLowerCase()];
  if (!path.isAbsolute(file) || !format) throw new Error('Choose a supported local video, image or audio file.');
  const stat = await fs.stat(file);
  if (!stat.isFile() || !stat.size) throw new Error(`Media is missing or empty: ${path.basename(file)}`);
  let { ffprobe } = runtimePaths();
  if (!await exists(ffprobe) && !process.resourcesPath) {
    try { ffprobe = require('ffprobe-static').path; } catch { /* A checkout may have no media binaries. */ }
  }
  if (!await exists(ffprobe)) throw new Error('Media tools are unavailable. Reinstall AnythingO Studio, or run npm run setup:media in a source checkout.');
  const { stdout } = await runFile(ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file],
    { windowsHide: true, timeout: 30000, maxBuffer: 2 * 1024 * 1024 });
  const probe = JSON.parse(stdout);
  const stream = probe.streams?.find((s) => s.codec_type === (format[0] === 'audio' ? 'audio' : 'video'));
  if (!stream) throw new Error(`No usable ${format[0]} stream in ${path.basename(file)}.`);
  const durationMs = format[0] === 'image' ? 0 : Math.round(Number(stream.duration || probe.format?.duration) * 1000);
  if (!Number.isSafeInteger(durationMs) || (format[0] !== 'image' && durationMs <= 0)) throw new Error(`Cannot read duration: ${path.basename(file)}`);
  return { byteLength: stat.size, durationMs, width: stream.width, height: stream.height, kind: format[0], hasAudio: probe.streams.some(item => item.codec_type === 'audio'), hasVideo: probe.streams.some(item => item.codec_type === 'video' && !item.disposition?.attached_pic) };
}
// A saved .movie.json assembly (from the old Arrange clips list) is opened as a new Studio Cut (#94).
function registerMovieEditor({ ipcMain, dialog }) {
  ipcMain.handle('movie-open', async () => {
    const result = await dialog.showOpenDialog({ title: 'Open a saved movie assembly', filters: [{ name: 'Movie assembly', extensions: ['json'] }] });
    if (result.canceled) return null;
    const { validateMovie } = await model();
    return validateMovie(JSON.parse(await fs.readFile(result.filePaths[0], 'utf8')));
  });
}
module.exports = { registerMovieEditor, inspectMedia, runtimePaths };
