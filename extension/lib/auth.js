// Google OAuth via chrome.identity.launchWebAuthFlow (implicit flow).
// getAuthToken() is Chrome-only and does not work in Brave, so we avoid it.
import { CLIENT_ID, SCOPES } from '../config.js';

const TOKEN_KEY = 'gdriveToken';
// Account email, kept in local storage. Passed as login_hint so silent auth
// (prompt=none) doesn't fail with interaction_required when several Google
// accounts are signed in to the browser.
const ACCOUNT_KEY = 'gdriveAccount';
const EXPIRY_MARGIN_MS = 60_000;

function buildAuthUrl({ silent, loginHint }) {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: SCOPES.join(' '),
    include_granted_scopes: 'true',
  });
  if (silent) params.set('prompt', 'none');
  if (loginHint) params.set('login_hint', loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

// Drive's about.get works with the drive.appdata scope, so no extra
// openid/email scopes are needed to learn which account signed in.
async function fetchAccountEmail(accessToken) {
  const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  return (await res.json()).user?.emailAddress ?? null;
}

export async function getAccountEmail() {
  const { [ACCOUNT_KEY]: email } = await chrome.storage.local.get(ACCOUNT_KEY);
  return email ?? null;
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
  const loginHint = await getAccountEmail();
  const redirectUrl = await chrome.identity.launchWebAuthFlow({
    url: buildAuthUrl({ silent: !interactive, loginHint }),
    interactive,
    // Non-interactive mode: give the hidden page time to redirect back.
    ...(interactive ? {} : { abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 10_000 }),
  });
  const token = parseRedirect(redirectUrl);
  await chrome.storage.session.set({ [TOKEN_KEY]: token });

  // Remember (or refresh) which account this token belongs to.
  if (interactive || !loginHint) {
    const email = await fetchAccountEmail(token.accessToken);
    if (email) await chrome.storage.local.set({ [ACCOUNT_KEY]: email });
  }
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
  await chrome.storage.local.remove(ACCOUNT_KEY);
  if (cached?.accessToken) {
    // Best effort revoke; ignore failures.
    fetch(`https://oauth2.googleapis.com/revoke?token=${cached.accessToken}`, { method: 'POST' }).catch(() => {});
  }
}

export async function invalidateCachedToken() {
  await chrome.storage.session.remove(TOKEN_KEY);
}
