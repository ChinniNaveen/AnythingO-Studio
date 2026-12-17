// Agent guide (18 Nov 2026): agents drew start frames before the characters existed. The order is sent when an agent
// connects and by studio_guide; start_scene refuses frames while a scene's pictures are missing; own frames given before
// the sheets get a warning.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url'; // a URL's pathname is /D:/... on Windows
import { GUIDE, INSTRUCTIONS } from '../integrations/agent-plugin/server/studio-guide.mjs';
import { TOOLS } from '../integrations/agent-plugin/server/tools.mjs';
import { framesBeforeSheets, scenePicturesMissing } from '../electron/film-scene.mjs';

test('the guide puts characters and places before frames, and every tool it names exists', () => {
  const names = new Set(TOOLS.map((t) => t.name));
  for (const step of GUIDE.steps) for (const tool of step.tools) assert.ok(names.has(tool), `step ${step.step} names ${tool}, which is a tool`);
  const at = (tool) => GUIDE.steps.find((s) => s.tools.includes(tool)).step;
  assert.ok(at('make_pictures') < at('set_shot_frames'), 'pictures before own frames');
  assert.ok(at('make_pictures') < at('estimate_scene'), 'pictures before making the scene');
  assert.ok(at('set_picture_size') < at('make_pictures'), 'size before any picture');
  assert.ok(INSTRUCTIONS.indexOf('make_pictures') < INSTRUCTIONS.indexOf('set_shot_frames'));
  assert.ok(INSTRUCTIONS.length < 1500, 'short enough to send on connect');
  assert.ok(TOOLS[0].name !== 'studio_guide' && names.has('studio_guide'));
});

test('the plugin sends the order when an agent connects, and studio_guide answers with Studio closed', async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../integrations/agent-plugin/server/mcp-server.mjs', import.meta.url))], { env: { ...process.env, ANYTHINGO_DATA_DIR: '/nonexistent-studio', ANYTHINGO_SPARE_DIR: '/nonexistent-spare' } });
  const answers = [];
  let buffer = '';
  let done;
  const bothReady = new Promise((resolve) => { done = resolve; });
  child.stdout.on('data', (d) => { buffer += d; for (let i; (i = buffer.indexOf('\n')) >= 0;) { answers.push(JSON.parse(buffer.slice(0, i))); buffer = buffer.slice(i + 1); } if (answers.length >= 2) done(); });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'studio_guide', arguments: {} } })}\n`);
  await Promise.race([bothReady, new Promise((r) => setTimeout(r, 30000))]);
  child.kill();
  assert.equal(answers.find((a) => a.id === 1).result.instructions, INSTRUCTIONS);
  const guide = answers.find((a) => a.id === 2).result;
  assert.equal(guide.isError, undefined);
  assert.deepEqual(JSON.parse(guide.content[0].text), GUIDE);
});

const board = {
  cast: [{ name: 'Sky' }, { name: 'Ravi', image: 'ravi.png' }],
  scenes: [{ scene: '1', title: 'Room' }, { scene: '2', title: 'Street', pictures: ['street.png'] }],
  shots: [{ id: '1.1', scene: '1', characters: 'Sky', location: 'Her room', action: 'Sky smiles.' }, { id: '2.1', scene: '2', characters: 'Ravi', location: 'Street', action: 'Ravi walks.' }],
  sets: [],
};
test('start_scene\'s check names what Studio\'s own rule waits for: characters with no picture, and the scene\'s place pictures', () => {
  assert.deepEqual(scenePicturesMissing(board, '1'), { people: ['Sky'], places: ['Room'] });
  assert.deepEqual(scenePicturesMissing(board, '2'), { people: ['Sky'], places: [] }, 'every character needs a picture, as Studio checks');
  const ready = { ...board, cast: board.cast.map((c) => ({ ...c, image: `${c.name}.png` })) };
  assert.deepEqual(scenePicturesMissing(ready, '2'), { people: [], places: [] });
  assert.deepEqual(scenePicturesMissing(ready, '1'), { people: [], places: ['Room'] });
  const givenBoard = { ...board, makers: { frames: 'given' } };
  assert.deepEqual(scenePicturesMissing(givenBoard, '1'), { people: [], places: [] }, 'frames: given unblocks start_scene');
  const startFile = new URL('../package.json', import.meta.url);
  const validStartBoard = {
    ...board,
    shots: [
      { id: '1.1', scene: '1', characters: 'Sky', location: 'Her room', action: 'Sky smiles.', start: startFile.pathname.replace(/^\/([A-Za-z]:)/, '$1') },
      ...board.shots.slice(1),
    ],
  };
  assert.deepEqual(scenePicturesMissing(validStartBoard, '1', { exists: () => true }), { people: [], places: [] }, 'valid start frames on all active shots unblock start_scene');
});

test('own frames given before a character\'s sheet get a warning, kept frames and all', () => {
  assert.match(framesBeforeSheets(board, board.shots[0]), /^Sky has no character sheet yet, .*make_pictures first/);
  assert.equal(framesBeforeSheets(board, board.shots[1]), '');
  assert.equal(framesBeforeSheets(board, undefined), '');
});

test('guide documents Three.js engine, animation principles, and lookdev QA checks', () => {
  assert.ok(GUIDE.three_js_engine?.studio3d);
  assert.match(GUIDE.three_js_engine.look_styles, /claymation.*cel.*ps1/i);
  assert.match(GUIDE.three_js_engine.motion_pages, /import \* as THREE from "three"/);
  assert.ok(Array.isArray(GUIDE.animation_principles) && GUIDE.animation_principles.length >= 3);
  assert.ok(Array.isArray(GUIDE.lookdev_qa) && GUIDE.lookdev_qa.length >= 2);
});
