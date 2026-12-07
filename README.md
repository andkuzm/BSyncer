<p align="center"><img src="extension/icons/icon128.png" width="96" alt=""></p>

# BSyncer

Back up, restore and sync your bookmarks and extensions list through your own Google Drive.

Some browsers, Brave among them, sync between devices without keeping a copy in the cloud: to
set up a new browser you need another device that already has your data. BSyncer keeps that
copy in your own Google Drive, so a new browser can be restored on its own.

**Website and privacy policy:** https://andkuzm.github.io/BSyncer/

## Features

- **Bookmarks backup and restore.** Restore by merging (adds only what's missing and keeps the
  original order), into a new folder, or by replacing. Every restore can be previewed, and a copy
  of the current bookmarks is saved to Drive before anything changes.
- **Auto-sync saves.** Tick *Auto-sync* when backing up to create a live copy that every
  device following it keeps up to date (three-way sync: changes from other devices are applied
  without undoing your own).
  - Deletions upload only after a configurable delay, so mistakes can be undone.
  - Sync pauses instead of uploading if most bookmarks suddenly disappear.
- **Extensions list.** Saves which extensions each device has and whether they're on. On a new
  browser it shows what's missing, with Web Store links, and restores the on/off state.
- **Automatic backups** when the browser closes, limited per device or overall (shared by all devices).
- **Backup manager** on the settings page: everything stored in Drive, select and delete.
- **Device identity:** name each device, and after a reinstall take over an earlier device's identity.

Data goes only to the hidden app folder of your own Google Drive (`drive.appdata` scope: BSyncer
can't see any other Drive files). No servers, no analytics.

Extensions can't access saved passwords, autofill data, browser settings or flags, so BSyncer
doesn't back those up. For open tabs and sessions, use a session manager such as
[Tab Session Manager](https://github.com/sienori/Tab-Session-Manager).

## Install

- **Chrome Web Store:** link will be added here once the listing is published.
- **From source** (development): open `brave://extensions` (or `chrome://extensions`), turn on
  *Developer mode*, click *Load unpacked* and pick the `extension/` folder.

## Development

Plain JavaScript (ES modules), no build step.

```
extension/
  manifest.json      key pins the extension ID; config.js holds the OAuth client ID
  background.js      service worker: message handlers, listener registration
  lib/auth.js        Google sign-in via chrome.identity.launchWebAuthFlow (silent renewal with login_hint)
  lib/drive.js       Drive API client for the appDataFolder
  lib/bookmarks.js   collect the bookmark tree; merge / import / replace; three-way apply for sync
  lib/extensions.js  installed-extensions list; compare and re-apply on/off
  lib/sync.js        backups, restores, auto-sync rounds, manifest.json, retention, deletion
  lib/autosync.js    scheduling: bookmark listeners, alarms, browser close/start, toolbar badge
  lib/settings.js    user settings
  lib/device.js      device ID and name
  popup/             toolbar popup
  options/           settings page with the backup manager
docs/                website and privacy policy (GitHub Pages)
store/               Web Store listing text and images
scripts/             syntax check, icon and store-image generators, packaging
tests/               Node tests with fake chrome.* APIs and a fake Drive
```

### Tests

Requires Node.js 22+; no npm packages are installed.

```
npm test
```

- `scripts/check-syntax.mjs` parses every extension script as an ES module.
- `tests/*.test.mjs` run with Node's built-in test runner against in-memory fakes
  (`tests/fakes/`): a Chromium-like bookmark tree with several simulated devices, and a Google
  Drive appDataFolder. Real bookmarks and Drive are never touched.
- Covered: merge / replace / import and their dry-run counts, three-way sync apply, auto-sync
  between two devices (including concurrent uploads), the shrink guard, automatic-backup
  retention, deleting backups, and settings validation.

### Using your own Google OAuth client (forks)

The OAuth client in `extension/config.js` only accepts the official extension ID. A fork with a
different ID needs its own client:

1. Give the extension a stable ID: put your own public key in the `key` field of `manifest.json`
   (e.g. from a Web Store draft: *Package → View public key*).
2. In Google Cloud Console, enable the **Google Drive API** and configure the OAuth consent screen
   with the scope `https://www.googleapis.com/auth/drive.appdata`.
3. Create an OAuth client of type **Web application** (not "Chrome Extension": its
   `getAuthToken` flow doesn't work in Brave). Add `https://<extension-id>.chromiumapp.org/` as an
   authorized redirect URI. The popup's debug section shows the exact value.
4. Put the client ID in `extension/config.js`.

### Packing

```powershell
powershell -ExecutionPolicy Bypass -File scripts\pack.ps1
```

Builds `dist/BSyncer-<version>.zip` for the Web Store (the `key` field is stripped).

## License

[Apache License 2.0](LICENSE). BSyncer is an independent project and is not affiliated with or
endorsed by Brave Software, Inc. or Google LLC.
