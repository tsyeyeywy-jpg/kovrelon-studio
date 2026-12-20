// Kovrelon Studio — Electron main process.
//
// What it does:
//  * starts the local Kovrelon server (the same one START_KOVRELON.cmd runs) as a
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
import { migrateProfile } from './migrate.mjs';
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

let migratedFrom = null;
if (!portableDir) {
  const oldDir = path.join(app.getPath('appData'), 'Nexus AI Studio');
  try {
    if (migrateProfile(oldDir, app.getPath('userData'))) migratedFrom = oldDir;
  } catch (error) {
    dialog.showErrorBox('Kovrelon Studio', 'Failed to transfer chats and settings from ' + oldDir + '.\n' + error.message);
    process.exit(1);
  }
}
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
    // Attach only to the same app and version: an older server left running (e.g. 0.8) must not be shown as the new version.
    return j && j.app === 'kovrelon-studio' && j.version === VERSION ? j : null;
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
  // Attach to a Kovrelon that is already running (e.g. started with START_KOVRELON.cmd).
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
  if (!fs.existsSync(serverEntry)) throw new Error(`Kovrelon server not found: ${serverEntry}`);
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
      dialog.showErrorBox('Kovrelon Studio', `Local Kovrelon server stopped (code ${code ?? signal}). Details: ${path.join(logsDir, 'server.log')}`);
      app.quit();
    }
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 30_000) {
    if (await health(port, 800)) return;
    if (!child) throw new Error('Server crashed on startup');
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('The server did not respond in 30 seconds');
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
  </style></head><body><div style="text-align:center"><div class="t">Kovrelon <span class="g">Studio</span></div><div class="s">Starting a local server... · v${VERSION}</div><div class="bar"><i></i></div></div></body></html>`;
  splash = new BrowserWindow({ width: 420, height: 220, frame: false, resizable: false, movable: true, show: false, center: true, backgroundColor: '#0B0D12', skipTaskbar: false, title: 'Kovrelon Studio', icon: path.join(here, '..', 'build', 'icon.png'), webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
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
    if (j.stopped && Notification.isSupported()) new Notification({ title: 'Computer Use stopped', body: reason }).show();
  } catch (e) {
    dialog.showErrorBox('Kovrelon Studio', 'Stopping Computer Use is not confirmed. ' + e.message);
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
    { label: 'Open Kovrelon Studio', click: showMain },
    { label: 'Stop Computer Use', click: () => void stopCuQuietly('Session stopped from tray menu') },
    { type: 'separator' },
    { label: 'Minimize to tray when closing window', type: 'checkbox', checked: !!prefs.closeToTray, click: (i) => ((prefs.closeToTray = i.checked), savePrefs()) },
    { label: 'Log folder', click: () => void shell.openPath(logsDir) },
    { type: 'separator' },
    { label: 'Exit', click: () => app.quit() },
  ]);
}
function createTray() {
  if (tray) return;
  try {
    const img = nativeImage.createFromPath(path.join(here, '..', 'build', isWin ? 'icon.ico' : 'icon.png'));
    tray = new Tray(img.isEmpty() ? nativeImage.createFromPath(path.join(here, '..', 'build', 'icon.png')) : img);
    tray.setToolTip(`Kovrelon Studio ${VERSION}`);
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
    title: 'Kovrelon Studio',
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
      void stopCuQuietly('The Kovrelon window is minimized to tray, the session is stopped');
      win?.hide();
    }
  });
  win.on('closed', () => (win = null));
  // The overlay is a separate top-level window. Re-show it if Windows hides owned windows
  // when Kovrelon is minimized or loses focus. No-op while no Computer Use session is running.
  win.on('minimize', () => raiseCuOverlay(true));
  win.on('restore', () => raiseCuOverlay(false));
  win.on('blur', () => raiseCuOverlay(false));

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
    if (!fromApp(e)) throw new Error('The request is not from the Kovrelon window');
    return fn(...args);
  });

handle('nexus:saveAs', async (url, suggested) => {
  const u = str(url);
  const name = (str(suggested, 255) ?? 'file').replace(/[\\/:*?"<>|]+/g, '_');
  if (!u) throw new Error('Invalid address');
  const abs = new URL(u, origin());
  // Only files the local server serves for the workspace / exports.
  if (abs.origin !== origin() || !/^\/api\/ws\/(chat|project)\/[^/]+\/(raw|zip)$/.test(abs.pathname)) throw new Error('This address cannot be saved');
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), name) });
  if (r.canceled || !r.filePath) return { saved: false };
  const res = await fetch(abs, { headers: { 'x-nexus-client': '1' } });
  if (!res.ok) throw new Error(`The server returned HTTP ${res.status}`);
  fs.writeFileSync(r.filePath, Buffer.from(await res.arrayBuffer()));
  return { saved: true, path: r.filePath };
});
handle('nexus:pickFolder', async (title) => {
  const r = await dialog.showOpenDialog(win, { title: str(title, 200) ?? 'Select folder', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0] ?? null;
});
handle('nexus:pickFolders', async (title) => {
  const r = await dialog.showOpenDialog(win, { title: str(title, 200) ?? 'Select folders', properties: ['openDirectory', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});
handle('nexus:pathForDrop', async (filePath) => {
  const p = str(filePath, 1024);
  if (!p) return null;
  try {
    return fs.statSync(p).isDirectory() ? fs.realpathSync.native(p) : null;
  } catch {
    return null;
  }
});
handle('nexus:pickFiles', async (opts) => {
  const filters = Array.isArray(opts?.filters) ? opts.filters.filter((f) => str(f?.name, 80) && Array.isArray(f.extensions)).map((f) => ({ name: f.name, extensions: f.extensions.filter((x) => typeof x === 'string' && /^[\w*]{1,10}$/.test(x)) })) : undefined;
  const r = await dialog.showOpenDialog(win, { title: str(opts?.title, 200) ?? 'Select files', properties: ['openFile', 'multiSelections'], filters });
  return r.canceled ? [] : r.filePaths;
});
const rustExe = app.isPackaged ? path.join(appRoot, 'native', 'kovrelon-studio.exe') : path.join(appRoot, 'native', 'target', 'release', 'kovrelon-studio.exe');
let nativeBusy = false;
handle('kovrelon:nativeTool', async (key, text) => {
  if (!['resolve', 'quiz', 'tests', 'computer', 'available'].includes(key)) throw new Error('Unknown operation');
  if (key === 'available') return fs.existsSync(rustExe);
  if (!fs.existsSync(rustExe)) return null;
  if (key === 'computer') {
    const child = spawn(rustExe, [], { cwd: appRoot, env: { ...process.env, KOV_PAGE: '1' }, stdio: 'ignore', windowsHide: true });
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    child.unref();
    return true;
  }
  if (nativeBusy && key !== 'resolve') throw new Error('Wait for the operation to complete');
  if (key !== 'resolve') nativeBusy = true;
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(rustExe, ['--' + key], { cwd: appRoot, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      let output = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => { output += chunk; });
      child.once('error', reject);
      child.stdin.on('error', reject);
      child.stdin.end(key === 'resolve' ? str(text, 4096) ?? '' : '');
      child.once('close', code => {
        try {
          if (code !== 0) throw new Error('Rust module stopped');
          resolve(JSON.parse(output));
        } catch (e) { reject(e); }
      });
    });
    if (result?.error) throw new Error(result.error);
    return result;
  } finally { if (key !== 'resolve') nativeBusy = false; }
});
handle('nexus:openExternal', async (url) => openExternalSafe(str(url) ?? ''));
handle('nexus:notify', async (kind, title, body) => {
  if (prefs.notifications === false || !Notification.isSupported()) return;
  if (win?.isFocused() && kind !== 'approval') return;
  const n = new Notification({ title: str(title, 120) ?? 'Kovrelon Studio', body: str(body, 400) ?? '', silent: kind !== 'approval' });
  n.on('click', () => (win?.isMinimized() && win.restore(), win?.focus()));
  n.show();
});
const PREF_KEYS = ['notifications', 'dataDir', 'port'];
const publicPrefs = () => ({ notifications: prefs.notifications !== false, dataDir, configuredDataDir: prefs.dataDir ?? null, port, configuredPort: prefs.port ?? null });
handle('nexus:getPrefs', async () => publicPrefs());
handle('nexus:setPrefs', async (p) => {
  if (!p || typeof p !== 'object') throw new Error('Incorrect settings');
  for (const k of Object.keys(p)) if (!PREF_KEYS.includes(k)) throw new Error(`Unknown setting ${k}`);
  if ('notifications' in p) prefs.notifications = !!p.notifications;
  if ('dataDir' in p) {
    if (p.dataDir === null) delete prefs.dataDir;
    else {
      const d = str(p.dataDir, 500);
      if (!d || !path.isAbsolute(d)) throw new Error('Need absolute path to folder');
      prefs.dataDir = d;
    }
  }
  if ('port' in p) {
    if (p.port === null) delete prefs.port;
    else if (Number.isInteger(p.port) && p.port >= 1024 && p.port <= 65535) prefs.port = p.port;
    else throw new Error('Port from 1024 to 65535');
  }
  savePrefs();
  return { ...publicPrefs(), restartRequired: 'dataDir' in p || 'port' in p };
});
handle('nexus:toggleFullscreen', async () => win?.setFullScreen(!win.isFullScreen()));
handle('nexus:info', async () => ({ dataDir: serverMode === 'attached' ? '(folder of the already running Kovrelon server)' : dataDir, logsDir, serverMode, port, packaged: app.isPackaged, version: VERSION }));
// Computer Use overlay: its own always-on-top windows, not a child of the Kovrelon window.
// Shown only while a chat answer is actually using the computer. The border is click-through;
// the panel's buttons are not. Title stays "Kovrelon Computer Use" so the helper skips it.
/** @type {{ border: import('electron').BrowserWindow | null, panel: import('electron').BrowserWindow | null, cursor: import('electron').BrowserWindow | null, conversationId: string | null, paused: boolean, payload: object, pinned: Set<string>, aimTimer: NodeJS.Timeout | null }} */
const cuOverlay = { border: null, panel: null, cursor: null, conversationId: null, paused: false, payload: {}, pinned: new Set(), aimTimer: null };
const OVERLAY_TITLE = 'Kovrelon Computer Use';
const PANEL_W = 560;
const PANEL_H = 78;
function hideCuOverlay() {
  stopAimWatch();
  for (const w of [cuOverlay.border, cuOverlay.panel, cuOverlay.cursor]) if (w && !w.isDestroyed()) w.hide();
}
function nativeHwnd(w) {
  if (!isWin) return null;
  try {
    const b = w.getNativeWindowHandle();
    const n = b.length >= 8 ? Number(b.readBigUInt64LE(0)) : b.readUInt32LE(0);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}
/** Drop the owner window (so minimize of Kovrelon does not hide the overlay) and keep it topmost. */
function pinTopLevel(w) {
  const hwnd = nativeHwnd(w);
  if (!hwnd || cuOverlay.pinned.has(String(hwnd))) return;
  cuOverlay.pinned.add(String(hwnd));
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class NexusOverlayPin {
  [DllImport("user32.dll", EntryPoint="SetWindowLongPtr")] public static extern IntPtr SetWindowLongPtr64(IntPtr h, int n, IntPtr v);
  [DllImport("user32.dll", EntryPoint="SetWindowLong")] public static extern int SetWindowLong32(IntPtr h, int n, int v);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  public static void Pin(long raw) {
    IntPtr h = new IntPtr(raw);
    if (IntPtr.Size == 8) SetWindowLongPtr64(h, -8, IntPtr.Zero);
    else SetWindowLong32(h, -8, 0);
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 19);
  }
}
"@
[NexusOverlayPin]::Pin(${hwnd})
`;
  const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: 'ignore' });
  child.unref();
}
function presentOverlay(w) {
  if (!w || w.isDestroyed()) return;
  try { if (w.getParentWindow()) w.setParentWindow(null); } catch { /* already top-level */ }
  if (!w.isVisible()) w.showInactive();
  w.setAlwaysOnTop(true, 'screen-saver');
  try { w.moveTop(); } catch { /* older electron */ }
  if (w === cuOverlay.border || w === cuOverlay.cursor) w.setIgnoreMouseEvents(true, { forward: true });
  pinTopLevel(w);
}
function raiseCuOverlay(repin) {
  if (!cuOverlay.conversationId) return;
  if (repin) cuOverlay.pinned.clear();
  presentOverlay(cuOverlay.border);
  presentOverlay(cuOverlay.panel);
  if (cuOverlay.cursor && !cuOverlay.cursor.isDestroyed() && cuOverlay.cursor.isVisible()) {
    presentOverlay(cuOverlay.cursor);
    cuOverlay.cursor.setIgnoreMouseEvents(true, { forward: true });
  }
}
function ensureOverlay(kind) {
  const cur = kind === 'border' ? cuOverlay.border : kind === 'cursor' ? cuOverlay.cursor : cuOverlay.panel;
  if (cur && !cur.isDestroyed()) return cur;
  const w = new BrowserWindow({
    width: kind === 'cursor' ? 28 : kind === 'border' ? 200 : PANEL_W,
    height: kind === 'cursor' ? 28 : kind === 'border' ? 200 : PANEL_H,
    x: 0,
    y: 0,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: kind === 'panel',
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    thickFrame: false,
    roundedCorners: false,
    show: false,
    title: OVERLAY_TITLE,
    type: 'toolbar',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(here, 'overlay-preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  try { w.setParentWindow(null); } catch { /* already top-level */ }
  w.setAlwaysOnTop(true, 'screen-saver');
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  if (kind === 'border' || kind === 'cursor') w.setIgnoreMouseEvents(true, { forward: true });
  w.on('show', () => {
    if (!w.isDestroyed()) w.setAlwaysOnTop(true, 'screen-saver');
  });
  w.webContents.on('did-finish-load', () => {
    if (!w.isDestroyed()) w.webContents.send('cu-overlay-state', cuOverlay.payload);
  });
  void w.loadFile(path.join(here, 'overlay.html'), { query: { role: kind } });
  if (kind === 'border') cuOverlay.border = w;
  else if (kind === 'cursor') cuOverlay.cursor = w;
  else cuOverlay.panel = w;
  return w;
}
function dipFrame(frame) {
  const {x,y}=screen.screenToDipPoint({x:Math.round(frame.x),y:Math.round(frame.y)});
  const scale=96/(Number(frame.dpi)||96);
  return {x,y,width:Math.max(40,Math.round(frame.width*scale)),height:Math.max(40,Math.round(frame.height*scale))};
}
async function cuApi(pathname, body) {
  await fetch(`${origin()}${pathname}`, { method: 'POST', headers: { 'x-nexus-client': '1', 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(4000) });
}
function placePanel(panel, area) {
  const x = area.x + Math.max(0, Math.floor((area.width - PANEL_W) / 2));
  const y = area.y + 12;
  panel.setBounds({ x: Math.min(Math.max(area.x, x), area.x + Math.max(0, area.width - PANEL_W)), y, width: PANEL_W, height: PANEL_H });
}
handle('nexus:cuOverlay', async (state) => {
  if (!state || state.on !== true) {
    hideCuOverlay();
    cuOverlay.conversationId = null;
    return { shown: false };
  }
  cuOverlay.conversationId = typeof state.conversationId === 'string' ? state.conversationId.slice(0, 64) : null;
  cuOverlay.paused = state.paused === true || state.paused === 'pause' || state.paused === 'user';
  const accent = typeof state.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(state.accent) ? state.accent : '#f5b942';
  const thickness = Math.max(1, Math.min(8, Number.isFinite(Number(state.thickness)) ? Math.round(Number(state.thickness)) : 3));
  const motion = state.motion === 'off' || state.motion === 'strong' ? state.motion : 'soft';
  const startedAt = Number.isFinite(Number(state.startedAt)) ? Number(state.startedAt) : null;
  cuOverlay.payload = {
    accent,
    thickness,
    motion,
    title: String(state.title ?? '').slice(0, 120),
    op: String(state.op ?? '').slice(0, 180),
    label: String(state.label ?? '').slice(0, 80),
    phase: String(state.phase ?? '').slice(0, 40),
    paused: cuOverlay.paused,
    pending: state.pending === true,
    startedAt,
  };
  const border = ensureOverlay('border');
  const panel = ensureOverlay('panel');
  const frame = state.frame;
  let area;
  if (frame && Number.isFinite(Number(frame.x)) && Number.isFinite(Number(frame.width)) && Number(frame.width) > 0) {
    const r = dipFrame(frame);
    const t = thickness;
    border.setBounds({ x: r.x - t, y: r.y - t, width: r.width + t * 2, height: r.height + t * 2 });
    area = screen.getDisplayMatching(r).workArea;
  } else {
    const pt = screen.getCursorScreenPoint();
    area = screen.getDisplayNearestPoint(pt).workArea;
    border.setBounds({ x: area.x, y: area.y, width: Math.max(40, area.width), height: Math.max(40, area.height) });
  }
  placePanel(panel, area);
  presentOverlay(border);
  presentOverlay(panel);
  for (const w of [border, panel]) if (!w.webContents.isLoading()) w.webContents.send('cu-overlay-state', cuOverlay.payload);
  startAimWatch();
  return { shown: true };
});
function hideCursor() {
  const w = cuOverlay.cursor;
  if (w && !w.isDestroyed() && w.isVisible()) w.hide();
}
function showCursor(aim) {
  const w = ensureOverlay('cursor');
  const {x,y}=screen.screenToDipPoint({x:Math.round(aim.x), y:Math.round(aim.y)});
  w.setBounds({ x, y, width: 28, height: 28 });
  presentOverlay(w);
  w.setIgnoreMouseEvents(true, { forward: true });
}
let cursorPending=false;
async function pollAim() {
  if(cursorPending)return;
  if (!cuOverlay.conversationId) return hideCursor();
  const id=cuOverlay.conversationId;
  cursorPending=true;
  try {
    const r = await fetch(`${origin()}/api/cu/cursor?id=${encodeURIComponent(id)}`, { headers: { 'x-nexus-client': '1' }, signal: AbortSignal.timeout(1500) });
    if (!r.ok) return;
    const j = await r.json();
    if(id!==cuOverlay.conversationId)return;
    if(j.escRelease){
      setShortcut(CU_ESC_KEY,false,'Esc');
      await fetch(origin()+'/api/cu/esc-ack',{method:'POST',headers:{'x-nexus-client':'1','content-type':'application/json'},body:JSON.stringify({id}),signal:AbortSignal.timeout(400)});
      return;
    }
    if(escWanted && j.running)setShortcut(CU_ESC_KEY,true,'Esc');
    const aim=j?.aim;
    if (aim && Number.isFinite(Number(aim.x)) && Number.isFinite(Number(aim.y))) showCursor(aim);
    else hideCursor();
  } catch {
    hideCursor();
  }finally{cursorPending=false}
}
function startAimWatch() {
  if (cuOverlay.aimTimer) return;
  cuOverlay.aimTimer = setInterval(() => void pollAim(), 70);
  void pollAim();
}
function stopAimWatch() {
  if (cuOverlay.aimTimer) clearInterval(cuOverlay.aimTimer);
  cuOverlay.aimTimer = null;
}
function overlaySender(e) {
  return [cuOverlay.border, cuOverlay.panel].some((w) => w && !w.isDestroyed() && w.webContents === e.sender);
}
ipcMain.handle('nexus:cuOverlayCommand', async (e, cmd) => {
  if (!overlaySender(e) && !fromApp(e)) throw new Error('The request is not from the Kovrelon window');
  const id = cuOverlay.conversationId;
  const c = String(cmd);
  try {
    if (c === 'stop') {
      cuOverlay.conversationId = null;
      hideCuOverlay();
      await cuEmergencyStop('overlay');
      return { ok: true };
    }
    if (!id || (c !== 'toggle' && c !== 'user')) return { ok: false };
    if (c === 'user') await cuApi('/api/cu/chat/pause', { conversationId: id, who: 'user' });
    else if (cuOverlay.paused) await cuApi('/api/cu/chat/resume', { conversationId: id });
    else await cuApi('/api/cu/chat/pause', { conversationId: id, who: 'pause' });
    cuOverlay.paused = c === 'user' || !cuOverlay.paused;
    cuOverlay.payload = { ...cuOverlay.payload, paused: cuOverlay.paused };
    for (const w of [cuOverlay.border, cuOverlay.panel]) if (w && !w.isDestroyed() && !w.webContents.isLoading()) w.webContents.send('cu-overlay-state', cuOverlay.payload);
    return { ok: true };
  } catch (err) {
    log(`cu overlay command failed: ${err.message}`);
    return { ok: false };
  }
});
// Computer Use emergency stop: global shortcuts that exist only while the AI may act on the computer.
// Ctrl+Shift+F12 is armed while Computer Use is switched on; Esc (0.9) only while an answer is
// actually controlling a window, so Esc keeps working normally in every other program otherwise.
const CU_STOP_KEY = 'CommandOrControl+Shift+F12';
const CU_ESC_KEY = 'Escape';
let escWanted=false;
async function cuEmergencyStop(how) {
  escWanted=false;
  try {
    const response = await fetch(`${origin()}/api/cu/stop`, { method: 'POST', headers: { 'x-nexus-client': '1', 'content-type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const result = await response.json();
    if (result.stopped && Notification.isSupported()) new Notification({ title: 'Computer Use stopped', body: `Control interrupted by key ${how}` }).show();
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
// A task can outlive its renderer view. Keep the emergency shortcut until the server is idle.
let armRevision=0, armTimer;
async function releaseStopWhenIdle(revision){
  if(revision!==armRevision || !globalShortcut.isRegistered(CU_STOP_KEY))return;
  let active;
  try{
    const r=await fetch(origin()+'/api/cu/active',{headers:{'x-nexus-client':'1'},signal:AbortSignal.timeout(1500)});
    active=r.ok && (await r.json()).active;
  }catch{active=false}
  if(revision!==armRevision)return;
  if(active)armTimer=setTimeout(()=>void releaseStopWhenIdle(revision),1000);
  else setShortcut(CU_STOP_KEY,false,'Ctrl+Shift+F12');
}
handle('nexus:cuArm', async (on, opts) => {
  clearTimeout(armTimer);
  armRevision++;
  if(on)setShortcut(CU_STOP_KEY,true,'Ctrl+Shift+F12');
  else void releaseStopWhenIdle(armRevision);
  // Esc is armed only while the AI is acting (opts.esc) — never while Computer Use is just enabled.
  escWanted=!!on && !!opts?.esc;
  setShortcut(CU_ESC_KEY, escWanted, 'Esc');
  return { esc: globalShortcut.isRegistered(CU_ESC_KEY), stop: globalShortcut.isRegistered(CU_STOP_KEY) };
});
// 0.8 updates: run an installer the server downloaded and verified (SHA-256) into data/updates.
// Only files inside that folder, only .exe, and only after the user confirms in a native dialog.
handle('nexus:runInstaller', async (file) => {
  const dir = path.resolve(dataDir, 'updates');
  const p = path.resolve(String(file ?? ''));
  if (!p.startsWith(dir + path.sep) || !/\.exe$/i.test(p) || !fs.existsSync(p)) return { started: false, error: 'The file is not from the Kovrelon update folder' };
  const r = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Install', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Kovrelon Studio update',
    message: `Run installer ${path.basename(p)}?`,
    detail: 'Kovrelon will close so that the installer can replace the files. Your chats and settings are stored separately; A backup copy of the database was made before downloading. Installer without digital signature - Windows may show a SmartScreen warning.',
  });
  if (r.response !== 0) return { started: false };
  const child = spawn(p, [], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
  setTimeout(() => app.quit(), 500);
  return { started: true };
});
handle('nexus:openPath', async (which) => {
  const p = which === 'logs' ? logsDir : which === 'data' ? dataDir : null;
  if (!p) throw new Error('Unknown folder');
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
    dialog.showErrorBox('Kovrelon Studio', `Failed to start local server: ${e.message}\nLog: ${logsDir}`);
    quitting = true;
    app.quit();
    return;
  }
  createWindow();
  createTray();
  // F11 fullscreen, only while the Kovrelon window has focus (not a system-wide shortcut).
  win?.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') (e.preventDefault(), win?.setFullScreen(!win.isFullScreen()));
  });
  log(`started v${VERSION} mode=${serverMode} port=${port} data=${dataDir}`);
  if (migratedFrom) log('migration from ' + migratedFrom + ': copied');
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => {
  if (quitting) return;
  quitting = true;
  hideCuOverlay();
  clearTimeout(armTimer);
  armRevision++;
  globalShortcut.unregisterAll();
  tray?.destroy();
  tray = null;
  if (child) {
    e.preventDefault();
    stopServer().finally(() => app.exit(0));
  }
});
