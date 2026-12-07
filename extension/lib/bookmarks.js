// Bookmarks collector: snapshot the local tree and apply a snapshot back.
//
// Snapshot format: { bar: Node[], other: Node[], mobile: Node[] }
//   Node = { title, url } | { title, children: Node[] }
// Roots are matched by role, not by id, so snapshots move between browsers.

export const ROLES = ['bar', 'other', 'mobile'];
export const MODES = ['merge', 'import', 'replace'];

const ROLE_LABEL = { bar: 'Bookmarks bar', other: 'Other bookmarks', mobile: 'Mobile bookmarks' };
const FOLDER_TYPE_TO_ROLE = { 'bookmarks-bar': 'bar', other: 'other', mobile: 'mobile' };
const ID_TO_ROLE = { 1: 'bar', 2: 'other', 3: 'mobile' }; // fallback for browsers without folderType

async function localRoots() {
  const [root] = await chrome.bookmarks.getTree();
  const roots = {};
  for (const node of root.children ?? []) {
    const role = node.folderType ? FOLDER_TYPE_TO_ROLE[node.folderType] : ID_TO_ROLE[node.id];
    if (role && !roots[role]) roots[role] = node; // "managed" root is ignored
  }
  return roots;
}

function normalize(node) {
  if (node.url) return { title: node.title, url: node.url };
  return { title: node.title, children: (node.children ?? []).map(normalize) };
}

export async function collectBookmarks() {
  const local = await localRoots();
  const roots = {};
  for (const role of ROLES) roots[role] = (local[role]?.children ?? []).map(normalize);
  return roots;
}

export function countNodes(list = []) {
  let bookmarks = 0;
  let folders = 0;
  for (const n of list) {
    if (n.url) bookmarks++;
    else {
      folders++;
      const c = countNodes(n.children);
      bookmarks += c.bookmarks;
      folders += c.folders;
    }
  }
  return { bookmarks, folders };
}

export function countRoots(roots) {
  const total = { bookmarks: 0, folders: 0 };
  for (const role of ROLES) {
    const c = countNodes(roots[role]);
    total.bookmarks += c.bookmarks;
    total.folders += c.folders;
  }
  return total;
}

// All writes go through these ops so a dry run counts exactly what a real run would do.
function makeOps(dryRun, stats) {
  const ops = {
    async create(details) {
      stats.added++;
      return dryRun ? { id: undefined } : chrome.bookmarks.create(details);
    },
    async createAll(parentId, list = []) {
      for (const n of list) {
        const created = await ops.create(n.url ? { parentId, title: n.title, url: n.url } : { parentId, title: n.title });
        if (!n.url) await ops.createAll(created.id, n.children);
      }
    },
    async remove(node) {
      const c = countNodes([node]);
      stats.removed += c.bookmarks + c.folders;
      if (dryRun) return;
      if (node.url) await chrome.bookmarks.remove(node.id);
      else await chrome.bookmarks.removeTree(node.id);
    },
  };
  return ops;
}

// ---------- item keys ----------
// An item's identity for merging and sync: root + folder path + (url | folder title).
// Folders match by title, bookmarks by URL within the same folder.
const itemKey = (node, role, path) =>
  JSON.stringify(node.url ? ['B', role, ...path, node.url] : ['F', role, ...path, node.title]);

function walk(roots, visit) {
  const rec = (list, role, path) => {
    for (const n of list ?? []) {
      visit(itemKey(n, role, path), n);
      if (!n.url) rec(n.children, role, [...path, n.title]);
    }
  };
  for (const role of ROLES) rec(roots[role], role, []);
}

function keyMap(roots) {
  const map = new Map();
  walk(roots, (k, n) => map.has(k) || map.set(k, n));
  return map;
}

const ALLOW_ALL = () => true;

function hasAllowed(node, role, path, allow) {
  const inner = [...path, node.title];
  return (node.children ?? []).some(
    (c) => allow(itemKey(c, role, inner)) || (!c.url && hasAllowed(c, role, inner, allow)),
  );
}

// Missing items are inserted right after their preceding sibling from the snapshot
// (the last item that was matched or inserted), so the original order is kept.
// If the user reordered things locally, inserts follow the nearest matched neighbour.
// `ctx.allow(key)` limits which missing items may be added (sync uses it so items
// deleted on this device aren't re-added); a missing folder is still created when
// something inside it is allowed.
async function mergeInto(ops, stats, localChildren, parentId, list = [], ctx) {
  const { role, path, allow } = ctx;
  const local = [...localChildren]; // mirrors the folder's current order as we insert
  let pos = -1; // local index of the last matched/inserted item

  for (const n of list) {
    // Only pre-existing items can match; items inserted in this pass are placeholders.
    const match = n.url
      ? local.find((c) => !c.inserted && c.url === n.url)
      : local.find((c) => !c.inserted && !c.url && c.title === n.title);

    if (match) {
      pos = local.indexOf(match);
      if (n.url) stats.skipped++;
      else await mergeInto(ops, stats, match.children ?? [], match.id, n.children, { ...ctx, path: [...path, n.title] });
      continue;
    }

    const allowed = allow(itemKey(n, role, path));
    if (!allowed && (n.url || !hasAllowed(n, role, path, allow))) continue;

    const index = pos + 1;
    const details = n.url
      ? { parentId, index, title: n.title, url: n.url }
      : { parentId, index, title: n.title };
    const created = await ops.create(details);
    local.splice(index, 0, { inserted: true }); // keeps indices in sync with the real folder
    pos = index;
    if (!n.url) await mergeInto(ops, stats, [], created.id, n.children, { ...ctx, path: [...path, n.title] });
  }
}

