// Nexus AI Studio — Electron main process.
//
// What it does:
//  * starts the local Nexus server (the same one START_NEXUS_AI.cmd runs) as a
//    child process using Electron's bundled Node, or attaches to one that is
//    already running on 127.0.0.1:<port>;
//  * shows the UI in a hardened window (context isolation, sandbox, no Node in
//    the page, navigation locked to the local server);
//  * offers a narrow bridge (preload.cjs) for native dialogs, notifications and
//    preferences. There is no generic shell or file access for the page.
//
// What it never does: it does not stop, restart or reconfigure Ollama, and it
// does not install models or other software.
import { app, BrowserWindow, dialog, ipcMain, Notification, shell, session, Menu, nativeTheme, screen, globalShortcut, Tray, nativeImage } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = app.getVersion();
const DEFAULT_PORT = 3210;
const isWin = process.platform === 'win32';

// ---------- single instance ----------
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// ---------- preferences (window state, data folder) ----------
const portableDir = process.env.PORTABLE_EXECUTABLE_DIR || null;
const prefsDir = portableDir ? path.join(portableDir, 'NexusData') : app.getPath('userData');
fs.mkdirSync(prefsDir, { recursive: true });
const prefsFile = path.join(prefsDir, 'desktop.json');
/** @type {{ dataDir?: string, port?: number, window?: { x?: number, y?: number, width: number, height: number, maximized: boolean }, notifications?: boolean, closeBehavior?: 'quit', closeToTray?: boolean }} */
let prefs = {};
try {
  prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf8'));
} catch {
  prefs = {};
}
const savePrefs = () => {
  try {
    fs.writeFileSync(prefsFile, JSON.stringify(prefs, null, 2));
  } catch (e) {
    log(`prefs not saved: ${e.message}`);
  }
};
const dataDir = prefs.dataDir || (portableDir ? path.join(portableDir, 'NexusData', 'data') : path.join(app.getPath('userData'), 'data'));
const logsDir = path.join(dataDir, 'logs');
fs.mkdirSync(logsDir, { recursive: true });
const logFile = path.join(logsDir, 'desktop.log');
function log(line) {
  try {
    fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
  } catch {
    /* ignore */
  }
}

// ---------- where the server and web files are ----------
// Packaged: resources/app/{server,web}; dev: the monorepo next to desktop/.
const appRoot = app.isPackaged ? path.join(process.resourcesPath, 'app', 'bundle') : path.resolve(here, '..', '..');
const serverEntry = path.join(appRoot, 'server', 'dist', 'index.js');
const webDir = path.join(appRoot, 'web', 'dist');

// ---------- server lifecycle ----------
/** @type {import('node:child_process').ChildProcess | null} */
let child = null;
let serverMode = /** @type {'managed' | 'attached'} */ ('managed');
let port = prefs.port || DEFAULT_PORT;
let quitting = false;

