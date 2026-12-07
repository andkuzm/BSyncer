// Backup / restore orchestration on top of Drive appDataFolder.
//
// Drive layout:
//   manifest.json                              format, devices, pointer to latest backup per data type
//   snapshots/bookmarks/<iso>_<kind>_<dev8>.json
//     kind = backup       regular backup (manifest.latest points to the newest)
//     kind = pre-restore  copy of local bookmarks taken right before a restore
//     kind = pre-wipe     copy taken right before the debug "delete local bookmarks"
import { getDevice } from './device.js';
import { collectBookmarks, applyBookmarks, clearBookmarks, countRoots } from './bookmarks.js';
import { readJson, writeJson, createJson, listAll, readJsonById, deleteFile } from './drive.js';

const FORMAT = 1;
const MANIFEST = 'manifest.json';
const SNAP_PREFIX = 'snapshots/bookmarks/';
const KEEP = { backup: 10, 'pre-restore': 5, 'pre-wipe': 5 };
// Ask before a backup that would shrink the stored bookmarks below this fraction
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

async function sha256(value) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readManifest() {
  return (await readJson(MANIFEST, UI)) ?? { format: FORMAT, devices: {}, data: {} };
}

function touchDevice(manifest, device) {
  manifest.devices[device.id] = { name: device.name, type: device.type, lastSeen: new Date().toISOString() };
}

async function writeSnapshot(kind, device, roots, hash, counts) {
  const createdAt = new Date().toISOString();
  const name = `${SNAP_PREFIX}${createdAt.replace(/:/g, '-')}_${kind}_${device.id.slice(0, 8)}.json`;
  await createJson(
    name,
    {
      format: FORMAT,
      type: 'bookmarks',
      kind,
      createdAt,
      device: { id: device.id, name: device.name, type: device.type },
      hash,
      counts,
      roots,
    },
    UI,
  );
  return { name, createdAt };
}

function parseSnapshotName(name) {
  const m = name.slice(SNAP_PREFIX.length).match(/^(.+)_([a-z-]+)_([0-9a-f]{8})\.json$/);
  return m ? { kind: m[2], devicePrefix: m[3] } : null;
}

async function listSnapshotFiles() {
  const files = await listAll(UI);
  return files
    .filter((f) => f.name.startsWith(SNAP_PREFIX))
    .map((f) => ({ ...f, ...parseSnapshotName(f.name) }))
    .filter((f) => f.kind)
    .sort((a, b) => b.name.localeCompare(a.name)); // newest first (ISO names sort by time)
}

async function prune(manifest) {
  const seen = {};
  for (const f of await listSnapshotFiles()) {
    seen[f.kind] = (seen[f.kind] ?? 0) + 1;
    if (seen[f.kind] > (KEEP[f.kind] ?? 10) && f.name !== manifest.data.bookmarks?.latest) {
      await deleteFile(f.id, UI);
    }
  }
}

export async function backupBookmarks({ force = false } = {}) {
  return exclusive(async () => {
    const device = await getDevice();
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
      return {
        status: 'confirm',
        local: counts,
        remote: current.counts,
        remoteDevice: manifest.devices[current.deviceId]?.name ?? 'another device',
      };
    }

    const { name, createdAt } = await writeSnapshot('backup', device, roots, hash, counts);
    manifest.data.bookmarks = { latest: name, hash, counts, createdAt, deviceId: device.id };
    await writeJson(MANIFEST, manifest, UI);
    await prune(manifest);
    return { status: 'saved', counts, createdAt };
  });
}

export async function getBackupStatus() {
  const manifest = await readManifest();
  const b = manifest.data.bookmarks;
  return b ? { ...b, deviceName: manifest.devices[b.deviceId]?.name ?? 'unknown device' } : null;
}

export async function listSnapshots() {
  const manifest = await readManifest();
  const devices = Object.entries(manifest.devices);
  const snaps = (await listSnapshotFiles()).map((f) => ({
    id: f.id,
    kind: f.kind,
    modifiedTime: f.modifiedTime,
    latest: f.name === manifest.data.bookmarks?.latest,
    deviceName: devices.find(([id]) => id.startsWith(f.devicePrefix))?.[1].name ?? f.devicePrefix,
  }));
  // Latest backup first, then other backups, then safety copies (each newest first).
  // Safety copies are newer than the backup after any restore, so plain
  // newest-first order would preselect a safety copy instead of the backup.
  const rank = (s) => (s.latest ? 0 : s.kind === 'backup' ? 1 : 2);
  return snaps.sort((a, b) => rank(a) - rank(b)); // stable: keeps newest-first within a group
}

async function loadSnapshot(id) {
  const s = await readJsonById(id, UI);
  if (s?.type !== 'bookmarks' || !s.roots) throw new Error('Not a bookmarks snapshot');
  if (s.format > FORMAT) throw new Error('Snapshot was made by a newer BSyncer version');
  return s;
}

export async function previewRestore({ snapshotId, mode }) {
  const s = await loadSnapshot(snapshotId);
  const stats = await applyBookmarks(s.roots, mode, { dryRun: true });
  return { stats, snapshot: { kind: s.kind, createdAt: s.createdAt, device: s.device?.name, counts: s.counts } };
}

export async function applyRestore({ snapshotId, mode }) {
  return exclusive(async () => {
    const s = await loadSnapshot(snapshotId);

    // Safety copy of what's about to change (import only adds a folder, so it's skipped).
    let safety = null;
    if (mode !== 'import') {
      const roots = await collectBookmarks();
      const counts = countRoots(roots);
      if (total(counts) > 0) {
        safety = (await writeSnapshot('pre-restore', await getDevice(), roots, await sha256(roots), counts)).createdAt;
      }
    }

    const stats = await applyBookmarks(s.roots, mode);
    if (safety) await prune(await readManifest());
    return { stats, safety };
  });
}

// ---------- debug / testing ----------

/** Delete all local bookmarks, after saving a "pre-wipe" copy to Drive. */
export async function wipeLocalBookmarks() {
  return exclusive(async () => {
    const roots = await collectBookmarks();
    const counts = countRoots(roots);
    if (total(counts) === 0) return { removed: 0, safety: null };
    const safety = (await writeSnapshot('pre-wipe', await getDevice(), roots, await sha256(roots), counts)).createdAt;
    const removed = await clearBookmarks();
    await prune(await readManifest());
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
