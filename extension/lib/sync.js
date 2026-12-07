// Backup / restore orchestration on top of Drive appDataFolder.
//
// Drive layout:
//   manifest.json
//     devices:              { [deviceId]: { name, type, lastSeen } }
//     data.bookmarks:       { latest, hash, counts, createdAt, deviceId }   (shared across devices)
//     data.extensions:      { [deviceId]: { latest, hash, counts, createdAt } } (one list per device)
//   snapshots/<type>/<iso>_<kind>_<dev8>.json
//     kind = backup       regular backup
//     kind = pre-restore  copy of local bookmarks taken right before a restore
//     kind = pre-wipe     copy taken right before the debug "delete local bookmarks"
import { getDevice } from './device.js';
import { collectBookmarks, applyBookmarks, clearBookmarks, countRoots } from './bookmarks.js';
import { collectExtensions, countExtensions, hashInput, compareExtensions, applyExtensionStates } from './extensions.js';
import { readJson, writeJson, createJson, listAll, readJsonById, deleteFile } from './drive.js';

const FORMAT = 1;
const MANIFEST = 'manifest.json';
const KEEP = { backup: 10, 'pre-restore': 5, 'pre-wipe': 5 };
// Ask before a bookmarks backup that would shrink the stored copy below this fraction
// (protects the cloud copy from an empty / fresh browser).
const SHRINK_CONFIRM_RATIO = 0.5;
// User-initiated actions may show the Google sign-in window.
const UI = { interactive: true };

let busy = false;
async function exclusive(fn) {
  if (busy) throw new Error('Another backup/restore is still running');
  busy = true;
  try {
    return await fn();
  } finally {
    busy = false;
  }
}

const total = (c) => (c?.bookmarks ?? 0) + (c?.folders ?? 0);
const prefix = (type) => `snapshots/${type}/`;

async function sha256(value) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readManifest() {
  const m = (await readJson(MANIFEST, UI)) ?? { format: FORMAT, devices: {}, data: {} };
  m.devices ??= {};
  m.data ??= {};
  return m;
}

function touchDevice(manifest, device) {
  manifest.devices[device.id] = { name: device.name, type: device.type, lastSeen: new Date().toISOString() };
}

const deviceName = (manifest, idOrPrefix) =>
  Object.entries(manifest.devices).find(([id]) => id.startsWith(idOrPrefix))?.[1].name ?? idOrPrefix;

// Names the manifest points to; never pruned.
function protectedNames(manifest, type) {
  if (type === 'bookmarks') return new Set([manifest.data.bookmarks?.latest].filter(Boolean));
  if (type === 'extensions') return new Set(Object.values(manifest.data.extensions ?? {}).map((e) => e.latest));
  return new Set();
}

async function writeSnapshot(type, kind, device, data, hash, counts) {
  const createdAt = new Date().toISOString();
  const name = `${prefix(type)}${createdAt.replace(/:/g, '-')}_${kind}_${device.id.slice(0, 8)}.json`;
  await createJson(
    name,
    {
      format: FORMAT,
      type,
      kind,
      createdAt,
      device: { id: device.id, name: device.name, type: device.type },
      hash,
      counts,
      data,
    },
    UI,
  );
  return { name, createdAt };
}

function parseSnapshotName(type, name) {
  const m = name.slice(prefix(type).length).match(/^(.+)_([a-z-]+)_([0-9a-f]{8})\.json$/);
  return m ? { kind: m[2], devicePrefix: m[3] } : null;
}

async function listSnapshotFiles(type) {
  const files = await listAll(UI);
  return files
    .filter((f) => f.name.startsWith(prefix(type)))
    .map((f) => ({ ...f, ...parseSnapshotName(type, f.name) }))
    .filter((f) => f.kind)
    .sort((a, b) => b.name.localeCompare(a.name)); // newest first (ISO names sort by time)
}

async function prune(type, manifest) {
  const keep = protectedNames(manifest, type);
  const seen = {};
  for (const f of await listSnapshotFiles(type)) {
    seen[f.kind] = (seen[f.kind] ?? 0) + 1;
    if (seen[f.kind] > (KEEP[f.kind] ?? 10) && !keep.has(f.name)) await deleteFile(f.id, UI);
  }
}

async function loadSnapshot(type, id) {
  const s = await readJsonById(id, UI);
  if (s?.type !== type) throw new Error(`Not a ${type} snapshot`);
  if (s.format > FORMAT) throw new Error('Snapshot was made by a newer BSyncer version');
  s.data ??= s.roots; // bookmark snapshots before 2026-12-07 stored the tree as "roots"
  if (!s.data) throw new Error('Snapshot has no data');
  return s;
}

// ---------- backup ----------

async function backupBookmarksInner(device, { force }) {
  const roots = await collectBookmarks();
  const counts = countRoots(roots);
  const hash = await sha256(roots);
  const manifest = await readManifest();
  const current = manifest.data.bookmarks;
  touchDevice(manifest, device);

  if (current?.hash === hash) {
    await writeJson(MANIFEST, manifest, UI);
    return { status: 'unchanged', counts };
  }
  if (!force && current && total(counts) < total(current.counts) * SHRINK_CONFIRM_RATIO) {
    return { status: 'confirm', local: counts, remote: current.counts, remoteDevice: deviceName(manifest, current.deviceId) };
  }

  const { name, createdAt } = await writeSnapshot('bookmarks', 'backup', device, roots, hash, counts);
  manifest.data.bookmarks = { latest: name, hash, counts, createdAt, deviceId: device.id };
  await writeJson(MANIFEST, manifest, UI);
  await prune('bookmarks', manifest);
  return { status: 'saved', counts, createdAt };
}

