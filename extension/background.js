// Service worker: owns auth + Drive calls; popup talks to it via messages.
import { getAccessToken, clearToken } from './lib/auth.js';
import { listAppData, writeJson, readJson } from './lib/drive.js';

const handlers = {
  redirectUrl: async () => chrome.identity.getRedirectURL(),

  signIn: async () => {
    await getAccessToken({ interactive: true });
    return 'Signed in';
  },

  // Spike check: does silent (prompt=none) re-auth work in Brave?
  silentAuth: async () => {
    await chrome.storage.session.remove('gdriveToken');
    await getAccessToken({ interactive: false });
    return 'Silent re-auth OK';
  },

  signOut: async () => {
    await clearToken();
    return 'Signed out';
  },

  list: async () => listAppData({ interactive: true }),

  writeTest: async () =>
    writeJson(
      'spike-test.json',
      { writtenAt: new Date().toISOString(), userAgent: navigator.userAgent },
      { interactive: true },
    ),

  readTest: async () => readJson('spike-test.json', { interactive: true }),
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler(msg)
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
  return true; // keep channel open for async response
});
