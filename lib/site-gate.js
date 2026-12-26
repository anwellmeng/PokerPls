'use strict';

// Optional site-wide PIN gate (separate from the per-table Room PIN).
// Protects pages, custom config/assets, and Socket.IO connections when SITE_PIN is set.
const crypto = require('crypto');
const express = require('express');

const COOKIE = 'pokerpls_site';
const LOGIN_PATH = '/site-login';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_FAILURES = 20;
const WINDOW_MS = 60 * 1000;
// Neutral PWA metadata stays accessible so browsers can install to the Home Screen.
const PUBLIC_PATHS = new Set([
  '/manifest.json',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
]);
// A single leading "/", printable ASCII, no backslashes: browsers treat "\" as "/"
// and strip tabs and newlines, either of which could turn a path into another host.
const LOCAL_PATH = /^\/(?!\/)[\x21-\x5b\x5d-\x7e]*$/;

const sha256 = (value) => crypto.createHash('sha256').update(value).digest();
const matches = (a, b) => crypto.timingSafeEqual(sha256(a), sha256(b));
const localPath = (value) => (typeof value === 'string' && LOCAL_PATH.test(value) ? value : '/');
const escapeHtml = (value) => value.replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');

function loginPage(next, error, numeric) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Enter PIN</title>
<style>
body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
  background: #091112; color: #e8efee; font-family: system-ui, sans-serif; }
form { width: 100%; max-width: 20rem; padding: 1.5rem; text-align: center; }
input, button { box-sizing: border-box; width: 100%; margin-top: 0.75rem; padding: 0.75rem;
  font-size: 1.1rem; border-radius: 0.6rem; border: 1px solid #2b4040; }
input { background: #142121; color: #e8efee; text-align: center; }
button { background: #58c49a; color: #0c3026; border: none; font-weight: 650; cursor: pointer; }
p { color: #ff998d; }
</style>
</head>
<body>
<form method="post" action="${LOGIN_PATH}">
<label for="pin">Site PIN</label>
<input id="pin" name="pin" type="password"${numeric ? ' inputmode="numeric"' : ''} autocomplete="current-password" required autofocus>
<input name="next" type="hidden" value="${escapeHtml(next)}">
<button type="submit">Enter</button>
${error ? `<p role="alert">${error}</p>` : ''}
</form>
</body>
</html>
`;
}

function createSiteGate(pin) {
  // Derived from the PIN alone: survives restarts, invalidated by a PIN change.
  const token = crypto.createHmac('sha256', pin).update('pokerpls-site-access').digest('hex');
  const numeric = /^\d+$/.test(pin);
  let failures = [];

  function isAuthorized(req) {
    return String(req.headers.cookie || '').split(';').some((part) => {
      const [name, value] = part.trim().split('=');
      return name === COOKIE && typeof value === 'string' && matches(value, token);
    });
  }

  function deny(res, status, next, error) {
    res.status(status).set('Cache-Control', 'no-store').type('html')
      .send(loginPage(next, error, numeric));
  }

  const parseForm = express.urlencoded({ extended: false, limit: '4kb', parameterLimit: 5 });

  function login(req, res) {
    parseForm(req, res, (err) => {
      if (err) return deny(res, err.status || 400, '/', 'Request rejected.');
      const body = req.body || {};
      const next = localPath(body.next);
      // The limit is global because tunnelled visitors all share one address.
      const now = Date.now();
      failures = failures.filter((time) => now - time < WINDOW_MS);
      if (failures.length >= MAX_FAILURES)
        return deny(res, 429, next, 'Too many attempts. Wait a minute and try again.');
      if (typeof body.pin !== 'string' || !matches(body.pin, pin)) {
        failures.push(now);
        return deny(res, 401, next, 'Wrong PIN.');
      }
      const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
      res.cookie(COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: MAX_AGE_MS,
        secure: req.secure || forwarded === 'https',
      });
      res.redirect(303, next);
    });
  }

  function middleware(req, res, next) {
    if (req.method === 'POST' && req.path === LOGIN_PATH) return login(req, res);
    if ((req.method === 'GET' || req.method === 'HEAD') && PUBLIC_PATHS.has(req.path)) return next();
    if (isAuthorized(req)) return next();
    deny(res, 401, req.path === LOGIN_PATH ? '/' : localPath(req.originalUrl));
  }

  return { middleware, isAuthorized };
}

module.exports = { createSiteGate, PUBLIC_PATHS };
