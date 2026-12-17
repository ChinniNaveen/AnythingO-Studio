import test from 'node:test';
import { trackedMkdtemp as mkdtemp } from './helpers/temp-dir.mjs';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newChatId, chatTitle, cleanChat, saveChat, listChats, loadChat, deleteChat } from '../electron/chat-history.mjs';

test('a chat is named after the first question', () => {
  assert.equal(chatTitle([{ kind: 'text', text: 'hi' }, { kind: 'you', text: '  Why does shot 1.1\nhave three people? ' }]), 'Why does shot 1.1 have three people?');
  assert.equal(chatTitle([]), 'New chat');
  assert.equal(chatTitle([{ kind: 'you', text: 'x'.repeat(100) }]).length, 68);
});

test('ids sort by time and are safe file names', () => {
  const id = newChatId(Date.UTC(2026, 10, 7, 11, 40, 5), () => 0.5);
  assert.match(id, /^20261107114005-[a-z0-9]{4}$/);
});

test('saving keeps only what a chat needs, and an empty chat is not saved', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'chats-')), '_chats');
  assert.equal(await saveChat(dir, { id: 'abc123-0000', items: [] }), null);
  const row = await saveChat(dir, { id: 'abc123-0001', brain: 'qwen', model: 'cmp-dsv4pro-heretic-q4km', evil: 'x', items: [{ kind: 'you', text: 'Make the fight bloodier', brain: 'nope' }, { kind: 'ask', text: 'Start scene 3?' }], session: { qwen: [{ role: 'user', content: 'Make the fight bloodier' }] } }, 1000);
  assert.deepEqual(row, { id: 'abc123-0001', title: 'Make the fight bloodier', brain: 'qwen', model: 'cmp-dsv4pro-heretic-q4km', updated: 1000, count: 1 });
  const back = await loadChat(dir, 'abc123-0001');
  assert.equal(back.evil, undefined);
  assert.equal(back.items[1].answered, 'Not answered'); // an old Allow question can't be answered any more
  assert.deepEqual(back.session.qwen, [{ role: 'user', content: 'Make the fight bloodier' }]);
});

test('History lists newest first, and delete removes the file', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'chats-')), '_chats');
  await saveChat(dir, { id: 'aaaaaa-0001', items: [{ kind: 'you', text: 'old' }] }, 1);
  await saveChat(dir, { id: 'aaaaaa-0002', items: [{ kind: 'you', text: 'new' }] }, 2);
  assert.deepEqual((await listChats(dir)).map((c) => c.title), ['new', 'old']);
  await deleteChat(dir, 'aaaaaa-0001');
  assert.deepEqual(await readdir(dir), ['aaaaaa-0002.json']);
  assert.deepEqual(await listChats(join(dir, 'missing')), []);
});

test('only chat files can be read or deleted', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'chats-'));
  await assert.rejects(deleteChat(dir, '../flows-board'), /not a saved chat/);
  await assert.rejects(loadChat(dir, '..\\x'), /not a saved chat/);
  assert.equal(cleanChat({ brain: 'rm -rf' }).brain, 'claude');
});
