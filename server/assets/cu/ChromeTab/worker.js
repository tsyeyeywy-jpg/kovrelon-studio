// No content scripts, keyboard events, arbitrary JS or active-tab access.
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let session;
const valid = raw => {
  const u = new URL(raw);
  return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.') &&
    !/(?:\.local|\.localhost|\.internal|\.\d+)$/.test(u.hostname);
};
async function post(s, body) {
  if (session !== s) throw Error();
  const r = await fetch('http://127.0.0.1:' + s.port + '/', {
    method: 'POST', headers: { Authorization: 'Bearer ' + s.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(3000)
  });
  if (!r.ok) throw Error();
  return r.json();
}
async function owned(s) {
  const t = await chrome.tabs.get(s.tab);
  if (session !== s || t.active || t.windowId !== s.windowId || s.lost) throw Error();
  return t;
}
async function execute(s, cmd) {
  const live = async () => {
    if (!(await post(s, { check: cmd.id })).live || session !== s) throw Error();
  };
  if (cmd.op === 'navigate') {
    if (!valid(cmd.url) || new URL(cmd.url).origin !== s.origin) throw Error();
    await live();
    if (s.tab === undefined) {
      if (s.opening) throw Error();
      s.opening = true;
      const t = await chrome.tabs.create({ active: false, windowId: s.windowId, url: cmd.url });
      s.tab = t.id;
    } else {
      const t = await owned(s);
      if (t.url !== cmd.url) await chrome.tabs.update(s.tab, { url: cmd.url });
    }
  }
  const until = Date.now() + 18000;
  let t = await owned(s);
  while (t.status !== 'complete' || t.pendingUrl) {
    if (Date.now() > until) throw Error();
    await delay(150);
    t = await owned(s);
  }
  if (!valid(t.url) || new URL(t.url).origin !== s.origin) throw Error();
  let text;
  if (cmd.op === 'read' || cmd.op === 'scroll') {
    await live();
    t = await owned(s);
    if (!valid(t.url) || new URL(t.url).origin !== s.origin) throw Error();
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: s.tab },
      args: [cmd.op, cmd.dy || 0, t.url],
      func: (op, dy, expected) => {
        if (!document.hidden || location.href !== expected) return null;
        if (op === 'scroll') { window.scrollBy(0, dy); return ''; }
        // Extract visible text nodes only. Never inspect form values.
        const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const lines = [];
        let n = 0;
        while (n < 15000 && walk.nextNode()) {
          const el = walk.currentNode.parentElement;
          if (!el || el.closest('input,textarea,select,script,style,noscript,[contenteditable],[hidden],[aria-hidden="true"]') ||
              !el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') continue;
          let line = walk.currentNode.nodeValue.trim();
          if (!line) continue;
          const a = el.closest('a[href]');
          if (a && a.protocol === 'https:' && !a.password && !a.username) line += ' ' + a.origin + a.pathname;
          lines.push(line);
          n += line.length + 1;
        }
        return lines.join('\n').slice(0,15000);
      }
    });
    if (typeof frame?.result !== 'string') throw Error();
    text = frame.result;
  }
  const current = await owned(s);
  if (current.url !== t.url || current.status !== 'complete') throw Error();
  const u = new URL(t.url);
  return { ok: true, title: t.title?.slice(0,500), url: u.origin + u.pathname, text };
}
async function poll(s) {
  try {
    while (session === s) {
      if (!await chrome.permissions.contains({ origins: [s.origin + '/*'] })) throw Error();
      const cmd = await post(s, {});
      if (cmd.id) {
        const r = await execute(s, cmd).catch(() => ({ ok: false }));
        await post(s, { id: cmd.id, ...r });
      }
      await delay(450);
    }
  } catch { if (session === s) session = undefined; }
}
async function control(m) {
  if (m.action === 'off' && session) {
    const origin = session.origin;
    session = undefined;
    await chrome.permissions.remove({ origins: [origin + '/*'] });
  }
  if (m.action === 'pair') {
    if (!/^\d{1,5}:[a-zA-Z0-9_-]{43}$/.test(m.code)) return 'Проверьте код.';
    const [port, token] = m.code.split(':');
    if ((await chrome.storage.session.get('used')).used === token) return 'Получите новый код в Kovrelon.';
    if (session) return 'Сначала отключите текущее соединение.';
    if (!valid(m.origin) || !await chrome.permissions.contains({ origins: [m.origin + '/*'] })) return 'Нет разрешения для этого сайта.';
    const s = session = { port, token, origin: m.origin, windowId: m.windowId };
    try {
      await post(s, { check: 'pair' });
      await chrome.storage.session.set({ used: token });
      void poll(s);
    } catch { session = undefined; return 'Нет подключения. Проверьте код и запущено ли приложение.'; }
  }
  return session ? 'Подключено. Оставьте вкладку ИИ в фоне.' : 'Отключено';
}
chrome.runtime.onMessage.addListener((m, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL('popup.html')) return;
  control(m).then(respond, () => respond('Не удалось подключиться'));
  return true;
});
