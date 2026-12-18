# Home Poker

One private table for **2–10 people including the host**. Friends play in a phone or desktop browser. No accounts, installs for guests, or payments. Supports no-limit Texas Hold’em and four-card Omaha (exactly two hole cards and three community cards, with the same no-limit betting).

## Game night

Use Node.js 18 or newer. Run `npm ci`, then `npm start`. Visit http://localhost:3000/ and choose **Create Game**. Choose blinds, starting chips, chips per dollar and a PIN.

For remote play, run a separate tunnel such as `ngrok http 3000`. Use the public HTTPS address to create the room so the link and QR code work for friends. Share that link and the PIN privately. Keep the laptop awake and the tunnel running. The four-character table label is informational.

Choose **Start** when at least two players have chips. The dealer button rotates, blinds post automatically and the next hand starts after 10 seconds. If the game is waiting for more active players, use Start when ready. Pause stops betting and the next deal. Blind changes apply on the next deal. A returning player posts a big blind instead of a small blind if needed.

## Housekeeping

- A win by folds keeps the winner’s cards private. A contested showdown exposes the remaining hands. An all-in player stays eligible when sitting out or leaving. A player who sits out with a live stack folds immediately.
- A rebuy is credited when the host approves it. Positive chip adjustments count as purchases and negative adjustments count as cash-outs. Removing a player preserves their contribution and final balance.
- Only the most recent contested showdown can be corrected, once. Select winners for each pot. A later fold-only win does not replace it. An unrecoverable amount triggers a warning. Resolve that difference manually.
- Settle between hands using the host ledger. Live bets are outside players’ stacks. Dollar figures are rounded for display. Chip totals are authoritative.

## Recovery

Use the same browser and address for reconnects. A saved game restarts paused. Reconnect the host and players and choose Resume. The game snapshot is authoritative. Ledger, backup, rebuy and correction logs, hand history and final settlement receipts are in the ignored `data/` directory. Keep it private. It contains the PIN, reconnect tokens, deck and local encryption key. Hidden hole cards are encrypted in snapshots by default and omitted from new history entries. Only revealed cards belong in shared hand records. Do not share the data folder.

Set `POKER_DATA_DIR` to isolate test games and `PORT` to change the default port. The server supports one room at a time.

## Development

Run `npm test -- --runInBand` or `npm run test:coverage`. The table integration tests use temporary folders and simulate the socket boundary. The browser pages are static files in `public/`. The HTTP entry point is `server.js`. Socket events and timers live in `lib/table.js`, hand transitions in `lib/hand-machine.js`, betting and side pots in `lib/game-engine.js`, card evaluation in `lib/poker-logic.js`, cash-outs and corrections in `lib/settlement.js`, and disk state in `lib/persistence.js`.
