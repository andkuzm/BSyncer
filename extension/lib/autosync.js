// Auto-sync scheduling: bookmark change listeners, alarms, settings, toolbar badge.
//
// Timing rules (all configurable in the options page):
//   - any local change      → push after `addDelaySec` (debounced: each change restarts it)
//   - a local deletion      → push no earlier than `deleteDelayMin` after the LAST deletion
//                              (pending additions wait too; a push is always the full tree)
//   - only if `pullEnabled` (off by default):
//       every `pullIntervalMin` and on browser startup → pull changes from other devices
//       (pushes too unless a deletion is waiting)
//   Otherwise other devices' changes arrive on "Sync now", or together with this device's
//   own uploads (a push always pulls first, so it never overwrites other devices' changes).
// Alarms are used instead of timers because the service worker can be stopped at any time.
import { getSyncState, syncNow, isApplyingRemote } from './sync.js';

// Following an auto-sync save (state from before per-save sync has no syncId and counts as off).
const isSyncing = (state) => !!(state.enabled && state.syncId);

const SETTINGS_KEY = 'settings';
const DELETION_KEY = 'autoSyncLastDeletionAt';
const PUSH_AT_KEY = 'autoSyncPushAt';
const PUSH_ALARM = 'bsyncer-push';
const PULL_ALARM = 'bsyncer-pull';
const BUSY_RETRY_MS = 60_000;

export const DEFAULT_SETTINGS = { addDelaySec: 30, deleteDelayMin: 5, pullEnabled: false, pullIntervalMin: 5 };
// chrome.alarms fire at most every 30 s.
const LIMITS = { addDelaySec: [30, 3600], deleteDelayMin: [0.5, 1440], pullIntervalMin: [1, 1440] };

export async function getSettings() {
  const stored = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] ?? {};
  return { ...DEFAULT_SETTINGS, ...stored };
}

export async function saveSettings(input) {
  const settings = await getSettings();
  for (const [key, [min, max]] of Object.entries(LIMITS)) {
    const v = Number(input?.[key]);
    if (Number.isFinite(v)) settings[key] = Math.min(max, Math.max(min, v));
  }
  if (typeof input?.pullEnabled === 'boolean') settings.pullEnabled = input.pullEnabled;
  await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  await ensureAlarms();
  return settings;
}

// ---------- badge ----------

async function updateBadge() {
  const state = await getSyncState();
  const problem = isSyncing(state) && (state.paused || state.lastError);
  await chrome.action.setBadgeText({ text: problem ? '!' : '' });
  if (problem) await chrome.action.setBadgeBackgroundColor({ color: '#c2410c' });
}

// ---------- scheduling ----------

async function deletionPending(settings) {
  const { [DELETION_KEY]: at } = await chrome.storage.local.get(DELETION_KEY);
  return at && Date.now() < at + settings.deleteDelayMin * 60_000 ? at : null;
}

async function schedulePush(atLeastMs) {
  const settings = await getSettings();
  const { [DELETION_KEY]: deletedAt } = await chrome.storage.local.get(DELETION_KEY);
  let when = Date.now() + Math.max(atLeastMs ?? 0, settings.addDelaySec * 1000);
  if (deletedAt) when = Math.max(when, deletedAt + settings.deleteDelayMin * 60_000);
  await chrome.alarms.create(PUSH_ALARM, { when });
  await chrome.storage.local.set({ [PUSH_AT_KEY]: when });
}

export async function ensureAlarms() {
  const state = await getSyncState();
  if (!isSyncing(state)) {
    await chrome.alarms.clear(PUSH_ALARM);
    await chrome.alarms.clear(PULL_ALARM);
    await chrome.storage.local.remove([PUSH_AT_KEY, DELETION_KEY]);
    await updateBadge();
    return;
  }
  const { pullEnabled, pullIntervalMin } = await getSettings();
  const existing = await chrome.alarms.get(PULL_ALARM);
  if (!pullEnabled) {
    if (existing) await chrome.alarms.clear(PULL_ALARM);
  } else if (!existing || existing.periodInMinutes !== pullIntervalMin) {
    await chrome.alarms.create(PULL_ALARM, { delayInMinutes: pullIntervalMin, periodInMinutes: pullIntervalMin });
  }
  await updateBadge();
}

