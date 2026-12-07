const out = document.getElementById('out');
const redirect = document.getElementById('redirect');

function show(res) {
  out.classList.toggle('error', !res.ok);
  const value = res.ok ? res.result : res.error;
  out.textContent = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

async function send(type) {
  out.classList.remove('error');
  out.textContent = `${type}…`;
  try {
    show(await chrome.runtime.sendMessage({ type }));
  } catch (err) {
    show({ ok: false, error: String(err) });
  }
}

document.querySelectorAll('[data-action]').forEach((btn) =>
  btn.addEventListener('click', () => send(btn.dataset.action)),
);

document.getElementById('copy').addEventListener('click', () => {
  navigator.clipboard.writeText(redirect.value);
  out.textContent = 'Copied redirect URI.';
});

chrome.runtime.sendMessage({ type: 'redirectUrl' }).then((res) => {
  redirect.value = res?.result ?? '';
});
