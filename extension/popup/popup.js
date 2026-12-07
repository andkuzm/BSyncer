import { getSettings } from '../lib/settings.js';

const $ = (id) => document.getElementById(id);

async function call(type, args) {
  const res = await chrome.runtime.sendMessage({ type, args });
  if (!res) throw new Error('No response from background');
  if (!res.ok) throw new Error(res.error);
  return res.result;
}

// Each section has its own <pre class="out">; messages go to the section they came from.
const outFor = (el) => el?.closest('section, details')?.querySelector('pre.out') ?? $('out');

function showIn(el, text, isError = false) {
  el.hidden = false;
  el.classList.toggle('error', isError);
  el.textContent = typeof text === 'string' ? text : JSON.stringify(text, null, 2);
}

// Top-level messages (sign-in, startup errors).
const show = (text, isError) => showIn($('out'), text, isError);

// Runs an action with its button disabled. `fn` receives a `show` bound to the
// button's section, so its messages (and errors) appear next to it.
async function run(button, label, fn) {
  const say = (text, isError = false) => showIn(outFor(button), text, isError);
  button.disabled = true;
  say(`${label}…`);
  try {
    await fn(say);
  } catch (err) {
    say(String(err.message || err), true);
  } finally {
    button.disabled = false;
  }
}

const KIND_LABEL = {
  backup: 'Backup',
  auto: 'Automatic backup',
  sync: 'Auto-sync save',
  'pre-restore': 'Copy before restore',
  'pre-wipe': 'Copy before wipe',
};
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString() : '—');
const fmtCounts = (c) => `${c?.bookmarks ?? 0} bookmarks, ${c?.folders ?? 0} folders`;
const fmtExt = (c) => `${c?.total ?? 0} extensions, ${c?.enabled ?? 0} on`;

// ---------- state ----------

async function loadState() {
  const { device, account } = await call('getState');
  $('deviceName').value = device.name;
  $('account').textContent = account ?? 'not signed in';
  $('signIn').hidden = !!account;
  $('signOut').hidden = !account;
  return account;
}

// Auto-sync saves (live copies) get their own dark orange group at the top;
// the one this device follows is bold. Preselects the followed save, else the latest backup.
function fillSnapshotSelect(select, snaps) {
  select.replaceChildren();
  if (!snaps.length) {
    select.append(new Option('No backups yet', ''));
    updateSourceControls();
    return;
  }
  const saves = document.createElement('optgroup');
  saves.label = 'Auto-sync saves (live)';
  saves.className = 'synced';
  const backups = document.createElement('optgroup');
  backups.label = 'Backups';
  const safety = document.createElement('optgroup');
  safety.label = 'Safety copies (taken automatically)';
  let preselect = null;

  for (const s of snaps) {
    if (s.kind === 'sync') {
      let label = `Auto-sync save from ${s.deviceName} · updated ${fmtDate(s.modifiedTime)}`;
      if (s.following) label += ' · following';
      const opt = new Option(label, s.id);
      opt.className = s.following ? 'synced following' : 'synced';
      opt.dataset.sync = s.following ? 'following' : 'available';
      saves.append(opt);
      if (s.following) preselect = opt;
      continue;
    }
    let label = `${fmtDate(s.modifiedTime)} · ${s.deviceName}`;
    if (s.kind === 'auto') label += ' (automatic)';
    if (s.latest) label += ' (latest)';
    if (s.kind === 'backup' || s.kind === 'auto') {
      const opt = new Option(label, s.id);
      backups.append(opt);
      if (s.latest && !preselect) preselect = opt;
    } else {
      safety.append(new Option(`${KIND_LABEL[s.kind] ?? s.kind}: ${label}`, s.id));
    }
  }
  for (const group of [saves, backups, safety]) if (group.children.length) select.append(group);
  if (preselect) preselect.selected = true;
  else select.selectedIndex = 0;
  updateSourceControls();
}

// The bookmarks "From" picker: dark orange when an auto-sync save is selected, and offers
// "Auto-sync with this save" for saves this device doesn't follow yet.
function updateSourceControls() {
  const opt = $('snapshot').selectedOptions[0];
  const sync = opt?.dataset.sync;
  $('snapshot').classList.toggle('synced', !!sync);
  $('bmFollow').hidden = sync !== 'available';
}

const fmtTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function renderSync(status) {
  const s = status.autoSync ?? {};
  const save = status.syncSave;
  const syncing = !!(s.enabled && s.syncId);
  const line = $('bmSync');
  $('bmSyncActions').hidden = !syncing;
  $('bmPushAnyway').hidden = !s.paused;
  line.hidden = !syncing;
  line.classList.remove('warn');
  if (!syncing) return;

  if (status.syncSaveMissing) {
    line.classList.add('warn');
    line.textContent = 'The auto-sync save this browser follows no longer exists in Drive. Stop syncing, then create or follow another.';
    return;
  }
  if (s.paused) {
    line.classList.add('warn');
    line.textContent =
      `Auto-sync paused: this browser has much less than the auto-sync save ` +
      `(${fmtCounts(s.paused.local)} vs ${fmtCounts(s.paused.remote)}). ` +
      `Push anyway if the deletions are intended, or restore from a backup.`;
    return;
  }
  if (s.lastError) {
    line.classList.add('warn');
    line.textContent = `Auto-sync error (${fmtDate(s.lastError.at)}): ${s.lastError.message}`;
    return;
  }
  const parts = [`Following the auto-sync save from ${save?.createdBy ?? '?'}`];
  parts.push(`last sync ${s.lastSync ? fmtDate(s.lastSync) : 'never'}`);
  const { pushAt, deletionAt } = status.pending ?? {};
  if (pushAt) parts.push(`${deletionAt ? 'changes incl. deletions' : 'changes'} upload at ${fmtTime(pushAt)}`);
  line.textContent = parts.join(' · ');
}

async function loadBackups() {
  const status = await call('backupStatus');
  const b = status.bookmarks;
  $('bmStatus').textContent = b
    ? `Last backup: ${fmtDate(b.createdAt)} from ${b.deviceName} (${fmtCounts(b.counts)})`
    : 'No backup yet.';
  const auto = status.lastAutoBackup;
  if (auto) {
    const when = `${fmtDate(auto.at)} (on browser ${auto.trigger})`;
    $('bmStatus').textContent +=
      auto.status === 'error' ? ` · last automatic backup failed ${when}: ${auto.error}` : ` · last automatic backup ${when}`;
  }
  renderSync(status);
  const mine = status.extensions.find((e) => e.thisDevice);
  const others = status.extensions.length - (mine ? 1 : 0);
  $('extStatus').textContent =
    (mine ? `This device: ${fmtDate(mine.createdAt)} (${fmtExt(mine.counts)})` : 'No backup from this device yet.') +
    (others ? ` · lists from ${others} other device${others > 1 ? 's' : ''}` : '');

  const [bmSnaps, extSnaps] = await Promise.all([
    call('listSnapshots', { type: 'bookmarks' }),
    call('listSnapshots', { type: 'extensions' }),
  ]);
  fillSnapshotSelect($('snapshot'), bmSnaps);
  fillSnapshotSelect($('extSnapshot'), extSnaps);
  resetPreview();
  resetExtCompare();
}

function resetPreview() {
  $('apply').disabled = true;
}

// ---------- account / device ----------

$('signIn').addEventListener('click', (e) =>
  run(e.target, 'Signing in', async (show) => {
    show(await call('signIn'));
    await loadState();
    await Promise.all([loadBackups(), loadOtherDevices()]);
  }),
);

$('signOut').addEventListener('click', (e) =>
  run(e.target, 'Signing out', async (show) => {
    show(await call('signOut'));
    await loadState();
  }),
);

$('saveDevice').addEventListener('click', (e) =>
  run(e.target, 'Saving', async (show) => {
    const r = await call('updateDevice', { name: $('deviceName').value });
    $('deviceName').value = r.device.name;
    show(
      r.saved === 'drive'
        ? `Renamed to "${r.device.name}" on all devices.`
        : `Renamed to "${r.device.name}" here; Drive wasn't reachable (${r.error}), so other devices see it after the next upload.`,
      r.saved !== 'drive',
    );
    await loadBackups();
  }),
);

// "Same device as…": other devices known in Drive.
async function loadOtherDevices() {
  const devices = await call('listOtherDevices');
  const select = $('adoptDevice');
  select.replaceChildren(
    ...devices.map((d) => {
      const seen = d.lastSeen ? `last seen ${fmtDate(d.lastSeen)}` : 'never seen';
      return new Option(`${d.name} · ${seen} · ${d.files} files${d.hasExtensions ? ' · extension list' : ''}`, d.id);
    }),
  );
  $('adoptRow').hidden = devices.length === 0;
}

