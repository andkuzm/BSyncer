// Installed-extensions collector.
// An extension can't install other extensions, so "restore" means:
//   - list what's missing, with a link to install it
//   - re-apply the saved on/off state to the ones that are installed

// Manifest V2 extensions Brave still hosts itself; installed from brave://settings/extensions/v2.
const BRAVE_HOSTED_MV2 = new Set([
  'cjpalhdlnbpafiamejdnhcphjbkeiagm', // uBlock Origin
  'bgnkhhnnamicmpeenaelnjfhikgbkllg', // AdGuard
  'ogfcmafjalglgifnmanfmnieipoejdcf', // uMatrix
  'doojmbjmlfjjnbmnoijecmcbfeoakpjm', // NoScript
]);

const storeUrl = (id) => `https://chromewebstore.google.com/detail/${id}`;

function installSource(ext) {
  if (BRAVE_HOSTED_MV2.has(ext.id)) return 'brave-mv2';
  if (ext.installType === 'normal' || ext.installType === 'sideload') return 'store';
  return 'manual'; // unpacked (development) or other
}

export async function collectExtensions() {
  const all = await chrome.management.getAll();
  return all
    .filter((e) => e.type === 'extension' && e.id !== chrome.runtime.id && e.installType !== 'admin')
    .map((e) => ({
      id: e.id,
      name: e.name,
      version: e.version,
      enabled: e.enabled,
      source: installSource(e),
      homepageUrl: e.homepageUrl || null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function countExtensions(list) {
  return { total: list.length, enabled: list.filter((e) => e.enabled).length };
}

// Version is left out so routine auto-updates don't produce a new backup.
export function hashInput(list) {
  return list.map(({ id, name, enabled }) => ({ id, name, enabled }));
}

/**
 * Compare a saved list with what's installed here.
 * status: installed | missing
 * install: { kind: 'store' | 'brave-mv2' | 'manual', url? }
 */
export async function compareExtensions(saved) {
  const local = new Map((await chrome.management.getAll()).map((e) => [e.id, e]));
  const items = saved.map((s) => {
    const here = local.get(s.id);
    if (here) {
      return {
        id: s.id,
        name: s.name,
        status: 'installed',
        savedEnabled: s.enabled,
        enabled: here.enabled,
        stateDiffers: here.enabled !== s.enabled,
        canToggle: here.mayDisable !== false,
      };
    }
    const install =
      s.source === 'store'
        ? { kind: 'store', url: storeUrl(s.id) }
        : s.source === 'brave-mv2'
          ? { kind: 'brave-mv2' }
          : { kind: 'manual', url: s.homepageUrl };
    return { id: s.id, name: s.name, status: 'missing', savedEnabled: s.enabled, install };
  });
  const savedIds = new Set(saved.map((s) => s.id));
  const notInBackup = [...local.values()].filter(
    (e) => e.type === 'extension' && e.id !== chrome.runtime.id && !savedIds.has(e.id),
  ).length;
  return { items, notInBackup };
}

/** Set installed extensions to their saved on/off state. */
export async function applyExtensionStates(saved) {
  const { items } = await compareExtensions(saved);
  let changed = 0;
  const failed = [];
  for (const it of items) {
    if (it.status !== 'installed' || !it.stateDiffers) continue;
    if (!it.canToggle) {
      failed.push(`${it.name} (managed by policy)`);
      continue;
    }
    try {
      await chrome.management.setEnabled(it.id, it.savedEnabled);
      changed++;
    } catch (err) {
      failed.push(`${it.name} (${err.message})`);
    }
  }
  return { changed, failed };
}
