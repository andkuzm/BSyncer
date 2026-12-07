// Service worker: owns auth, Drive and bookmark work; the popup talks to it via messages,
// so a restore keeps running even if the popup closes.
import { getAccessToken, clearToken, getAccountEmail } from './lib/auth.js';
import { listAll, writeJson, readJson } from './lib/drive.js';
import { getDevice } from './lib/device.js';
import {
  backupBookmarks,
  backupExtensions,
  getBackupStatus,
  listSnapshots,
  previewRestore,
  applyRestore,
  compareExtensionSnapshot,
  applyExtensionSnapshotStates,
  wipeLocalBookmarks,
  wipeDriveData,
  createSyncSave,
  followSyncSave,
  stopSync,
  listAllBackups,
  deleteSnapshots,
  getLastAutoBackup,
  renameDevice,
  listOtherDevices,
  adoptDevice,
  getSharedRetention,
  setSharedRetention,
} from './lib/sync.js';
import { registerAutoSync, ensureAlarms, getSettings, saveSettings, getPending, syncFromPopup } from './lib/autosync.js';

// Listeners must be registered synchronously at startup so events wake the worker.
registerAutoSync();

const handlers = {
  // --- app ---
  getState: async () => ({
    device: await getDevice(),
    account: await getAccountEmail(),
  }),
  updateDevice: async ({ args }) => renameDevice(args),
  listOtherDevices: async () => listOtherDevices(),
  adoptDevice: async ({ args }) => adoptDevice(args),
  backupStatus: async () => ({
    ...(await getBackupStatus()),
    pending: await getPending(),
    lastAutoBackup: await getLastAutoBackup(),
  }),
  listAllBackups: async () => listAllBackups(),
  deleteSnapshots: async ({ args }) => {
    try {
      return await deleteSnapshots(args);
    } finally {
      await ensureAlarms(); // deleting the followed auto-sync save stops syncing
    }
  },
  // With "Auto-sync" ticked, a backup creates a live auto-sync save instead of a fixed copy.
  backupBookmarks: async ({ args }) => {
    if (!args.autoSync) return backupBookmarks(args);
    try {
      return { status: 'sync-created', ...(await createSyncSave()) };
    } finally {
      await ensureAlarms();
    }
  },
  backupExtensions: async () => backupExtensions(),
  listSnapshots: async ({ args }) => listSnapshots(args),
  previewRestore: async ({ args }) => previewRestore(args),
  applyRestore: async ({ args }) => applyRestore(args),
  compareExtensions: async ({ args }) => compareExtensionSnapshot(args),
  applyExtensionStates: async ({ args }) => applyExtensionSnapshotStates(args),

  // --- auto-sync ---
  followSyncSave: async ({ args }) => {
    try {
      return await followSyncSave(args);
    } finally {
      await ensureAlarms();
    }
  },
  stopSync: async () => {
    const state = await stopSync();
    await ensureAlarms();
    return state;
  },
  syncNow: async ({ args }) => syncFromPopup(args),
  // The automatic-backup limit lives in Drive (shared by all devices); the rest is per browser.
  getSettings: async () => {
    const settings = await getSettings();
    try {
      return { ...settings, ...(await getSharedRetention()), retentionShared: true };
    } catch (err) {
      return { ...settings, retentionShared: false, retentionError: String(err?.message || err) };
    }
  },
  saveSettings: async ({ args }) => {
    const settings = await saveSettings(args);
    try {
      const shared = await setSharedRetention({
        autoBackupLimit: settings.autoBackupLimit,
        autoBackupLimitScope: settings.autoBackupLimitScope,
      });
      return { ...settings, ...shared, retentionShared: true };
    } catch (err) {
      return { ...settings, retentionShared: false, retentionError: String(err?.message || err) };
    }
  },

  // --- auth ---
  redirectUrl: async () => chrome.identity.getRedirectURL(),
  signIn: async () => {
    await getAccessToken({ interactive: true });
    return `Signed in as ${(await getAccountEmail()) ?? 'unknown account'}`;
  },
  signOut: async () => {
    await clearToken();
    return 'Signed out';
  },

  // --- debug ---
  silentAuth: async () => {
    const hint = await getAccountEmail();
    await chrome.storage.session.remove('gdriveToken');
    try {
      await getAccessToken({ interactive: false });
    } catch (err) {
      throw new Error(`${err.message} (login_hint: ${hint ?? 'none — sign in first'})`);
    }
    return `Silent re-auth OK (login_hint: ${hint ?? 'none'})`;
  },
  list: async () => listAll({ interactive: true }),
  writeTest: async () =>
    writeJson('spike-test.json', { writtenAt: new Date().toISOString() }, { interactive: true }),
  readTest: async () => readJson('spike-test.json', { interactive: true }),
  wipeLocalBookmarks: async () => wipeLocalBookmarks(),
  wipeDriveData: async () => wipeDriveData(),
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler({ args: msg.args ?? {} })
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
  return true; // keep channel open for async response
});