confirmButton($('adoptButton'), 'Switching identity', async (show) => {
  const deviceId = $('adoptDevice').value;
  if (!deviceId) throw new Error('No device selected');
  const r = await call('adoptDevice', { deviceId });
  await loadState();
  show(
    `This browser is now "${r.device.name}".` +
      (r.removedPrevious ? '\nIts previous identity had nothing in Drive and was removed from the device list.' : ''),
  );
  await Promise.all([loadBackups(), loadOtherDevices()]);
});

// ---------- bookmarks ----------

async function backupBookmarks(force, show) {
  const autoSync = $('bmAuto').checked;
  const b = await call('backupBookmarks', { force, autoSync });
  $('bmForceBackup').hidden = true;
  if (b.status === 'sync-created') {
    $('bmAuto').checked = false;
    $('bmBackup').textContent = 'Back up bookmarks'; // label follows the checkbox
    show(
      `Created an auto-sync save with ${fmtCounts(b.counts)}. This browser now follows it.\n` +
        `On other devices, pick it in "From" (dark orange) and click "Auto-sync with this save".`,
    );
  } else if (b.status === 'unchanged') show(`Bookmarks unchanged since the last backup (${fmtCounts(b.counts)}).`);
  else if (b.status === 'saved') show(`Backed up ${fmtCounts(b.counts)}.`);
  else if (b.status === 'confirm') {
    show(
      `NOT saved. This browser has much less than the stored backup:\n` +
        `  here:   ${fmtCounts(b.local)}\n` +
        `  backup: ${fmtCounts(b.remote)} (from ${b.remoteDevice})\n\n` +
        `On a new browser, restore first. Back up anyway only if the deletions are intended.`,
      true,
    );
    $('bmForceBackup').hidden = false;
    return;
  }
  await loadBackups();
}

$('bmBackup').addEventListener('click', (e) => run(e.target, 'Backing up bookmarks', (show) => backupBookmarks(false, show)));

// ---------- auto-sync ----------

const fmtSyncResult = (r) => {
  const p = r.pulled;
  const pulled = p ? `From other devices: +${p.added} added, −${p.removed} removed, ${p.renamed} renamed.\n` : '';
  const status = {
    pushed: `Uploaded ${fmtCounts(r.counts)}.`,
    pulled: 'Up to date.',
    'up-to-date': 'Up to date.',
    'push-waiting': 'Local changes wait for the deletion delay.',
    paused: 'Paused: see the warning above.',
    busy: 'Another operation is running; try again in a moment.',
    disabled: 'Auto-sync is off.',
  }[r.status] ?? r.status;
  return pulled + status;
};

// The "Auto-sync" checkbox only changes what "Back up bookmarks" creates.
$('bmAuto').addEventListener('change', (e) => {
  $('bmBackup').textContent = e.target.checked ? 'Create auto-sync save' : 'Back up bookmarks';
});

$('bmFollow').addEventListener('click', (e) =>
  run(e.target, 'Joining the auto-sync save', async (show) => {
    const result = await call('followSyncSave', { snapshotId: $('snapshot').value });
    show(`This browser now follows the auto-sync save. Nothing here was deleted.
${fmtSyncResult(result)}`);
    await loadBackups();
  }),
);

$('bmStopSync').addEventListener('click', (e) =>
  run(e.target, 'Stopping auto-sync', async (show) => {
    await call('stopSync');
    show('Stopped syncing. Bookmarks here and the auto-sync save in Drive stay as they are.');
    await loadBackups();
  }),
);

$('bmSyncNow').addEventListener('click', (e) =>
  run(e.target, 'Syncing', async (show) => {
    show(fmtSyncResult(await call('syncNow', {})));
    await loadBackups();
  }),
);

$('bmPushAnyway').addEventListener('click', (e) =>
  run(e.target, 'Uploading', async (show) => {
    show(fmtSyncResult(await call('syncNow', { force: true })));
    await loadBackups();
  }),
);

