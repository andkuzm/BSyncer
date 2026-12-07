// Service worker: owns auth, Drive and bookmark work; the popup talks to it via messages,
// so a restore keeps running even if the popup closes.
import { getAccessToken, clearToken, getAccountEmail } from './lib/auth.js';
import { listAll, writeJson, readJson } from './lib/drive.js';
import { getDevice, updateDevice } from './lib/device.js';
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
} from './lib/sync.js';

const handlers = {
  // --- app ---
  getState: async () => ({
    device: await getDevice(),
    account: await getAccountEmail(),
  }),
  updateDevice: async ({ args }) => updateDevice(args),
  backupStatus: async () => getBackupStatus(),
  backupBookmarks: async ({ args }) => backupBookmarks(args),
  backupExtensions: async () => backupExtensions(),
  listSnapshots: async ({ args }) => listSnapshots(args),
  previewRestore: async ({ args }) => previewRestore(args),
  applyRestore: async ({ args }) => applyRestore(args),
  compareExtensions: async ({ args }) => compareExtensionSnapshot(args),
  applyExtensionStates: async ({ args }) => applyExtensionSnapshotStates(args),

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
