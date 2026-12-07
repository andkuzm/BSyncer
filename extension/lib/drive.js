// Minimal Google Drive v3 client for the hidden appDataFolder.
import { getAccessToken, invalidateCachedToken } from './auth.js';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

async function driveFetch(url, init = {}, { interactive = false, retried = false } = {}) {
  const token = await getAccessToken({ interactive });
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401 && !retried) {
    await invalidateCachedToken();
    return driveFetch(url, init, { interactive, retried: true });
  }
  if (!res.ok) throw new Error(`Drive ${res.status}: ${await res.text()}`);
  return res;
}

export async function listAppData(opts) {
  const q = new URLSearchParams({
    spaces: 'appDataFolder',
    fields: 'files(id,name,size,modifiedTime)',
    pageSize: '100',
  });
  const res = await driveFetch(`${API}/files?${q}`, {}, opts);
  return (await res.json()).files;
}

async function findByName(name, opts) {
  const q = new URLSearchParams({
    spaces: 'appDataFolder',
    q: `name = '${name.replace(/'/g, "\\'")}' and trashed = false`,
    fields: 'files(id,name)',
  });
  const res = await driveFetch(`${API}/files?${q}`, {}, opts);
  return (await res.json()).files[0] || null;
}

/** Create or overwrite a JSON file in appDataFolder. */
export async function writeJson(name, data, opts) {
  const body = JSON.stringify(data);
  const existing = await findByName(name, opts);

  if (existing) {
    const res = await driveFetch(
      `${UPLOAD}/files/${existing.id}?uploadType=media`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body },
      opts,
    );
    return res.json();
  }

  const boundary = `bcs${crypto.randomUUID()}`;
  const metadata = { name, parents: ['appDataFolder'], mimeType: 'application/json' };
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n` +
    `--${boundary}--`;
  const res = await driveFetch(
    `${UPLOAD}/files?uploadType=multipart`,
    { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: multipart },
    opts,
  );
  return res.json();
}

export async function readJson(name, opts) {
  const file = await findByName(name, opts);
  if (!file) return null;
  const res = await driveFetch(`${API}/files/${file.id}?alt=media`, {}, opts);
  return res.json();
}
