# ♠ Home Poker — v1

A locally-hosted multiplayer poker web app for private home games. The host runs
a Node.js server on their laptop; friends join from any phone browser — no install
required. Supports **Texas Hold'em (No-Limit)** and **Omaha**.
The idea for this app was so that I can play virtually with friends when nobody can host at their house!

## Prerequisites

- **Node.js 18+** (uses `crypto.randomUUID` and `crypto.randomInt`).
- A way to expose your laptop to the internet for remote friends (e.g. [ngrok](https://ngrok.com)).

## Install

```bash
npm install
```

## Start

```bash
node server.js
```

The server starts on `http://localhost:3000`.

- **Host view:** `http://localhost:3000/host.html`
- **Player landing:** `http://localhost:3000/index.html`

## Expose to friends over the internet (ngrok)

1. Install ngrok and authenticate (`ngrok config add-authtoken <token>`).
2. In a second terminal, run:

   ```bash
   ngrok http 3000
   ```

3. ngrok prints a public URL like `https://abcd-1234.ngrok-free.app`.
4. Share that URL + the room PIN with your friends. They open it on their phones,
   enter their name and the PIN, and join.

> The QR code shown on the host screen encodes the **local** origin. When using a
> tunnel, share the **ngrok URL** directly (or open the host page through the
> ngrok URL so the generated QR code points to it).

## Create a room and share

1. Open the host view and choose **Create Game**.
2. Set game type, small/big blind, starting stack, **chips-per-$1** rate, and a **PIN**.
3. Click **Create Table** — you become the host and a regular player.
4. Share the link/PIN (or QR). Friends pick **Join Game**, enter name + PIN.
5. Click **Start** when everyone has joined. Hands deal automatically.
6. Use **Admin Panel** at any time to manage blinds, rebuys, chips, sit-outs,
   kicks, overrules, and to view the live $ ledger.

## How to play / key behaviours

- **Automatic flow:** Blinds post, hole cards deal, and the app advances through
  pre-flop → flop → turn → river → showdown with no host confirmation. After a
  hand ends there is a **10-second countdown**, then the next hand deals.
- **Hand evaluation:** Fully automated for both variants. Omaha enforces the
  "exactly 2 hole + exactly 3 community" rule.
- **Side pots:** Computed automatically for all-in situations; each pot tracks
  its eligible players.
- **Hole-card privacy:** The server only ever sends a player their own cards.
  At showdown, contenders' cards are revealed to the table. A folded player may
  tap **Reveal Cards** to show theirs voluntarily.
- **Sit out / return:** Sitting-out players are skipped. On return they post the
  big blind regardless of seat position.
- **Rebuys:** Players tap **Request Rebuy**; the host approves/rejects in the
  admin panel. Approved chips are added immediately and recorded in the ledger.

## Winner overrule (one-hand lookback)

- The host can overrule the **most recent completed showdown only**.
- The window opens when a showdown completes and **closes the moment the next
  hand reaches showdown** — at which point only the newer hand can be corrected.
- To overrule: open the admin panel, find **Overrule Last Showdown**, select the
  correct winner(s), and **Apply Overrule**. The original (wrong) award is
  reversed and the pot is redistributed to the correct winner(s).
- **Partially-spent chips edge case:** If the incorrectly-awarded player has
  already bet some of those chips in the next hand, a player is never pushed
  below 0. The correct winner receives whatever remains, and the host sees an
  on-screen **shortfall warning** to settle the difference manually with players.
- A hand can only be overruled once; the snapshot is cleared after applying.

## Known limitations of v1

- **One game at a time.** A new game can only be created after the current one ends.
- **In-memory only.** All state lives in the server process — restarting
  `server.js` loses the current game. No persistent hand history or stats.
- **No tunneling built in.** Use ngrok or similar; this is host-managed.
- **No automatic blind timer / tournament levels.** Host sets blinds manually.
- **No custom game types / dealer's choice**, chat, or voice — deferred to future.
- **No native app.** Browser only.
- **Reconnect is best-effort.** A player who closes their browser keeps their
  seat (via a token in localStorage) and can rejoin; the host is not auto-folded
  on disconnect, so the host should manage stalled players via the admin panel
  (sit out / kick) if someone leaves mid-hand.
- **Manual cash settlement.** The ledger reports buy-ins vs. current chip value
  for end-of-night settlement; the app does not move real money.