$('openSettings').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('openBackups').addEventListener('click', () =>
  chrome.tabs.create({ url: chrome.runtime.getURL('options/options.html#backups') }),
);
$('bmForceBackup').addEventListener('click', (e) => run(e.target, 'Backing up bookmarks', (show) => backupBookmarks(true, show)));

$('snapshot').addEventListener('change', () => {
  resetPreview();
  updateSourceControls();
});
$('mode').addEventListener('change', resetPreview);

$('preview').addEventListener('click', (e) =>
  run(e.target, 'Calculating', async (show) => {
    const snapshotId = $('snapshot').value;
    if (!snapshotId) throw new Error('No backup selected');
    const mode = $('mode').value;
    const { stats, snapshot } = await call('previewRestore', { snapshotId, mode });
    let text =
      `${KIND_LABEL[snapshot.kind] ?? 'Backup'} from ${snapshot.device} at ${fmtDate(snapshot.createdAt)}\n` +
      `(${fmtCounts(snapshot.counts)})\n\n` +
      `Will add:    ${stats.added}\n`;
    if (mode === 'replace') text += `Will DELETE: ${stats.removed}\n`;
    if (mode === 'merge') text += `Already here: ${stats.skipped}\n`;
    if (mode !== 'import') text += `\nA copy of your current bookmarks is saved to Drive first.`;
    show(text, mode === 'replace' && stats.removed > 0);
    $('apply').disabled = false;
  }),
);

$('apply').addEventListener('click', (e) =>
  run(e.target, 'Restoring', async (show) => {
    const r = await call('applyRestore', { snapshotId: $('snapshot').value, mode: $('mode').value });
    let text = `Done. Added ${r.stats.added}, removed ${r.stats.removed}, skipped ${r.stats.skipped}.`;
    if (r.safety) text += `\nThe previous bookmarks were saved as "copy before restore" (${fmtDate(r.safety)}).`;
    show(text);
    await loadBackups();
  }),
);

// ---------- extensions ----------

$('extBackup').addEventListener('click', (e) =>
  run(e.target, 'Backing up extensions', async (show) => {
    const r = await call('backupExtensions');
    show(
      r.status === 'unchanged'
        ? `Extensions unchanged since the last backup (${fmtExt(r.counts)}).`
        : `Backed up ${fmtExt(r.counts)}.`,
    );
    await loadBackups();
  }),
);

let extMissingUrls = [];

function resetExtCompare() {
  $('extList').hidden = true;
  $('extList').replaceChildren();
  $('extOpenMissing').disabled = true;
  $('extApplyStates').disabled = true;
  extMissingUrls = [];
}

$('extSnapshot').addEventListener('change', resetExtCompare);

function openTab(url, active = true) {
  chrome.tabs.create({ url, active });
}

function extRow(it) {
  const li = document.createElement('li');
  const name = document.createElement('span');
  name.className = 'name';
  name.textContent = it.name;
  name.title = it.id;
  const tag = document.createElement('span');
  tag.className = 'tag';
  li.append(name, tag);

  if (it.status === 'installed') {
    if (it.stateDiffers) {
      tag.classList.add('warn');
      tag.textContent = `installed, ${it.enabled ? 'on' : 'off'} → will turn ${it.savedEnabled ? 'on' : 'off'}`;
    } else {
      tag.textContent = `installed, ${it.enabled ? 'on' : 'off'}`;
    }
    return li;
  }

  tag.classList.add('bad');
  tag.textContent = 'missing';
  if (it.install.kind === 'brave-mv2') {
    const hint = document.createElement('span');
    hint.className = 'tag';
    hint.textContent = 'install via brave://settings/extensions/v2';
    li.append(hint);
  } else if (it.install.url) {
    const a = document.createElement('a');
    a.href = it.install.url;
    a.textContent = it.install.kind === 'store' ? 'Web Store' : 'homepage';
    a.addEventListener('click', (ev) => {
      ev.preventDefault();
      openTab(it.install.url);
    });
    li.append(a);
  } else {
    const hint = document.createElement('span');
    hint.className = 'tag';
    hint.textContent = 'installed manually, no link';
    li.append(hint);
  }
  return li;
}