async function health(p, timeoutMs = 1500) {
  try {
    const r = await fetch(`http://127.0.0.1:${p}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.app === 'nexus-ai-studio' ? j : null;
  } catch {
    return null;
  }
}
function portFree(p) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(p, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}
async function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = /** @type {net.AddressInfo} */ (s.address()).port;
      s.close(() => resolve(p));
    });
  });
}

async function startServer() {
  // Attach to a Nexus that is already running (e.g. started with START_NEXUS_AI.cmd).
  if (await health(port)) {
    serverMode = 'attached';
    log(`attached to running server on ${port}`);
    return;
  }
  if (!(await portFree(port))) {
    const other = await freePort();
    log(`port ${port} is used by another program; using ${other}`);
    port = other;
  }
  if (!fs.existsSync(serverEntry)) throw new Error(`Не найден сервер Nexus: ${serverEntry}`);
  const out = fs.openSync(path.join(logsDir, 'server.log'), 'a');
  child = spawn(process.execPath, [serverEntry], {
    cwd: path.dirname(path.dirname(serverEntry)),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NEXUS_DATA_DIR: dataDir,
      NEXUS_WEB_DIR: webDir,
      NEXUS_PORT: String(port),
      NEXUS_HOST: '127.0.0.1',
      NEXUS_DESKTOP: '1',
    },
    stdio: ['ignore', out, out],
    windowsHide: true,
  });
  serverMode = 'managed';
  child.on('exit', (code, signal) => {
    log(`server exited code=${code} signal=${signal}`);
    child = null;
    if (!quitting) {
      dialog.showErrorBox('Nexus AI Studio', `Локальный сервер Nexus остановился (код ${code ?? signal}). Подробности: ${path.join(logsDir, 'server.log')}`);
      app.quit();
    }
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 30_000) {
    if (await health(port, 800)) return;
    if (!child) throw new Error('Сервер завершился при запуске');
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Сервер не ответил за 30 секунд');
}

/** Stop only the server this app started; an attached server and Ollama are left alone. */
async function stopServer() {
  if (!child) return;
  const proc = child;
  try {
    const token = fs.readFileSync(path.join(dataDir, 'shutdown.token'), 'utf8').trim();
    const r = await fetch(`http://127.0.0.1:${port}/api/system/shutdown`, { method: 'POST', headers: { 'x-nexus-client': '1', 'x-nexus-shutdown-token': token, 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(2000) });
    if (!r.ok) log(`graceful stop refused: HTTP ${r.status}`);
  } catch (e) {
    log(`graceful stop failed: ${e.message}`);
  }
  const done = await new Promise((resolve) => {
    if (proc.exitCode !== null) return resolve(true);
    const t = setTimeout(() => resolve(false), 5000);
    proc.once('exit', () => (clearTimeout(t), resolve(true)));
  });
  if (!done) {
    log('server did not exit in 5 s; killing it');
    proc.kill();
  }
}

// ---------- window ----------
/** @type {BrowserWindow | null} */
let win = null;
const origin = () => `http://127.0.0.1:${port}`;
const isAppUrl = (u) => {
  try {
    return new URL(u).origin === origin();
  } catch {
    return false;
  }
};

function restoreBounds() {
  const w = prefs.window;
  if (!w) return { width: 1440, height: 900 };
  const visible = screen.getAllDisplays().some((d) => w.x !== undefined && w.y !== undefined && w.x < d.bounds.x + d.bounds.width - 100 && w.x + w.width > d.bounds.x + 100 && w.y >= d.bounds.y - 20 && w.y < d.bounds.y + d.bounds.height - 100);
  return visible ? { x: w.x, y: w.y, width: w.width, height: w.height } : { width: w.width, height: w.height };
}

// ---------- splash (Phase 86) ----------
// A static local page shown while the server starts. No preload, no Node, no network.
let splash = null;
function showSplash() {
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
  html,body{margin:0;height:100%;background:#0B0D12;color:#E6E8EE;font:13px 'Segoe UI',system-ui,sans-serif;display:grid;place-items:center;-webkit-app-region:drag;user-select:none}
  .t{font-size:20px;font-weight:600;letter-spacing:.2px}.g{background:linear-gradient(90deg,#8b5cf6,#22d3ee);-webkit-background-clip:text;color:transparent}
  .s{margin-top:10px;color:#9aa0b2}.bar{margin:18px auto 0;width:180px;height:3px;border-radius:2px;background:#1c2029;overflow:hidden}
  .bar i{display:block;width:40%;height:100%;background:linear-gradient(90deg,#8b5cf6,#22d3ee);animation:m 1.2s ease-in-out infinite}
  @keyframes m{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}@media (prefers-reduced-motion:reduce){.bar i{animation:none;width:100%}}
  </style></head><body><div style="text-align:center"><div class="t">Nexus <span class="g">AI Studio</span></div><div class="s">Запуск локального сервера… · v${VERSION}</div><div class="bar"><i></i></div></div></body></html>`;
  splash = new BrowserWindow({ width: 420, height: 220, frame: false, resizable: false, movable: true, show: false, center: true, backgroundColor: '#0B0D12', skipTaskbar: false, title: 'Nexus AI Studio', icon: path.join(here, '..', 'build', 'icon.png'), webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
  splash.once('ready-to-show', () => splash?.show());
  splash.on('closed', () => (splash = null));
  void splash.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}
function closeSplash() {
  if (splash && !splash.isDestroyed()) splash.close();
  splash = null;
}

// ---------- tray (Phase 86) ----------
let tray = null;
async function stopCuQuietly(reason) {
  try {
    const r = await fetch(`${origin()}/api/cu/stop`, { method: 'POST', headers: { 'x-nexus-client': '1', 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(3000) });
    const j = await r.json().catch(() => ({}));
    if (j.stopped && Notification.isSupported()) new Notification({ title: 'Computer Use остановлен', body: reason }).show();
  } catch (e) {
    log(`cu stop failed: ${e.message}`);
  }
}
function showMain() {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Открыть Nexus AI Studio', click: showMain },
    { label: 'Остановить Computer Use', click: () => void stopCuQuietly('Сессия остановлена из меню в трее') },
    { type: 'separator' },
    { label: 'Сворачивать в трей при закрытии окна', type: 'checkbox', checked: !!prefs.closeToTray, click: (i) => ((prefs.closeToTray = i.checked), savePrefs()) },
    { label: 'Папка логов', click: () => void shell.openPath(logsDir) },
    { type: 'separator' },
    { label: 'Выход', click: () => app.quit() },
  ]);
}
function createTray() {
  if (tray) return;
  try {
    const img = nativeImage.createFromPath(path.join(here, '..', 'build', isWin ? 'icon.ico' : 'icon.png'));
    tray = new Tray(img.isEmpty() ? nativeImage.createFromPath(path.join(here, '..', 'build', 'icon.png')) : img);
    tray.setToolTip(`Nexus AI Studio ${VERSION}`);
    tray.setContextMenu(buildTrayMenu());
    tray.on('click', showMain);
  } catch (e) {
    log(`tray unavailable: ${e.message}`);
    tray = null;
  }
}

function createWindow() {
  nativeTheme.themeSource = 'dark';
  win = new BrowserWindow({
    ...restoreBounds(),
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#0B0A10',
    title: 'Nexus AI Studio',
    icon: path.join(here, '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0B0A10', symbolColor: '#A3A0B6', height: 56 },
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged || process.env.NEXUS_DEVTOOLS === '1',
    },
  });
  if (prefs.window?.maximized) win.maximize();
  win.once('ready-to-show', () => (win?.show(), closeSplash()));
  const remember = () => {
    if (!win || win.isMinimized() || win.isFullScreen()) return;
    const max = win.isMaximized();
    const b = max ? prefs.window ?? win.getNormalBounds() : win.getBounds();
    prefs.window = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: max };
  };
  win.on('resize', remember);
  win.on('move', remember);
  win.on('close', (e) => {
    remember();
    savePrefs();
    // Close to tray only when the user turned it on. A hidden window must not keep watching
    // the desktop, so a running Computer Use session is stopped first.
    if (prefs.closeToTray && tray && !quitting) {
      e.preventDefault();
      void stopCuQuietly('Окно Nexus свёрнуто в трей, сессия остановлена');
      win?.hide();
    }
  });
  win.on('closed', () => (win = null));

  const wc = win.webContents;
  // Navigation stays on the local server; everything else opens in the system browser (http/https only).
  wc.on('will-navigate', (e, url) => {
    if (!isAppUrl(url)) {
      e.preventDefault();
      openExternalSafe(url);
    }
  });
  wc.on('will-redirect', (e, url) => {
    if (!isAppUrl(url)) e.preventDefault();
  });
  wc.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());
  wc.on('render-process-gone', (_e, d) => log(`renderer gone: ${d.reason}`));
  win.loadURL(origin());
}

function openExternalSafe(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' || (u.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(u.hostname))) {
      void shell.openExternal(u.toString());
      return true;
    }
  } catch {
    /* not a URL */
  }
  log(`blocked external open: ${String(url).slice(0, 200)}`);
  return false;
}

// ---------- the bridge (validated; every handler checks the sender) ----------
const fromApp = (e) => !!win && e.sender === win.webContents && isAppUrl(e.senderFrame?.url ?? '');
const str = (v, max = 2000) => (typeof v === 'string' && v.length <= max ? v : null);
const handle = (ch, fn) =>
  ipcMain.handle(ch, async (e, ...args) => {
    if (!fromApp(e)) throw new Error('Запрос не из окна Nexus');
    return fn(...args);
  });

handle('nexus:saveAs', async (url, suggested) => {
  const u = str(url);
  const name = (str(suggested, 255) ?? 'file').replace(/[\\/:*?"<>|]+/g, '_');
  if (!u) throw new Error('Неверный адрес');
  const abs = new URL(u, origin());
  // Only files the local server serves for the workspace / exports.
  if (abs.origin !== origin() || !/^\/api\/ws\/(chat|project)\/[^/]+\/(raw|zip)$/.test(abs.pathname)) throw new Error('Этот адрес нельзя сохранить');
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), name) });
  if (r.canceled || !r.filePath) return { saved: false };
  const res = await fetch(abs, { headers: { 'x-nexus-client': '1' } });
  if (!res.ok) throw new Error(`Сервер вернул HTTP ${res.status}`);
  fs.writeFileSync(r.filePath, Buffer.from(await res.arrayBuffer()));
  return { saved: true, path: r.filePath };
});
handle('nexus:pickFolder', async (title) => {
  const r = await dialog.showOpenDialog(win, { title: str(title, 200) ?? 'Выберите папку', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0] ?? null;
});
handle('nexus:pickFiles', async (opts) => {
  const filters = Array.isArray(opts?.filters) ? opts.filters.filter((f) => str(f?.name, 80) && Array.isArray(f.extensions)).map((f) => ({ name: f.name, extensions: f.extensions.filter((x) => typeof x === 'string' && /^[\w*]{1,10}$/.test(x)) })) : undefined;
  const r = await dialog.showOpenDialog(win, { title: str(opts?.title, 200) ?? 'Выберите файлы', properties: ['openFile', 'multiSelections'], filters });
  return r.canceled ? [] : r.filePaths;
});
handle('nexus:openExternal', async (url) => openExternalSafe(str(url) ?? ''));
handle('nexus:notify', async (kind, title, body) => {
  if (prefs.notifications === false || !Notification.isSupported()) return;
  if (win?.isFocused() && kind !== 'approval') return;
  const n = new Notification({ title: str(title, 120) ?? 'Nexus AI Studio', body: str(body, 400) ?? '', silent: kind !== 'approval' });
  n.on('click', () => (win?.isMinimized() && win.restore(), win?.focus()));
  n.show();
});
const PREF_KEYS = ['notifications', 'dataDir', 'port'];
const publicPrefs = () => ({ notifications: prefs.notifications !== false, dataDir, configuredDataDir: prefs.dataDir ?? null, port, configuredPort: prefs.port ?? null });
handle('nexus:getPrefs', async () => publicPrefs());
handle('nexus:setPrefs', async (p) => {
  if (!p || typeof p !== 'object') throw new Error('Неверные настройки');
  for (const k of Object.keys(p)) if (!PREF_KEYS.includes(k)) throw new Error(`Неизвестная настройка ${k}`);
  if ('notifications' in p) prefs.notifications = !!p.notifications;
  if ('dataDir' in p) {
    if (p.dataDir === null) delete prefs.dataDir;
    else {
      const d = str(p.dataDir, 500);
      if (!d || !path.isAbsolute(d)) throw new Error('Нужен абсолютный путь к папке');
      prefs.dataDir = d;
    }
  }
  if ('port' in p) {
    if (p.port === null) delete prefs.port;
    else if (Number.isInteger(p.port) && p.port >= 1024 && p.port <= 65535) prefs.port = p.port;
    else throw new Error('Порт от 1024 до 65535');
  }
  savePrefs();
  return { ...publicPrefs(), restartRequired: 'dataDir' in p || 'port' in p };
});
handle('nexus:toggleFullscreen', async () => win?.setFullScreen(!win.isFullScreen()));
handle('nexus:info', async () => ({ dataDir: serverMode === 'attached' ? '(папка уже запущенного сервера Nexus)' : dataDir, logsDir, serverMode, port, packaged: app.isPackaged, version: VERSION }));
// Computer Use emergency stop: global shortcuts that exist only while the AI may act on the computer.
// Ctrl+Shift+F12 is armed while Computer Use is switched on; Esc (0.9) only while an answer is
// actually controlling a window, so Esc keeps working normally in every other program otherwise.
const CU_STOP_KEY = 'CommandOrControl+Shift+F12';
const CU_ESC_KEY = 'Escape';
async function cuEmergencyStop(how) {
  try {
    await fetch(`${origin()}/api/cu/stop`, { method: 'POST', headers: { 'x-nexus-client': '1', 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(3000) });
    if (Notification.isSupported()) new Notification({ title: 'Computer Use остановлен', body: `Управление прервано клавишей ${how}` }).show();
  } catch (e) {
    log(`cu stop failed: ${e.message}`);
  }
  if (globalShortcut.isRegistered(CU_ESC_KEY)) globalShortcut.unregister(CU_ESC_KEY);
}
function setShortcut(key, on, how) {
  if (on && !globalShortcut.isRegistered(key)) {
    const ok = globalShortcut.register(key, () => void cuEmergencyStop(how));
    if (!ok) log(`could not register ${key} (used by another program)`);
    return ok;
  }
  if (!on && globalShortcut.isRegistered(key)) globalShortcut.unregister(key);
  return true;
}
handle('nexus:cuArm', async (on, opts) => {
  setShortcut(CU_STOP_KEY, !!on, 'Ctrl+Shift+F12');
  // Esc is armed only while the AI is acting (opts.esc) — never while Computer Use is just enabled.
  setShortcut(CU_ESC_KEY, !!on && !!opts?.esc, 'Esc');
  return { esc: globalShortcut.isRegistered(CU_ESC_KEY), stop: globalShortcut.isRegistered(CU_STOP_KEY) };
});
// 0.8 updates: run an installer the server downloaded and verified (SHA-256) into data/updates.
// Only files inside that folder, only .exe, and only after the user confirms in a native dialog.
handle('nexus:runInstaller', async (file) => {
  const dir = path.resolve(dataDir, 'updates');
  const p = path.resolve(String(file ?? ''));
  if (!p.startsWith(dir + path.sep) || !/\.exe$/i.test(p) || !fs.existsSync(p)) return { started: false, error: 'Файл не из папки обновлений Nexus' };
  const r = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Установить', 'Отмена'],
    defaultId: 1,
    cancelId: 1,
    title: 'Обновление Nexus AI Studio',
    message: `Запустить установщик ${path.basename(p)}?`,
    detail: 'Nexus закроется, чтобы установщик мог заменить файлы. Ваши чаты и настройки хранятся отдельно; перед скачиванием сделана резервная копия базы. Установщик без цифровой подписи — Windows может показать предупреждение SmartScreen.',
  });
  if (r.response !== 0) return { started: false };
  const child = spawn(p, [], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  setTimeout(() => app.quit(), 500);
  return { started: true };
});
handle('nexus:openPath', async (which) => {
  const p = which === 'logs' ? logsDir : which === 'data' ? dataDir : null;
  if (!p) throw new Error('Неизвестная папка');
  await shell.openPath(p);
});

// ---------- app lifecycle ----------
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  // The page asks for nothing beyond clipboard writes and notifications; everything else is denied.
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, details) => cb(isAppUrl(details.requestingUrl ?? '') && ['clipboard-sanitized-write', 'notifications', 'fullscreen'].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm, requestingOrigin) => requestingOrigin === origin() && ['clipboard-sanitized-write', 'notifications', 'fullscreen'].includes(perm));
  showSplash();
  try {
    await startServer();
  } catch (e) {
    closeSplash();
    log(`start failed: ${e.message}`);
    dialog.showErrorBox('Nexus AI Studio', `Не удалось запустить локальный сервер: ${e.message}\nЛог: ${logsDir}`);
    quitting = true;
    app.quit();
    return;
  }
  createWindow();
  createTray();
  // F11 fullscreen, only while the Nexus window has focus (not a system-wide shortcut).
  win?.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') (e.preventDefault(), win?.setFullScreen(!win.isFullScreen()));
  });
  log(`started v${VERSION} mode=${serverMode} port=${port} data=${dataDir}`);
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => {
  if (quitting) return;
  quitting = true;
  globalShortcut.unregisterAll();
  tray?.destroy();
  tray = null;
  if (child) {
    e.preventDefault();
    stopServer().finally(() => app.exit(0));
  }
});
