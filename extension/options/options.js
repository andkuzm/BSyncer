const FIELDS = ['addDelaySec', 'deleteDelayMin', 'pullIntervalMin'];
const status = document.getElementById('status');

async function call(type, args) {
  const res = await chrome.runtime.sendMessage({ type, args });
  if (!res?.ok) throw new Error(res?.error ?? 'No response from background');
  return res.result;
}

function fill(settings) {
  for (const f of FIELDS) document.getElementById(f).value = settings[f];
}

document.getElementById('save').addEventListener('click', async () => {
  const input = Object.fromEntries(FIELDS.map((f) => [f, document.getElementById(f).value]));
  try {
    fill(await call('saveSettings', input)); // shows values after clamping to limits
    status.textContent = 'Saved.';
  } catch (err) {
    status.textContent = `Error: ${err.message}`;
  }
  setTimeout(() => (status.textContent = ''), 3000);
});

call('getSettings').then(fill, (err) => (status.textContent = `Error: ${err.message}`));
