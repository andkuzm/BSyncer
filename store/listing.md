# Chrome Web Store listing — BSyncer

Copy these into the Developer Dashboard. Fields are in dashboard order.

## Store listing tab

**Name** (from manifest): BSyncer

**Summary** (manifest description, max 132 characters):
> Back up, restore and sync your bookmarks and extensions list through your own Google Drive.

**Description:**

> Keep a copy of your bookmarks in your own Google Drive, and restore it on any new browser, without needing another device that already has your data.
>
> BSyncer is built for browsers whose built-in sync doesn't keep a cloud copy (such as Brave), and works in any Chromium-based browser.
>
> BOOKMARKS
> • Back up with one click, or automatically when the browser closes
> • Restore by merging (adds only what's missing and keeps the original order), into a new folder, or by replacing
> • Preview every restore first; a copy of your current bookmarks is saved before anything changes
>
> AUTO-SYNC SAVES
> • Create a live copy of your bookmarks that every device following it keeps up to date
> • Changes on one device reach the others; deletions wait a delay you choose, so mistakes can be undone
> • Sync pauses instead of uploading if most of your bookmarks suddenly disappear
>
> EXTENSIONS LIST
> • Saves which extensions each device has and whether they're switched on
> • On a new browser, shows what's missing with store links, and restores the on/off state
>
> BACKUP MANAGER
> • See every backup in your Drive and delete the ones you don't need
> • Keep a limited number of automatic backups per device or overall
>
> PRIVATE BY DESIGN
> • Data goes only to a hidden folder in your own Google Drive that only BSyncer can access
> • BSyncer can't see any other Drive files
> • No servers, no analytics, no ads; open source (Apache 2.0)
>
> Browser extensions can't access saved passwords, autofill data or browser settings, so BSyncer doesn't back those up.
>
> BSyncer is an independent project and is not affiliated with or endorsed by Brave Software or Google.
> Source code and help: https://github.com/andkuzm/BSyncer

**Category:** Productivity → Tools (or "Workflow & Planning" if offered)

**Language:** English

**Images:**
- Store icon: `extension/icons/icon128.png` (also inside the zip)
- Screenshots (1280×800): `store/screenshot-*-1280x800.png`
- Small promo tile (440×280): `store/promo-small-440x280.png`

**Official URL / homepage:** https://andkuzm.github.io/BSyncer/
**Support URL:** https://github.com/andkuzm/BSyncer/issues

## Privacy practices tab

**Single purpose:**
> Back up, restore and sync the user's bookmarks and list of installed extensions through the user's own Google Drive, so they can be recovered in a new browser and kept the same across the user's devices.

**Permission justifications:**

| Permission | Justification |
|---|---|
| `identity` | Signs the user in to their Google account (chrome.identity.launchWebAuthFlow) so BSyncer can store backups in the user's own Google Drive. |
| `storage` | Stores settings, this device's ID and name, and auto-sync state locally. |
| `bookmarks` | Reads bookmarks to back them up and writes them back when the user restores a backup or syncs with their other devices. |
| `management` | Reads the list of installed extensions to back it up, and switches extensions on or off when the user restores that list's on/off state. BSyncer never installs or removes extensions. |
| `alarms` | Schedules delayed uploads of bookmark changes and the optional periodic sync. |
| Host `https://www.googleapis.com/*` | Calls the Google Drive API to read and write backup files in the app's hidden Drive folder. |

**Remote code:** No, I am not using remote code. (All code is in the package; it only calls the Google Drive REST API.)

**Data usage — what user data is handled** (tick these):
- **Personally identifiable information**: the Google account email address, kept only locally to choose the right account when renewing access.
- **Authentication information**: the Google OAuth access token, kept in session memory to call the Drive API.
- **Web history**: conservative choice for bookmarks (titles and addresses), stored in the user's own Drive.

Leave unticked: health, financial and payment, personal communications, location, user activity, website content.

**Certify** (all three):
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://andkuzm.github.io/BSyncer/privacy.html

## Distribution tab
- Visibility: Public (or Unlisted first, for a soft launch with only people who have the link)
- Regions: all
