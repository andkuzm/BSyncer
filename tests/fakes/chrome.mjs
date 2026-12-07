// In-memory stand-ins for the chrome.* APIs BSyncer uses, with several simulated devices.
// Each device has its own bookmark tree and storage; `useDevice(name)` switches which one
// the global `chrome` points at.

function storageArea() {
  let data = {};
  const keysOf = (keys) =>
    keys == null ? Object.keys(data) : typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
  return {
    async get(keys) {
      const out = {};
      for (const k of keysOf(keys)) if (k in data) out[k] = structuredClone(data[k]);
      return out;
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) data[k] = structuredClone(v);
    },
    async remove(keys) {
      for (const k of keysOf(keys)) delete data[k];
    },
    async clear() {
      data = {};
    },
  };
}

const ROOTS = [
  ['1', 'Bookmarks bar', 'bookmarks-bar', 'bar'],
  ['2', 'Other bookmarks', 'other', 'other'],
  ['3', 'Mobile bookmarks', 'mobile', 'mobile'],
];

/** Chromium-like bookmark tree: fixed root folders, positional children, ids as strings. */
export function createBookmarks() {
  let nextId = 100;
  const nodes = new Map();
  const root = { id: '0', title: '', children: [] };
  nodes.set('0', root);
  const roleToId = {};
  for (const [id, title, folderType, role] of ROOTS) {
    const n = { id, parentId: '0', title, folderType, children: [] };
    nodes.set(id, n);
    root.children.push(n);
    roleToId[role] = id;
  }

  const clone = (n) => {
    const c = { id: n.id, parentId: n.parentId, title: n.title };
    if (n.url) c.url = n.url;
    else {
      c.children = n.children.map(clone);
      if (n.folderType) c.folderType = n.folderType;
    }
    return c;
  };
  const detach = (n) => {
    const parent = nodes.get(n.parentId);
    parent.children.splice(parent.children.indexOf(n), 1);
    const forget = (x) => {
      nodes.delete(x.id);
      (x.children ?? []).forEach(forget);
    };
    forget(n);
  };
  const guard = (id) => {
    const n = nodes.get(id);
    if (!n) throw new Error(`No bookmark ${id}`);
    if (Number(id) < 4) throw new Error("Can't modify the root bookmark folders");
    return n;
  };
  const listener = () => ({ addListener() {} });

  const api = {
    async getTree() {
      return [clone(root)];
    },
    async getChildren(id) {
      return nodes.get(id).children.map((c) => {
        const x = clone(c);
        delete x.children;
        return x;
      });
    },
    async create({ parentId, index, title, url }) {
      const parent = nodes.get(parentId);
      if (!parent || parent.url) throw new Error(`Invalid parent ${parentId}`);
      const i = index ?? parent.children.length;
      if (i < 0 || i > parent.children.length) throw new Error(`Index ${i} out of bounds`);
      const n = { id: String(nextId++), parentId, title: title ?? '', ...(url ? { url } : { children: [] }) };
      nodes.set(n.id, n);
      parent.children.splice(i, 0, n);
      return clone(n);
    },
    async remove(id) {
      const n = guard(id);
      if (!n.url && n.children.length) throw new Error("Can't remove non-empty folder (use removeTree)");
      detach(n);
    },
    async removeTree(id) {
      detach(guard(id));
    },
    async update(id, { title }) {
      const n = guard(id);
      if (title !== undefined) n.title = title;
      return clone(n);
    },
    onCreated: listener(),
    onChanged: listener(),
    onMoved: listener(),
    onChildrenReordered: listener(),
    onRemoved: listener(),
  };

  // ---- test helpers ----
  const load = (parentId, list) => {
    for (const item of list ?? []) {
      const parent = nodes.get(parentId);
      const n = { id: String(nextId++), parentId, title: item.title, ...(item.url ? { url: item.url } : { children: [] }) };
      nodes.set(n.id, n);
      parent.children.push(n);
      if (!item.url) load(n.id, item.children);
    }
  };
  const plain = (n) => (n.url ? { title: n.title, url: n.url } : { title: n.title, children: n.children.map(plain) });

  return {
    api,
    /** Replace contents with { bar: [...], other: [...], mobile: [...] }. */
    set(roots) {
      for (const role of ['bar', 'other', 'mobile']) {
        const r = nodes.get(roleToId[role]);
        [...r.children].forEach(detach);
        load(r.id, roots[role]);
      }
    },
    /** Contents as { bar, other, mobile } of plain { title, url } / { title, children }. */
    get() {
      return Object.fromEntries(
        ['bar', 'other', 'mobile'].map((role) => [role, nodes.get(roleToId[role]).children.map(plain)]),
      );
    },
    /** Find a node by URL (or folder title) anywhere. */
    find(urlOrTitle) {
      for (const n of nodes.values()) if (n.url === urlOrTitle || (!n.url && n.title === urlOrTitle)) return clone(n);
      return null;
    },
    rootId: (role) => roleToId[role],
  };
}

const devices = new Map();
let current = null;

export function addDevice(name) {
  const device = {
    name,
    local: storageArea(),
    session: storageArea(),
    bookmarks: createBookmarks(),
    extensions: [],
  };
  devices.set(name, device);
  return device;
}

export function useDevice(name) {
  current = devices.get(name);
  if (!current) throw new Error(`Unknown device ${name}`);
  return current;
}

export function resetDevices() {
  devices.clear();
  current = null;
}

/** Install the fake as globalThis.chrome. */
export function installChrome() {
  globalThis.chrome = {
    get storage() {
      return { local: current.local, session: current.session };
    },
    get bookmarks() {
      return current.bookmarks.api;
    },
    management: {
      getAll: async () => structuredClone(current.extensions),
      setEnabled: async () => {},
    },
    identity: {
      getRedirectURL: () => 'https://test.chromiumapp.org/',
      launchWebAuthFlow: async () => {
        throw new Error('Interactive sign-in is not available in tests');
      },
    },
    runtime: { id: 'bsyncer-test' },
  };
}

/** Give the current device a valid cached Google token so Drive calls skip sign-in. */
export async function signIn() {
  await current.session.set({ gdriveToken: { accessToken: 'test-token', expiresAt: Date.now() + 3_600_000 } });
}