// Compares the selected list with this browser, renders it, and returns a summary.
async function compareExt() {
  const snapshotId = $('extSnapshot').value;
  if (!snapshotId) throw new Error('No extensions backup selected');
  const { items, notInBackup, snapshot } = await call('compareExtensions', { snapshotId });

  // Missing first, then state changes, then the rest.
  const order = (it) => (it.status === 'missing' ? 0 : it.stateDiffers ? 1 : 2);
  items.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));

  const list = $('extList');
  list.replaceChildren(...items.map(extRow));
  list.hidden = !items.length;

  const missing = items.filter((it) => it.status === 'missing');
  const toToggle = items.filter((it) => it.status === 'installed' && it.stateDiffers);
  extMissingUrls = missing.filter((it) => it.install.kind === 'store').map((it) => it.install.url);
  $('extOpenMissing').disabled = !extMissingUrls.length;
  $('extApplyStates').disabled = !toToggle.length;

  return (
    `Extensions from ${snapshot.device} at ${fmtDate(snapshot.createdAt)}:\n` +
    `  missing here:        ${missing.length}\n` +
    `  on/off differs:      ${toToggle.length}\n` +
    `  installed, matching: ${items.length - missing.length - toToggle.length}\n` +
    `  here but not in backup: ${notInBackup} (left alone)`
  );
}

$('extCompare').addEventListener('click', (e) => run(e.target, 'Comparing', async (show) => show(await compareExt())));

$('extOpenMissing').addEventListener('click', () => {
  // Background tabs, so the popup stays open.
  for (const url of extMissingUrls) openTab(url, false);
  showIn($('extOut'), `Opened ${extMissingUrls.length} Web Store tabs in the background.\nAfter installing, click Compare again.`);
});

$('extApplyStates').addEventListener('click', (e) =>
  run(e.target, 'Applying', async (show) => {
    const r = await call('applyExtensionStates', { snapshotId: $('extSnapshot').value });
    let text = `Changed on/off for ${r.changed} extensions.`;
    if (r.failed.length) text += `\nCould not change:\n  ${r.failed.join('\n  ')}`;
    text += `\n\n${await compareExt()}`; // refresh the list
    show(text, r.failed.length > 0);
  }),
);

// ---------- debug ----------

document.querySelectorAll('[data-action]').forEach((btn) =>
  btn.addEventListener('click', () => run(btn, btn.dataset.action, async (show) => show(await call(btn.dataset.action)))),
);

// Destructive buttons: first click arms (label changes for 4s), second click runs.
function confirmButton(button, label, fn) {
  const original = button.textContent;
  let timer = null;
  button.addEventListener('click', () => {
    if (!timer) {
      button.textContent = 'Click again to confirm';
      timer = setTimeout(() => {
        button.textContent = original;
        timer = null;
      }, 4000);
      return;
    }
    clearTimeout(timer);
    timer = null;
    button.textContent = original;
    run(button, label, fn);
  });
}

confirmButton($('wipeLocal'), 'Deleting local bookmarks', async (show) => {
  const r = await call('wipeLocalBookmarks');
  show(
    r.removed
      ? `Deleted ${r.removed} local items.\nA copy was saved to Drive as "copy before wipe" (${fmtDate(r.safety)}).`
      : 'No local bookmarks to delete.',
  );
  await loadBackups();
});

confirmButton($('wipeDrive'), 'Deleting Drive data', async (show) => {
  const r = await call('wipeDriveData');
  show(`Deleted ${r.deleted} files from Drive.`);
  await loadBackups();
});

$('copy').addEventListener('click', () => {
  navigator.clipboard.writeText($('redirect').value);
  showIn(outFor($('copy')), 'Copied redirect URI.');
});

// ---------- init ----------

// Debug tools: always for unpacked (development) installs; store installs have an
// update_url and only show them with "Show debug tools" ticked in Settings.
(async () => {
  const unpacked = !('update_url' in chrome.runtime.getManifest());
  if (unpacked || (await getSettings()).showDebug) $('debug').hidden = false;
})();

(async () => {
  try {
    $('redirect').value = await call('redirectUrl');
    const account = await loadState();
    if (account) await Promise.all([loadBackups(), loadOtherDevices()]);
    else {
      $('bmStatus').textContent = 'Sign in to see your backups.';
      $('extStatus').textContent = '';
      for (const id of ['snapshot', 'extSnapshot']) $(id).replaceChildren(new Option('Sign in first', ''));
    }
  } catch (err) {
    show(String(err.message || err), true);
  }
})();
