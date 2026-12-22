import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { _electron as electron, expect } from '@playwright/test';

const folders = (await fs.readdir('.test-data')).filter(n => /^benchmark-\d+$/.test(n)).sort().reverse();
if (!folders.length) throw new Error('Run node scripts/benchmark.mjs first.');
const files = path.resolve('.test-data', folders[0], 'pdfs');
const profile = await fs.mkdtemp(path.resolve('.test-data/benchmark-desktop-'));
await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ roots: [files], shortcut: 'Control+Alt+B' }));
const app = await electron.launch({ args: ['.'], env: { ...process.env, POWER_SEARCH_TEST_DATA: profile } });
try {
  const page = await app.firstWindow();
  await page.evaluate(() => {
    window.timerGaps = []; let previous = performance.now();
    window.sampler = setInterval(() => { const now = performance.now(); window.timerGaps.push(now - previous); previous = now; }, 16);
  });
  await expect(page.locator('#status-text')).toContainText(/Discovering|Indexing|Scanning/);
  await page.locator('[data-mode="local"]').click();
  const start = performance.now(); await page.locator('#query').fill('archive-00005.pdf');
  await expect(page.locator('.result-title').first()).toHaveText('archive-00005.pdf', { timeout: 30000 });
  const nameSearchDuringIndexMs = performance.now() - start;
  const indexWasRunning = await page.locator('#status-dot').evaluate(e => e.classList.contains('busy'));
  await expect(page.locator('#status-text')).toContainText('5,000 items indexed', { timeout: 120000 });
  const maxRendererTimerGapMs = await page.evaluate(() => { clearInterval(window.sampler); return Math.max(...window.timerGaps); });
  const report = { pdfs: 5000, nameSearchDuringIndexMs, indexWasRunning, maxRendererTimerGapMs, limitation: 'Single synthetic collection run; includes discovery, 130ms debounce, IPC and rendering.' };
  await fs.writeFile('.test-data/benchmark-desktop-latest.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
} finally { await app.close(); }
