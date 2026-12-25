# Handoff: Mobile UX & Playability — Tiers 2 and 3

Written 2026-12-25 following an iPhone mobile inspection (390×844 and 375×667) of PokerPls.

> **Status:** Tier 1 (single-screen `100dvh` layout, fixed bottom thumb-zone dock, upgraded betting controls & pre-actions, larger hole cards, wider board center, inward bet pills, compact stacks) is implemented separately on branch `feat/mobile-tier-1-ux`. This document captures **Tier 2** and **Tier 3** so they can be planned and built next without conflicting with or re-auditing Tier 1.

---

## Tier 2 — Navigation, Layout Stability & Touch Targets

### 1. Clean up the Host top bar & raise tap targets to ≥ 44px

**Current issues:**
- On mobile (`<= 660px`), the Host top bar displays `[Sound off] [Pause] [End Game] [Admin Panel]` across the full width, putting the destructive **End Game** button directly between the two most frequently tapped controls (**Pause** and **Admin Panel**).
- `#startBtn` disappears when disabled via `#startBtn:disabled:has(+ #pauseBtn:not(:disabled)) { display: none; }` (`public/style.css`), causing the entire top bar to shift horizontally the moment a second player joins.
- All buttons in `.host-topbar`, `.table-tools`, and `.admin-section` are `35px` tall (`min-height: 35px` at `<= 780px` in `public/style.css`), below the 44×44pt Apple HIG touch-target guideline.
- `.table-tools` uses `gap: 3px` (`public/style.css`), so focus rings and hit areas on `Action Log`, `Chat`, and `Sit Out` nearly touch.
- `Sound off` and `Sit Out` sit in different places on Host vs Player (`Sit Out` is top-right on `player.html`, bottom bar on `host.html`).

**Proposed changes:**
- Consolidate the top bar to **one single crisp row** on mobile: `♠ Room XXXX` · `Share/Invite` · `Admin` (host only) · `⋯ Menu` (contains `Pause`/`Resume`, `Sound on/off`, `Sit Out`/`Return`, `End Game` separated visually as destructive).
- Move the host **Start** action into the waiting-table state (inside the board center or dock while `!s.inHand && s.canStart`) so the header never shifts width when player #2 joins.
- Raise interactive mobile button targets to `min-height: 44px` and `.table-tools` gap to at least `8px`.
- Keep `Sound` and `Sit Out` placement consistent between `player.html` and `host.html`.

**Files:** `public/host.html`, `public/player.html`, `public/style.css`, `public/hosting.js`, `public/client.js`.

---

### 2. Replace stacked Chat / Action Log with a slide-up bottom sheet

**Current issues:**
- Toggling both **Chat** and **Action Log** stacks both panels vertically below `.table-tools`, with **Chat inserting above Action Log**, bloating page height past `1035px` on 390×844 and scrolling the header/top seats offscreen.
- `public/style.css` includes `main:has(#chatInput:focus) .action-dock:has(.actions:not(.hidden)) .your-hand { display: none; }`, which **hides your own hole cards** when you tap the chat input during your turn.

**Proposed changes:**
- Render Chat and Action Log as **mutually exclusive tabs** inside a compact slide-up drawer/bottom sheet (`Chat` | `Log`) positioned over the lower half of the screen (with a drag/close handle, tap-outside backdrop, and live unread badge on the trigger button).
- Preserve all existing contracts tested in `__tests__/unit/chat-ui.test.js` (draft preservation on disconnect, pagination via `chatOlder`, unread badge reset at scroll bottom, no automatic send replay, immediate revocation on leave/end).
- Ensure focusing `#chatInput` keeps the table/cards readable or surfaces a compact `"Your turn"` indicator pill with hole cards above the keyboard rather than silently hiding `.your-hand`.

**Files:** `public/player.html`, `public/host.html`, `public/chat.js`, `public/table-ui.js`, `public/style.css`, `__tests__/unit/chat-ui.test.js`.

---

### 3. Eliminate `#clockStrip` layout jump

**Current issues:**
- `#clockStrip` (`position: sticky; top: 0` in `public/style.css`) sits between `.topbar` and `<main>` and toggles `hidden` between hands, shifting the entire felt down ~32px whenever a turn starts and disappearing awkwardly on scroll.

**Proposed changes:**
- Integrate the compact timer indicator directly into the fixed dock header (or reserve fixed space inside the top bar / dock status row) alongside the existing conic progress ring around the active seat (`--progress` on `.seat.active .seat-label::after`), so the felt never shifts vertically when turns start or end.
- Keep `role="timer"`, `#clockActor`, `#turnClock`, `#clockNote`, `#clockAlert` (`aria-live`/screen-reader alerts), and `renderClock()` unit-test contracts from `__tests__/unit/table-ui.test.js`.

**Files:** `public/player.html`, `public/host.html`, `public/table-ui.js`, `public/style.css`, `__tests__/unit/table-ui.test.js`.

---

## Tier 3 — Onboarding, Admin & Quick Polish Fixes

