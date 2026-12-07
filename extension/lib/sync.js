// Backup / restore / auto-sync orchestration on top of Drive appDataFolder.
//
// Drive layout:
//   manifest.json
//     devices:          { [deviceId]: { name, type, lastSeen } }
//     data.bookmarks:   { latest, hash, counts, createdAt, deviceId }       newest regular backup
//     data.syncSaves:   { [syncId]: { createdAt, createdBy, head: { file, hash, counts, updatedAt, deviceId } } }
//     data.extensions:  { [deviceId]: { latest, hash, counts, createdAt } } one list per device
//   snapshots/<type>/<iso>_<kind>_<dev8>.json      fixed copies
//     kind = backup       manual backup (kept until the user deletes it)
//     kind = auto         automatic backup (browser close/start); limited per device or overall
//     kind = pre-restore  copy of local bookmarks taken right before a restore
//     kind = pre-wipe     copy taken right before the debug "delete local bookmarks"
//   syncs/<syncId>/<iso>_<dev8>.json               versions of an auto-sync save (head + a few older)
//
// Auto-sync is per save: a save created with "Auto-sync" ticked is a live copy that every
// following device keeps up to date. Regular backups are never changed by sync.
//
// Local auto-sync state (chrome.storage.local):
//   autoSync:           { enabled, syncId, base: { hash }, lastSync, lastResult, lastError, paused }
//   autoSyncBaseRoots:  the bookmark tree as of the last sync (the "base" for three-way apply)
import { getDevice, updateDevice, setDeviceIdentity } from './device.js';
import { collectBookmarks, applyBookmarks, applyThreeWay, clearBookmarks, countRoots } from './bookmarks.js';
import { collectExtensions, countExtensions, hashInput, compareExtensions, applyExtensionStates } from './extensions.js';
import { readJson, writeJson, createJson, listAll, readJsonById, deleteFile } from './drive.js';
import { getSettings } from './settings.js';

const FORMAT = 1;
const MANIFEST = 'manifest.json';
// Safety copies kept per kind. Manual backups aren't pruned; automatic ones follow the settings.
const KEEP_SAFETY = { 'pre-restore': 5, 'pre-wipe': 5 };
const BACKUP_KINDS = new Set(['backup', 'auto']);
const KEEP_SYNC_VERSIONS = 5;
const SYNC_PREFIX = 'syncs/';
const SYNC_REF = 'sync:'; // snapshot ids of the form "sync:<syncId>" refer to an auto-sync save's head
// Ask before a bookmarks backup / sync push that would shrink the stored copy below
// this fraction (protects the cloud copy from an empty browser or a mass deletion).
const SHRINK_CONFIRM_RATIO = 0.5;
const SYNC_KEY = 'autoSync';
const BASE_ROOTS_KEY = 'autoSyncBaseRoots';

// Auth mode for Drive calls of the running operation. User-initiated actions may show
// the Google sign-in window; background (auto-sync) runs must not.
const UI = { interactive: true };
const BACKGROUND = { interactive: false };
let auth = UI;

let busy = false;
let applyingRemote = false;
let applyEndedAt = 0;
// Bookmark events can be delivered a moment after the write that caused them.
const APPLY_GRACE_MS = 3000;
/** True while (or just after) sync writes bookmarks itself, so change listeners can ignore it. */
export const isApplyingRemote = () => applyingRemote || Date.now() - applyEndedAt < APPLY_GRACE_MS;

async function exclusive(fn, mode = UI) {
  if (busy) throw new Error('Another backup/restore/sync is still running');
  busy = true;
  auth = mode;
  try {
    return await fn();
  } finally {
    busy = false;
    auth = UI;
  }
}

const total = (c) => (c?.bookmarks ?? 0) + (c?.folders ?? 0);
const prefix = (type) => `snapshots/${type}/`;
const now = () => new Date().toISOString();

