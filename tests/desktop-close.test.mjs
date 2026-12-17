import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const mainPath = resolve(dirname(fileURLToPath(import.meta.url)), '../electron/main.cjs');

async function createHarness() {
  const ipcMain = new EventEmitter();
  const handlers = new Map();
  ipcMain.handle = (name, handler) => handlers.set(name, handler);
  const messages = [];
  let window;
  class FakeWindow extends EventEmitter {
    constructor() {
      super();
      window = this;
      this.webContents = new EventEmitter();
      this.webContents.id = 7;
      this.webContents.send = (...args) => messages.push(args);
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.getURL = () => '';
      this.webContents.session = { setPermissionRequestHandler() {} };
    }
    setMenuBarVisibility() {}
    loadFile() {}
    loadURL() {}
    isDestroyed() { return !!this.destroyed; }
    close() {
      let prevented = false;
      this.emit('close', { preventDefault() { prevented = true; } });
      if (!prevented) { this.destroyed = true; this.emit('closed'); }
    }
    static fromWebContents(contents) { return contents === window.webContents ? window : null; }
  }
  let response = 2;
  let lastDialog;
  const paths = {};
  const fake = { app: { isPackaged: false, getPath: () => 'C:\\Users\\test\\AppData\\Roaming', setPath: (key, value) => { paths[key] = value; }, whenReady: () => Promise.resolve(), requestSingleInstanceLock: () => true, on() {}, quit() {} },
    BrowserWindow: FakeWindow, ipcMain, shell: {},
    dialog: { showMessageBox: async (_parent, options) => { lastDialog = options; return { response }; } } };
  const source = readFileSync(mainPath, 'utf8')
    .replace("import('./http.mjs')", 'Promise.resolve({})')
    .replace("import('./scene-plan.mjs')", 'Promise.resolve({})');
  vm.runInNewContext(source, { require: (name) => name === 'electron' ? fake : name === './agent-bridge.cjs' ? { createAgentBridge: () => ({ resume: async () => {}, stop() {} }), spareFolder: () => '' } : name === './movie-editor.cjs' ? { registerMovieEditor() {} } : name === './plugin-catalog.cjs' ? {} : name === './plugins.cjs' ? { createPluginStore() {} } : name === './chatgpt-account.cjs' ? { createChatGptAccount() {} } : name === './google-account.cjs' ? { createGoogleAccount() {} } : name === './inline-images.cjs' ? { inlineLocalImages: (b) => b } : name === './context-menu.cjs' ? { attachContextMenu() {} } : name === './limiter.cjs' ? require('../electron/limiter.cjs') : require(name),
    __dirname: dirname(mainPath), process, Buffer, setTimeout, clearTimeout });
  await Promise.resolve();
  return { ipcMain, handlers, messages, window, paths, setResponse(value) { response = value; }, dialog: () => lastDialog };
}

test('desktop close waits for the renderer and respects cancel or approval', async () => {
  const h = await createHarness();
  assert.match(h.paths.userData, /AnythingOFlow$/);
  h.ipcMain.emit('close-handler-ready', { sender: h.window.webContents });
  h.window.close();
  h.window.close();
  assert.equal(h.window.destroyed, undefined);
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0][0], 'request-app-close');
  h.ipcMain.emit('close-handler-result', { sender: h.window.webContents }, false);
  h.window.close();
  assert.equal(h.messages.length, 2);
  h.ipcMain.emit('close-handler-result', { sender: h.window.webContents }, true);
  assert.equal(h.window.destroyed, true);
});

test('desktop exit dialog offers save, discard, and cancel for both documents', async () => {
  const h = await createHarness();
  const confirm = h.handlers.get('confirm-exit');
  const event = { sender: h.window.webContents };
  h.setResponse(0);
  assert.equal(await confirm(event, { workflow: true, scene: true, running: false }), 'save');
  assert.match(h.dialog().message, /workflow and scene plan/);
  assert.deepEqual(Array.from(h.dialog().buttons), ['Save', "Don't Save", 'Cancel']);
  h.setResponse(1);
  assert.equal(await confirm(event, { workflow: true }), 'discard');
  h.setResponse(2);
  assert.equal(await confirm(event, { workflow: true }), 'cancel');
});
