import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { addDevice, useDevice, resetDevices, installChrome } from './fakes/chrome.mjs';

installChrome();
const { collectBookmarks, applyBookmarks, applyThreeWay, countRoots, clearBookmarks } = await import(
  '../extension/lib/bookmarks.js'
);

const bm = (title) => ({ title, url: `https://${title}.example/` });
const folder = (title, children) => ({ title, children });
const titles = (list) => list.map((n) => n.title);

let device;
beforeEach(() => {
  resetDevices();
  device = addDevice('A');
  useDevice('A');
});

// ---------- collect ----------

test('collect returns the three roots by role, without ids', async () => {
  device.bookmarks.set({ bar: [bm('a'), folder('F', [bm('b')])], other: [bm('c')], mobile: [] });
  const roots = await collectBookmarks();
  assert.deepEqual(roots, {
    bar: [bm('a'), folder('F', [bm('b')])],
    other: [bm('c')],
    mobile: [],
  });
  assert.deepEqual(countRoots(roots), { bookmarks: 3, folders: 1 });
});

// ---------- merge ----------

test('merge re-adds a deleted bookmark in its original position', async () => {
  const backup = { bar: [bm('a'), bm('b'), bm('c'), bm('d')], other: [], mobile: [] };
  device.bookmarks.set({ bar: [bm('a'), bm('c'), bm('d')], other: [], mobile: [] }); // 'b' deleted
  const stats = await applyBookmarks(backup, 'merge');
  assert.deepEqual(titles(device.bookmarks.get().bar), ['a', 'b', 'c', 'd']);
  assert.equal(stats.added, 1);
  assert.equal(stats.skipped, 3);
});

test('merge keeps local-only bookmarks and adds missing ones after their predecessor', async () => {
  const backup = { bar: [bm('a'), bm('b'), bm('c')], other: [], mobile: [] };
  device.bookmarks.set({ bar: [bm('a'), bm('mine'), bm('c')], other: [], mobile: [] });
  await applyBookmarks(backup, 'merge');
  assert.deepEqual(titles(device.bookmarks.get().bar), ['a', 'b', 'mine', 'c']);
});

test('merge recreates a missing folder with its contents in order', async () => {
  const backup = { bar: [bm('a'), folder('F', [bm('x'), folder('G', [bm('y')])]), bm('c')], other: [], mobile: [] };
  device.bookmarks.set({ bar: [bm('a'), bm('c')], other: [], mobile: [] });
  await applyBookmarks(backup, 'merge');
  assert.deepEqual(device.bookmarks.get().bar, backup.bar);
});

test('merge matches folders by title and merges inside them', async () => {
  const backup = { bar: [folder('F', [bm('x'), bm('y')])], other: [], mobile: [] };
  device.bookmarks.set({ bar: [folder('F', [bm('y')])], other: [], mobile: [] });
  await applyBookmarks(backup, 'merge');
  assert.deepEqual(device.bookmarks.get().bar, [folder('F', [bm('x'), bm('y')])]);
});

test('merge does not collapse two same-named folders from the backup', async () => {
  const backup = { bar: [folder('F', [bm('x')]), folder('F', [bm('y')])], other: [], mobile: [] };
  device.bookmarks.set({ bar: [], other: [], mobile: [] });
  await applyBookmarks(backup, 'merge');
  assert.deepEqual(device.bookmarks.get().bar, backup.bar);
});

test('merging the same backup twice adds nothing the second time', async () => {
  const backup = { bar: [bm('a'), folder('F', [bm('x')])], other: [bm('o')], mobile: [bm('m')] };
  device.bookmarks.set({ bar: [], other: [], mobile: [] });
  await applyBookmarks(backup, 'merge');
  const second = await applyBookmarks(backup, 'merge');
  assert.equal(second.added, 0);
  assert.deepEqual(device.bookmarks.get(), backup);
});

// ---------- replace / import / dry run ----------

test('replace makes local bookmarks equal to the backup', async () => {
  const backup = { bar: [bm('a'), folder('F', [bm('x')])], other: [bm('o')], mobile: [] };
  device.bookmarks.set({ bar: [bm('old')], other: [folder('Old', [bm('z')])], mobile: [bm('m')] });
  const stats = await applyBookmarks(backup, 'replace');
  assert.deepEqual(device.bookmarks.get(), backup);
  assert.equal(stats.removed, 4); // old, Old, z, m
});

test('import puts the backup into a new folder under Other bookmarks', async () => {
  const backup = { bar: [bm('a')], other: [bm('o')], mobile: [] };
  device.bookmarks.set({ bar: [bm('mine')], other: [], mobile: [] });
  await applyBookmarks(backup, 'import');
  const now = device.bookmarks.get();
  assert.deepEqual(titles(now.bar), ['mine']);
  assert.equal(now.other.length, 1);
  assert.match(now.other[0].title, /^BSyncer import /);
  assert.deepEqual(now.other[0].children, [folder('Bookmarks bar', [bm('a')]), folder('Other bookmarks', [bm('o')])]);
});