async function sha256(value) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readManifest() {
  const m = (await readJson(MANIFEST, auth)) ?? { format: FORMAT, devices: {}, data: {} };
  m.devices ??= {};
  m.data ??= {};
  m.data.syncSaves ??= {};
  return m;
}

/**
 * Read-modify-write of the manifest. Re-reads it right before writing so changes other
 * devices made meanwhile aren't overwritten by a stale copy (Drive has no atomic
 * compare-and-swap, so this narrows the window rather than closing it).
 * `mutate(manifest)` may return false to cancel the write. Returns the written manifest,
 * or null if cancelled.
 */
async function commitManifest(mutate) {
  const manifest = await readManifest();
  if ((await mutate(manifest)) === false) return null;
  await writeJson(MANIFEST, manifest, auth);
  return manifest;
}

function touchDevice(manifest, device) {
  manifest.devices[device.id] = { name: device.name, lastSeen: now() };
}

// ---------- retention policy (shared by all devices, stored in the manifest) ----------

/** Automatic-backup retention from Drive, falling back to this browser's settings. */
async function retentionPolicy(manifest) {
  const local = await getSettings();
  const shared = manifest?.settings?.retention ?? {};
  return {
    autoBackupLimit: shared.autoBackupLimit ?? local.autoBackupLimit,
    autoBackupLimitScope: shared.autoBackupLimitScope ?? local.autoBackupLimitScope,
  };
}

export async function getSharedRetention() {
  return retentionPolicy(await readManifest());
}

/** Store the retention policy in Drive so every device prunes the same way. */
export async function setSharedRetention({ autoBackupLimit, autoBackupLimitScope }) {
  return exclusive(async () => {
    const m = await commitManifest((m) => {
      m.settings ??= {};
      m.settings.retention = { autoBackupLimit, autoBackupLimitScope, updatedAt: now() };
    });
    return m.settings.retention;
  });
}

const deviceName = (manifest, idOrPrefix) =>
  Object.entries(manifest.devices).find(([id]) => id.startsWith(idOrPrefix ?? '\0'))?.[1].name ?? idOrPrefix;

// Names the manifest points to; never pruned.
function protectedNames(manifest, type) {
  if (type === 'bookmarks') return new Set([manifest.data.bookmarks?.latest].filter(Boolean));
  if (type === 'extensions') return new Set(Object.values(manifest.data.extensions ?? {}).map((e) => e.latest));
  return new Set();
}

const deviceInfo = (device) => ({ id: device.id, name: device.name });

// Time-sortable, unique part of a file name: ISO time plus a random suffix, because Drive
// allows duplicate names and two files written in the same millisecond would otherwise
// be indistinguishable when read back by name.
const fileStamp = (iso) => `${iso.replace(/:/g, '-')}.${crypto.randomUUID().slice(0, 4)}`;

async function writeSnapshot(type, kind, device, data, hash, counts) {
  const createdAt = now();
  const name = `${prefix(type)}${fileStamp(createdAt)}_${kind}_${device.id.slice(0, 8)}.json`;
  await createJson(name, { format: FORMAT, type, kind, createdAt, device: deviceInfo(device), hash, counts, data }, auth);
  return { name, createdAt };
}

function parseSnapshotName(type, name) {
  const m = name.slice(prefix(type).length).match(/^(.+)_([a-z-]+)_([0-9a-f]{8})\.json$/);
  return m ? { kind: m[2], devicePrefix: m[3] } : null;
}

async function listSnapshotFiles(type) {
  const files = await listAll(auth);
  return files
    .filter((f) => f.name.startsWith(prefix(type)))
    .map((f) => ({ ...f, ...parseSnapshotName(type, f.name) }))
    .filter((f) => f.kind)
    .sort((a, b) => b.name.localeCompare(a.name)); // newest first (ISO names sort by time)
}

/**
 * Retention: safety copies per kind (KEEP_SAFETY), automatic backups by the
 * "autoBackupLimit" setting — per device, or across all devices. Manual backups are
 * kept until the user deletes them. Files the manifest points to are never pruned.
 */
