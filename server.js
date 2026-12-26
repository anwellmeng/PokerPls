'use strict';

const express = require('express');
const QRCode = require('qrcode');
const http = require('http');
const path = require('path');
const readline = require('readline');
const { Server } = require('socket.io');
const { attachTable } = require('./lib/table');
const persistence = require('./lib/persistence');
const { createSiteGate } = require('./lib/site-gate');
const { loadCustomPack } = require('./lib/custom-pack');

const PUBLIC_DIR = path.join(__dirname, 'public');
// Explicit stock resource allowlist so accidental in-repo personal files can never be served.
const STOCK_RESOURCES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/host.html', 'host.html'],
  ['/player.html', 'player.html'],
  ['/style.css', 'style.css'],
  ['/client.js', 'client.js'],
  ['/table-ui.js', 'table-ui.js'],
  ['/chat.js', 'chat.js'],
  ['/hosting.js', 'hosting.js'],
  ['/custom.js', 'custom.js'],
  ['/custom/config.js', 'custom/config.js'],
  ['/manifest.json', 'manifest.json'],
  ['/icon-192.png', 'icon-192.png'],
  ['/icon-512.png', 'icon-512.png'],
  ['/apple-touch-icon.png', 'apple-touch-icon.png'],
]);

function createServer(options = {}) {
  const customPack = options.customPack !== undefined
    ? options.customPack
    : loadCustomPack({ customDir: options.customDir });
  const app = express();
  const gate = options.sitePin ? createSiteGate(options.sitePin) : null;
  if (gate) app.use(gate.middleware);

  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const rel = STOCK_RESOURCES.get(req.path);
    if (!rel) return next();
    res.sendFile(rel, { root: PUBLIC_DIR, dotfiles: 'deny' }, (err) => {
      if (err) next();
    });
  });

  app.get('/invite.svg', async (req, res) => {
    try {
      const url = new URL(req.query.url);
      if (!['https:', 'http:'].includes(url.protocol) || url.href.length > 512)
        return res.sendStatus(400);
      const svg = await QRCode.toString(url.href, { type: 'svg', margin: 2 });
      res.type('image/svg+xml').send(svg);
    } catch {
      res.sendStatus(400);
    }
  });
  const server = http.createServer(app);
  const io = new Server(server, gate
    ? { allowRequest: (req, callback) => callback(null, gate.isAuthorized(req)) }
    : {});
  const table = attachTable(io, persistence, {
    publicUrl: process.env.PUBLIC_URL,
    customPack,
  });
  return { server, io, table, customPack };
}

function attachLocalConsole(table, input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input, output, terminal: false });
  rl.on('line', (line) => {
    const parts = line.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return;
    const cmd = parts[0].toLowerCase();
    if (cmd === 'share-custom') {
      const res = table.enableCustom(parts[1]);
      output.write((res.ok
        ? `Customization sharing ENABLED for room ${res.roomCode}.\n`
        : `Cannot enable sharing: ${res.error}\n`));
    } else if (cmd === 'unshare-custom' || cmd === 'disable-custom') {
      const res = table.disableCustom();
      output.write(res.wasEnabled
        ? 'Customization sharing DISABLED.\n'
        : 'Customization sharing was already off.\n');
    } else if (cmd === 'custom-status') {
      const st = table.customStatus();
      output.write(
        `Pack: ${st.packLoaded ? 'loaded' : 'none'} | Room: ${st.roomCode || 'none'} | Sharing: ${st.sharingEnabled ? 'ON' : 'OFF'}\n`
      );
    }
  });
  return rl;
}

if (require.main === module) {
  const sitePin = process.env.SITE_PIN || undefined;
  const { server, table, customPack } = createServer({ sitePin });
  const consoleUi = attachLocalConsole(table);
  function shutdown() {
    consoleUi.close();
    table.close();
    process.exit(0);
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const port = process.env.PORT || 3000;
  server.listen(port, () => {
    console.log('PokerPls running at http://localhost:' + port);
    if (sitePin) console.log('Site PIN protection enabled (SITE_PIN env var).');
    if (customPack) {
      const s = customPack.summary();
      console.log(
        `Private custom pack loaded (${s.avatars} avatars, ${s.backgrounds} themes, ${s.taunts} reactions, ${s.quickChat} quick lines). ` +
        'Sharing is OFF by default. Type "share-custom ROOMCODE" here after creating your table.'
      );
    }
  });
}

module.exports = { createServer, attachLocalConsole, STOCK_RESOURCES };
