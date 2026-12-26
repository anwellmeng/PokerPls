// Stock defaults for PokerPls. Keep this file clean and safe to publish.
// Personal overrides live outside the repository in ~/.pokerpls/custom/custom.local.json
// (or POKERPLS_CUSTOM_DIR) and are shared only with seated players after the server
// operator explicitly runs `share-custom <ROOMCODE>` in the server terminal.
// See custom.example.json and README.md for the supported schema.
const POKERPLS_CUSTOM = {
  branding: {},
  labels: {},
  handNames: {},
  tauntCooldownMs: 3000,
  taunts: [],
  quickChat: [],
  avatars: [],
  backgrounds: [
    { id: 'classic', label: 'Classic', page: '', felt: '' },
  ],
};

if (typeof module !== 'undefined') module.exports = POKERPLS_CUSTOM;
