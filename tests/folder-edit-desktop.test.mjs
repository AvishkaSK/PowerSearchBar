import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron, expect } from '@playwright/test';

test('folder removal cancels active indexing, prunes access and persists without deleting files', { timeout: 120000 }, async t => {
  const directory = await fs.mkdtemp(path.resolve('.test-data/folder-edit-'));
  const old = path.join(directory, 'old'), keep = path.join(directory, 'keep');
  await fs.mkdir(old); await fs.mkdir(keep);
  for (let start = 0; start < 3000; start += 100) await Promise.all(Array.from({ length: 100 }, (_, i) => fs.writeFile(path.join(old, `old-${start + i}.txt`), 'Old folder test content')));
  await fs.writeFile(path.join(keep, 'keep.txt'), 'Keep this location');
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ roots: [old, keep], closeOnBlur: false, shortcut: 'Control+Alt+R', lowMemoryMode: true }));
  const executablePath = process.env.POWER_SEARCH_EXECUTABLE || undefined;
  const app = await electron.launch({ args: executablePath ? [] : ['.'], executablePath, env: { ...process.env, POWER_SEARCH_TEST_DATA: directory } });
  t.after(() => app.close());
  const page = await app.firstWindow();
  await expect.poll(() => page.evaluate(async () => (await window.power.invoke('init')).status.busy)).toBe(true);
  await page.locator('#settings').click();
  await expect(page.locator('.remove-folder')).toHaveCount(2);
  assert.equal(await page.evaluate(async () => (await window.power.invoke('init')).status.busy), true);
  await page.locator('.remove-folder').first().click();
  await expect(page.locator('.remove-folder')).toHaveCount(1);
  await expect(page.locator('#notice')).toContainText('Indexed locations updated');
  const config = JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8'));
  assert.deepEqual(config.roots, [keep]);
  assert.equal((await fs.readdir(old)).length, 3000);
  const found = await page.evaluate(() => window.power.invoke('search', { query: 'old-', mode: 'all' }));
  assert.equal(found.results.length, 0);
  await page.locator('.toggle-folder').uncheck();
  await expect(page.locator('#notice')).toContainText('Indexed locations updated');
  await expect.poll(async () => JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8')).disabledRoots).toEqual([keep]);
});

test('all native dropdown options have readable opaque colors in both themes', { timeout: 60000 }, async t => {
  const directory = await fs.mkdtemp(path.resolve('.test-data/dropdown-'));
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ closeOnBlur: false, shortcut: 'Control+Alt+T' }));
  const executablePath = process.env.POWER_SEARCH_EXECUTABLE || undefined;
  const app = await electron.launch({ args: executablePath ? [] : ['.'], executablePath, env: { ...process.env, POWER_SEARCH_TEST_DATA: directory } });
  t.after(() => app.close()); const page = await app.firstWindow();
  await page.locator('#settings').click();
  for (const theme of ['dark', 'light']) {
    await page.locator('[name=theme]').selectOption(theme);
    await page.locator('#settings-form > button[type=submit]').click();
    if (theme === 'light') await expect(page.locator('body')).toHaveClass(/light/);
    else await expect(page.locator('body')).not.toHaveClass(/light/);
    const colors = await page.locator('select option').evaluateAll(options => options.map(option => { const css = getComputedStyle(option); return { color: css.color, background: css.backgroundColor }; }));
    for (const colorset of colors) {
      assert.equal(colorset.background, theme === 'dark' ? 'rgb(35, 40, 35)' : 'rgb(255, 255, 255)');
      assert.equal(colorset.color, theme === 'dark' ? 'rgb(247, 247, 243)' : 'rgb(31, 40, 33)');
    }
  }
});
