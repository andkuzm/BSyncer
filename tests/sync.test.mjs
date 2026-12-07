import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { addDevice, useDevice, resetDevices, installChrome, signIn } from './fakes/chrome.mjs';
import { createDrive } from './fakes/drive.mjs';

installChrome();
const sync = await import('../extension/lib/sync.js');
sync._setVerifyDelayForTests(0);

const bm = (title) => ({ title, url: `https://${title}.example/` });
const titles = (list) => list.map((n) => n.title);

let drive;
let A;
let B;

beforeEach(async () => {
  resetDevices();
  drive = createDrive();
  globalThis.fetch = drive.fetch;
  A = addDevice('A');
  B = addDevice('B');
  for (const name of ['A', 'B']) {
    useDevice(name);
    await signIn();
  }
});

/** Run `fn` as device `name`. */
async function as(name, fn) {
  useDevice(name);
  return fn();
}

const manifest = () => drive.read('manifest.json');
const onlySyncId = () => {
  const ids = Object.keys(manifest().data.syncSaves);
  assert.equal(ids.length, 1);
  return ids[0];
};
const headData = () => {
  const save = manifest().data.syncSaves[onlySyncId()];
  return drive.read(save.head.file).data;
};

/** Create a save on A from `roots` and have B follow it. */
async function setupSyncedPair(roots) {
  A.bookmarks.set(roots);
  await as('A', () => sync.createSyncSave());
  const syncId = onlySyncId();
  await as('B', () => sync.followSyncSave({ snapshotId: `sync:${syncId}` }));
  return syncId;
}

/** Simulate another device's push: a new head version with `roots`, written directly to Drive. */
function foreignPush(syncId, roots) {
  const file = `syncs/${syncId}/2099-01-01T00-00-00.000Z_ffffffff.json`;
  const hash = `foreign-${Math.random()}`;
  const counts = { bookmarks: 0, folders: 0 };
  drive.write(file, {
    format: 1,
    type: 'bookmarks',
    kind: 'sync',
    syncId,
    createdAt: '2099-01-01T00:00:00.000Z',
    device: { id: 'ffffffff-0000', name: 'Other' },
    hash,
    counts,
    data: roots,
  });
  const m = manifest();
  m.data.syncSaves[syncId].head = { file, hash, counts, updatedAt: '2099-01-01T00:00:00.000Z', deviceId: 'ffffffff-0000' };
  drive.write('manifest.json', m);
}

// ---------- auto-sync ----------

test('following a save brings its bookmarks and keeps local ones', async () => {
  B.bookmarks.set({ bar: [bm('b-only')], other: [], mobile: [] });
  await setupSyncedPair({ bar: [bm('a1'), bm('a2')], other: [], mobile: [] });
  assert.deepEqual(titles(B.bookmarks.get().bar).sort(), ['a1', 'a2', 'b-only']);
  // B's extra bookmark was pushed back into the save.
  assert.deepEqual(titles(headData().bar).sort(), ['a1', 'a2', 'b-only']);
});

test('a deletion on one device reaches the other', async () => {
  await setupSyncedPair({ bar: [bm('a1'), bm('a2'), bm('a3')], other: [], mobile: [] });
  await as('B', async () => {
    await chrome.bookmarks.remove(B.bookmarks.find(bm('a2').url).id);
    assert.equal((await sync.syncNow()).status, 'pushed');
  });
  await as('A', () => sync.syncNow());
  assert.deepEqual(titles(A.bookmarks.get().bar), ['a1', 'a3']);
});

test('edits made on both devices between syncs are both kept', async () => {
  await setupSyncedPair({ bar: [bm('base')], other: [], mobile: [] });
  await as('A', async () => {
    await chrome.bookmarks.create({ parentId: A.bookmarks.rootId('bar'), title: 'fromA', url: bm('fromA').url });
    await sync.syncNow();
  });
  await as('B', async () => {
    await chrome.bookmarks.create({ parentId: B.bookmarks.rootId('bar'), title: 'fromB', url: bm('fromB').url });
    await sync.syncNow(); // pulls fromA, pushes fromB
  });
  await as('A', () => sync.syncNow());
  for (const device of [A, B]) assert.deepEqual(titles(device.bookmarks.get().bar).sort(), ['base', 'fromA', 'fromB']);
});

test('race: another device pushes between our read and our write — both changes survive', async () => {
  const syncId = await setupSyncedPair({ bar: [bm('base')], other: [], mobile: [] });
  await as('A', async () => {
    await chrome.bookmarks.create({ parentId: A.bookmarks.rootId('bar'), title: 'fromA', url: bm('fromA').url });
    // When A uploads its version file (before moving the head), the other device's push lands.
    let fired = false;
    drive.hooks.afterWrite = (f) => {
      if (!fired && f.name.startsWith(`syncs/${syncId}/`)) {
        fired = true;
        foreignPush(syncId, { bar: [bm('base'), bm('fromOther')], other: [], mobile: [] });
      }
    };
    const result = await sync.syncNow();
    drive.hooks.afterWrite = null;
    assert.equal(result.status, 'pushed');
    assert.equal(result.rounds, 2);
  });
  assert.deepEqual(titles(headData().bar).sort(), ['base', 'fromA', 'fromOther']);
  assert.deepEqual(titles(A.bookmarks.get().bar).sort(), ['base', 'fromA', 'fromOther']);
});

