// Per-installation device identity, kept in local (non-synced) storage.
// The id labels backups, per-device extension lists and automatic-backup limits.
// It's tied to this extension install: a reinstall or new profile starts a new device,
// unless the user takes over an existing device's identity ("Same device as…").
const KEY = 'device';

function defaultName() {
  const platform = navigator.userAgentData?.platform || 'unknown OS';
  return `Brave on ${platform}`;
}

export async function getDevice() {
  const { [KEY]: existing } = await chrome.storage.local.get(KEY);
  if (existing) return { id: existing.id, name: existing.name, createdAt: existing.createdAt };
  const device = { id: crypto.randomUUID(), name: defaultName(), createdAt: new Date().toISOString() };
  await chrome.storage.local.set({ [KEY]: device });
  return device;
}

export async function updateDevice({ name }) {
  const device = await getDevice();
  if (typeof name === 'string' && name.trim()) device.name = name.trim().slice(0, 60);
  await chrome.storage.local.set({ [KEY]: device });
  return device;
}

/** Take over another device's identity (same machine after a reinstall, new profile, …). */
export async function setDeviceIdentity({ id, name }) {
  const device = { ...(await getDevice()), id, name };
  await chrome.storage.local.set({ [KEY]: device });
  return device;
}