async function prune(type, manifest) {
  const keep = protectedNames(manifest, type);
  const { autoBackupLimit, autoBackupLimitScope } = await retentionPolicy(manifest);
  const seen = {};
  for (const f of await listSnapshotFiles(type)) {
    let group;
    let limit;
    if (f.kind === 'auto') {
      group = autoBackupLimitScope === 'global' ? 'auto' : `auto:${f.devicePrefix}`;
      limit = autoBackupLimit;
    } else if (KEEP_SAFETY[f.kind]) {
      group = f.kind;
      limit = KEEP_SAFETY[f.kind];
    } else {
      continue;
    }
    seen[group] = (seen[group] ?? 0) + 1;
    if (seen[group] > limit && !keep.has(f.name)) await deleteFile(f.id, auth);
  }
}

function checkSnapshot(s, type) {
  if (s?.type !== type) throw new Error(`Not a ${type} snapshot`);
  if (s.format > FORMAT) throw new Error('Snapshot was made by a newer BSyncer version');
  s.data ??= s.roots; // bookmark snapshots before 2026-12-07 stored the tree as "roots"
  if (!s.data) throw new Error('Snapshot has no data');
  return s;
}

const loadSnapshot = async (type, id) => checkSnapshot(await readJsonById(id, auth), type);
const loadSnapshotByName = async (type, name) => checkSnapshot(await readJson(name, auth), type);

/** A bookmarks source picked in the popup: a snapshot file id, or "sync:<syncId>". */
async function loadBookmarkSource(id) {
  if (!id?.startsWith(SYNC_REF)) return loadSnapshot('bookmarks', id);
  const save = (await readManifest()).data.syncSaves[id.slice(SYNC_REF.length)];
  if (!save?.head) throw new Error('That auto-sync save no longer exists');
  return loadSnapshotByName('bookmarks', save.head.file);
}

// ---------- auto-sync saves ----------

