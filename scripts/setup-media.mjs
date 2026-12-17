#!/usr/bin/env node
// Cross-platform local FFmpeg & FFprobe setup for AnythingO Studio source checkouts (npm run setup:media).
// Installs ffmpeg-static + ffprobe-static into .tools/media-runtime without bundling GPL binaries into releases.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, '..');
const runtime = join(workspace, '.tools', 'media-runtime');
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run(cmd, args, cwd = workspace) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed with exit code ${res.status}`);
  }
}

mkdirSync(runtime, { recursive: true });
run(npmBin, [
  'install',
  '--prefix',
  runtime,
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
  'ffmpeg-static@5.3.0',
  'ffprobe-static@3.1.0',
]);

const ffmpegPkgDir = join(runtime, 'node_modules', 'ffmpeg-static');
if (existsSync(join(ffmpegPkgDir, 'install.js'))) {
  run(process.execPath, ['install.js'], ffmpegPkgDir);
}

console.log(`FFmpeg and FFprobe are ready in ${runtime}.`);