### 4. Fit Create Game form above the fold on 390×844
- **Observed:** On 390×844, the Create Game tab expands to ~970px tall — `Room PIN` sits on the bottom fold edge and `Create Table` is completely offscreen (`y ≈ 910`).
- **Change:** Group `Chips per $1` and `Reconnect grace (seconds)` inside a collapsed `<details>` `"Advanced settings"` section so the entire primary Create flow (`Your Name`, `Game Type`, `Small/Big Blind`, `Starting Stack`, `Room PIN`, `Create Table`) fits above the fold without scrolling.
- **Also:** Add `placeholder="Your table name"` to `#cName` in `public/index.html` to match `#joinName`, and raise `.tab` height from `40px` to `44px`.

### 5. Fix `Game Type` `<select>` caret wrapping on 390px
- **Observed:** On 390×844 mobile viewport, the dropdown caret (`▼`) on `#cType` wrapped onto a second line on the left beneath `"Texas Hold'em (No-Limit)"` (`46.8px` tall).
- **Change:** Use `appearance: none` with a clean right-aligned SVG chevron background (`padding-right: 36px; white-space: nowrap;`) and/or shorten the option label to `"Texas Hold'em"` (or `"Hold'em (No-Limit)"`). Verify rendered output on iOS Safari / 390px Chromium.

### 6. Collapse `Invite friends` by default + native Share & Room Code copy
- **Observed:** `public/host.html` sets `<details id="shareBox" open>`, pushing initial host page height to ~862px on 390×844 and clipping the bottom utility bar on load. When hosting on `localhost`, `Copy invite` is disabled in `public/hosting.js` with low-contrast muted text on a dark green fill.
- **Change:** Collapse `#shareBox` by default (or surface an `"Invite"` pill/drawer trigger in the header), use `navigator.share({ title, text, url })` when supported on iOS/mobile, improve disabled button contrast, and allow copying the **Room Code** even on localhost.

### 7. Center hero meta text alignment when no cards are dealt
- **Observed:** In the waiting state, `Your stack: 1000`, `Bank 60s`, and `Waiting to start` were left-aligned inside a horizontally centered container, looking visually off-balance. *(Note: partially addressed if Tier 1 redesigns the hero dock row; double-check waiting/folded/between-hands states after Tier 1 lands.)*

### 8. Admin Panel sticky/bottom return navigation & row layout
- **Observed:** The Admin Panel (`~1140px` tall on 390×844) hides the table view and has no sticky header or bottom `Back to Game` button when scrolled down to `Players` or `Ledger`. In `Players`, `Alex (you/host) — 1000 chips` wraps awkwardly alongside `±chips` + `Adjust`, and `Sit Out` wraps onto its own row above `Bank 60s` + `+15 s` + `Refill to 60 s`.
- **Change:** Make the Admin Panel header sticky (or add a bottom `Back to Game` button), give each player card a crisp two-row layout (name + stack header, then compact controls grid), and raise button heights to `44px`.

### 9. Casual-player playability polish
- **Live made-hand label:** Compute and show the player's current best hand next to their hole cards (e.g., `"Pair of Kings"`, `"Two Pair, A & K"`, `"Flush draw"` if helpful) — especially valuable in **Omaha**. Reuse `lib/poker-logic.js` / `eval5` logic safely (consider exposing a tiny shared/browser-safe evaluator or returning `myHandName` in `buildState` from the server so client logic doesn't duplicate hand rules).
- **Highlight winning 5 cards at showdown:** Visually highlight/dim non-used cards on the community board and revealed hands during `showdownResult` (requires server to include winning card list or indices in `showdownResult`).
- **Subtle haptics:** Call `navigator.vibrate?.(40)` (guarded cleanly for browsers that don't support it) alongside the optional turn chime when it becomes the player's turn.
- **PWA polish (optional):** Add a lightweight `manifest.json` + `apple-mobile-web-app-capable` meta tag + icon so friends can "Add to Home Screen" on iPhone for true full-screen play.

---

## Open Decisions to Confirm Before Implementing Tiers 2 & 3

1. **Menu grouping for Host:** Should `Pause` stay visible on the main screen (e.g., as an icon) or move inside the `⋯ Menu` alongside `End Game`?
2. **Made-hand helper & winning 5 cards:** Compute `myHandName` and `winningCards` on the server (`lib/table.js`) so the rules have a single source of truth, or keep it strictly client-side?
3. **Chat drawer behavior when it's your turn:** Overlay the lower dock (dismissible with one tap) or split-screen below compact cards so hole cards remain visible while typing?
4. **Native Share / Room Code:** Should the invite link ever include the PIN as a query param (convenient), or stay strictly separate (current privacy posture in `hosting.js`: *"Share the PIN separately"*)?

## Verification Checklist

- Keep all Jest unit and integration suites passing (`npm test`).
- Verify updated UI scripts with unit tests (`__tests__/unit/table-ui.test.js`, `__tests__/unit/chat-ui.test.js`).
- Test live in mobile dimensions: **390×844** (iPhone 14/15/16) and **375×667** (iPhone SE), covering Landing (Join/Create), Host waiting + active hand, Player active hand (Hold'em + Omaha), Chat + Log open with input focused, and Admin Panel scrolled to Ledger.
- Check touch target heights (`>= 44px`), zero horizontal overflow, zero layout shift on turn transitions, and contrast on disabled states.