// How long to wait before checking that our new head wasn't overwritten by another device
// writing at nearly the same moment. Tests shorten it.
let verifyDelayMs = 2000;
export function _setVerifyDelayForTests(ms) {
  verifyDelayMs = ms;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Write a new version of an auto-sync save and make it the head.
 * `expectHead`: the head file this push is based on (null for a new or empty save). If the
 * head in Drive is no longer that file, another device pushed meanwhile; nothing is
 * committed and 'conflict' is returned so the caller can pull their changes and retry.
 * After committing, the head is re-checked once more after a short delay to catch a write
 * that landed at nearly the same moment.
 */
async function writeSyncVersion(syncId, device, roots, hash, counts, { expectHead, isNew = false }) {
  const createdAt = now();
  const file = `${SYNC_PREFIX}${syncId}/${fileStamp(createdAt)}_${device.id.slice(0, 8)}.json`;
  await createJson(
    file,
    { format: FORMAT, type: 'bookmarks', kind: 'sync', syncId, createdAt, device: deviceInfo(device), hash, counts, data: roots },
    auth,
  );

  const committed = await commitManifest((m) => {
    const existing = m.data.syncSaves[syncId];
    if (!isNew && !existing) throw new Error('The auto-sync save no longer exists in Drive');
    if (!isNew && (existing.head?.file ?? null) !== (expectHead ?? null)) return false;
    const save = existing ?? { createdAt, createdBy: device.id };
    save.head = { file, hash, counts, updatedAt: createdAt, deviceId: device.id };
    m.data.syncSaves[syncId] = save;
    touchDevice(m, device);
  });
  if (!committed) return { status: 'conflict', file };

  if (!isNew) {
    await sleep(verifyDelayMs);
    const head = (await readManifest()).data.syncSaves[syncId]?.head;
    if (head?.file !== file) return { status: 'conflict', file };
  }

  // Keep the head and a few older versions for recovery.
  const versions = (await listAll(auth))
    .filter((f) => f.name.startsWith(`${SYNC_PREFIX}${syncId}/`))
    .sort((a, b) => b.name.localeCompare(a.name));
  for (const f of versions.slice(KEEP_SYNC_VERSIONS)) if (f.name !== file) await deleteFile(f.id, auth);
  return { status: 'committed', file };
}

export async function getSyncState() {
  return (await chrome.storage.local.get(SYNC_KEY))[SYNC_KEY] ?? { enabled: false };
}

async function setSyncState(patch) {
  const state = { ...(await getSyncState()), ...patch };
  await chrome.storage.local.set({ [SYNC_KEY]: state });
  return state;
}

/** Enabled and pointing at a save (state from before per-save sync counts as off). */
const isSyncing = (state) => !!(state.enabled && state.syncId);

async function adoptBase(roots, hash) {
  await chrome.storage.local.set({ [BASE_ROOTS_KEY]: roots });
  await setSyncState({ base: { hash }, lastSync: now(), lastError: null, paused: null });
}

async function withApplying(fn) {
  applyingRemote = true;
  try {
    return await fn();
  } finally {
    applyingRemote = false;
    applyEndedAt = Date.now();
  }
}

// ---------- backup ----------

async function backupBookmarksInner(device, { force, kind = 'backup' }) {
  const roots = await collectBookmarks();
  const counts = countRoots(roots);
  const hash = await sha256(roots);
  const manifest = await readManifest();
  const current = manifest.data.bookmarks;

  if (current?.hash === hash) {
    await commitManifest((m) => touchDevice(m, device));
    return { status: 'unchanged', counts };
  }
  if (!force && current && total(counts) < total(current.counts) * SHRINK_CONFIRM_RATIO) {
    return { status: 'confirm', local: counts, remote: current.counts, remoteDevice: deviceName(manifest, current.deviceId) };
  }
  const { name, createdAt } = await writeSnapshot('bookmarks', kind, device, roots, hash, counts);
  const written = await commitManifest((m) => {
    m.data.bookmarks = { latest: name, hash, counts, createdAt, deviceId: device.id };
    touchDevice(m, device);
  });
  await prune('bookmarks', written);
  return { status: 'saved', counts, createdAt };
}

async function backupExtensionsInner(device, { kind = 'backup' } = {}) {
  const list = await collectExtensions();
  const counts = countExtensions(list);
  const hash = await sha256(hashInput(list));
  const manifest = await readManifest();
  const current = manifest.data.extensions?.[device.id];

  if (current?.hash === hash) {
    await commitManifest((m) => touchDevice(m, device));
    return { status: 'unchanged', counts };
  }
  const { name, createdAt } = await writeSnapshot('extensions', kind, device, list, hash, counts);
  const written = await commitManifest((m) => {
    m.data.extensions ??= {};
    m.data.extensions[device.id] = { latest: name, hash, counts, createdAt };
    touchDevice(m, device);
  });
  await prune('extensions', written);
  return { status: 'saved', counts, createdAt };
}

/** `force` skips the "much smaller than the stored backup" check. */
export async function backupBookmarks({ force = false } = {}) {
  return exclusive(async () => backupBookmarksInner(await getDevice(), { force }));
}

export async function backupExtensions() {
  return exclusive(async () => backupExtensionsInner(await getDevice()));
}

const AUTO_BACKUP_KEY = 'lastAutoBackup';

/**
 * Automatic backup of bookmarks and extensions (browser close / start). Never shows a
 * sign-in window, skips unchanged data, and doesn't overwrite a much larger stored
 * bookmarks backup. Outcome is kept in local storage for the popup.
 */
export async function autoBackup({ trigger }) {
  if (busy) return { status: 'busy' };
  let result;
  try {
    result = await exclusive(async () => {
      const device = await getDevice();
      const extensions = await backupExtensionsInner(device, { kind: 'auto' });
      const bookmarks = await backupBookmarksInner(device, { force: false, kind: 'auto' });
      return { status: 'done', bookmarks: bookmarks.status, extensions: extensions.status };
    }, BACKGROUND);
  } catch (err) {
    result = { status: 'error', error: String(err?.message || err) };
  }
  await chrome.storage.local.set({ [AUTO_BACKUP_KEY]: { at: now(), trigger, ...result } });
  return result;
}

export async function getLastAutoBackup() {
  return (await chrome.storage.local.get(AUTO_BACKUP_KEY))[AUTO_BACKUP_KEY] ?? null;
}

export async function getBackupStatus() {
  const manifest = await readManifest();
  const device = await getDevice();
  const state = await getSyncState();
  const b = manifest.data.bookmarks;
  const save = isSyncing(state) ? manifest.data.syncSaves[state.syncId] : null;
  return {
    bookmarks: b ? { ...b, deviceName: deviceName(manifest, b.deviceId) } : null,
    extensions: Object.entries(manifest.data.extensions ?? {}).map(([id, e]) => ({
      ...e,
      deviceName: deviceName(manifest, id),
      thisDevice: id === device.id,
    })),
    autoSync: state,
    syncSave: save
      ? {
          syncId: state.syncId,
          createdAt: save.createdAt,
          createdBy: deviceName(manifest, save.createdBy),
          updatedAt: save.head?.updatedAt,
          updatedBy: deviceName(manifest, save.head?.deviceId),
          counts: save.head?.counts,
        }
      : null,
    syncSaveMissing: isSyncing(state) && !save,
  };
}

/**
 * Restore sources of a type. For bookmarks: auto-sync saves first, then backups
 * (latest first), then safety copies.
 */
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
  const rank = (s) => (s.latest ? 0 : BACKUP_KINDS.has(s.kind) ? 1 : 2);
  snaps.sort((a, b) => rank(a) - rank(b)); // stable: keeps newest-first within a group
  if (type !== 'bookmarks') return snaps;

  const state = await getSyncState();
  const saves = Object.entries(manifest.data.syncSaves)
    .filter(([, s]) => s.head)
    .map(([syncId, s]) => ({
      id: `${SYNC_REF}${syncId}`,
      kind: 'sync',
      modifiedTime: s.head.updatedAt,
      createdAt: s.createdAt,
      deviceName: deviceName(manifest, s.createdBy),
      following: isSyncing(state) && state.syncId === syncId,
    }))
    .sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
  return [...saves, ...snaps];
}

