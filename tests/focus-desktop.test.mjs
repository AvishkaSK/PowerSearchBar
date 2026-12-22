import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron, expect } from '@playwright/test';
import { makePDF } from './fixture.mjs';

test('focused search, whole-PC scope, folder selection, persistence and opening', { timeout: 120000 }, async t => {
  await fs.mkdir('.test-data', { recursive: true });
  const directory = await fs.mkdtemp(path.resolve('.test-data/focus-'));
  const driveA = path.join(directory, 'drive-a'), driveB = path.join(directory, 'drive-b');
  const selected = path.join(driveA, 'selected'), outside = path.join(driveB, 'elsewhere');
  await fs.mkdir(selected, { recursive: true }); await fs.mkdir(outside, { recursive: true });
  await fs.writeFile(path.join(selected, 'Holiday plans.txt'), 'Remember the train tickets.');
  const target = path.join(outside, 'Lost receipt.txt');
  await fs.writeFile(target, 'Receipt for the camera.');
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ roots: [selected], shortcut: 'Control+Alt+F', closeOnBlur: false }));
  const app = await electron.launch({ args: process.env.POWER_SEARCH_EXECUTABLE ? [] : ['.'], executablePath: process.env.POWER_SEARCH_EXECUTABLE || undefined, env: { ...process.env, POWER_SEARCH_TEST_DATA: directory } });
  t.after(() => app.close());
  const page = await app.firstWindow(), errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.locator('#query').waitFor();
  await page.waitForFunction(() => document.querySelector('#status-text').textContent.includes('1 items'));
  await expect(page.locator('#modes')).toBeHidden();
  await expect(page.locator('#preview')).toBeHidden();
  await expect(page.locator('#home')).toBeHidden();
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds().height)).toBe(210);
  await page.screenshot({ path: path.resolve('.test-data/focus-bar.png') });
  await page.locator('#query').fill('Lost receipt');
  await expect(page.locator('.result')).toHaveCount(0);
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds().height)).toBe(520);
  // Supply two isolated drives to exercise discovery and scanning without indexing the user's entire PC in a test.
  await app.evaluate(({ app }, roots) => {
    const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/package.json');
    load('./src/locations.cjs').discoverPCRoots = async () => roots;
  }, [driveA, driveB]);
  await page.locator('#search-scope').selectOption('pc');
  await expect(page.locator('.result')).toHaveCount(1);
  await expect(page.locator('.result-title')).toHaveText('Lost receipt.txt');
  await expect(page.locator('#preview')).toBeHidden();
  assert.equal(await page.locator('#query').inputValue(), 'Lost receipt');
  assert.equal(await page.locator('#modes').isVisible(), false);
  await page.screenshot({ path: path.resolve('.test-data/focus-results.png') });
  const saved = JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8'));
  assert.equal(saved.searchScope, 'pc'); assert.deepEqual(saved.roots, [selected]); assert.deepEqual(saved.pcRoots, [driveA, driveB]);
  // Settings IPC cannot inject arbitrary roots or change scope without discovery.
  const protectedConfig = await page.evaluate(() => window.power.invoke('settings', { searchScope: 'folders', roots: ['C:\\'], pcRoots: ['C:\\'] }));
  assert.equal(protectedConfig.searchScope, 'pc'); assert.deepEqual(protectedConfig.pcRoots, [driveA, driveB]);
  await page.locator('#show-details').click(); await expect(page.locator('#preview')).toBeVisible();
  await page.locator('#show-details').click();
  await page.locator('#search-scope').selectOption('folders');
  await expect(page.locator('.result')).toHaveCount(0);
  assert.equal(await page.evaluate(async file => { try { await window.power.invoke('open', { path: file }); return false; } catch { return true; } }, target), true);
  await page.locator('#search-scope').selectOption('pc'); await expect(page.locator('.result')).toHaveCount(1);
  await app.evaluate(({ shell }) => { shell.openPath = async file => { globalThis.focusOpened = file; return ''; }; });
  await page.locator('#query').press('Enter');
  await expect.poll(() => app.evaluate(() => globalThis.focusOpened)).toBe(target);
  await app.evaluate(({ app }) => app.emit('second-instance'));
  await page.locator('#search-scope').selectOption('folders');
  await expect(page.locator('#search-scope')).toBeEnabled();
  // Choosing a folder adds it to the saved selection, then searches it immediately.
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, outside);
  await page.locator('#scope-folders').click(); await expect(page.locator('.result')).toHaveCount(1);
  assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8')).searchScope, 'folders');
  await page.locator('#query').fill(''); await expect(page.locator('#home')).toBeHidden();
  await page.locator('#tools > summary').click(); await expect(page.locator('#modes')).toBeVisible();
  await page.locator('[data-mode="deep"]').click();
  await page.locator('#tools > summary').click();
  await expect(page.locator('#modes')).toBeHidden(); await expect(page.locator('#local-filters')).toBeHidden();
  await page.locator('#settings').click(); await expect(page.locator('#advanced-settings')).not.toHaveAttribute('open');
  await page.screenshot({ path: path.resolve('.test-data/focus-settings.png') });
  assert.deepEqual(errors, []);
});

