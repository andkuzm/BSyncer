// User settings (options page), kept in chrome.storage.local (per browser).
const SETTINGS_KEY = 'settings';

export const DEFAULT_SETTINGS = {
  // Bookmarks auto-sync
  addDelaySec: 30,
  deleteDelayMin: 5,
  pullEnabled: false,
  pullIntervalMin: 5,
  syncOnStartup: false,
  // Automatic backups
  backupOnClose: false,
  autoBackupLimit: 5,
  autoBackupLimitScope: 'device', // 'device': keep N per device · 'global': keep N across all devices
  // Popup debug tools (always shown when the extension is loaded unpacked)
  showDebug: false,
};

// chrome.alarms fire at most every 30 s.
const NUMBER_LIMITS = {
  addDelaySec: [30, 3600],
  deleteDelayMin: [0.5, 1440],
  pullIntervalMin: [1, 1440],
  autoBackupLimit: [1, 100],
};
const BOOLEANS = ['pullEnabled', 'syncOnStartup', 'backupOnClose', 'showDebug'];
const CHOICES = { autoBackupLimitScope: ['device', 'global'] };

export async function getSettings() {
  const stored = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] ?? {};
  return { ...DEFAULT_SETTINGS, ...stored };
}

/** Validates and stores settings; returns the stored values (clamped to limits). */
export async function storeSettings(input) {
  const settings = await getSettings();
  for (const [key, [min, max]] of Object.entries(NUMBER_LIMITS)) {
    const v = Number(input?.[key]);
    if (input?.[key] !== undefined && input[key] !== '' && Number.isFinite(v)) {
      settings[key] = Math.min(max, Math.max(min, v));
    }
  }
  settings.autoBackupLimit = Math.round(settings.autoBackupLimit);
  for (const key of BOOLEANS) if (typeof input?.[key] === 'boolean') settings[key] = input[key];
  for (const [key, allowed] of Object.entries(CHOICES)) if (allowed.includes(input?.[key])) settings[key] = input[key];
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  return settings;
}