// ---------- bookmarks restore ----------

export async function previewRestore({ snapshotId, mode }) {
  const s = await loadBookmarkSource(snapshotId);
  const stats = await applyBookmarks(s.data, mode, { dryRun: true });
  return { stats, snapshot: { kind: s.kind, createdAt: s.createdAt, device: s.device?.name, counts: s.counts } };
}

export async function applyRestore({ snapshotId, mode }) {
  return exclusive(async () => {
    const s = await loadBookmarkSource(snapshotId);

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

    // A restore is a deliberate local change; with auto-sync on it is pushed like any other.
    const stats = await applyBookmarks(s.data, mode);
    if (safety) await prune('bookmarks', await readManifest());
    return { stats, safety };
  });
}

// ---------- auto-sync ----------

/**
 * One sync round against the followed auto-sync save:
 *  1. pull — if the save changed since our base, apply its changes locally (three-way)
 *  2. push — if `allowPush` and local differs from the base, write local as the save's new head
 * `allowPush` is false while a deletion is waiting out its delay; pulls still happen.
 * Returns status 'conflict' when another device pushed while this one was pushing; the
 * base is left at the pulled head, so local changes stay "pending" for the next round.
 */
async function syncRound({ allowPush, force }) {
  const state = await getSyncState();
  const device = await getDevice();
  const save = (await readManifest()).data.syncSaves[state.syncId];
  if (!save) throw new Error('The auto-sync save this device follows no longer exists in Drive');
  const head = save.head;
  let baseRoots = (await chrome.storage.local.get(BASE_ROOTS_KEY))[BASE_ROOTS_KEY] ?? {};
  let baseHash = state.base?.hash ?? null;
  let pulled = null;

  if (head && head.hash !== baseHash) {
    const remote = await loadSnapshotByName('bookmarks', head.file);
    pulled = await withApplying(() => applyThreeWay(baseRoots, remote.data));
    baseRoots = remote.data;
    baseHash = head.hash;
    await adoptBase(baseRoots, baseHash);
  }

  const roots = await collectBookmarks();
  const hash = await sha256(roots);
  if (hash === baseHash) {
    await setSyncState({ lastSync: now(), lastError: null, paused: null });
    return { status: pulled ? 'pulled' : 'up-to-date', pulled };
  }
  if (!allowPush) return { status: 'push-waiting', pulled };

  const counts = countRoots(roots);
  const baseCounts = countRoots(baseRoots);
  if (!force && total(counts) < total(baseCounts) * SHRINK_CONFIRM_RATIO) {
    const paused = { at: now(), local: counts, remote: baseCounts };
    await setSyncState({ paused });
    return { status: 'paused', pulled, paused };
  }

  const written = await writeSyncVersion(state.syncId, device, roots, hash, counts, { expectHead: head?.file ?? null });
  if (written.status === 'conflict') return { status: 'conflict', pulled };
  await adoptBase(roots, hash);
  return { status: 'pushed', pulled, counts };
}

