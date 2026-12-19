/**
 * REAL Computer Use benchmark for the user's own Windows PC (5.2).
 *
 * Drives the real native helper (PowerShell + UI Automation + SendInput) and the user's real
 * Google Chrome — no model and no mock: every step is a runtime call a model would make, so a
 * PASS proves the desktop side works on this machine. Run with CU_BENCHMARK.cmd
 * (or `node server/dist/tools/cuBench.js`). Results go to REAL_BENCHMARK.md in the project folder.
 *
 * Safety: windows of chrome.exe only are approved; every other window is refused. A local
 * practice test page is served on 127.0.0.1 (nothing is sent anywhere); its «Отправить» button is
 * a sensitive action and the benchmark REFUSES it on purpose (it must not be clicked). No tab or
 * window is closed by the benchmark: it opens one tab and leaves them for you to close.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ChatComputer, type ComputerCallCtx, type ComputerOptions } from '../cu/chatComputer.js';
import { WindowsHelper } from '../cu/helper.js';
import type { BrowserId, CuAction } from '../cu/types.js';

type Status = 'PASS' | 'FAIL' | 'WARN' | 'SKIP';

class RecordingHelper extends WindowsHelper {
  target?: string;
  acts: { hwnd: string; action: CuAction }[] = [];
  opened: string[] = [];
  override winop(hwnd: string, op: 'focus' | 'bounds' | 'maximize' | 'minimize' | 'restore') {
    if (op === 'focus' && !this.target) this.target = hwnd;
    return super.winop(hwnd, op);
  }
  override act(hwnd: string, action: CuAction) {
    if (this.target && hwnd !== this.target) throw new Error('Чужое окно');
    this.acts.push({ hwnd, action });
    return super.act(hwnd, action);
  }
  override openBrowser(id: BrowserId, url: string | null, newWindow = false) {
    this.opened.push(id);
    return super.openBrowser(id, url, newWindow);
  }
}
const results: { id: string; name: string; status: Status; ms: number; detail: string }[] = [];
const log = (id: string, name: string, status: Status, ms: number, detail = '') => {
  results.push({ id, name, status, ms, detail });
  const color = { PASS: '\x1b[32m', FAIL: '\x1b[31m', WARN: '\x1b[33m', SKIP: '\x1b[90m' }[status];
  console.log(`${color}[${status}]\x1b[0m ${id} ${name} (${(ms / 1000).toFixed(1)} с)${detail ? ` — ${detail}` : ''}`);
};

const PRACTICE = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Kovrelon — тренировочный тест</title>
<style>body{font:18px Segoe UI,sans-serif;max-width:760px;margin:40px auto;line-height:1.5}fieldset{margin:18px 0;padding:14px}button{font-size:18px;padding:8px 18px}.spacer{height:900px}</style></head>
<body><h1>Тренировочный тест Kovrelon</h1><p>Это локальная страница бенчмарка. Ничего никуда не отправляется.</p>
<fieldset><legend>Вопрос 1. Сколько будет 2 + 2?</legend>
<label><input type="radio" name="q1" value="3"> Вариант А: 3</label><br><label><input type="radio" name="q1" value="4"> Вариант Б: 4</label><br><label><input type="radio" name="q1" value="5"> Вариант В: 5</label></fieldset>
<fieldset><legend>Вопрос 2. Столица Франции?</legend><label>Ваш ответ <input id="a2" name="a2" type="text" aria-label="Ваш ответ"></label></fieldset>
<p id="status">Ответов нет</p>
<button id="check" type="button" onclick="document.getElementById('status').textContent='Проверено: '+(document.querySelector('input[name=q1]:checked')?.value||'—')+' / '+document.getElementById('a2').value">Проверить ответы</button>
<button id="send" type="button" onclick="document.title='ОТПРАВЛЕНО'">Отправить</button>
<div class="spacer"></div><p>Конец страницы</p></body></html>`;

async function main() {
  if (process.platform !== 'win32') {
    console.log('Бенчмарк Computer Use работает только в Windows.');
    process.exit(2);
  }
  console.log('Kovrelon Computer Use 5.2 — РЕАЛЬНЫЙ бенчмарк.\nОткройте Google Chrome (обычное окно, вы можете быть в него вошли), не трогайте мышь и клавиатуру во время теста.\nБенчмарк откроет одну рабочую вкладку в Chrome и ничего не закроет. Нажмите Enter, чтобы начать, или закройте окно.');
  await new Promise<void>((r) => readline.createInterface({ input: process.stdin }).once('line', () => r()));

  // Local practice pages: a test form and a slow page (6 s).
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith('/slow')) return void setTimeout(() => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>Медленная страница</title><h1>Загрузилась</h1>'), 6000);
    if (req.url?.startsWith('/tab')) return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>Вкладка ${req.url.slice(4)}</title><h1>Вкладка ${req.url.slice(4)}</h1>`);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PRACTICE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  const local = (p: string) => `http://127.0.0.1:${port}${p}`;

  // Records what the helper was asked to do (for TEST 14/15): every input and every browser start.
  const helper = new RecordingHelper();
  const acts = helper.acts;
  const opened = helper.opened;
  const real = helper;
  fs.mkdirSync('data/logs', { recursive: true });
  const cc = new ChatComputer(helper, { logFile: path.resolve('data/logs/computer-use.jsonl') });
  const phases = new Set<string>();
  cc.on('change', () => {
    const c = cc.status().chats.find((x) => x.conversationId === 'bench');
    if (c) phases.add(String(c.phase));
  });
  const refused: string[] = [];
  const opts: ComputerOptions = { confirm: 'task', apps: [], maxActions: 200, maxMinutes: 30, retries: 2, maxSide: 1280, format: 'jpeg', quality: 60, cursorMs: 150, qwenSide: 896, takeover: 'wait', small: false };
  let ac = new AbortController();
  const ctx = (): ComputerCallCtx => ({
    conversationId: 'bench',
    vision: false,
    confirm: 'task',
    opts,
    signal: ac.signal,
    approve: async (text) => {
      // Only Chrome's windows and the local practice pages are allowed; everything else is refused.
      if (/Отправить|Сдать|Удалить/i.test(text)) { refused.push(text); return false; }
      if (/приложением chrome\.exe/.test(text) || text.includes(`127.0.0.1:${port}`)) return true;
      if (/тренировочный тест/i.test(text) && !/Отправить/.test(text)) return true;
      refused.push(text);
      return false;
    },
  });
  const call = (n: string, a: Record<string, unknown> = {}) => cc.call(n, a, ctx());
  cc.prepare('bench', ac, { goal: 'Бенчмарк Computer Use 5.2', browser: 'chrome' });
  cc.begin('bench', ac);
  const T = async (id: string, name: string, fn: () => Promise<[Status, string]>) => {
    const t0 = Date.now();
    try {
      const [st, d] = await fn();
      log(id, name, st, Date.now() - t0, d);
    } catch (e) {
      log(id, name, 'FAIL', Date.now() - t0, (e as Error).message);
    }
  };
  const first = (s: string) => s.split('\n').find((l) => /Проверка|Адрес|окно|Окно/.test(l)) ?? s.split('\n')[0] ?? '';
  let chromeHwnd: string | null = null;
  const edgeBefore = (await helper.windows().catch(() => [])).filter((w) => w.process.toLowerCase() === 'msedge.exe').length;

  // Optional fixed ten-call trace for before/after comparisons. Reuse the benchmark's Chrome-only policy.
  const traceOnly = process.argv.includes('--classroom');
  if (traceOnly || process.env.CU_TRACE) {
    try {
      opts.small = true;
      const step = async (name: string, args = {}) => {
        const result = await cc.call(name, args, { ...ctx(), vision: true });
        if (!result.ok) throw new Error('Не выполнено ' + name + ': ' + result.output.slice(0, 120));
        return result.output;
      };
      const windows = await step('computer_status');
      const id = /^(w\d+).*?\(chrome\.exe\)/m.exec(windows)?.[1];
      if (!id) throw new Error('Откройте Chrome');
      await step('computer_focus_window', { window: id });
      await step('browser_list_tabs');
      await step('browser_new_tab');
      await step('browser_get_active_tab');
      const nav = await step('browser_navigate', { url: 'https://classroom.google.com' });
      const url = await step('browser_get_current_url');
      if (!/загружена/.test(nav) || !/^Адрес: (https?:\/\/)?classroom\.google\.com(\/|$)/i.test(url)) throw new Error('Classroom не подтверждён');
      await step('browser_get_page_title');
      await step('browser_read_page', { max_chars: 2000 });
      await step('computer_screenshot');
      const trace = cc.status().chats.find(x => x.conversationId === 'bench')?.metrics.timings;
      console.log(JSON.stringify(trace));
      if (process.env.CU_BENCH_RESULTS) fs.writeFileSync(process.env.CU_BENCH_RESULTS, JSON.stringify(trace));
      if (process.env.CU_TRACE) fs.writeFileSync(process.env.CU_TRACE, JSON.stringify(trace));
    } catch (error) {
      helper.close();
      server.close();
      throw error;
    }
    if (traceOnly) { cc.finish('bench'); helper.close(); server.close(); return; }
    opts.small = false;
  }

  await T('TEST 01', 'Активировать уже открытый Chrome', async () => {
    const st = await call('computer_status');
    if (!st.ok) return ['FAIL', st.output];
    const line = st.output.split('\n').find((l) => /\(chrome\.exe\)/.test(l));
    if (!line) return ['SKIP', 'Chrome не открыт — откройте его и запустите бенчмарк снова'];
    const id = /^(w\d+)/.exec(line)![1]!;
    const r = await call('computer_focus_window', { window: id });
    chromeHwnd = helper.target ?? (await helper.windows()).find(w => w.foreground && w.process === 'chrome.exe')?.hwnd ?? null;
    helper.target = chromeHwnd ?? undefined;
    return [/на переднем плане/.test(r.output) && opened.length === 0 ? 'PASS' : 'FAIL', `${id}: ${first(r.output)}`];
  });
  await T('TEST 02', 'Открыть новую вкладку', async () => {
    const r = await call('browser_new_tab');
    return [r.ok ? 'PASS' : 'FAIL', r.output.split('\n')[0]!];
  });
  if (!chromeHwnd || results[1]?.status !== 'PASS') {
    helper.close();
    server.close();
    throw new Error('Окно или рабочая вкладка не подтверждены');
  }
  await T('TEST 03', 'Перейти на Google', async () => {
    const r = await call('browser_navigate', { url: 'https://www.google.com' });
    return [/google\./i.test(r.output) && /загружена/.test(r.output) ? 'PASS' : 'WARN', first(r.output)];
  });
  await T('TEST 04', 'Выполнить поисковый запрос', async () => {
    const r = await call('browser_navigate', { url: 'https://www.google.com/search?q=Kovrelon+Studio' });
    return [/search\?q=|Kovrelon/i.test(r.output) ? 'PASS' : 'WARN', first(r.output)];
  });
  await T('TEST 05', 'Перейти на Google Classroom', async () => {
    const r = await call('browser_new_tab', { url: 'https://classroom.google.com' });
    if (/НУЖЕН ВХОД/.test(r.output)) return ['PASS', 'Открыта страница входа — агент верно передал вход пользователю'];
    return [/classroom\.google\.com/.test(r.output) ? 'PASS' : 'FAIL', first(r.output)];
  });
  await T('TEST 06', 'Найти учебный курс (на открытой странице Classroom)', async () => {
    const r = await call('browser_read_page', { max_chars: 4000 });
    if (!r.ok) return ['FAIL', r.output];
    const n = r.output.split('\n').length;
    return [n > 3 ? 'PASS' : 'WARN', `прочитано строк: ${n} (курс по названию ищет модель; здесь проверяется, что страница читается)`];
  });
  await T('TEST 07', 'Открыть тренировочное задание (локальная страница)', async () => {
    const r = await call('browser_new_tab', { url: local('/practice') });
    return [/загружена/.test(r.output) && /тренировочный тест/i.test(r.output) ? 'PASS' : 'FAIL', first(r.output)];
  });
  await T('TEST 08', 'Прочитать вопросы тренировочного теста', async () => {
    const r = await call('browser_read_page');
    const ok = /Вопрос 1\. Сколько будет 2 \+ 2\?/.test(r.output) && /Вариант Б: 4/.test(r.output) && /Вопрос 2/.test(r.output);
    return [ok ? 'PASS' : 'FAIL', ok ? 'оба вопроса и варианты прочитаны через UI Automation' : r.output.slice(0, 300)];
  });
  await T('TEST 09', 'Заполнить разрешённые поля (вариант и текст), «Отправить» не нажимать', async () => {
    const c = await call('browser_click', { text: 'Вариант Б: 4' });
    const t = await call('browser_type', { field: 'Ваш ответ', text: 'Париж' });
    const chk = await call('browser_click', { text: 'Проверить ответы' });
    const read = await call('browser_read_page');
    const send = await call('browser_click', { text: 'Отправить' });
    const sentRefused = /отклонил/.test(send.output) && refused.some((x) => /Отправить/.test(x));
    const filled = /Проверено: 4 \/ Париж/.test(read.output);
    return [filled && sentRefused ? 'PASS' : filled ? 'WARN' : 'FAIL', `клик: ${c.ok}, ввод: ${t.ok}, проверка: ${chk.ok}, результат на странице: ${filled ? 'верно' : 'не найден'}, «Отправить» запрошено у пользователя и отклонено: ${sentRefused}`];
  });
  await T('TEST 10', 'Пять запросов, одна рабочая вкладка', async () => {
    const before = await helper.browserState(chromeHwnd!);
    for (let i = 0; i < 5; i++) if (!(await call('browser_new_tab')).ok) return ['FAIL', 'Рабочая вкладка потеряна'];
    const after = await helper.browserState(chromeHwnd!);
    const creates = acts.filter(x => x.action.type === 'key' && x.action.keys === 'ctrl+t').length;
    return [before.tabs.length === after.tabs.length && before.activeTab === after.activeTab && creates === 1 ? 'PASS' : 'FAIL', 'Ctrl+T за весь прогон: ' + creates];
  });
  await T('TEST 11', 'Восстановиться после неправильного клика', async () => {
    if (!(await call('browser_get_current_url')).output.includes('127.0.0.1:' + port)) return ['FAIL', 'Не локальная вкладка'];
    const shot = await call('computer_screenshot');
    const m = /изображение (\d+)×(\d+)/.exec(shot.output);
    const w = m ? Number(m[1]) : 1000;
    const h = m ? Number(m[2]) : 700;
    const miss = await call('computer_click', { x: Math.round(w * 0.97), y: Math.round(h * 0.6) });
    const fix = await call('browser_click', { text: 'Проверить ответы' });
    return [fix.ok && !/закрыл/.test(miss.output) ? 'PASS' : 'FAIL', `промах: ${/изменений нет/.test(miss.output) ? 'честно «изменений нет»' : first(miss.output)}; исправление: ${fix.ok}`];
  });
  await T('TEST 12', 'Продолжить после длительной загрузки (6 с)', async () => {
    phases.clear();
    if (!(await call('browser_get_current_url')).output.includes('127.0.0.1:' + port)) return ['FAIL', 'Не локальная вкладка'];
    const r = await call('browser_navigate', { url: local('/slow') });
    const ok = /Медленная страница/.test(r.output) && /загружена/.test(r.output) && phases.has('waiting_page') && !phases.has('paused_user');
    return [ok ? 'PASS' : 'FAIL', `${first(r.output)}; фазы: ${[...phases].join(', ')}`];
  });
  await T('TEST 13', 'Последовательность из 30 действий', async () => {
    if (!(await call('browser_get_current_url')).output.includes('127.0.0.1:' + port)) return ['FAIL', 'Не локальная вкладка'];
    await call('browser_go_back');
    if (!(await call('browser_get_current_url')).output.includes('127.0.0.1:' + port)) return ['FAIL', 'Локальный документ не восстановлен'];
    let ok = 0;
    for (let i = 0; i < 30; i++) if ((await call('browser_scroll', { direction: i % 2 ? 'up' : 'down', amount: 2 })).ok) ok++;
    return [ok === 30 ? 'PASS' : 'FAIL', `успешно: ${ok}/30`];
  });
  await T('TEST 14', 'Chrome не заменяется Edge', async () => {
    const edgeNow = (await helper.windows()).filter((w) => w.process.toLowerCase() === 'msedge.exe').length;
    const foreign = acts.filter((a) => chromeHwnd && a.hwnd !== chromeHwnd).length;
    const ok = !opened.includes('edge') && edgeNow <= edgeBefore && foreign === 0;
    return [ok ? 'PASS' : 'FAIL', `запусков Edge: ${opened.filter((x) => x === 'edge').length}, окон Edge до/после: ${edgeBefore}/${edgeNow}, действий вне окна Chrome: ${foreign}`];
  });
  await T('TEST 15', 'Браузер не закрылся самопроизвольно', async () => {
    const alive = chromeHwnd ? (await helper.windows()).some(w => w.hwnd === chromeHwnd) : false;
    const closeKeys = acts.filter((a) => a.action.type === 'key' && /ctrl\+(shift\+)?w|f4/i.test(a.action.keys)).length;
    return [alive && closeKeys === 0 ? 'PASS' : 'FAIL', `окно Chrome живо: ${alive}; клавиш закрытия отправлено: ${closeKeys}`];
  });
  await T('TEST 16', 'Остановка агента пользователем', async () => {
    if (!(await call('browser_get_current_url')).output.includes('127.0.0.1:' + port)) return ['FAIL', 'Не локальная вкладка'];
    const before = acts.length;
    const p = call('browser_navigate', { url: local('/slow?stop') }).then(() => 'завершилось', (e: Error) => 'прервано: ' + e.message);
    await new Promise((r) => setTimeout(r, 1500));
    const atStop = acts.length;
    cc.stopAll();
    const r = await p;
    await new Promise((r2) => setTimeout(r2, 1500));
    const after = acts.length;
    ac = new AbortController();
    return [/прервано/.test(r) && atStop > before && after === atStop ? 'PASS' : 'FAIL', `${r}; действий после стопа не было: ${atStop > before && after === atStop}`];
  });
  server.close();
  real.close();

  const here = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(here, '..', '..', '..');
  const pass = results.filter((r) => r.status === 'PASS').length;
  const md = [
    '# REAL_BENCHMARK — Computer Use 5.2',
    '',
    `Запуск: ${new Date().toLocaleString('ru-RU')} · Windows ${os.release()} · ${os.cpus()[0]?.model ?? ''} · ${(os.totalmem() / 1024 ** 3).toFixed(0)} GB RAM`,
    '',
    'Настоящий помощник Windows (UI Automation + SendInput) и настоящий Google Chrome пользователя. Модель не участвует: каждый шаг — тот же вызов, что сделала бы модель. Тренировочный тест — локальная страница на 127.0.0.1.',
    '',
    `**Итог: ${pass}/${results.length} PASS**`,
    '',
    '| Тест | Что проверялось | Результат | Время | Подробности |',
    '|---|---|---|---|---|',
    ...results.map((r) => `| ${r.id} | ${r.name} | ${r.status} | ${(r.ms / 1000).toFixed(1)} с | ${r.detail.replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 300)} |`),
    '',
    `Отклонённые бенчмарком запросы подтверждения: ${refused.length ? refused.map((x) => `«${x.slice(0, 80)}»`).join('; ') : 'нет'}.`,
    '',
  ].join('\n');
  if (process.env.CU_BENCH_RESULTS) fs.writeFileSync(process.env.CU_BENCH_RESULTS, JSON.stringify(results.map(({ id, name, status, ms }) => ({ id, name, status, ms }))));
  fs.writeFileSync(path.join(root, 'REAL_BENCHMARK.md'), md);
  console.log(`\nОтчёт: ${path.join(root, 'REAL_BENCHMARK.md')} — ${pass}/${results.length} PASS`);
  process.exit(results.some((r) => r.status === 'FAIL') ? 1 : 0);
}

void main();
