// Minimal Google Drive v3 client for the hidden appDataFolder.
// appDataFolder is flat; "paths" like snapshots/bookmarks/x.json are just file names.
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

/** All files in appDataFolder (follows pagination). */
export async function listAll(opts) {
  const files = [];
  let pageToken;
  do {
    const q = new URLSearchParams({
      spaces: 'appDataFolder',
      fields: 'nextPageToken,files(id,name,size,modifiedTime)',
      pageSize: '1000',
    });
    if (pageToken) q.set('pageToken', pageToken);
    const data = await (await driveFetch(`${API}/files?${q}`, {}, opts)).json();
    files.push(...data.files);
    pageToken = data.nextPageToken;
  } while (pageToken);
  return files;
}

async function findByName(name, opts) {
  const q = new URLSearchParams({
    spaces: 'appDataFolder',
    q: `name = '${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and trashed = false`,
    fields: 'files(id,name)',
  });
  const res = await driveFetch(`${API}/files?${q}`, {}, opts);
  return (await res.json()).files[0] || null;
}

/** Always creates a new file (no lookup). */
export async function createJson(name, data, opts) {
  const boundary = `bsy${crypto.randomUUID()}`;
  const metadata = { name, parents: ['appDataFolder'], mimeType: 'application/json' };
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(data)}\r\n` +
    `--${boundary}--`;
  const res = await driveFetch(
    `${UPLOAD}/files?uploadType=multipart&fields=id,name,modifiedTime`,
    { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body: multipart },
    opts,
  );
  return res.json();
}

/** Create or overwrite a JSON file by name. */
export async function writeJson(name, data, opts) {
  const existing = await findByName(name, opts);
  if (!existing) return createJson(name, data, opts);
  const res = await driveFetch(
    `${UPLOAD}/files/${existing.id}?uploadType=media&fields=id,name,modifiedTime`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) },
    opts,
  );
  return res.json();
}

export async function readJson(name, opts) {
  const file = await findByName(name, opts);
  return file ? readJsonById(file.id, opts) : null;
}

export async function readJsonById(id, opts) {
  const res = await driveFetch(`${API}/files/${encodeURIComponent(id)}?alt=media`, {}, opts);
  return res.json();
}

export async function deleteFile(id, opts) {
  await driveFetch(`${API}/files/${encodeURIComponent(id)}`, { method: 'DELETE' }, opts);
}
