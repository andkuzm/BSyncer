# BSyncer TODO

## Done
- [x] Google sign-in in Brave (`launchWebAuthFlow`, silent re-auth with `login_hint`)
- [x] Device identity (id, name, type)
- [x] Bookmarks: backup, restore (merge / import / replace), preview, safety copies, order-preserving merge

## Next
- [ ] **Themes** (per device)
  - Possible: read the active Chrome Web Store theme via `chrome.management` (themes are
    extensions of type `theme`); on restore, re-enable it if installed, otherwise offer its store link.
  - Not possible: install a theme for the user; Brave's built-in appearance settings
    (light/dark, Brave colours, toolbar layout); "Customize Chrome" colour themes that aren't extensions.
- [ ] **Settings** (per device or shared — TBD)
  - Possible, partially: `chrome.privacy` toggles (password saving on/off, autofill on/off,
    safe browsing, search suggestions, network prediction, WebRTC policy, third-party cookies,
    Do Not Track, referrers, ...) and `chrome.fontSettings` (fonts, default and minimum sizes).
  - Caveat: a value set by an extension shows as "controlled by an extension" in settings
    and reverts when the extension is disabled or removed.
  - Not possible: most of `brave://settings` (Shields defaults, search engines, startup pages,
    Brave-specific features), per-site Shields settings.
- [ ] **Passwords**
  - No extension API can read or write the browser's saved passwords.
  - Workaround only: the user exports a CSV from Brave's password manager and BSyncer stores it in
    Drive (this would need the passphrase/encryption), then on a new device the user downloads it
    and imports it manually in Brave. Low value vs. a dedicated password manager; decide later.
- [ ] **Autofill (addresses, cards)**
  - No extension API, and Brave has no export for it. Likely not feasible.

## Later
- [ ] Scheduled and triggered backups (timer, startup, bookmark changes, idle)
- [ ] Options page (account, data types, schedule, device)
- [ ] Installed extensions list (save; restore as a checklist of store links + on/off state)
- [ ] History (optional, last N days, compressed)
- [ ] Encryption with passphrase — deferred: not needed for bookmarks alone; required if passwords are added
- [ ] Concurrent manifest writes from several devices
- [ ] Chrome Web Store release: privacy policy, listing, OAuth consent screen to production, naming (trademark)

## Not planned
- Open windows / tabs / tab groups: use [Tab Session Manager](https://github.com/sienori/Tab-Session-Manager) instead.