const MAX_SYNC_ROUNDS = 3;

const addStats = (a, b) =>
  !a ? b : !b ? a : Object.fromEntries(Object.keys({ ...a, ...b }).map((k) => [k, (a[k] ?? 0) + (b[k] ?? 0)]));

/** Sync rounds until one isn't interrupted by another device's push (at most 3). */
async function syncInner(opts) {
  let pulled = null;
  for (let round = 1; round <= MAX_SYNC_ROUNDS; round++) {
    const result = await syncRound(opts);
    pulled = addStats(pulled, result.pulled);
    if (result.status !== 'conflict') return { ...result, pulled, rounds: round };
  }
  throw new Error('Another device kept updating the auto-sync save at the same time; try again in a moment');
}

/** Background or manual sync round. Records the outcome in the sync state. */
export async function syncNow({ allowPush = true, force = false, interactive = false } = {}) {
  if (!isSyncing(await getSyncState())) return { status: 'disabled' };
  if (busy) return { status: 'busy' }; // a manual action is running; caller retries later
  try {
    const result = await exclusive(() => syncInner({ allowPush, force }), interactive ? UI : BACKGROUND);
    await setSyncState({ lastResult: { at: now(), ...result } });
    return result;
  } catch (err) {
    await setSyncState({ lastError: { at: now(), message: String(err?.message || err) } });
    throw err;
  }
}

/** Create a new auto-sync save from this browser's bookmarks; this device follows it. */
export async function createSyncSave() {
  return exclusive(async () => {
    const device = await getDevice();
    const roots = await collectBookmarks();
    const counts = countRoots(roots);
    const hash = await sha256(roots);
    const syncId = crypto.randomUUID().slice(0, 8);
    await writeSyncVersion(syncId, device, roots, hash, counts, { isNew: true });
    await setSyncState({ enabled: true, syncId, paused: null, lastError: null, lastResult: null });
    await adoptBase(roots, hash);
    return { syncId, counts };
  });
}

/**
 * Follow an existing auto-sync save. Joining only ever adds bookmarks here: syncing from
 * an empty base merges the save in as additions, then the union is pushed back.
 */
