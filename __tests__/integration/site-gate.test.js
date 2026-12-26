'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');

const PIN = '739214';
let folder, before, app, base, openApp, openBase, openFolder, customDir;

beforeAll(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'home-poker-gate-'));
  openFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'home-poker-open-'));
  customDir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-poker-custom-'));
  before = process.env.POKER_DATA_DIR;
  process.env.POKER_DATA_DIR = folder;
  const { createServer } = require('../../server');
  app = createServer({ sitePin: PIN, customDir });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  base = 'http://127.0.0.1:' + app.server.address().port;

  process.env.POKER_DATA_DIR = openFolder;
  openApp = createServer({ customDir });
  await new Promise(resolve => openApp.server.listen(0, '127.0.0.1', resolve));
  openBase = 'http://127.0.0.1:' + openApp.server.address().port;
});

afterAll(async () => {
  app.table.close();
  openApp.table.close();
  await new Promise(resolve => app.server.close(resolve));
  await new Promise(resolve => openApp.server.close(resolve));
  if (before === undefined) delete process.env.POKER_DATA_DIR;
  else process.env.POKER_DATA_DIR = before;
  fs.rmSync(folder, { recursive: true, force: true });
  fs.rmSync(openFolder, { recursive: true, force: true });
  fs.rmSync(customDir, { recursive: true, force: true });
});

const handshake = '/socket.io/?EIO=4&transport=polling';
const get = (url, cookie, root = base) => fetch(root + url, { headers: cookie ? { cookie } : {} });
const login = (pin, next = '/', extra = {}) => fetch(base + '/site-login', {
  method: 'POST',
  redirect: 'manual',
  headers: { 'content-type': 'application/x-www-form-urlencoded', ...extra },
  body: new URLSearchParams({ pin, next }),
});

test('site gate is off by default and static allowlist blocks unapproved paths', async () => {
  for (const url of ['/index.html', '/player.html', '/style.css', '/custom/config.js', '/manifest.json'])
    expect([url, (await get(url, undefined, openBase)).status]).toEqual([url, 200]);

  for (const blocked of ['/custom.local.json', '/custom/config.local.js', '/custom/avatars/secret.png', '/data/gamestate.json'])
    expect([blocked, (await get(blocked, undefined, openBase)).status]).toEqual([blocked, 404]);
});

test('blocks pages, config and sockets without the PIN, while allowing PWA metadata', async () => {
  for (const url of ['/', '/index.html', '/player.html', '/custom/config.js', handshake]) {
    const res = await get(url);
    expect([url, res.status]).toEqual([url, url === handshake ? 403 : 401]);
  }
  for (const url of ['/manifest.json', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png']) {
    expect([url, (await get(url)).status]).toEqual([url, 200]);
  }
});

test('correct PIN grants access, preserves invite query params, and rejects open redirects', async () => {
  const res = await login(PIN, '/index.html?pin=4321');
  expect([res.status, res.headers.get('location')]).toEqual([303, '/index.html?pin=4321']);
  const header = res.headers.get('set-cookie');
  expect(header).toMatch(/pokerpls_site=/);
  expect(header).toMatch(/HttpOnly/);
  expect(header).toMatch(/SameSite=Lax/);
  expect(header).not.toMatch(/Secure/);
  const cookie = header.split(';')[0];
  for (const url of ['/index.html', '/custom/config.js', handshake])
    expect([url, (await get(url, cookie)).status]).toEqual([url, 200]);

  // Even behind a valid site PIN, unapproved paths remain 404.
  expect((await get('/custom.local.json', cookie)).status).toBe(404);
  expect((await get('/custom/avatars/secret.png', cookie)).status).toBe(404);

  for (const next of ['//evil.test', 'https://evil.test', '/\\evil.test', '/\t/evil.test'])
    expect((await login(PIN, next)).headers.get('location')).toBe('/');
  const secure = await login(PIN, '/', { 'x-forwarded-proto': 'https' });
  expect(secure.headers.get('set-cookie')).toMatch(/Secure/);
});

test('wrong guesses are rejected and then rate limited', async () => {
  const wrong = await login('000000');
  expect(wrong.status).toBe(401);
  expect(wrong.headers.get('set-cookie')).toBeNull();
  for (let i = 1; i < 20; i++) await login('000000');
  expect((await login(PIN)).status).toBe(429);
});

test('local terminal console handles share-custom, custom-status, and disable-custom', () => {
  const { attachLocalConsole } = require('../../server');
  const input = new PassThrough();
  const output = new PassThrough();
  let text = '';
  output.on('data', chunk => { text += chunk.toString(); });
  const mockTable = {
    enableCustom: jest.fn(code => code === 'ABCD' ? { ok: true, roomCode: 'ABCD' } : { ok: false, error: 'Mismatch.' }),
    disableCustom: jest.fn(() => ({ ok: true, wasEnabled: true })),
    customStatus: jest.fn(() => ({ packLoaded: true, roomCode: 'ABCD', sharingEnabled: false })),
  };
  const rl = attachLocalConsole(mockTable, input, output);
  input.write('custom-status\nshare-custom ABCD\ndisable-custom\n');
  rl.close();
  expect(text).toContain('Sharing: OFF');
  expect(text).toContain('ENABLED for room ABCD');
  expect(text).toContain('DISABLED');
});