async function backupExtensionsInner(device) {
  const list = await collectExtensions();
  const counts = countExtensions(list);
  const hash = await sha256(hashInput(list));
  const manifest = await readManifest();
  manifest.data.extensions ??= {};
  const current = manifest.data.extensions[device.id];
  touchDevice(manifest, device);

  if (current?.hash === hash) {
    await writeJson(MANIFEST, manifest, UI);
    return { status: 'unchanged', counts };
  }
  const { name, createdAt } = await writeSnapshot('extensions', 'backup', device, list, hash, counts);
  manifest.data.extensions[device.id] = { latest: name, hash, counts, createdAt };
  await writeJson(MANIFEST, manifest, UI);
  await prune('extensions', manifest);
  return { status: 'saved', counts, createdAt };
}

/** Back up every data type. `force` only affects the bookmarks shrink check. */
export async function backupAll({ force = false } = {}) {
  return exclusive(async () => {
    const device = await getDevice();
    const extensions = await backupExtensionsInner(device);
    const bookmarks = await backupBookmarksInner(device, { force });
    return { bookmarks, extensions };
  });
}

export async function getBackupStatus() {
  const manifest = await readManifest();
  const device = await getDevice();
  const b = manifest.data.bookmarks;
  return {
    bookmarks: b ? { ...b, deviceName: deviceName(manifest, b.deviceId) } : null,
    extensions: Object.entries(manifest.data.extensions ?? {}).map(([id, e]) => ({
      ...e,
      deviceName: deviceName(manifest, id),
      thisDevice: id === device.id,
    })),
  };
}

/** Snapshots of a type: latest backup(s) first, other backups next, safety copies last. */
export async function listSnapshots({ type }) {
  const manifest = await readManifest();
  const latest = protectedNames(manifest, type);
  const snaps = (await listSnapshotFiles(type)).map((f) => ({
    id: f.id,
    kind: f.kind,
    modifiedTime: f.modifiedTime,
    latest: latest.has(f.name),
    deviceName: deviceName(manifest, f.devicePrefix),
  }));
  // Safety copies are newer than the backup after any restore, so plain
  // newest-first order would preselect a safety copy instead of the backup.
  const rank = (s) => (s.latest ? 0 : s.kind === 'backup' ? 1 : 2);
  return snaps.sort((a, b) => rank(a) - rank(b)); // stable: keeps newest-first within a group
}

// ---------- bookmarks restore ----------

export async function previewRestore({ snapshotId, mode }) {
  const s = await loadSnapshot('bookmarks', snapshotId);
  const stats = await applyBookmarks(s.data, mode, { dryRun: true });
  return { stats, snapshot: { kind: s.kind, createdAt: s.createdAt, device: s.device?.name, counts: s.counts } };
}

export async function applyRestore({ snapshotId, mode }) {
  return exclusive(async () => {
    const s = await loadSnapshot('bookmarks', snapshotId);

    // Safety copy of what's about to change (import only adds a folder, so it's skipped).
    let safety = null;
    if (mode !== 'import') {
      const roots = await collectBookmarks();
      const counts = countRoots(roots);
      if (total(counts) > 0) {
        safety = (await writeSnapshot('bookmarks', 'pre-restore', await getDevice(), roots, await sha256(roots), counts))
          .createdAt;
      }
    }

    const stats = await applyBookmarks(s.data, mode);
    if (safety) await prune('bookmarks', await readManifest());
    return { stats, safety };
  });
}

// ---------- extensions restore ----------

export async function compareExtensionSnapshot({ snapshotId }) {
  const s = await loadSnapshot('extensions', snapshotId);
  return { ...(await compareExtensions(s.data)), snapshot: { createdAt: s.createdAt, device: s.device?.name } };
}

export async function applyExtensionSnapshotStates({ snapshotId }) {
  return exclusive(async () => applyExtensionStates((await loadSnapshot('extensions', snapshotId)).data));
}

// ---------- debug / testing ----------

/** Delete all local bookmarks, after saving a "pre-wipe" copy to Drive. */
export async function wipeLocalBookmarks() {
  return exclusive(async () => {
    const roots = await collectBookmarks();
    const counts = countRoots(roots);
    if (total(counts) === 0) return { removed: 0, safety: null };
    const safety = (await writeSnapshot('bookmarks', 'pre-wipe', await getDevice(), roots, await sha256(roots), counts))
      .createdAt;
    const removed = await clearBookmarks();
    await prune('bookmarks', await readManifest());
    return { removed, safety };
  });
}

/** Delete every file BSyncer stored in Drive (manifest, all snapshots). */
export async function wipeDriveData() {
  return exclusive(async () => {
    const files = await listAll(UI);
    for (const f of files) await deleteFile(f.id, UI);
    return { deleted: files.length };
  });
}