export async function followSyncSave({ snapshotId }) {
  if (!snapshotId?.startsWith(SYNC_REF)) throw new Error('Pick an auto-sync save to follow');
  const syncId = snapshotId.slice(SYNC_REF.length);
  return exclusive(async () => {
    await chrome.storage.local.set({ [BASE_ROOTS_KEY]: {} });
    await setSyncState({ enabled: true, syncId, base: null, paused: null, lastError: null, lastResult: null });
    try {
      const result = await syncInner({ allowPush: true, force: true });
      await setSyncState({ lastResult: { at: now(), ...result } });
      return result;
    } catch (err) {
      await setSyncState({ enabled: false });
      throw err;
    }
  });
}

/** Stop following; local bookmarks and the save in Drive stay as they are. */
export async function stopSync() {
  return setSyncState({ enabled: false, paused: null, lastError: null });
}

// ---------- device identity ----------

/** Rename this device locally and in Drive. If Drive can't be reached, the name goes up with the next upload. */
export async function renameDevice({ name }) {
  const device = await updateDevice({ name });
  try {
    await exclusive(() => commitManifest((m) => touchDevice(m, device)));
    return { device, saved: 'drive' };
  } catch (err) {
    return { device, saved: 'local', error: String(err?.message || err) };
  }
}

/** Number of files in Drive made by a device (backups, safety copies, auto-sync versions). */
const filesByDevice = (files, deviceId) => files.filter((f) => f.name.endsWith(`_${deviceId.slice(0, 8)}.json`)).length;

/** Other devices known in Drive, for "Same device as…". Most recently seen first. */
export async function listOtherDevices() {
  const manifest = await readManifest();
  const me = await getDevice();
  const files = await listAll(auth);
  return Object.entries(manifest.devices)
    .filter(([id]) => id !== me.id)
    .map(([id, d]) => ({
      id,
      name: d.name,
      lastSeen: d.lastSeen ?? null,
      files: filesByDevice(files, id),
      hasExtensions: !!manifest.data.extensions?.[id],
    }))
    .sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? ''));
}

/**
 * Take over an existing device's identity: from now on this browser's backups, extension
 * list and automatic-backup limit count as that device's. This browser's previous id is
 * removed from the device list if nothing in Drive refers to it.
 */
export async function adoptDevice({ deviceId }) {
  return exclusive(async () => {
    const manifest = await readManifest();
    const target = manifest.devices[deviceId];
    if (!target) throw new Error('That device is no longer listed in Drive');
    const previous = await getDevice();
    if (previous.id === deviceId) return { device: previous, removedPrevious: false };

    const files = await listAll(auth);
    const referenced =
      filesByDevice(files, previous.id) > 0 ||
      !!manifest.data.extensions?.[previous.id] ||
      manifest.data.bookmarks?.deviceId === previous.id ||
      Object.values(manifest.data.syncSaves).some((s) => s.createdBy === previous.id || s.head?.deviceId === previous.id);

    const device = await setDeviceIdentity({ id: deviceId, name: target.name });
    await commitManifest((m) => {
      if (!referenced) delete m.devices[previous.id];
      touchDevice(m, device);
    });
    return { device, removedPrevious: !referenced };
  });
}

// ---------- deleting backups ----------

/** Point a manifest entry at the newest remaining backup file, or drop it. */
async function repoint(type, files, pick) {
  const next = files.filter((f) => BACKUP_KINDS.has(f.kind) && pick(f))[0]; // newest first
  if (!next) return null;
  const s = await loadSnapshot(type, next.id);
  return { latest: next.name, hash: s.hash, counts: s.counts, createdAt: s.createdAt, deviceId: s.device?.id };
}

/**
 * Everything BSyncer keeps in Drive, one row per backup file, and one row per
 * auto-sync save (covering all its versions). Newest first.
 */