for (const mode of ['merge', 'replace', 'import']) {
  test(`dry run counts match the real ${mode} and change nothing`, async () => {
    const backup = { bar: [bm('a'), folder('F', [bm('x'), bm('y')])], other: [bm('o')], mobile: [] };
    const local = { bar: [bm('a'), bm('mine')], other: [folder('F', [bm('x')])], mobile: [] };
    device.bookmarks.set(local);
    const dry = await applyBookmarks(backup, mode, { dryRun: true });
    assert.deepEqual(device.bookmarks.get(), local, 'dry run must not modify bookmarks');
    const real = await applyBookmarks(backup, mode);
    assert.deepEqual(dry, real);
  });
}

test('clearBookmarks empties all roots and counts items', async () => {
  device.bookmarks.set({ bar: [bm('a'), folder('F', [bm('x')])], other: [bm('o')], mobile: [bm('m')] });
  assert.equal(await clearBookmarks(), 5);
  assert.deepEqual(device.bookmarks.get(), { bar: [], other: [], mobile: [] });
});

// ---------- three-way (auto-sync) ----------

test('three-way: remote additions are added in position', async () => {
  const base = { bar: [bm('a'), bm('c')], other: [], mobile: [] };
  const remote = { bar: [bm('a'), bm('b'), bm('c')], other: [], mobile: [] };
  device.bookmarks.set(base);
  const stats = await applyThreeWay(base, remote);
  assert.deepEqual(titles(device.bookmarks.get().bar), ['a', 'b', 'c']);
  assert.equal(stats.added, 1);
});

test('three-way: remote deletions are applied', async () => {
  const base = { bar: [bm('a'), bm('b')], other: [], mobile: [] };
  const remote = { bar: [bm('a')], other: [], mobile: [] };
  device.bookmarks.set(base);
  const stats = await applyThreeWay(base, remote);
  assert.deepEqual(titles(device.bookmarks.get().bar), ['a']);
  assert.equal(stats.removed, 1);
});

test('three-way: local additions survive and local deletions are not undone', async () => {
  const base = { bar: [bm('a'), bm('b')], other: [], mobile: [] };
  const remote = { bar: [bm('a'), bm('b'), bm('r')], other: [], mobile: [] }; // remote added r
  device.bookmarks.set({ bar: [bm('a'), bm('mine')], other: [], mobile: [] }); // local deleted b, added mine
  await applyThreeWay(base, remote);
  // r's predecessor b no longer exists here, so r goes after the nearest one that does (a).
  assert.deepEqual(titles(device.bookmarks.get().bar), ['a', 'r', 'mine']);
});

test('three-way: remote bookmark rename is applied unless renamed locally too', async () => {
  const base = { bar: [{ title: 'old', url: 'https://a/' }, { title: 'keep', url: 'https://b/' }], other: [], mobile: [] };
  const remote = { bar: [{ title: 'new', url: 'https://a/' }, { title: 'remote', url: 'https://b/' }], other: [], mobile: [] };
  device.bookmarks.set({ bar: [{ title: 'old', url: 'https://a/' }, { title: 'local', url: 'https://b/' }], other: [], mobile: [] });
  const stats = await applyThreeWay(base, remote);
  assert.deepEqual(titles(device.bookmarks.get().bar), ['new', 'local']);
  assert.equal(stats.renamed, 1);
});

test('three-way: folder deleted remotely keeps bookmarks added inside it locally', async () => {
  const base = { bar: [folder('F', [bm('x')])], other: [], mobile: [] };
  const remote = { bar: [], other: [], mobile: [] };
  device.bookmarks.set({ bar: [folder('F', [bm('x'), bm('mine')])], other: [], mobile: [] });
  await applyThreeWay(base, remote);
  assert.deepEqual(device.bookmarks.get().bar, [folder('F', [bm('mine')])]);
});

test('three-way: folder deleted remotely is removed when nothing local is inside', async () => {
  const base = { bar: [folder('F', [bm('x'), folder('G', [bm('y')])])], other: [], mobile: [] };
  const remote = { bar: [], other: [], mobile: [] };
  device.bookmarks.set(base);
  await applyThreeWay(base, remote);
  assert.deepEqual(device.bookmarks.get().bar, []);
});

test('three-way with an empty base only adds (joining a save never deletes)', async () => {
  const remote = { bar: [bm('a'), bm('b')], other: [], mobile: [] };
  device.bookmarks.set({ bar: [bm('mine')], other: [], mobile: [] });
  const stats = await applyThreeWay({}, remote);
  assert.equal(stats.removed, 0);
  assert.deepEqual(titles(device.bookmarks.get().bar).sort(), ['a', 'b', 'mine']);
});

test('three-way with identical base and remote changes nothing', async () => {
  const base = { bar: [bm('a'), folder('F', [bm('x')])], other: [], mobile: [] };
  device.bookmarks.set({ bar: [bm('a'), bm('mine'), folder('F', [])], other: [], mobile: [] });
  const before = device.bookmarks.get();
  const stats = await applyThreeWay(base, base);
  assert.deepEqual(device.bookmarks.get(), before);
  assert.deepEqual(stats, { added: 0, removed: 0, renamed: 0, skipped: stats.skipped });
});
