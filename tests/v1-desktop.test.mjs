import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron, expect } from '@playwright/test';

test('v1 launch, about, persisted background preference and license actions', { timeout: 60000 }, async t => {
  const directory = await fs.mkdtemp(path.resolve('.test-data/v1-'));
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ closeOnBlur: false, shortcut: 'Control+Alt+V' }));
  const executablePath = process.env.POWER_SEARCH_EXECUTABLE || undefined;
  const app = await electron.launch({ args: executablePath ? [] : ['.'], executablePath, env: { ...process.env, POWER_SEARCH_TEST_DATA: directory } });
  t.after(() => app.close());
  const page = await app.firstWindow();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await expect(page.locator('#launch-screen')).toBeHidden();
  await page.locator('#settings').click();
  await expect(page.locator('#app-version')).toHaveText('v1.0.0');
  await expect(page.locator('#update-message')).toContainText('Ready to check for updates');
  await page.locator('[name=runInBackground]').uncheck();
  await page.locator('[name=lowMemoryMode]').check();
  await page.locator('#settings-form > button[type=submit]').click();
  const saved = JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8'));
  assert.equal(saved.runInBackground, false); assert.equal(saved.lowMemoryMode, true);
  await app.evaluate(({ shell }) => { shell.openPath = async file => { globalThis.openedNotice = file; return ''; }; });
  await page.locator('#license').click();
  assert.match(await app.evaluate(() => globalThis.openedNotice), /LICENSE.txt$/);
  assert.deepEqual(errors, []);
});