export async function listAllBackups() {
  const manifest = await readManifest();
  const state = await getSyncState();
  const files = await listAll(auth);
  const rows = [];

  for (const type of ['bookmarks', 'extensions']) {
    const latest = protectedNames(manifest, type);
    for (const f of files) {
      if (!f.name.startsWith(prefix(type))) continue;
      const p = parseSnapshotName(type, f.name);
      if (!p) continue;
      rows.push({
        id: f.id,
        type,
        kind: p.kind,
        time: f.modifiedTime,
        deviceName: deviceName(manifest, p.devicePrefix),
        size: Number(f.size ?? 0),
        latest: latest.has(f.name),
      });
    }
  }

  for (const [syncId, save] of Object.entries(manifest.data.syncSaves)) {
    const versions = files.filter((f) => f.name.startsWith(`${SYNC_PREFIX}${syncId}/`));
    rows.push({
      id: `${SYNC_REF}${syncId}`,
      type: 'bookmarks',
      kind: 'sync',
      time: save.head?.updatedAt ?? save.createdAt,
      deviceName: deviceName(manifest, save.createdBy),
      size: versions.reduce((sum, f) => sum + Number(f.size ?? 0), 0),
      versions: versions.length,
      counts: save.head?.counts,
      following: isSyncing(state) && state.syncId === syncId,
    });
  }

  return rows.sort((a, b) => (b.time ?? '').localeCompare(a.time ?? ''));
}

/** Delete several backups / auto-sync saves; returns per-item results. */
export async function deleteSnapshots({ items }) {
  return exclusive(async () => {
    const results = [];
    for (const item of items ?? []) {
      try {
        results.push({ ...item, ok: true, ...(await deleteSnapshotInner(item)) });
      } catch (err) {
        results.push({ ...item, ok: false, error: String(err?.message || err) });
      }
    }
    return results;
  });
}

/**
 * Delete a backup or an auto-sync save.
 *  - "sync:<id>": removes every version of that save; devices following it will report
 *    that it no longer exists (this device stops following it)
 *  - a snapshot file: if the manifest pointed at it, it now points at the next newest backup
 */
export async function deleteSnapshot(item) {
  return exclusive(() => deleteSnapshotInner(item));
}

async function deleteSnapshotInner({ type, snapshotId }) {
  const manifest = await readManifest();

  if (snapshotId?.startsWith(SYNC_REF)) {
    const syncId = snapshotId.slice(SYNC_REF.length);
    const versions = (await listAll(auth)).filter((f) => f.name.startsWith(`${SYNC_PREFIX}${syncId}/`));
    for (const f of versions) await deleteFile(f.id, auth);
    await commitManifest((m) => {
      delete m.data.syncSaves[syncId];
    });
    const state = await getSyncState();
    if (state.syncId === syncId) await setSyncState({ enabled: false, syncId: null, paused: null });
    return { deleted: versions.length, kind: 'sync' };
  }

  const files = await listSnapshotFiles(type);
  const file = files.find((f) => f.id === snapshotId);
  if (!file) throw new Error('That backup no longer exists');
  await deleteFile(file.id, auth);
  const rest = files.filter((f) => f.id !== file.id);

  if (type === 'bookmarks' && manifest.data.bookmarks?.latest === file.name) {
    const next = await repoint(type, rest, () => true);
    await commitManifest((m) => {
      if (m.data.bookmarks?.latest !== file.name) return false; // a newer backup arrived meanwhile
      if (next) m.data.bookmarks = next;
      else delete m.data.bookmarks;
    });
  }
  if (type === 'extensions') {
    const entry = Object.entries(manifest.data.extensions ?? {}).find(([, e]) => e.latest === file.name);
    if (entry) {
      const [deviceId] = entry;
      const next = await repoint(type, rest, (f) => deviceId.startsWith(f.devicePrefix));
      await commitManifest((m) => {
        if (m.data.extensions?.[deviceId]?.latest !== file.name) return false;
        if (next) m.data.extensions[deviceId] = { latest: next.latest, hash: next.hash, counts: next.counts, createdAt: next.createdAt };
        else delete m.data.extensions[deviceId];
      });
    }
  }
  return { deleted: 1, kind: file.kind };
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
    const files = await listAll(auth);
    for (const f of files) await deleteFile(f.id, auth);
    return { deleted: files.length };
  });
}
