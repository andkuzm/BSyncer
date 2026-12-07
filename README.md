# BSyncer (spike)

Manifest V3 extension that backs up browser data to Google Drive's hidden `appDataFolder`.
This first cut only checks that Google OAuth + Drive work in Brave.

```
extension/          ← load this folder unpacked
  manifest.json
  config.js         ← put your OAuth CLIENT_ID here
  background.js     ← service worker, message handlers
  lib/auth.js       ← launchWebAuthFlow (implicit flow, silent re-auth with prompt=none)
  lib/drive.js      ← list / read / write / delete JSON in appDataFolder
  lib/device.js     ← per-install device id, name, type
  lib/bookmarks.js  ← collect bookmark tree; apply snapshot (merge / import / replace, dry-run preview)
  lib/extensions.js ← installed extensions list; compare and re-apply on/off
  lib/sync.js       ← backup / restore / auto-sync rounds, manifest.json, snapshot retention, safety copies
  lib/autosync.js   ← scheduling: auto-sync listeners and alarms, backups on browser close/start, badge
  lib/settings.js   ← user settings (options page)
  options/          ← settings page (auto-sync delays)
  popup/            ← UI (debug section has auth tests and wipe buttons)
scripts/
  make-icons.ps1    ← regenerates placeholder icons
  pack.ps1          ← builds dist/BSyncer-<version>.zip (strips "key")
```

## Setup

1. **Get a stable extension ID.**
   Upload `dist/BSyncer-0.0.1.zip` as a draft in the
   [Chrome Web Store dashboard](https://chrome.google.com/webstore/devconsole) (don't submit it).
   Copy the **Item ID**. Then open **Package → View public key** and add the key to `extension/manifest.json`:
   ```json
   "key": "MIIBIjANBgkqh..."
   ```
   The key is a public key, so it is safe to commit. With the current key:
   - Extension ID: `ijcggimpmhfgkogghlnfplikcnliaecd`
   - Redirect URI: `https://ijcggimpmhfgkogghlnfplikcnliaecd.chromiumapp.org/`
2. **Load the unpacked extension.** Open `brave://extensions`, turn on Developer mode, click **Load unpacked** and pick `extension/`.
   Check that the ID matches the Item ID.
3. **Create the OAuth client.**
   - In Google Cloud Console, enable the **Google Drive API**.
   - Configure the OAuth consent screen: External, Testing, and add yourself as a test user. Add the scope `.../auth/drive.appdata`.
   - Under **Credentials → Create OAuth client ID**, choose **Web application** (not "Chrome Extension").
   - In **Authorized redirect URIs**, add the redirect URI above (the popup shows it too). It must match exactly, including the trailing slash.
4. Put the client ID in `extension/config.js`, then reload the extension.
5. **Test.** Click the toolbar icon, then **Sign in**, **Write test file**, **Read test file**, **List appData** and **Test silent re-auth**.

## Spike questions to answer
- Does `launchWebAuthFlow` sign-in work in Brave? (If Brave blocks it, check its Google-login setting for extensions.)
- Does **silent re-auth** (`prompt=none`) work after the 1h token expiry? Periodic background sync depends on it.

## Tests
Requires Node.js 22+; no npm packages are installed.
```
npm test
```
- `scripts/check-syntax.mjs` parses every extension script as an ES module.
- `tests/*.test.mjs` run with Node's built-in test runner against in-memory fakes
  (`tests/fakes/`): a Chromium-like bookmark tree with several simulated devices, and a
  Google Drive appDataFolder. Real bookmarks and Drive are never touched.
- Covered: merge / replace / import and their dry-run counts, three-way sync apply,
  auto-sync between two devices (including both upload-race cases), the shrink guard,
  automatic-backup retention, deleting backups, and settings validation.

## Packing
```powershell
powershell -ExecutionPolicy Bypass -File scripts\pack.ps1
```

## License
[Apache License 2.0](LICENSE)
