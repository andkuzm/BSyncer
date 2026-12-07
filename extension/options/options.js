const NUMBER_FIELDS = ['addDelaySec', 'deleteDelayMin', 'pullIntervalMin', 'autoBackupLimit'];
const CHECKBOXES = ['pullEnabled', 'syncOnStartup', 'backupOnClose'];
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
