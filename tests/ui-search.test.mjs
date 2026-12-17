import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { matchesQuery } from '../src/search.mjs';
import { normalizeWorkflow } from '../src/workflow.mjs';

test('search matches every word in any order and ignores case', () => {
  assert.equal(matchesQuery('Voice test — Scene 14 (local)', 'scene VOICE'), true);
  assert.equal(matchesQuery('Voice test — Scene 14 (local)', 'voice video'), false);
  assert.equal(matchesQuery('anything', '   '), true);
});

test('the new Quick start starters load as valid workflows', async () => {
  for (const file of ['prompt-to-picture', 'text-to-speech', 'ask-local-ai', 'idea-to-game']) {
    const flow = normalizeWorkflow(JSON.parse(await readFile(new URL(`../examples/${file}.flow.json`, import.meta.url), 'utf8')));
    assert.equal(flow.nodes.length, 4, file);
    assert.equal(flow.edges.length, 3, file);
  }
});
