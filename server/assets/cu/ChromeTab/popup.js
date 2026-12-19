const state = document.getElementById('state');
async function update(action) {
  const input = document.getElementById('code');
  let origin;
  if (action === 'pair') {
    const domain = document.getElementById('domain').value.trim().toLowerCase();
    if (!/^[a-z0-9-]+(?:[.][a-z0-9-]+)*[.][a-z]{2,}$/.test(domain)) {
      state.textContent = 'Введите домен без https:// и пути.';
      return;
    }
    origin = 'https://' + domain;
    if (!await chrome.permissions.request({ origins: [origin + '/*'] })) {
      state.textContent = 'Нет разрешения на этот сайт.';
      return;
    }
  }
  const w = await chrome.windows.getCurrent();
  const answer = await chrome.runtime.sendMessage({ action, origin, code: input.value.trim(), windowId: w.id });
  input.value = '';
  state.textContent = answer;
}
for (const a of ['pair', 'off']) document.getElementById(a).onclick = () => update(a);
void update('status');
