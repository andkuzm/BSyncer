# BSyncer TODO

## Done
- [x] Google sign-in in Brave (`launchWebAuthFlow`, silent re-auth with `login_hint`)
- [x] Device identity (id, name, type)
- [x] Bookmarks: backup, restore (merge / import / replace), preview, safety copies, order-preserving merge

## Next
- [ ] **Installed extensions** (shared, with optional per-device on/off state)
  - Save via `chrome.management`: id, name, version, enabled, store/homepage URL.
  - Restore: an extension can't install other extensions, so show a checklist with
    Chrome Web Store links; for ones already installed, apply the saved on/off state.
  - Needs the `management` permission ("Manage your apps, extensions, and themes" warning).
- [ ] **brave://flags** (per device or shared — TBD)
  - No extension API for flags, and content scripts can't run on `brave://` pages.
  - Flags live in the `Local State` file in the Brave user-data folder,
    key `browser.enabled_labs_experiments` (list like `"flag-name@1"`).
  - Needs a small native companion app (native messaging) to read and write that key.
    Writes only stick while Brave is closed (Brave rewrites `Local State` on exit),
    so restore = "write, then restart Brave".
  - Fallback without a companion: save the list by pasting/importing it, and on restore
    show the flags with links so the user toggles them by hand.
- [ ] **Passwords**
  - No extension API can read or write saved passwords, and extensions can't read profile files.
  - Copying the `Login Data` file doesn't work: passwords in it are encrypted with a key that is
    tied to the Windows user account (DPAPI, plus app-bound encryption in newer Chromium).
    On another PC or Windows account the file can't be decrypted. Reading it from a helper app
    is what password-stealing malware does, so antivirus would likely block it.
  - Workable: user exports CSV from Brave's password manager → BSyncer stores it in Drive
    encrypted with a passphrase → on a new device the user downloads it and imports it in Brave.
    Requires the encryption task below.
- [ ] **Autofill (addresses, cards)**
  - No extension API, and Brave has no export for it. Likely not feasible.

## Later
- [ ] Scheduled and triggered backups (timer, startup, bookmark changes, idle)
- [ ] Options page (account, data types, schedule, device)
- [ ] History (optional, last N days, compressed)
- [ ] Encryption with passphrase — not needed for bookmarks alone; required for passwords
- [ ] Concurrent manifest writes from several devices
- [ ] Chrome Web Store release: privacy policy, listing, OAuth consent screen to production, naming (trademark)

## Not planned
- Open windows / tabs / tab groups: use [Tab Session Manager](https://github.com/sienori/Tab-Session-Manager) instead.
- Themes: only Web Store themes would be reachable, not Brave's built-in appearance settings.
- General Brave settings (`chrome.privacy`, fonts): partial coverage, and values set by an
  extension show as "controlled by an extension" and revert when it's removed.