test('first-use choice, pause/resume and scope changes during a whole-PC scan', { timeout: 120000 }, async t => {
  const directory = await fs.mkdtemp(path.resolve('.test-data/focus-scan-'));
  const drive = path.join(directory, 'drive'); await fs.mkdir(drive);
  await makePDF(path.join(drive, 'Large document.pdf'), Array.from({ length: 1500 }, () => 'A page of searchable content.'));
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ roots: [], shortcut: 'Control+Alt+S', closeOnBlur: false }));
  const app = await electron.launch({ args: process.env.POWER_SEARCH_EXECUTABLE ? [] : ['.'], executablePath: process.env.POWER_SEARCH_EXECUTABLE || undefined, env: { ...process.env, POWER_SEARCH_TEST_DATA: directory } });
  t.after(() => app.close());
  const page = await app.firstWindow();
  await expect(page.locator('#search-pc')).toBeVisible();
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds().height)).toBe(300);
  const button = await page.locator('#search-pc').boundingBox(), footer = await page.locator('footer').boundingBox();
  assert.ok(button.y + button.height <= footer.y, 'First-use choices fit inside the compact window');
  await page.screenshot({ path: path.resolve('.test-data/focus-setup.png') });
  await app.evaluate(({ app }, roots) => {
    const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/package.json');
    load('./src/locations.cjs').discoverPCRoots = async () => roots;
  }, [drive]);
  await page.locator('#search-pc').click();
  await expect(page.locator('#quick-stop')).toHaveText('Pause');
  await page.locator('#quick-stop').click();
  await expect(page.locator('#quick-stop')).toHaveText('Resume');
  await page.locator('#quick-stop').click();
  await expect(page.locator('#quick-stop')).toHaveText('Pause');
  await page.locator('#search-scope').selectOption('folders');
  await expect(page.locator('#search-scope')).toBeEnabled();
  await expect(page.locator('#search-pc')).toBeVisible();
  await expect(page.locator('#status-text')).toHaveText('Choose where to search');
  assert.equal((await page.evaluate(() => window.power.invoke('init'))).config.searchScope, 'folders');
  // A discovery failure keeps the previous location and reports the error.
  await app.evaluate(({ app }) => {
    const load = process.getBuiltinModule('module').createRequire(app.getAppPath() + '/package.json');
    load('./src/locations.cjs').discoverPCRoots = async () => { throw new Error('No local drives are available.'); };
  });
  await page.locator('#search-scope').selectOption('pc');
  await expect(page.locator('#notice')).toContainText('No local drives');
  await expect(page.locator('#search-scope')).toHaveValue('folders');
  await expect(page.locator('#search-scope')).toBeEnabled();
});