/**
 * Three-way sync apply: bring changes made remotely (base → remote) into the local
 * bookmarks without undoing changes made locally (base → local).
 *  - added remotely, missing here            → added (in snapshot order)
 *  - deleted remotely, still here            → deleted
 *    (a folder is only removed once it's empty, so local additions inside it survive)
 *  - renamed remotely, not renamed here      → renamed
 *  - added or deleted locally                → left as is (pushed later)
 */
export async function applyThreeWay(base, remote) {
  const stats = { added: 0, removed: 0, renamed: 0, skipped: 0 };
  const B = keyMap(base);
  const R = keyMap(remote);

  let local = await localRoots();
  const localTree = Object.fromEntries(ROLES.map((r) => [r, local[r]?.children ?? []]));
  const L = keyMap(localTree);

  // Renames (bookmark title changes; folder renames look like delete + add).
  for (const [k, r] of R) {
    const b = B.get(k);
    const l = L.get(k);
    if (r.url && b && l && b.title === l.title && r.title !== b.title) {
      await chrome.bookmarks.update(l.id, { title: r.title });
      stats.renamed++;
    }
  }

  // Deletions, children before parents.
  const toDelete = new Set([...B.keys()].filter((k) => !R.has(k) && L.has(k)));
  const prune = async (list, role, path) => {
    for (const n of [...list]) {
      const k = itemKey(n, role, path);
      if (n.url) {
        if (toDelete.has(k)) {
          await chrome.bookmarks.remove(n.id);
          stats.removed++;
        }
        continue;
      }
      await prune(n.children ?? [], role, [...path, n.title]);
      if (toDelete.has(k) && !(await chrome.bookmarks.getChildren(n.id)).length) {
        await chrome.bookmarks.remove(n.id);
        stats.removed++;
      }
    }
  };
  for (const role of ROLES) await prune(localTree[role], role, []);

  // Additions: only items that are new on the remote side (not in base).
  local = await localRoots();
  const ops = makeOps(false, stats);
  const allow = (k) => !B.has(k);
  for (const role of ROLES) {
    if (!local[role] || !remote[role]?.length) continue;
    await mergeInto(ops, stats, local[role].children ?? [], local[role].id, remote[role], { role, path: [], allow });
  }
  return stats;
}

/** Delete every bookmark and folder in the bar / other / mobile roots. Returns items removed. */
export async function clearBookmarks() {
  const stats = { added: 0, removed: 0, skipped: 0 };
  const ops = makeOps(false, stats);
  const local = await localRoots();
  for (const role of ROLES) {
    for (const child of local[role]?.children ?? []) await ops.remove(child);
  }
  return stats.removed;
}

/**
 * Apply a snapshot to the local bookmarks.
 *  merge   — keep local bookmarks, add the ones that are missing
 *  import  — put the whole snapshot into a new folder under "Other bookmarks"
 *  replace — delete local bookmarks in each root, then recreate from the snapshot
 * Returns { added, removed, skipped } counts of items (bookmarks + folders).
 */
export async function applyBookmarks(roots, mode, { dryRun = false } = {}) {
  if (!MODES.includes(mode)) throw new Error(`Unknown restore mode: ${mode}`);
  const stats = { added: 0, removed: 0, skipped: 0 };
  const ops = makeOps(dryRun, stats);
  const local = await localRoots();

  if (mode === 'import') {
    if (!local.other) throw new Error('No "Other bookmarks" folder found');
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    const top = await ops.create({ parentId: local.other.id, title: `BSyncer import ${stamp}` });
    for (const role of ROLES) {
      if (!roots[role]?.length) continue;
      const sub = await ops.create({ parentId: top.id, title: ROLE_LABEL[role] });
      await ops.createAll(sub.id, roots[role]);
    }
    return stats;
  }

  for (const role of ROLES) {
    const list = roots[role] ?? [];
    const target = local[role];
    if (!target) {
      const c = countNodes(list);
      stats.skipped += c.bookmarks + c.folders;
      continue;
    }
    if (mode === 'replace') {
      for (const child of target.children ?? []) await ops.remove(child);
      await ops.createAll(target.id, list);
    } else {
      await mergeInto(ops, stats, target.children ?? [], target.id, list, { role, path: [], allow: ALLOW_ALL });
    }
  }
  return stats;
}
