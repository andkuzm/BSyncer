const NUMBER_FIELDS = ['addDelaySec', 'deleteDelayMin', 'pullIntervalMin', 'autoBackupLimit'];
const CHECKBOXES = ['pullEnabled', 'syncOnStartup', 'backupOnClose', 'showDebug'];
const SELECTS = ['autoBackupLimitScope'];
const $ = (id) => document.getElementById(id);
const status = $('status');

async function call(type, args) {
  const res = await chrome.runtime.sendMessage({ type, args });
  if (!res?.ok) throw new Error(res?.error ?? 'No response from background');
  return res.result;
}

function syncPullField() {
  $('pullIntervalMin').disabled = !$('pullEnabled').checked;
}

function fill(settings) {
  for (const f of NUMBER_FIELDS) $(f).value = settings[f];
  for (const f of CHECKBOXES) $(f).checked = !!settings[f];
  for (const f of SELECTS) $(f).value = settings[f];
  syncPullField();
  $('retentionNote').textContent = settings.retentionShared
    ? 'Shared by all devices (stored in Drive).'
    : `Couldn't reach Drive (${settings.retentionError ?? 'unknown error'}); showing and saving this browser's copy only.`;
}

$('pullEnabled').addEventListener('change', syncPullField);

$('save').addEventListener('click', async () => {
  const input = {};
  for (const f of NUMBER_FIELDS) input[f] = $(f).value;
  for (const f of CHECKBOXES) input[f] = $(f).checked;
  for (const f of SELECTS) input[f] = $(f).value;
  try {
    fill(await call('saveSettings', input)); // shows values after clamping to limits
    status.textContent = 'Saved.';
  } catch (err) {
    status.textContent = `Error: ${err.message}`;
  }
  setTimeout(() => (status.textContent = ''), 3000);
});

call('getSettings').then(fill, (err) => (status.textContent = `Error: ${err.message}`));

// ---------- backups in Drive ----------

const KIND_LABEL = {
  backup: 'Manual backup',
  auto: 'Automatic backup',
  sync: 'Auto-sync save',
  'pre-restore': 'Copy before restore',
  'pre-wipe': 'Copy before wipe',
};
const DATA_LABEL = { bookmarks: 'Bookmarks', extensions: 'Extensions' };

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString() : '—');
const fmtSize = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const backupsStatus = $('backupsStatus');
let rows = [];

function selectedRows() {
  return [...document.querySelectorAll('#backupsTable tbody input:checked')].map((cb) => rows[Number(cb.dataset.index)]);
}

function updateSelection() {
  const boxes = [...document.querySelectorAll('#backupsTable tbody input')];
  const checked = boxes.filter((cb) => cb.checked);
  for (const cb of boxes) cb.closest('tr').classList.toggle('selected', cb.checked);
  $('selectAll').checked = boxes.length > 0 && checked.length === boxes.length;
  $('selectAll').indeterminate = checked.length > 0 && checked.length < boxes.length;
  resetDeleteButton();
  $('deleteSelected').disabled = checked.length === 0;
  $('deleteSelected').textContent = checked.length ? `Delete selected (${checked.length})` : 'Delete selected';
}

function notes(r) {
  const n = [];
  if (r.kind === 'sync') {
    n.push(`${r.versions} version${r.versions === 1 ? '' : 's'}`);
    if (r.counts) n.push(`${r.counts.bookmarks} bookmarks`);
    if (r.following) n.push('followed by this browser');
  }
  if (r.latest) n.push(r.type === 'bookmarks' ? 'latest backup' : "device's latest list");
  return n.join(' · ');
}

function render() {
  const body = document.querySelector('#backupsTable tbody');
  body.replaceChildren(
    ...rows.map((r, i) => {
      const tr = document.createElement('tr');
      if (r.kind === 'sync') tr.className = 'sync';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.index = i;
      cb.addEventListener('change', updateSelection);
      const cells = [
        fmtDate(r.time),
        DATA_LABEL[r.type] ?? r.type,
        KIND_LABEL[r.kind] ?? r.kind,
        r.deviceName ?? '—',
        fmtSize(r.size),
        notes(r),
      ].map((text, col) => {
        const td = document.createElement('td');
        td.textContent = text;
        if (col === 4) td.className = 'num';
        return td;
      });
      const first = document.createElement('td');
      first.append(cb);
      tr.append(first, ...cells);
      // Clicking anywhere on the row toggles it.
      tr.addEventListener('click', (e) => {
        if (e.target !== cb) {
          cb.checked = !cb.checked;
          updateSelection();
        }
      });
      return tr;
    }),
  );
  backupsStatus.textContent = rows.length ? `${rows.length} items` : 'Nothing stored in Drive yet.';
  updateSelection();
}

async function loadBackupsTable() {
  backupsStatus.textContent = 'Loading…';
  try {
    rows = await call('listAllBackups');
    render();
  } catch (err) {
    backupsStatus.textContent = `Error: ${err.message}`;
  }
}

$('selectAll').addEventListener('change', (e) => {
  for (const cb of document.querySelectorAll('#backupsTable tbody input')) cb.checked = e.target.checked;
  updateSelection();
});

$('refresh').addEventListener('click', loadBackupsTable);

// Two clicks: the first arms the button for 4 seconds.
let armTimer = null;
function resetDeleteButton() {
  clearTimeout(armTimer);
  armTimer = null;
}

$('deleteSelected').addEventListener('click', async () => {
  const items = selectedRows();
  if (!items.length) return;
  const button = $('deleteSelected');
  if (!armTimer) {
    button.textContent = `Click again to delete ${items.length}`;
    armTimer = setTimeout(updateSelection, 4000);
    return;
  }
  resetDeleteButton();
  button.disabled = true;
  backupsStatus.textContent = `Deleting ${items.length}…`;
  try {
    const results = await call('deleteSnapshots', {
      items: items.map((r) => ({ type: r.type, snapshotId: r.id })),
    });
    const failed = results.filter((r) => !r.ok);
    await loadBackupsTable();
    backupsStatus.textContent =
      `Deleted ${results.length - failed.length} of ${results.length}.` +
      (failed.length ? ` Failed: ${failed.map((f) => f.error).join('; ')}` : '');
  } catch (err) {
    backupsStatus.textContent = `Error: ${err.message}`;
    updateSelection();
  }
});

loadBackupsTable().then(() => {
  if (location.hash === '#backups') $('backups').scrollIntoView();
});
