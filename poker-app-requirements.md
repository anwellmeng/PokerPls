# Poker app — v1 requirements

## Project overview

| | |
|---|---|
| **Deployment** | Locally hosted on your laptop; friends connect via browser over the internet (tunneling handled separately by host, e.g. ngrok) |
| **Platform** | Web app — mobile-first, works in any phone browser. No install required. |
| **Players** | 2–10 players (5–7 typical). One game at a time. |
| **State** | Server state with local game snapshots and in-memory chat |

---

## Game modes

- **v1:** Texas Hold'em (No-Limit)
- **v1:** Omaha
- **Future:** Custom game types with custom rules

---

## Core game engine

- Automated deck shuffling and card dealing to each player
- Community cards dealt in sequence — flop, turn, river
- Pot tracking managed automatically by the app
- Player actions: fold, call, raise (custom amount), check
- App auto-advances through betting rounds when all actions are complete — no host confirmation needed
- Automated hand evaluation; winner announced by the app at showdown
- Side pot support for all-in situations
- Dealer button, small blind, and big blind rotate each hand
- 10-second countdown after a hand ends before the next hand is dealt automatically
- Host sets blinds manually at any time

---

## Decision timing

- The server gives each decision 60 seconds and automatically draws any extra time from the seat’s single 60-second reserve for that game.
- The balance belongs to the player ID. Tabs, reconnects, rebuys, sitting out and changes of host preserve it. A newly admitted seat starts full.
- Only the current host may add 15 seconds or refill to 60 seconds. Grants are capped, announced and logged. Players cannot request time.
- The first deadline wins between decision time including the reserve and the disconnected player’s grace (default 30 seconds). Check when free or fold against a bet. Mark offline players to sit out.
- Freeze regular, reserve and offline time during pauses and graceful shutdown. On crash recovery account for elapsed time through restart, then wait for Resume before enforcing any expiration.
- Show the active player’s timer in both views, the personal balance by the controls, and all balances in the admin panel. Announce bank use and the final 10 seconds. Respect the Sound setting.

## Table chat

- Give all current seats one plain-text conversation, including during pauses and the final hand. Show unread messages, retain drafts on the open page and support replay on reconnect.
- Page through the whole game in batches of 50. Accept up to 500 characters per message and five messages per five seconds per seat. Disable offline sending.
- Derive identity from the authenticated seat. Remove access when a seat leaves. Clear chat on game end or restart. Never include chat in game saves, logs, receipts or browser storage.

---

## Winner overrule system

- Host can overrule the app's winner decision for the most recent completed showdown only
- **One-hand lookback window:** once another hand is played and reaches showdown, the overrule window shifts to that newer hand — the previous result can no longer be corrected
- When an overrule is applied, the host manually selects the correct winner and the pot is redistributed to their stack
- **Edge case — chips already spent:** if the incorrectly awarded chips have partially been bet in the next hand, the correction is applied to stacks as-is (i.e. the correct winner receives whatever remains in the wrong player's stack). A clear on-screen warning is shown to the host indicating the shortfall. The host resolves any remaining discrepancy manually with the players.
- Overrule is accessible via the host admin panel during the 10-second countdown and while the next hand is in progress, up until that hand's showdown

**Example:** Hand 7 ends and the app names the wrong winner. Hand 8 is dealt and played out. The moment Hand 8 reaches showdown, the overrule window for Hand 7 closes permanently. The host can still overrule Hand 8's result until Hand 9 reaches showdown.

---

## Player interface (phone)

- Join via shared link/QR code, or by entering a room code manually
- Enter a display name on join; room is protected by a PIN/password set by the host
- Hole cards hidden by default — visible only to the card owner
- Player can choose to reveal their hole cards to the table after folding
- Action buttons (fold, call, raise, check) shown only on the active player's turn
- Folded players remain at the table — they see all community cards, the pot, and the full action log
- Live chip counts visible for all players at all times
- Running action log — bets, raises, folds, calls visible to everyone
- **Sit out:** player can mark themselves as sitting out and will be skipped in betting rounds until they return
- **Blind on return:** a sitting-out player does not post blinds while absent; they post the big blind when they return to the game, regardless of position
- Player can send a rebuy request to the host via a button on their screen

---

## Host / admin view (laptop)

- Host plays as a regular player with a toggle to switch to the admin panel
- Set and update blind levels at any time
- Approve or reject rebuy/top-up requests from players
- Add chips to any player's stack manually
- Mark any player as sitting out or bring them back in
- Kick or remove a player from the game
- Overrule the winner for the most recent showdown (see overrule system above)
- $ ledger: tracks each player's buy-ins and net chip value for end-of-night cash settlement
- Set chip-to-dollar conversion rate and starting stack size at room creation
- Start, pause, and end game controls

---

## Chips & money

- Chips are the in-game currency; real $ value is tracked separately in the host's ledger
- Host sets the starting stack size and chip-to-$ conversion rate at room creation
- Players send rebuy requests; host approves and chips are added to the player's stack immediately
- End-of-game $ ledger shows each player's total bought-in vs. cashed-out chip value for manual cash settlement

---

## Technical stack

| Layer | Choice | Notes |
|---|---|---|
| Backend | Node.js + Express | Lightweight, runs from terminal on a laptop |
| Real-time | Socket.io | Live game state sync across all connected devices |
| Frontend | Vanilla HTML/CSS/JS | Single page per role (player view, host view). No build step. |
| Persistence | Local files | Save game state and clock durations. Keep chat in memory only. |
| Tunneling | Host-managed | App runs on localhost; host exposes it externally (e.g. ngrok) |

---

## Deferred to future versions

- Multiple simultaneous rooms
- Tournament/blind timer with automatic level progression
- Custom game types / dealer's choice
- Native mobile app (TestFlight, Android)
- Persistent hand history and stats across sessions
- Voice integration
