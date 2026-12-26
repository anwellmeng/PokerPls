# Optional private customization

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

Copy [custom.example.json](../custom.example.json) to `~/.pokerpls/custom/custom.local.json` and edit it. Restart the server after editing `custom.local.json`, then reload browser tabs. If `custom.local.json` is invalid, the server stops with a message explaining what to fix (or remove the file to return to stock mode). Missing media files log a local warning and fall back cleanly to initials or text.

## Local approval and privacy boundary

- Every new table starts with customization **OFF**, even when a private pack is loaded. A visitor creating a table cannot unlock your pack.
- After creating your table and confirming its room code, type `share-custom ROOMCODE` in the **server terminal** to enable sharing for that active game only. Type `unshare-custom` (or `disable-custom`) to revoke it, or `custom-status` to check status.
- Sharing is automatically revoked on disable, kick, game end, table replacement, and server restart (re-run `share-custom ROOMCODE` after a restart; saved theme and avatar choices restore for the same game).
- Only seated participants in the approved game receive custom content over Socket.IO. Files in the private directory are never served over HTTP, never written into `gamestate.json`, and never stored in browser `localStorage`.
- **Avatar choice:** after seating, open **⋯ → Profile picture** to choose, change, or clear your seat picture. No picker appears on the Join or Create pages.
- **Reactions:** when configured, each player can mute reaction sounds or hide reaction bubbles inside the floating reactions panel independently of turn alerts.
- **Quick chat** uses ordinary room chat. Any line sent into chat is visible to all seated participants and stays in chat history for the current session.
- **Trust limit:** seated friends can save anything they receive, and an HTTPS tunnel that terminates TLS can see traffic passing through it. Use a fresh hard-to-guess Room PIN, leave **Include PIN in invite link** unchecked by default, and send the PIN separately.
- A valid whole-site `SITE_PIN` (see **Configuration and development** in [README.md](../README.md)) never unlocks personal customization — a seat in a locally approved game is still required.

## Updating PokerPls

Because personal files live outside the repository (and `public/` only serves an explicit list of stock files), you can pull updates or replace this folder without mixing personal content into Git.