test('race: another device overwrites the head right after our write — detected and redone', async () => {
  const syncId = await setupSyncedPair({ bar: [bm('base')], other: [], mobile: [] });
  await as('A', async () => {
    await chrome.bookmarks.create({ parentId: A.bookmarks.rootId('bar'), title: 'fromA', url: bm('fromA').url });
    // Right after A moves the head, the other device (which hadn't seen A's push) overwrites it.
    let fired = false;
    drive.hooks.afterWrite = (f) => {
      if (!fired && f.name === 'manifest.json' && manifest().data.syncSaves[syncId].head.deviceId !== 'ffffffff-0000') {
        fired = true;
        foreignPush(syncId, { bar: [bm('base'), bm('fromOther')], other: [], mobile: [] });
      }
    };
    const result = await sync.syncNow();
    drive.hooks.afterWrite = null;
    assert.equal(result.status, 'pushed');
    assert.equal(result.rounds, 2);
  });
  assert.deepEqual(titles(headData().bar).sort(), ['base', 'fromA', 'fromOther']);
});

test('sync pauses instead of uploading when most bookmarks disappeared', async () => {
  await setupSyncedPair({ bar: [bm('a'), bm('b'), bm('c'), bm('d')], other: [], mobile: [] });
  await as('A', async () => {
    for (const t of ['a', 'b', 'c']) await chrome.bookmarks.remove(A.bookmarks.find(bm(t).url).id);
    const result = await sync.syncNow();
    assert.equal(result.status, 'paused');
  });
  assert.equal(headData().bar.length, 4, 'the save must be unchanged');
  await as('A', async () => assert.equal((await sync.syncNow({ force: true })).status, 'pushed'));
  assert.equal(headData().bar.length, 1);
});

// ---------- backups, retention, deletion ----------

const autoFiles = () => drive.names().filter((n) => n.startsWith('snapshots/bookmarks/') && n.includes('_auto_'));

/** Make `count` automatic backups on `name`, changing a bookmark before each so none is skipped. */
async function autoBackups(name, device, count) {
  await as(name, async () => {
    for (let i = 0; i < count; i++) {
      await chrome.bookmarks.create({ parentId: device.bookmarks.rootId('other'), title: `${name}${i}`, url: bm(`${name}${i}`).url });
      const r = await sync.autoBackup({ trigger: 'close' });
      assert.equal(r.status, 'done');
      // Backup files are ordered by their millisecond timestamp; keep "newest" unambiguous.
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  });
}

test('shared retention "across all devices" keeps the newest N overall', async () => {
  for (const d of [A, B]) d.bookmarks.set({ bar: [bm('x'), bm('y')], other: [], mobile: [] });
  await as('A', () => sync.setSharedRetention({ autoBackupLimit: 2, autoBackupLimitScope: 'global' }));
  await autoBackups('A', A, 2);
  await autoBackups('B', B, 2);
  assert.equal(autoFiles().length, 2);
  assert.ok(autoFiles().every((n) => n.endsWith(`_${manifest().data.bookmarks.deviceId.slice(0, 8)}.json`)), 'B made the newest two');
});

test('shared retention "per device" keeps the newest N for each device', async () => {
  for (const d of [A, B]) d.bookmarks.set({ bar: [bm('x'), bm('y')], other: [], mobile: [] });
  await as('A', () => sync.setSharedRetention({ autoBackupLimit: 2, autoBackupLimitScope: 'device' }));
  await autoBackups('A', A, 3);
  await autoBackups('B', B, 2);
  assert.equal(autoFiles().length, 4);
});

test('the retention policy set on one device applies on another', async () => {
  await as('A', () => sync.setSharedRetention({ autoBackupLimit: 1, autoBackupLimitScope: 'global' }));
  const seenByB = await as('B', () => sync.getSharedRetention());
  assert.deepEqual(seenByB, { autoBackupLimit: 1, autoBackupLimitScope: 'global' });
});

test('manual backups are never pruned', async () => {
  await as('A', () => sync.setSharedRetention({ autoBackupLimit: 1, autoBackupLimitScope: 'global' }));
  await as('A', async () => {
    for (let i = 0; i < 4; i++) {
      await chrome.bookmarks.create({ parentId: A.bookmarks.rootId('bar'), title: `m${i}`, url: bm(`m${i}`).url });
      assert.equal((await sync.backupBookmarks()).status, 'saved');
    }
  });
  assert.equal(drive.names().filter((n) => n.includes('_backup_')).length, 4);
});

test('deleting the latest backup points "latest" at the next newest one', async () => {
  await as('A', async () => {
    A.bookmarks.set({ bar: [bm('one')], other: [], mobile: [] });
    await sync.backupBookmarks();
    await new Promise((resolve) => setTimeout(resolve, 5)); // distinct millisecond timestamps
    await chrome.bookmarks.create({ parentId: A.bookmarks.rootId('bar'), title: 'two', url: bm('two').url });
    await sync.backupBookmarks();
  });
  const [older, newer] = drive.names().filter((n) => n.includes('_backup_'));
  assert.equal(manifest().data.bookmarks.latest, newer);
  const newerId = [...drive.files.values()].find((f) => f.name === newer).id;
  await as('A', () => sync.deleteSnapshots({ items: [{ type: 'bookmarks', snapshotId: newerId }] }));
  assert.equal(manifest().data.bookmarks.latest, older);
});

test('deleting an auto-sync save removes all its versions and stops following it', async () => {
  const syncId = await setupSyncedPair({ bar: [bm('a')], other: [], mobile: [] });
  const results = await as('A', () => sync.deleteSnapshots({ items: [{ type: 'bookmarks', snapshotId: `sync:${syncId}` }] }));
  assert.ok(results[0].ok);
  assert.equal(drive.names().filter((n) => n.startsWith('syncs/')).length, 0);
  assert.equal((await as('A', () => sync.getSyncState())).enabled, false);
  // B still points at it and gets a clear error.
  await assert.rejects(as('B', () => sync.syncNow()), /no longer exists/);
});
