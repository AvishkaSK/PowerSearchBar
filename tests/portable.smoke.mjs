import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { makePDF } from './fixture.mjs';

test('portable launcher extracts and runs the app with its bundled PDF dependencies', { timeout: 90000 }, async t => {
  await fs.mkdir('.test-data', { recursive: true });
  const root = await fs.mkdtemp(path.resolve('.test-data/portable-'));
  const files = path.join(root, 'files'); await fs.mkdir(files);
  await makePDF(path.join(files, 'Storage.pdf'), ['An ultrasonic sensor monitors the water reservoir.']);
  await fs.writeFile(path.join(root, 'settings.json'), JSON.stringify({ roots: [files], shortcut: 'Control+Alt+Space' }));
  const socket = net.createServer(); await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  const port = socket.address().port; await new Promise(resolve => socket.close(resolve));
  const child = spawn(path.resolve('release/PowerSearch-1.0.0.exe'), [`--remote-debugging-port=${port}`], { env: { ...process.env, POWER_SEARCH_TEST_DATA: root }, windowsHide: true });
  t.after(() => { if (child.exitCode === null) execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {}); });
  let browser;
  for (let i = 0; i < 100; i++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1000 }); break; }
    catch { await new Promise(resolve => setTimeout(resolve, 300)); }
  }
  assert.ok(browser, 'The portable application exposes its test renderer');
  const page = browser.contexts()[0].pages()[0];
  await page.waitForFunction(() => document.querySelector('#status-text')?.textContent.includes('1 items indexed'));
  await page.locator('#query').fill('ultrasonic');
  await page.waitForFunction(() => document.querySelector('#results')?.textContent.includes('ultrasonic'));
  await page.locator('#show-details').click();
  assert.match(await page.locator('#preview').innerText(), /Storage.pdf/);
  assert.match(await page.locator('#preview').innerText(), /Page 1/);
  await page.locator('#tools > summary').click();
  await page.locator('[data-mode="deep"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.result').length === 1);
  await page.locator('[data-action="preview"]').click();
  await page.waitForFunction(() => document.querySelector('.pdf-page-preview')?.complete);
  assert.match(await page.locator('.pdf-page-preview').getAttribute('src'), /^data:image\/png;base64,/);
  await page.getByRole('checkbox', { name: 'Select Storage.pdf for summary' }).check();
  assert.equal(await page.locator('#selection-count').innerText(), '1 PDF selected');
  assert.equal(await page.locator('#summarize-selected').isVisible(), true);
  assert.equal((await fs.readFile(path.join(root, 'index.sqlite'))).subarray(0, 15).toString(), 'SQLite format 3');
  await page.locator('#clear-selection').click();
  await page.locator('[data-mode="local"]').click();
  await page.locator('[data-filter="name"]').click();
  await page.waitForFunction(() => !document.querySelector('#empty').hidden);
  await page.locator('[data-filter="content"]').click();
  await page.waitForFunction(() => document.querySelectorAll('.result').length === 1);
  assert.match(await page.locator('.result-path').innerText(), /Storage.pdf/);
  await page.screenshot({ path: path.resolve('.test-data/portable.png') });
  await page.locator('[data-mode="ai"]').click();
  await page.locator('#ai-scope').selectOption('results');
  assert.match(await page.locator('#ai-scope-detail').innerText(), /1 documents/);
  await page.locator('#query').fill('quantum teleportation'); await page.locator('#query').press('Enter');
  await page.waitForFunction(() => document.querySelector('.chat-answer')?.textContent.includes('could not find sufficient information'));
  assert.equal(await page.locator('#ai-composer').isVisible(), true);
  assert.equal(await page.locator('#conversation .source').count(), 0);
  await page.screenshot({ path: path.resolve('.test-data/portable-ai.png') });
  await page.locator('#new-chat').click();
  assert.equal(await page.locator('#conversation').isVisible(), false);
  await page.locator('[data-mode="image"]').click();
  assert.equal(await page.locator('#image-panel').isVisible(), true);
  const imageFailure = await page.evaluate(async () => {
    try { await window.power.invoke('dropImage', { dataURL: 'data:image/svg+xml;base64,PHN2Zy8+' }); }
    catch (error) { return error.message; }
  });
  assert.match(imageFailure, /damaged|PNG/);
  await page.evaluate(() => window.power.invoke('quit')).catch(() => {});
  await browser.close();
});
