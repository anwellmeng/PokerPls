'use strict';

const express = require('express');
const QRCode = require('qrcode');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');
const { attachTable } = require('./lib/table');
const persistence = require('./lib/persistence');

function createServer() {
  const app = express();
  app.use(express.static(path.join(__dirname, 'public')));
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
  const io = new Server(server);
  const table = attachTable(io, persistence, { publicUrl: process.env.PUBLIC_URL });
  return { server, io, table };
}

if (require.main === module) {
  const { server } = createServer();
  const port = process.env.PORT || 3000;
  server.listen(port, () => console.log('Home Poker running at http://localhost:' + port));
}

module.exports = { createServer };
