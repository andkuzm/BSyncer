// Per-installation device identity, kept in local (non-synced) storage.
const KEY = 'device';
export const DEVICE_TYPES = ['desktop', 'laptop', 'other'];

function defaultName() {
  const platform = navigator.userAgentData?.platform || 'unknown OS';
  return `Brave on ${platform}`;
}

export async function getDevice() {
  const { [KEY]: existing } = await chrome.storage.local.get(KEY);
  if (existing) return existing;
  const device = {
    id: crypto.randomUUID(),
    name: defaultName(),
    type: 'desktop',
    createdAt: new Date().toISOString(),
  };
  await chrome.storage.local.set({ [KEY]: device });
  return device;
}

export async function updateDevice({ name, type }) {
  const device = await getDevice();
  if (typeof name === 'string' && name.trim()) device.name = name.trim().slice(0, 60);
  if (DEVICE_TYPES.includes(type)) device.type = type;
  await chrome.storage.local.set({ [KEY]: device });
  return device;
}
