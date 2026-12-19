// Requires a compiled Studio, local Ollama, Chrome and playwright-core (optional test dependency).
// Only --observe reads the actual desktop. Window titles stay in the disposable profile.
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const root = new URL(process.argv.includes('--packaged')
  ? '../desktop/release-reliability/win-unpacked/resources/app/bundle/' : '../', import.meta.url);
const { buildApp } = await import(new URL('server/dist/app.js', root));
const { loadConfig } = await import(new URL('server/dist/config.js', root));
const dataDir = await mkdtemp(join(tmpdir(), 'kovrelon-ui-'));
let browser, app;
try {
  const config = loadConfig({
    dataDir, port: Number(process.env.NEXUS_TEST_PORT || 39871), host: '127.0.0.1', webDir: fileURLToPath(new URL('web/dist', root)), logLevel: 'silent',
  });
  ({ app } = await buildApp(config));
  const url = await app.listen({ host: config.host, port: config.port });
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1390, height: 860 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(15000);
  const created = page.waitForResponse(r => r.url().endsWith('/api/conversations') && r.request().method() === 'POST');
  assert.ok((await page.goto(url))?.ok(), 'Failed to load Studio');
  assert.ok((await created).ok(), 'Failed to create the initial chat');
  const input = page.locator('textarea:visible').first();
  await input.fill('Какая сегодня дата?');
  const before = new Date();
  await input.press('Enter');
  const reply = page.getByText(/Местное время —/).first();
  await reply.waitFor();
  const actual = (await reply.innerText()).replace(/\s+/g, ' ');
  assert.ok([before, new Date()].some(date => actual.includes(
    date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
      .replace(/\s+/g, ' ').replace(/\.$/, '')
  )), 'Expected the local calendar date in chat');
  await page.locator('nav .nav-item').filter({ hasText: 'Computer Use' }).click();
  await page.getByRole('button', { name: /^Поиск в Google/ }).click();
  const task = page.getByLabel('Задача', { exact: true });
  assert.match(await task.inputValue(), /Google.*сегодняшнюю дату/);
  await page.getByRole('button', { name: /^Окна/ }).click();
  assert.match(await task.inputValue(), /Перечисли открытые окна/);
  await page.setViewportSize({ width: 940, height: 700 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('PASS: date, Computer Use drafts and compact layout');
  if (process.argv.includes('--observe')) {
    assert.ok(process.env.NEXUS_TEST_MODEL, 'Set NEXUS_TEST_MODEL to an installed model');
    await page.getByLabel('Локальная модель').selectOption(process.env.NEXUS_TEST_MODEL);
    await page.getByLabel('Доступ', { exact: true }).selectOption('observe');
    await page.locator('.cu-start').filter({ hasText: 'Запустить' }).click();
    await page.getByText('Завершено', { exact: true }).first().waitFor({ timeout: 45000 });
    console.log('PASS: Windows observation completed');
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await app?.close();
  await rm(dataDir, { recursive: true, force: true, maxRetries: 3 });
}
