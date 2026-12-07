const NUMBER_FIELDS = ['addDelaySec', 'deleteDelayMin', 'pullIntervalMin'];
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
  $('pullEnabled').checked = !!settings.pullEnabled;
  syncPullField();
}

$('pullEnabled').addEventListener('change', syncPullField);

$('save').addEventListener('click', async () => {
  const input = Object.fromEntries(NUMBER_FIELDS.map((f) => [f, $(f).value]));
  input.pullEnabled = $('pullEnabled').checked;
  try {
    fill(await call('saveSettings', input)); // shows values after clamping to limits
    status.textContent = 'Saved.';
  } catch (err) {
    status.textContent = `Error: ${err.message}`;
  }
  setTimeout(() => (status.textContent = ''), 3000);
});

call('getSettings').then(fill, (err) => (status.textContent = `Error: ${err.message}`));
