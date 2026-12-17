import test from 'node:test';
import { trackedMkdtempSync as mkdtempSync } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { normalizeScenePlan } from '../electron/scene-plan.mjs';

const require = createRequire(import.meta.url);
const polyhaven = require('../electron/polyhaven.cjs');
const { SETTINGS, studioFolders } = require('../electron/studio-folders.cjs');

function makeMinimalGlb() {
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' } }), 'utf8');
  const padLen = (4 - (json.length % 4)) % 4;
  const jsonChunk = Buffer.concat([json, Buffer.alloc(padLen, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length, 8);
  const chunkHead = Buffer.alloc(8);
  chunkHead.writeUInt32LE(jsonChunk.length, 0);
  chunkHead.writeUInt32LE(0x4e4f534a, 4); // 'JSON'
  return Buffer.concat([header, chunkHead, jsonChunk]);
}

function mockResponse({ ok = true, status = 200, url = 'https://dl.polyhaven.org/file/ph-assets/test.glb', json, buffer }) {
  return {
    ok,
    status,
    url,
    headers: { get: () => (buffer ? String(buffer.length) : '') },
    json: async () => json,
    arrayBuffer: async () => {
      const b = buffer || Buffer.alloc(0);
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
    },
  };
}

test('polyhaven.packGltfToGlb packs split glTF + .bin + texture into a valid self-contained GLB', () => {
  assert.equal(typeof polyhaven.packGltfToGlb, 'function');
  const binBytes = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const gltf = {
    asset: { version: '2.0' },
    buffers: [{ uri: 'crate.bin', byteLength: binBytes.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: binBytes.length }],
    images: [{ uri: 'textures/crate_diff_1k.png' }],
  };
  const glb = polyhaven.packGltfToGlb(gltf, new Map([
    ['crate.bin', binBytes],
    ['textures/crate_diff_1k.png', pngBytes],
  ]));
  assert.equal(glb.readUInt32LE(0), 0x46546c67, 'valid glTF magic');
  assert.equal(glb.readUInt32LE(4), 2, 'glTF version 2');
  assert.equal(glb.readUInt32LE(8), glb.length, 'header length matches buffer size');
  const jsonLen = glb.readUInt32LE(12);
  assert.equal(glb.readUInt32LE(16), 0x4e4f534a, 'JSON chunk magic');
  const parsed = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8'));
  assert.equal(parsed.buffers.length, 1);
  assert.equal(parsed.buffers[0].uri, undefined, 'external buffer URI stripped');
  assert.equal(parsed.images[0].uri, undefined, 'external image URI embedded');
  assert.equal(parsed.images[0].bufferView, 1);
  assert.equal(parsed.images[0].mimeType, 'image/png');
  const binOffset = 20 + jsonLen;
  assert.equal(glb.readUInt32LE(binOffset + 4), 0x004e4942, 'BIN chunk magic');
});

test('polyhaven.downloadModel handles direct GLB, split glTF packing, caching, and strict security allowlists', async () => {
  assert.equal(typeof polyhaven.downloadModel, 'function');
  const dir = mkdtempSync(path.join(tmpdir(), 'ph-dl-'));
  const validGlb = makeMinimalGlb();

  // 1. Direct GLB download + caching
  let calls = 0;
  const fetcherDirect = async (url) => {
    calls += 1;
    if (url.includes('api.polyhaven.com/files/wooden_stool_01')) {
      return mockResponse({
        url,
        json: {
          gltf: {
            '1k': {
              glb: { url: 'https://dl.polyhaven.org/file/ph-assets/Models/glb/1k/wooden_stool_01.glb', size: validGlb.length },
            },
          },
        },
      });
    }
    return mockResponse({ url, buffer: validGlb });
  };
  const first = await polyhaven.downloadModel('wooden_stool_01', dir, { name: 'Wooden Stool', fetcher: fetcherDirect });
  assert.equal(first.id, 'wooden_stool_01');
  assert.equal(first.name, 'Wooden Stool');
  assert.ok(existsSync(first.path) && first.path.endsWith('.glb'));
  assert.match(first.credit, /Poly Haven/);
  assert.equal(calls, 2);

  // Cache hit skips network completely
  calls = 0;
  const cached = await polyhaven.downloadModel('wooden_stool_01', dir, { name: 'Wooden Stool', fetcher: fetcherDirect });
  assert.equal(cached.path, first.path);
  assert.equal(calls, 0);

  // 2. Split glTF + include packing
  const binBuf = Buffer.from([1, 2, 3, 4]);
  const texBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  const gltfBuf = Buffer.from(JSON.stringify({
    asset: { version: '2.0' },
    buffers: [{ uri: 'lamp.bin', byteLength: 4 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4 }],
    images: [{ uri: 'textures/lamp.jpg' }],
  }));
  const fetcherSplit = async (url) => {
    if (url.includes('api.polyhaven.com/files/desk_lamp')) {
      return mockResponse({
        url,
        json: {
          gltf: {
            '1k': {
              gltf: {
                url: 'https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/desk_lamp.gltf',
                size: gltfBuf.length,
                include: {
                  'lamp.bin': { url: 'https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/lamp.bin', size: 4 },
                  'textures/lamp.jpg': { url: 'https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/textures/lamp.jpg', size: 4 },
                },
              },
            },
          },
        },
      });
    }
    if (url.endsWith('.gltf')) return mockResponse({ url, buffer: gltfBuf });
    if (url.endsWith('.bin')) return mockResponse({ url, buffer: binBuf });
    return mockResponse({ url, buffer: texBuf });
  };
  const packed = await polyhaven.downloadModel('desk_lamp', dir, { name: 'Desk Lamp', fetcher: fetcherSplit });
  assert.ok(existsSync(packed.path) && packed.path.endsWith('.glb'));
  assert.equal(readFileSync(packed.path).readUInt32LE(0), 0x46546c67);

  // 3. Security rejections
  await assert.rejects(() => polyhaven.downloadModel('../etc/passwd', dir, { fetcher: fetcherDirect }), /Invalid/);
  await assert.rejects(() => polyhaven.downloadModel('evil_host', dir, {
    fetcher: async (url) => mockResponse({
      url,
      json: { gltf: { '1k': { glb: { url: 'https://evil.example.com/model.glb', size: 100 } } } },
    }),
  }), /Poly Haven/);
  await assert.rejects(() => polyhaven.downloadModel('bad_include', dir, {
    fetcher: async (url) => mockResponse({
      url,
      json: {
        gltf: {
          '1k': {
            gltf: {
              url: 'https://dl.polyhaven.org/file/ph-assets/a.gltf',
              size: 100,
              include: { '../escape.bin': { url: 'https://dl.polyhaven.org/file/ph-assets/a.bin', size: 10 } },
            },
          },
        },
      },
    }),
  }), /Invalid/);
  await assert.rejects(() => polyhaven.downloadModel('huge_model', dir, {
    fetcher: async (url) => mockResponse({
      url,
      json: { gltf: { '1k': { glb: { url: 'https://dl.polyhaven.org/file/ph-assets/big.glb', size: 200 * 1024 * 1024 } } } },
    }),
  }), /too large/i);
});

test('scene-plan accepts all 5 non-default lighting presets and keeps studio normalized to undefined', () => {
  const base = { title: 'Light test', characters: [], shots: [{ duration: 3 }] };
  for (const preset of ['dusk', 'golden', 'moonlight', 'studio-rim', 'noir']) {
    assert.equal(normalizeScenePlan({ ...base, lighting: preset }).lighting, preset);
  }
  assert.equal(normalizeScenePlan({ ...base, lighting: 'studio' }).lighting, undefined);
  assert.equal(normalizeScenePlan({ ...base, lighting: '' }).lighting, undefined);
});

test('polyhavenModels folder is registered in studio-folders.cjs', () => {
  assert.ok(SETTINGS.some((entry) => entry.key === 'polyhavenModels' && entry.name === 'polyhaven-models' && entry.dir));
  const f = studioFolders({ settings: 'S', documents: 'D' });
  assert.equal(f.in('polyhavenModels'), path.join('S', 'polyhaven-models'));
});

test('blender_scene.py keeps setup_moonlight and supports golden, studio-rim, and noir lighting rigs', async () => {
  const py = await readFile(new URL('../electron/blender_scene.py', import.meta.url), 'utf8');
  assert.match(py, /def setup_moonlight\(/);
  assert.match(py, /def setup_lighting\(/);
  for (const preset of ['golden', 'studio-rim', 'noir']) {
    assert.ok(py.includes(`'${preset}'`), `blender_scene.py handles ${preset} lighting`);
  }
});

test('SceneViewport3D upgrades lighting, shadows, tone mapping, floor fade, and keeps zero-idle perf invariants', async () => {
  const vp = await readFile(new URL('../src/SceneViewport3D.jsx', import.meta.url), 'utf8') + '\n' + await readFile(new URL('../src/scene-engine.mjs', import.meta.url), 'utf8').catch(() => '');
  assert.match(vp, /ACESFilmicToneMapping/);
  assert.match(vp, /PCFSoftShadowMap/);
  assert.match(vp, /shadowMap\.autoUpdate\s*=\s*false/);
  assert.match(vp, /resolveLightingPreset/);
  assert.match(vp, /--ss-stage-sky/);
  assert.match(vp, /selectionRing/);
});

test('Track 2 Customer UI: Make Launch Hub, plain-words cleanup, Developer mode, and First-Run live locate/recheck', async () => {
  const [simple, song, narrate, sound, photoreal, welcome, settings, about, firstRun] = await Promise.all([
    readFile(new URL('../src/SimpleView.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/SongMaker.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/NarrateScript.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/SoundStudio.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/PhotorealPanel.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/Welcome.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/SaveSettings.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/AboutPage.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/FirstRun.jsx', import.meta.url), 'utf8'),
  ]);

  // Make Home Launch Hub surfaces flagship workspaces + keeps Quick AI flows
  for (const label of ['A film', 'Music & voice', 'Edit a video', 'A Short', 'A 3D scene']) {
    assert.ok(simple.includes(label), `SimpleView surfaces "${label}"`);
  }
  for (const kept of ['A voice', 'Ask or write with AI', 'An AI agent', 'Shots from a story idea']) {
    assert.ok(simple.includes(kept), `SimpleView preserves "${kept}"`);
  }

  // Plain-words jargon & founder phrasing removed
  assert.doesNotMatch(song, /Seeds 98 and 41 made the songs you liked/i);
  assert.doesNotMatch(song, /Without Demucs and basic-pitch/i);
  assert.doesNotMatch(narrate, /Maya 2 speaks, then Chatterbox/i);
  assert.doesNotMatch(sound, /the takes you picked before/i);
  assert.doesNotMatch(welcome, /WELCOME TO FLOWS/);
  assert.match(welcome, /WELCOME TO ANYTHINGO STUDIO/);
  assert.match(photoreal, /<details\b[^>]*>[\s\S]*Variation number/i);

  // Developer mode toggle & live First-Run Check again + Locate
  assert.match(settings, /Developer mode/);
  assert.match(about, /devMode/);
  assert.match(firstRun, /Check again/);
  assert.match(firstRun, /firstRunLocate/);

  // IPC contract: electron/main.cjs + electron/ipc/*.mjs first-run-locate return shape agrees with src/FirstRun.jsx
  const { readAllMainSources } = await import('./helpers/temp-dir.mjs');
  const { fileURLToPath } = await import('node:url');
  const mainSrc = readAllMainSources(fileURLToPath(new URL('..', import.meta.url)));
  const locateMatch = mainSrc.match(/ipcMain\.handle\('first-run-locate'[\s\S]*?\n\}\);/);
  assert.ok(locateMatch, 'main.cjs registers first-run-locate IPC');
  assert.match(locateMatch[0], /return\s*\{\s*ok:\s*true,\s*located:\s*true,\s*id:\s*'comfyui'/, 'main.cjs returns ok+located for ComfyUI');
  assert.match(locateMatch[0], /return\s*\{\s*ok:\s*true,\s*located:\s*true,\s*id:\s*'blender'/, 'main.cjs returns ok+located for Blender');
  assert.match(locateMatch[0], /return\s*\{\s*ok:\s*false,\s*located:\s*false,\s*canceled:\s*true\s*\}/, 'main.cjs returns ok:false+located:false+canceled:true on cancel');
  assert.match(firstRun, /if\s*\(\s*res\?\.located\s*\|\|\s*res\?\.ok\s*\)/, 'FirstRun checks res?.located || res?.ok before refreshing');
});
