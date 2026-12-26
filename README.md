# PokerPls

**A free, self-hosted poker table for 2–10 friends.** One person runs the game on a computer and plays along. Everyone else joins from a phone, tablet, or laptop with a link and a room PIN. Guests need no account or app download.

Play **no-limit Texas Hold’em** or **four-card no-limit Omaha**. PokerPls deals the cards, rotates the button, posts blinds, handles side pots, and awards each hand. The table includes chat, turn timers, and a chip ledger. PokerPls never collects or transfers money.

[Join a game](#join-a-game) · [Host a game](#host-a-game) · [Invite friends](#invite-friends) · [Troubleshooting](#troubleshooting)

## Join a game

1. Open the link your friend sent or scan their QR code.
2. Choose **Join Game**, enter a display name and the **Room PIN**, then select **Join Table**.
3. Look for your seat at the bottom of the table. If a hand is underway, you’ll play on the next deal.

Keep the link handy. If you lose your connection, reopen it in the same browser on the same device and choose **Rejoin my seat**. The four-character room label helps identify the table. You still need the host’s link to reach it.

## Host a game

Only the host needs to do the setup. Each running server handles one table, including the host’s seat.

### 1. Get PokerPls

Install the [LTS version of Node.js](https://nodejs.org/en/download/), which includes npm. [Download the ZIP](https://github.com/anwellmeng/PokerPls/archive/refs/heads/main.zip), extract it, and open Terminal or PowerShell in the folder containing `package.json`.

<details>
<summary>Prefer Git?</summary>

```sh
git clone https://github.com/anwellmeng/PokerPls.git
cd PokerPls
```

</details>

### 2. Start the table

```sh
npm ci
npm start
```

The first command installs dependencies. The second starts the server. Leave that terminal open. Visit [localhost:3000](http://localhost:3000/) on the host computer and select **Create Game**. Enter your name, pick a game, set a fresh PIN, and select **Create Table**. The defaults give everyone 1,000 chips with 5/10 blinds. For a chips-only game, you can ignore the dollar amounts in the ledger.

**Try it yourself first.** Open the same address in a second browser or a private window. Join with a different name and your PIN. Once both seats are connected, select **Start** in the host window. To finish the test, choose **End after this hand** and fold from the active seat.

Next time, run `npm start` from the same folder. Run `npm ci` again after updating the dependencies.

## Invite friends

**Playing from different homes?** A tunnel gives your friends an HTTPS link that forwards their browsers to the game running on your computer. The address `localhost` only works on your own device.

1. Create your table locally first. Then follow the [ngrok setup guide](https://ngrok.com/docs/start) to install ngrok and connect the host’s account. Its [free plan has usage limits](https://ngrok.com/docs/pricing-limits/free-plan-limits). You can also use another HTTPS tunnel that supports WebSockets.
2. Leave PokerPls running. Open a **second terminal** and run `ngrok http 3000`.
3. Copy the HTTPS forwarding address. In **Admin Panel → Table settings**, paste it into **Public invite address** and choose **Save settings**. Use just the address, without a path or query string.
4. Choose **Back to Game → Invite friends**. Use **Copy invite** or share the QR code with your group. Send the PIN separately.
5. Select **Start** when everyone is ready. Keep the host computer awake and both terminals open throughout the game.

**On the same Wi-Fi?** If your network allows devices to reach each other, skip the tunnel. Use the host computer’s local network address with port 3000, for example `http://192.168.1.25:3000`. Replace the example IP with your own and enter this address in **Table settings**.

> A GitHub Pages site can share these instructions and the download link. Every group still runs its own Node.js server for live play. Share the table’s invite link with players.

## Optional private customization

Out of the box, PokerPls runs completely stock — no extra controls, pickers, themes, or setup steps appear.

To share custom wording, seat pictures, table backgrounds, quick chat lines, reactions, and sounds with friends seated at a specific game, keep your files in a **private directory outside this repository** (default: `~/.pokerpls/custom/`, or override with `POKERPLS_CUSTOM_DIR`):

```text
~/.pokerpls/custom/
  custom.local.json
  avatars/        (.png, .jpg, .jpeg, .webp, .gif — max 2 MB each)
  backgrounds/    (.png, .jpg, .jpeg, .webp, .gif — max 2 MB each)
  taunts/         (.png, .jpg, .jpeg, .webp, .gif — max 2 MB each)
  sounds/         (.mp3, .wav, .ogg, .m4a — max 3 MB each)
```

Copy [custom.example.json](custom.example.json) to `~/.pokerpls/custom/custom.local.json` and edit it. Restart the server after editing `custom.local.json`, then reload browser tabs. If `custom.local.json` is invalid, the server stops with a message explaining what to fix (or remove the file to return to stock mode). Missing media files log a local warning and fall back cleanly to initials or text.

### Local approval and privacy boundary

- Every new table starts with customization **OFF**, even when a private pack is loaded. A visitor creating a table cannot unlock your pack.
- After creating your table and confirming its room code, type `share-custom ROOMCODE` in the **server terminal** to enable sharing for that active game only. Type `unshare-custom` (or `disable-custom`) to revoke it, or `custom-status` to check status.
- Sharing is automatically revoked on disable, kick, game end, table replacement, and server restart (re-run `share-custom ROOMCODE` after a restart; saved theme and avatar choices restore for the same game).
- Only seated participants in the approved game receive custom content over Socket.IO. Files in the private directory are never served over HTTP, never written into `gamestate.json`, and never stored in browser `localStorage`.
- **Avatar choice:** after seating, open **⋯ → Profile picture** to choose, change, or clear your seat picture. No picker appears on the Join or Create pages.
- **Reactions:** when configured, each player can mute reaction sounds or hide reaction bubbles inside the floating reactions panel independently of turn alerts.
- **Quick chat** uses ordinary room chat. Any line sent into chat is visible to all seated participants and stays in chat history for the current session.
- **Trust limit:** seated friends can save anything they receive, and an HTTPS tunnel that terminates TLS can see traffic passing through it. Use a fresh hard-to-guess Room PIN, leave **Include PIN in invite link** unchecked by default, and send the PIN separately.

### Updating PokerPls

Because personal files live outside the repository (and `public/` only serves an explicit list of stock files), you can pull updates or replace this folder without mixing personal content into Git.

### Optional site PIN

By default, `npm start` uses only the per-table **Room PIN**. If you also want a separate whole-site login wall in front of the server, set `SITE_PIN`:

```sh
SITE_PIN=your-secret-pin npm start
```

Guests enter the site PIN once per browser (stored for 30 days, or until `SITE_PIN` changes) and are redirected back to the invite URL (preserving `?pin=...` if present). A valid site PIN alone never unlocks personal customization — a seat in a locally approved game is still required. Tell guests both prompts will appear if both PINs are enabled, and never include the site PIN in the invite link. Neutral PWA metadata (`/manifest.json` and app icons) stays accessible so “Add to Home Screen” continues to work. After 20 wrong attempts in a minute, new logins pause for up to a minute.

## At the table

- **Cards.** In Hold’em, make the best five-card hand from your two cards and the board. In Omaha, use exactly two of your four cards and three from the board. A contested showdown reveals the remaining hands. Winning by folds keeps your cards private.
- **Betting.** Choose **Raise** to set the total for this betting round. **Min**, **½ pot**, **Pot**, and **All-In** fill in the amount. Confirm with **Raise to**. Pot sizing includes the cost of calling first. At a three-player table with 5/10 blinds, the first player’s pot-sized raise is to 35.
- **Time.** Each decision gets 30 seconds. Each seat also has a single 60-second bank for the game. Take 47 seconds on your first decision and you have 43 seconds in reserve. If time runs out, the server checks when possible and otherwise folds. Turn on **Sound** for alerts.
- **Breaks.** **Sit Out** folds a live hand unless you’re already all-in. Choose **Return** to play again and post a big blind on your next deal. Rebuys, breaks, and reconnects preserve your time bank.
- **Chat.** Everyone seated can read the conversation, including late arrivals. The latest 50 messages load first. Choose **Load older messages** to read earlier ones. Messages are limited to 500 characters and five sends per seat every five seconds. Chat clears when the game ends or the server restarts.

## Running game night

Hands normally start 10 seconds after payout. **Pause** stops betting, freezes the clocks, and holds the next deal. Chat stays open.

| To do this | Host controls |
| --- | --- |
| Change the stakes | Set blinds in **Admin Panel**. Changes during a hand apply on the next deal. |
| Give someone more time | Under **Players**, choose **+15 s** or **Refill to 60 s**. Only the host can grant time, up to 60 seconds. |
| Add or remove chips | Approve requests under **Pending Rebuys** or adjust a stack. The ledger records additions as buy-ins and deductions as cash-outs. |
| Correct a showdown | Choose winners for each pot under **Overrule Last Showdown**. Only the latest contested showdown can be corrected, once. A later win by folds leaves that option available. Check any shortfall warning. |
| Hand over the controls | Select **Make host** for a connected player. The original computer still runs the server and tunnel. |

To finish, choose **End after this hand** or **End Game** between hands. Use **Copy settlement** before leaving. Chip totals are authoritative and dollar amounts are rounded. Stop the tunnel and server with **Ctrl+C** in their respective terminals.

## Troubleshooting

| Problem | What to try |
| --- | --- |
| Friends can’t open the link | Check that the host computer is awake, both terminals are running, and the invite uses the current tunnel address. Test it on a phone with Wi-Fi turned off. |
| **Copy invite** is disabled | Replace `localhost` in **Public invite address** with the tunnel or local network address and save. |
| A player disconnected | Reopen the original link in the same browser profile. The default offline grace is 30 seconds on their turn, adjustable from 5 to 180 seconds. The earlier of that deadline and the turn plus bank deadline wins. An offline timeout also sits the player out. |
| The game stopped dealing | Check for a pause and at least two connected players with chips who are sitting in. Choose **Start** if the table is waiting. |
| The server restarted | Run `npm start` from the same folder, restore the original invite address if possible, and let players reconnect. Saved games reopen paused. Check the clocks before selecting **Resume**. |

## Privacy and recovery

Host games with people you trust. Anyone who can reach the server can open the landing page. The PIN controls joining an existing room. Keep invitations within the group and close the tunnel when you finish.

**Keep `data/` private.** This folder can contain the room PIN, reconnect tokens, deck, encryption key, game snapshot, hand history, and settlement records. Git ignores it by default. Never include it in a public download or bug report. Hidden hole cards are encrypted in snapshots by default, and hand history includes only revealed cards. The host controls the computer that holds the key.

A normal shutdown saves the remaining turn time. After a crash, elapsed time counts against the active clocks until the first deadline. An expired turn waits for **Resume**. The host can restore depleted bank time before resuming.

<details>
<summary><strong>Configuration and development</strong></summary>

Set environment variables before starting the server.

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port, default `3000`. Match this in your tunnel command. |
| `PUBLIC_URL` | Default invite address, such as the HTTPS origin supplied by your tunnel. |
| `POKER_DATA_DIR` | Alternative location for game files. Use a separate directory for test games. |

Run the standard tests or generate a coverage report.

```sh
npm test -- --runInBand
npm run test:coverage
```

For the optional real-time clock test, keep your computer awake for about five and a half minutes. On macOS or Linux, run `POKERPLS_REALTIME=1 npm test -- --runInBand clock-realtime`. In PowerShell, set `$env:POKERPLS_REALTIME = "1"` before running `npm test -- --runInBand clock-realtime`.

See the [game requirements](REQUIREMENTS.md) for the rules and planned features. The browser files live in `public/`. The server starts in `server.js`. In `lib/`, see `table.js` for Socket.IO events, `hand-machine.js` for hand flow, `game-engine.js` for betting and side pots, and `poker-logic.js` for hand evaluation. The clock, chat, ledger, and disk storage live in `turn-clock.js`, `table-chat.js`, `settlement.js`, and `persistence.js`.

</details>