async function onLocalChange(kind) {
  if (isApplyingRemote()) return; // our own writes during a pull
  if (!isSyncing(await getSyncState())) return;
  if (kind === 'remove') await chrome.storage.local.set({ [DELETION_KEY]: Date.now() });
  await schedulePush();
}

/** Pending push info for the popup. */
export async function getPending() {
  const { [PUSH_AT_KEY]: pushAt, [DELETION_KEY]: deletedAt } = await chrome.storage.local.get([PUSH_AT_KEY, DELETION_KEY]);
  return { pushAt: pushAt ?? null, deletionAt: deletedAt ?? null };
}

async function runSync({ allowPush }) {
  try {
    const result = await syncNow({ allowPush });
    if (result.status === 'busy') {
      await schedulePush(BUSY_RETRY_MS);
    } else if (result.status === 'push-waiting') {
      await schedulePush(); // lands after the deletion delay
    } else if (result.status === 'paused') {
      // Waits for the user ("Push anyway" in the popup); no timed push.
      await chrome.alarms.clear(PUSH_ALARM);
      await chrome.storage.local.remove(PUSH_AT_KEY);
    } else if (allowPush && ['pushed', 'up-to-date', 'pulled'].includes(result.status)) {
      // Local state is now in the cloud; nothing pending.
      await chrome.alarms.clear(PUSH_ALARM);
      await chrome.storage.local.remove([PUSH_AT_KEY, DELETION_KEY]);
    }
    return result;
  } catch (err) {
    console.warn('[BSyncer] auto-sync failed:', err);
    return { status: 'error', error: String(err?.message || err) };
  } finally {
    await updateBadge();
  }
}

async function onAlarm(alarm) {
  if (alarm.name === PUSH_ALARM) {
    await chrome.storage.local.remove(PUSH_AT_KEY);
    await runSync({ allowPush: !(await deletionPending(await getSettings())) });
  } else if (alarm.name === PULL_ALARM) {
    await runSync({ allowPush: !(await deletionPending(await getSettings())) });
  }
}

/** Sync right away from the popup ("Sync now" / "Push anyway"). */
export async function syncFromPopup({ force = false } = {}) {
  try {
    const result = await syncNow({ allowPush: true, force, interactive: true });
    if (['pushed', 'up-to-date', 'pulled'].includes(result.status)) {
      await chrome.alarms.clear(PUSH_ALARM);
      await chrome.storage.local.remove([PUSH_AT_KEY, DELETION_KEY]);
    }
    return result;
  } finally {
    await updateBadge();
  }
}

/** Must be called synchronously at service-worker start (MV3 listener rules). */
export function registerAutoSync() {
  chrome.bookmarks.onCreated.addListener(() => onLocalChange('create'));
  chrome.bookmarks.onChanged.addListener(() => onLocalChange('change'));
  chrome.bookmarks.onMoved.addListener(() => onLocalChange('move'));
  chrome.bookmarks.onChildrenReordered.addListener(() => onLocalChange('move'));
  chrome.bookmarks.onRemoved.addListener(() => onLocalChange('remove'));
  chrome.alarms.onAlarm.addListener((alarm) => onAlarm(alarm));
  chrome.runtime.onStartup.addListener(async () => {
    await ensureAlarms();
    const settings = await getSettings();
    if (settings.pullEnabled && isSyncing(await getSyncState())) {
      await runSync({ allowPush: !(await deletionPending(settings)) });
    }
  });
  chrome.runtime.onInstalled.addListener(() => ensureAlarms());
}
