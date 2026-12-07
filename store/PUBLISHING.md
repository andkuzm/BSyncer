# Publishing checklist

Done in the repo: icons, homepage and privacy policy (live on GitHub Pages), listing text
(`store/listing.md`), promo tile, version 1.0.0, release zip (`scripts/pack.ps1`).

## 1. Screenshots (you, then me)
Take 2–4 screenshots in Brave, e.g. with Win+Shift+S:
- the popup with a backup listed (an auto-sync save looks good: dark orange)
- the popup's extensions comparison
- the settings page: Backups in Drive table
- optionally the restore preview

Save them as `store/raw/N-Caption.png`, e.g. `store/raw/1-Back up and restore bookmarks.png`,
then run (or ask Claude to run):
```powershell
powershell -ExecutionPolicy Bypass -File scripts\make-store-images.ps1
```
This frames each one on a 1280×800 canvas with its caption → `store/screenshot-N-1280x800.png`.

## 2. Google Cloud Console (Google Auth Platform)
In the project that owns the OAuth client from `extension/config.js`:
1. **Branding**
   - App name: `BSyncer`
   - User support email and developer contact email: your choice
   - App home page: `https://andkuzm.github.io/BSyncer/`
   - Privacy policy: `https://andkuzm.github.io/BSyncer/privacy.html`
   - Authorized domain: `andkuzm.github.io`
   - Logo: leave empty unless you want brand verification (a logo requires it)
2. **Data access**: only `https://www.googleapis.com/auth/drive.appdata` (non-sensitive).
3. **Audience → Publish app** (Testing → In production). With only a non-sensitive scope the full
   verification review isn't required. While in Testing, only listed test users can sign in.
4. If Google asks you to verify ownership of `andkuzm.github.io` (needed for brand verification),
   use Google Search Console with a *URL prefix* property `https://andkuzm.github.io/` and its
   HTML-file method. The file must be served from the site root, which needs a user-site repo named
   `andkuzm.github.io`. Claude can set that repo up once you have the file name.

## 3. Chrome Web Store Developer Dashboard
Open the existing draft item (ID `ijcggimpmhfgkogghlnfplikcnliaecd`):
1. **Package → Upload new package**: `dist/BSyncer-1.0.0.zip`
2. **Store listing**: copy from `store/listing.md`; upload the screenshots and
   `store/promo-small-440x280.png`; homepage and support URLs from the same file
3. **Privacy practices**: single purpose, permission justifications, data usage, certifications and
   privacy policy URL, all in `store/listing.md`
4. **Distribution**: Public (or Unlisted for a soft launch)
5. **Submit for review**

After approval: add the store link to `README.md` and `docs/index.html`.
