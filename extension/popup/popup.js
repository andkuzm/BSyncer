const $ = (id) => document.getElementById(id);
const out = $('out');

async function call(type, args) {
  const res = await chrome.runtime.sendMessage({ type, args });
  if (!res) throw new Error('No response from background');
  if (!res.ok) throw new Error(res.error);
  return res.result;
}

function show(text, isError = false) {
  out.classList.toggle('error', isError);
  out.textContent = typeof text === 'string' ? text : JSON.stringify(text, null, 2);
}

// Runs an action with its button disabled; errors go to the output box.
async function run(button, label, fn) {
  button.disabled = true;
  show(`${label}…`);
  try {
    await fn();
  } catch (err) {
    show(String(err.message || err), true);
  } finally {
    button.disabled = false;
  }
}

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString() : '—');
const KIND_LABEL = { backup: 'Backup', 'pre-restore': 'Copy before restore', 'pre-wipe': 'Copy before wipe' };
const fmtCounts = (c) => `${c?.bookmarks ?? 0} bookmarks, ${c?.folders ?? 0} folders`;

// ---------- state ----------

async function loadState() {
  const { device, account } = await call('getState');
  $('deviceName').value = device.name;
  $('deviceType').value = device.type;
  $('account').textContent = account ?? 'not signed in';
  $('signIn').hidden = !!account;
  $('signOut').hidden = !account;
  return account;
}

async function loadBackups() {
  const status = await call('backupStatus');
  $('lastBackup').textContent = status
    ? `Last backup: ${fmtDate(status.createdAt)} from ${status.deviceName} (${fmtCounts(status.counts)})`
    : 'No backup yet.';

  const snaps = await call('listSnapshots');
  const select = $('snapshot');
  select.replaceChildren();
  if (!snaps.length) select.append(new Option('No backups yet', ''));
  const backups = document.createElement('optgroup');
  backups.label = 'Backups';
  const safety = document.createElement('optgroup');
  safety.label = 'Safety copies (taken automatically)';
  for (const s of snaps) {
    let label = `${fmtDate(s.modifiedTime)} · ${s.deviceName}`;
    if (s.latest) label += ' (latest)';
    if (s.kind === 'backup') backups.append(new Option(label, s.id));
    else safety.append(new Option(`${KIND_LABEL[s.kind] ?? s.kind}: ${label}`, s.id));
  }
  for (const group of [backups, safety]) if (group.children.length) select.append(group);
  select.selectedIndex = 0; // latest backup (server sorts it first)
  resetPreview();
}

function resetPreview() {
  $('apply').disabled = true;
}

// ---------- actions ----------

$('signIn').addEventListener('click', (e) =>
  run(e.target, 'Signing in', async () => {
    show(await call('signIn'));
    await loadState();
    await loadBackups();
  }),
);

$('signOut').addEventListener('click', (e) =>
  run(e.target, 'Signing out', async () => {
    show(await call('signOut'));
    await loadState();
  }),
);

$('saveDevice').addEventListener('click', (e) =>
  run(e.target, 'Saving', async () => {
    const d = await call('updateDevice', { name: $('deviceName').value, type: $('deviceType').value });
    show(`Saved: ${d.name} (${d.type})`);
  }),
);

async function backup(force) {
  const r = await call('backupBookmarks', { force });
  $('forceBackup').hidden = true;
  if (r.status === 'unchanged') show(`Nothing changed since the last backup (${fmtCounts(r.counts)}).`);
  else if (r.status === 'saved') show(`Backed up ${fmtCounts(r.counts)}.`);
  else if (r.status === 'confirm') {
    show(
      `This browser has much less than the stored backup:\n` +
        `  here:   ${fmtCounts(r.local)}\n` +
        `  backup: ${fmtCounts(r.remote)} (from ${r.remoteDevice})\n\n` +
        `On a new browser, restore first. Back up anyway only if the deletions are intended.`,
      true,
    );
    $('forceBackup').hidden = false;
    return;
  }
  await loadBackups();
}

$('backup').addEventListener('click', (e) => run(e.target, 'Backing up', () => backup(false)));
$('forceBackup').addEventListener('click', (e) => run(e.target, 'Backing up', () => backup(true)));

$('snapshot').addEventListener('change', resetPreview);
$('mode').addEventListener('change', resetPreview);

$('preview').addEventListener('click', (e) =>
  run(e.target, 'Calculating', async () => {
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
  run(e.target, 'Restoring', async () => {
    const r = await call('applyRestore', { snapshotId: $('snapshot').value, mode: $('mode').value });
    let text = `Done. Added ${r.stats.added}, removed ${r.stats.removed}, skipped ${r.stats.skipped}.`;
    if (r.safety) text += `\nThe previous bookmarks were saved as "copy before restore" (${fmtDate(r.safety)}).`;
    show(text);
    await loadBackups();
  }),
);

// ---------- debug ----------

document.querySelectorAll('[data-action]').forEach((btn) =>
  btn.addEventListener('click', () => run(btn, btn.dataset.action, async () => show(await call(btn.dataset.action)))),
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

confirmButton($('wipeLocal'), 'Deleting local bookmarks', async () => {
  const r = await call('wipeLocalBookmarks');
  show(
    r.removed
      ? `Deleted ${r.removed} local items.\nA copy was saved to Drive as "copy before wipe" (${fmtDate(r.safety)}).`
      : 'No local bookmarks to delete.',
  );
  await loadBackups();
});

confirmButton($('wipeDrive'), 'Deleting Drive data', async () => {
  const r = await call('wipeDriveData');
  show(`Deleted ${r.deleted} files from Drive.`);
  await loadBackups();
});

$('copy').addEventListener('click', () => {
  navigator.clipboard.writeText($('redirect').value);
  show('Copied redirect URI.');
});

// ---------- init ----------

(async () => {
  try {
    $('redirect').value = await call('redirectUrl');
    const account = await loadState();
    if (account) await loadBackups();
    else {
      $('lastBackup').textContent = 'Sign in to see your backups.';
      $('snapshot').replaceChildren(new Option('Sign in first', ''));
    }
  } catch (err) {
    show(String(err.message || err), true);
  }
})();
