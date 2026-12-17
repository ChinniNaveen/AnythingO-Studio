import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { wantsHelp, boxRule, helperMessages, cleanSuggestion, helperModels } from '../src/box-helper.mjs';

test('every text area gets the button, except where a model would do harm', () => {
  assert.equal(wantsHelp({ tag: 'TEXTAREA', label: 'Brief' }), true);
  assert.equal(wantsHelp({ tag: 'TEXTAREA', label: 'Movement and action' }), true);
  for (const off of [{ label: 'API key' }, { label: 'Token' }, { label: 'References', placeholder: 'One path per line, inside the film folder' }, { label: 'Duration in seconds' }, { className: 'code-input' }, { disabled: true }, { readOnly: true }, { optedOut: true }]) {
    assert.equal(wantsHelp({ tag: 'TEXTAREA', ...off }), false, JSON.stringify(off));
  }
});

test('a one-line box gets it only when it asks, and never a password or number', () => {
  assert.equal(wantsHelp({ tag: 'INPUT', label: 'Film name' }), false);
  assert.equal(wantsHelp({ tag: 'INPUT', label: 'Wind', optedIn: true }), true);
  assert.equal(wantsHelp({ tag: 'INPUT', type: 'password', label: 'Secret', optedIn: true }), false);
  assert.equal(wantsHelp({ tag: 'INPUT', type: 'number', label: 'Wind', optedIn: true }), false);
});

test('each box asks for its own kind of text', () => {
  assert.match(boxRule('Wind'), /wind direction/);
  assert.match(boxRule('Colours'), /4 to 6 colours/);
  assert.match(boxRule('Brief: what they feel and hide'), /feels and hides/);
  assert.match(boxRule('Video prompt'), /0-2s/);
  assert.match(boxRule('Movement and action'), /0-2s/);
  assert.match(boxRule('Still prompt'), /framing first/);
  assert.match(boxRule('How hair and cloth move'), /hair and fabric/);
  assert.match(boxRule('Must stay the same'), /Never name anything that moves/);
  assert.match(boxRule('Who may appear'), /who may appear/);
  assert.match(boxRule('Main light'), /source, direction and warmth/);
  assert.match(boxRule('Light, only if this shot differs from the scene'), /source, direction and warmth/);
  assert.match(boxRule('Scene look'), /Never name people/, 'a scene look is not a person');
  assert.match(boxRule('Something new'), /what this box asks for/);
  assert.match(boxRule('', 'Her shirt is red. She lifts the boat and looks at it.'), /0-2s/, 'a box with no label goes by its example');
});

test('the call says what to do, and carries the box, its text and what is around it', () => {
  const [empty] = helperMessages({ label: 'Wind' });
  assert.match(empty.content, /Write the text for this box/);
  const [system, user] = helperMessages({ label: 'Brief', placeholder: 'Eg', text: 'She is sad.', around: 'Characters: Anya', ask: 'shorter' });
  assert.match(system.content, /Improve the text/); assert.match(system.content, /text for the box only/);
  for (const part of ['The box: Brief', 'She is sad.', 'Characters: Anya', 'What they want: shorter']) assert.ok(user.content.includes(part), part);
  assert.ok(helperMessages({ label: 'A', around: 'x'.repeat(9000), text: 'y'.repeat(9000) })[1].content.length < 7000, 'very long text is trimmed');
});

test('chat around the answer is removed, and nothing is invented for an empty answer', () => {
  assert.equal(cleanSuggestion('```\nLight wind from the left\n```'), 'Light wind from the left');
  assert.equal(cleanSuggestion('Wind: Light wind from the left', 'Wind'), 'Light wind from the left');
  assert.equal(cleanSuggestion('**Wind**: Still air', 'Wind'), 'Still air');
  assert.equal(cleanSuggestion('"Still air"'), 'Still air');
  assert.equal(cleanSuggestion('Ravi: "It has to go."'), 'Ravi: "It has to go."', 'real speech keeps its quotes');
  assert.equal(cleanSuggestion('<think>hmm</think>Still air'), 'Still air');
  assert.equal(cleanSuggestion(''), ''); assert.equal(cleanSuggestion(undefined), '');
});

test('the models offered are this PC first, then online ones with a key', () => {
  const writers = [['claude:x', 'Claude'], ['openai:y', 'OpenAI']];
  assert.deepEqual(helperModels('ollama:z', writers, ['openai']).map(([v]) => v), ['ollama:z', 'openai:y']);
  assert.deepEqual(helperModels('', writers, []), []);
});

