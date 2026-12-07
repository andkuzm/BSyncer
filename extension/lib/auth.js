// Google OAuth via chrome.identity.launchWebAuthFlow (implicit flow).
// getAuthToken() is Chrome-only and does not work in Brave, so we avoid it.
import { CLIENT_ID, SCOPES } from '../config.js';

const TOKEN_KEY = 'gdriveToken';
const EXPIRY_MARGIN_MS = 60_000;

function buildAuthUrl({ silent }) {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: SCOPES.join(' '),
    include_granted_scopes: 'true',
  });
  if (silent) params.set('prompt', 'none');
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

function parseRedirect(redirectUrl) {
  const hash = new URL(redirectUrl).hash.slice(1);
  const p = new URLSearchParams(hash);
  if (p.get('error')) throw new Error(`OAuth error: ${p.get('error')}`);
  const accessToken = p.get('access_token');
  if (!accessToken) throw new Error('No access_token in redirect URL');
  const expiresIn = Number(p.get('expires_in') || 3600);
  return { accessToken, expiresAt: Date.now() + expiresIn * 1000 };
}

async function runFlow(interactive) {
  const redirectUrl = await chrome.identity.launchWebAuthFlow({
    url: buildAuthUrl({ silent: !interactive }),
    interactive,
    // Non-interactive mode: give the hidden page time to redirect back.
    ...(interactive ? {} : { abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 10_000 }),
  });
  const token = parseRedirect(redirectUrl);
  await chrome.storage.session.set({ [TOKEN_KEY]: token });
  return token.accessToken;
}

/**
 * Returns a valid access token.
 * 1. cached token (session storage) if not expired
 * 2. silent re-auth (prompt=none) — the spike to verify in Brave
 * 3. interactive sign-in, only when `interactive` is true
 */
export async function getAccessToken({ interactive = false } = {}) {
  const { [TOKEN_KEY]: cached } = await chrome.storage.session.get(TOKEN_KEY);
  if (cached && cached.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return cached.accessToken;

  try {
    return await runFlow(false);
  } catch (silentErr) {
    if (!interactive) throw new Error(`Silent auth failed: ${silentErr.message}`);
    return runFlow(true);
  }
}

export async function clearToken() {
  const { [TOKEN_KEY]: cached } = await chrome.storage.session.get(TOKEN_KEY);
  await chrome.storage.session.remove(TOKEN_KEY);
  if (cached?.accessToken) {
    // Best effort revoke; ignore failures.
    fetch(`https://oauth2.googleapis.com/revoke?token=${cached.accessToken}`, { method: 'POST' }).catch(() => {});
  }
}

export async function invalidateCachedToken() {
  await chrome.storage.session.remove(TOKEN_KEY);
}
