# AnPoke

One private table for **2–10 people including the host**. Friends play in a phone or desktop browser. No accounts, installs for guests, or payments. Supports no-limit Texas Hold’em and four-card Omaha (exactly two hole cards and three community cards, with the same no-limit betting).

## Game night

Use Node.js 18 or newer. Run `npm ci`, then `npm start`. Visit http://localhost:3000/ and choose **Create Game**. Choose blinds, starting chips, chips per dollar and a PIN.

For remote play, run a separate tunnel such as `ngrok http 3000`. Use the public HTTPS address to create the room so the link and QR code work for friends. Share that link and the PIN privately. Keep the laptop awake and the tunnel running. The four-character table label is informational.

Choose **Start** when at least two players have chips. The dealer button rotates, blinds post automatically and the next hand starts after 10 seconds. If the game is waiting for more active players, use Start when ready. Pause stops betting and the next deal. Blind changes apply on the next deal. A returning player posts a big blind instead of a small blind if needed.

## At the table

Your seat stays at the bottom. The gold outline marks the player to act, and the browser tab tells you when it's your turn. **Sound** plays a preview and turns on a two-note alert. Tap the page after a refresh to let the browser play sounds again. **Action Log** shows recent play.

**Raise** opens the slider and amount field. **Min**, **½ pot**, **Pot** and **All-In** fill in a total for this betting round. For the pot buttons, first include the cost of calling in the pot, then raise by the chosen fraction, rounded to the nearest chip and limited by the minimum raise and your stack. With 5/10 blinds and no other bets, the first player can select **Pot** to raise to 35. Press **Raise to** to submit.

## Turn clock and time bank

Each decision gets **60 seconds**. Each seat also starts with **60 seconds in reserve for the entire game**. If you take 77 seconds on your first decision, you have 43 seconds of reserve left. Unused regular time does not carry over. A new decision always gets its own minute, even when the same player opens the next street.

The strip above the table shows whose turn it is and switches to **Time bank** automatically. The outline follows the active countdown. Your own bank appears beside your cards. With Sound enabled, you hear alerts on your turn, when you start using the bank, and in the last 10 seconds. The server decides the deadline. If time runs out it checks when free and folds against a bet. Connected players stay seated.

Only the current host can grant time. Open **Admin Panel → Players** and select **+15 s** or **Refill to 60 s**. Both cap the bank at 60 seconds and work during a pause. Grants are announced to the table. Rebuys, new hands, sitting out, reconnecting, extra tabs and changing hosts leave the balance intact. Removing and readmitting a player creates a new seat with a new reserve.

## Table chat

Select **Chat** beside **Action Log**. The badge counts unread messages. All seated players can chat during a pause, after folding and while sitting out. New arrivals can read prior messages. The latest 50 load first. Use **Load older messages** for earlier pages.

Messages are plain text, up to 500 characters and five sends per seat in five seconds. A draft stays on the open page during table updates. Offline messages never send automatically. If delivery is uncertain, check chat before resending. Refreshing or reconnecting retrieves messages from the same running server. The conversation lives in memory only and clears at game end or server restart, including when a saved game is recovered.

## Housekeeping

- A win by folds keeps the winner’s cards private. A contested showdown exposes the remaining hands. An all-in player stays eligible when sitting out or leaving. A player who sits out with a live stack folds immediately.
- A rebuy is credited when the host approves it. Positive chip adjustments count as purchases and negative adjustments count as cash-outs. Removing a player preserves their contribution and final balance. At showdown, a removed raiser gets any uncalled excess back. If all contributors to a side pot have folded, matched chips stay with the highest remaining eligible pot.
- Only the most recent contested showdown can be corrected, once. Select winners for each pot. A later fold-only win does not replace it. An unrecoverable amount triggers a warning. Resolve that difference manually.
- Settle between hands using the host ledger. Live bets are outside players’ stacks. Dollar figures are rounded for display. Chip totals are authoritative.

## Recovery

Use the same browser and address for reconnects. A saved game restarts paused. Ctrl+C or SIGTERM saves the remaining times. After a crash, elapsed wall time since the last save counts against the current turn and any running offline grace, up to the first deadline. An expired decision waits for Resume. The host can replenish a depleted bank before resuming. An expired offline grace still triggers the automatic action. Reconnect the host and players and choose Resume. The game snapshot is authoritative. Ledger, backup, rebuy and correction logs, hand history and final settlement receipts are in the ignored `data/` directory. Keep it private. It contains the PIN, reconnect tokens, deck and local encryption key. Hidden hole cards are encrypted in snapshots by default and omitted from new history entries. Only revealed cards belong in shared hand records. Do not share the data folder.

Set `POKER_DATA_DIR` to isolate test games and `PORT` to change the default port. The server supports one room at a time.

## Development

Run `npm test -- --runInBand` or `npm run test:coverage`. For a live timing check, run `ANPOKE_REALTIME=1 npm test -- --runInBand clock-realtime` and keep the computer awake for about five and a half minutes. The default suite uses simulated time for exact boundaries. The table integration tests use temporary folders and simulate the socket boundary. The browser pages are static files in `public/`. The HTTP entry point is `server.js`. Socket events and timers live in `lib/table.js`, hand transitions in `lib/hand-machine.js`, betting and side pots in `lib/game-engine.js`, card evaluation in `lib/poker-logic.js`, cash-outs and corrections in `lib/settlement.js`, and disk state in `lib/persistence.js`.

## Hosting remotely

- Open **Invite friends** to copy an invitation or scan the QR. On localhost, paste the public origin into **Admin Panel → Table settings** or set `PUBLIC_URL` before starting Node. The server generates the QR locally. Invites do not contain the PIN.
- Refresh to reconnect, or select **Rejoin my seat** on the landing page. Keep the same browser profile and address. New seats cannot take an existing name. A disconnected player has 30 seconds on their turn by default (configurable from 5 to 180 seconds). The earlier of the offline grace and the regular plus reserve deadline wins. Offline timeouts check if free or fold to a bet and mark the player to sit out. Reconnecting in time cancels only the offline deadline. Pause freezes all three clocks. Resume continues from the remaining times. Grace changes apply to the next disconnect or offline turn.
- **Make host** transfers controls to another connected player. Both screens switch automatically. Hosting still depends on the original laptop and tunnel.
- Choose **End after this hand** to close after the pot is awarded. You can cancel while the hand is live. **Copy settlement** includes chips bought, cash-outs, remaining stacks and net results. The host can return to the lobby after copying. Receipts remain in the data folder.
