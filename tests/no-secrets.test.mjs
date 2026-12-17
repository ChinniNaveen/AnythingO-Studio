import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const SECRET = [/-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/, /\bsk-[A-Za-z0-9_-]{24,}/, /\bsk-ant-[A-Za-z0-9_-]{20,}/, /\bAIza[0-9A-Za-z_-]{35}\b/, /\bgh[ps]_[A-Za-z0-9]{30,}/, /\bsb_secret_[A-Za-z0-9_-]{10,}/, /\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/];

test('no keys or tokens in anything that could be committed', () => {
  const found = [];
  for (const file of files) {
    let text;
    try { if (statSync(join(root, file)).size > 2_000_000) continue; text = readFileSync(join(root, file), 'utf8'); } catch { continue; }
    for (const pattern of SECRET) if (pattern.test(text)) found.push(`${file}: ${pattern}`);
  }
  assert.deepEqual(found, []);
});

test('the signing key stays out of the repo', () => {
  assert.ok(!files.some((f) => /\.pem$/.test(f)), 'no .pem files');
  assert.ok(!files.some((f) => f.startsWith('plugin-catalog-publish/')));
  assert.ok(!resolve(homedir(), '.flows-keys').startsWith(root), 'the key folder is outside the repo');
});

test('the window keeps its safety settings', () => {
  const main = readFileSync(join(root, 'electron', 'main.cjs'), 'utf8');
  for (const needed of ['contextIsolation: true', 'sandbox: true', 'nodeIntegration: false', 'webSecurity: true', 'setWindowOpenHandler', "'will-navigate'", 'setPermissionRequestHandler']) assert.ok(main.includes(needed), needed);
  assert.ok(!/allowRunningInsecureContent:\s*true/.test(main));
});

test('the page only runs its own scripts', () => {
  const page = readFileSync(join(root, 'index.html'), 'utf8');
  const policy = /Content-Security-Policy"\s+content="([^"]+)"/.exec(page)?.[1] || '';
  assert.match(policy, /script-src 'self'/);
  assert.doesNotMatch(/script-src[^;]*/.exec(policy)?.[0] || '', /unsafe-inline|unsafe-eval|https:/);
  assert.match(policy, /object-src 'none'/);
});