test('the button is in the app once, and the scene boxes ask for it', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.equal(app.match(/<BoxHelper /g).length, 1);
  assert.match(await readFile(new URL('../src/FilmBoard.jsx', import.meta.url), 'utf8'), /className="scene-setting" data-box-help/);
});

test('plugins with keys and signed-in accounts are offered, and nothing without one', async () => {
  const { googleAccountCall } = await import('../src/box-helper.mjs');
  const writers = [['claude:c', 'Claude'], ['gemini:g', 'Gemini'], ['openai:o', 'OpenAI'], ['sarvam:s', 'Sarvam']];
  const all = helperModels('ollama:z', writers, ['claude', 'gemini', 'openai', 'sarvam'], { google: true, chatgptModel: 'gpt-x' }).map(([v]) => v);
  assert.deepEqual(all, ['ollama:z', 'claude:c', 'gemini:g', 'openai:o', 'sarvam:s', 'gemini-account:g', 'chatgpt:gpt-x']);
  assert.deepEqual(helperModels('', writers, ['fal', 'replicate']), [], 'a video plugin key offers no writer');
  assert.deepEqual(googleAccountCall('gemini-account:g'), { model: 'gemini:g', provider: 'gemini-account' });
  assert.deepEqual(googleAccountCall('openai:o'), { model: 'openai:o' });
});

test('plain writing never asks any company for JSON', async () => {
  const { scriptRequest } = await import('../src/film-plan.mjs');
  for (const model of ['ollama:z', 'openai:o', 'claude:c', 'gemini:g', 'sarvam:s']) {
    const body = scriptRequest(model, [{ role: 'system', content: 'a' }, { role: 'user', content: 'b' }]).body;
    assert.doesNotMatch(body, /json/i, model);
  }
});

test('the script boxes get the button, and a whole script is sent and kept safe', async () => {
  const { lostText } = await import('../src/box-helper.mjs');
  assert.equal(wantsHelp({ tag: 'TEXTAREA', label: 'Your script', className: 'film-new-script' }), true);
  assert.match(boxRule('Your script'), /SCENE 1: The title/);
  assert.match(boxRule('What is your film about?'), /idea for the film/);
  const long = 'SCENE 1: A\n'.padEnd(20000, 'x');
  assert.ok(helperMessages({ label: 'Your script', text: long })[1].content.includes(long), 'the whole script reaches the model');
  assert.equal(lostText(long, 'short'), true);
  assert.equal(lostText(long, long), false);
  assert.equal(lostText('A short brief', 'x'), false, 'a short box may get shorter');
});

test('Sarvam can write scripts, from the same list as the others', async () => {
  const catalog = JSON.parse(await readFile(new URL('../src/plugin-catalog.json', import.meta.url), 'utf8'));
  assert.deepEqual(catalog.writers.map((w) => w.provider), ['claude', 'gemini', 'openai', 'sarvam']);
});

test('the look and outfit boxes each ask for their own text', () => {
  assert.match(boxRule('Subject'), /Never the hair or the clothes/);
  assert.match(boxRule('Hair'), /The hair only/);
  assert.match(boxRule('Wardrobe'), /usual clothes/);
  assert.match(boxRule("Outfits (only if someone's clothes differ in this scene)"), /One line for each person/);
});

test('the boxes teach, and Help has the best results list', async () => {
  const board = await readFile(new URL('../src/FilmBoard.jsx', import.meta.url), 'utf8');
  assert.match(board, /Two outfits in one prompt makes the model mix them/);
  const help = await readFile(new URL('../src/HelpPage.jsx', import.meta.url), 'utf8');
  assert.match(help, /id="help-best"/); assert.match(help, /Say where a turn stops/);
  const models = await readFile(new URL('../src/model-addons.mjs', import.meta.url), 'utf8');
  assert.match(models, /Personal use only/);
});

test('a film run keeps its state outside the page, so leaving the tab cannot lose it', async () => {
  const board = await readFile(new URL('../src/FilmBoard.jsx', import.meta.url), 'utf8');
  assert.match(board, /useRunState\('film', ''\)/);
  assert.match(board, /useRunState\('pictures', ''\)/);
  assert.match(board, /useRunState\('shots', \{\}\)/);
});
