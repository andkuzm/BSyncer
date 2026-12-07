# BSyncer TODO

## Done
- [x] Google sign-in in Brave (`launchWebAuthFlow`, silent re-auth with `login_hint`)
- [x] Device identity (id, name): rename updates Drive right away; "Same device as…" takes over an
      earlier device's identity after a reinstall or on a new profile
- [x] Bookmarks: backup, restore (merge / import / replace), preview, safety copies, order-preserving merge
- [x] Installed extensions: per-device list, compare with this browser, Web Store links for missing ones, re-apply on/off
- [x] Bookmarks auto-sync per save: "Auto-sync" saves are live copies devices follow (three-way sync,
      delayed deletion upload, shrink guard, options page); regular backups stay fixed
- [x] Backup manager (settings page): table of everything in Drive, select and delete
- [x] Automatic backups on browser close (best effort, repeated at next start); limit per device or overall
- [x] Optional sync when Brave starts
- [ ] Rename auto-sync saves (currently labelled by creating device and date)
- [ ] Settings are per browser: two devices with different automatic-backup limit scopes prune
      differently (a device set to "across all devices" also prunes other devices' automatic backups).
      Consider storing the retention policy in the manifest so it's shared.

## Next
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
- [ ] History (optional, last N days, compressed)
- [ ] Encryption with passphrase — not needed for bookmarks alone; required for passwords
- [ ] Concurrent pushes: two devices pushing within the same few seconds — the later one wins the manifest
      pointer and the earlier device's changes can be lost on its next pull. Fix: re-read the manifest right
      before writing it and retry the round if the head moved.
- [ ] Auto-sync: folder renames propagate as delete + add (contents re-created); bookmark moves likewise
- [ ] Chrome Web Store release: privacy policy, listing, OAuth consent screen to production, naming (trademark)

## Not planned
- Open windows / tabs / tab groups: use [Tab Session Manager](https://github.com/sienori/Tab-Session-Manager) instead.
- Themes: only Web Store themes would be reachable, not Brave's built-in appearance settings.
- General Brave settings (`chrome.privacy`, fonts): partial coverage, and values set by an
  extension show as "controlled by an extension" and revert when it's removed.
