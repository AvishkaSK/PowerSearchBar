import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { _electron as electron, expect } from '@playwright/test';

const folders = (await fs.readdir('.test-data')).filter(n => /^benchmark-\d+$/.test(n)).sort().reverse();
if (!folders.length) throw new Error('Run node scripts/benchmark.mjs first.');
const files = path.resolve('.test-data', folders[0], 'pdfs');
const collection = (await fs.readdir(files)).filter(file => file.endsWith('.pdf'));
const target = collection.find(file => file.startsWith('archive-')) || collection[0];
const profile = await fs.mkdtemp(path.resolve('.test-data/benchmark-desktop-'));
await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ roots: [files], shortcut: 'Control+Alt+B', closeOnBlur: false, lowMemoryMode: true }));
const executablePath = process.env.POWER_SEARCH_EXECUTABLE || undefined;
const launchStarted = performance.now();
const app = await electron.launch({ args: executablePath ? [] : ['.'], executablePath, env: { ...process.env, POWER_SEARCH_TEST_DATA: profile } });
let sampler, peakWorkingSetMB = 0;
try {
  const page = await app.firstWindow();
  await expect(page.locator('body')).toHaveClass(/compact-bar/);
  const interfaceReadyMs = performance.now() - launchStarted;
  const sampleMemory = async () => {
    const total = await app.evaluate(({ app }) => app.getAppMetrics().reduce((sum, process) => sum + process.memory.workingSetSize, 0));
    peakWorkingSetMB = Math.max(peakWorkingSetMB, total / 1024);
  };
  sampler = setInterval(() => sampleMemory().catch(() => {}), 200);
  await sampleMemory();
  await page.evaluate(() => {
    window.timerGaps = []; let previous = performance.now();
    window.sampler = setInterval(() => { const now = performance.now(); window.timerGaps.push(now - previous); previous = now; }, 16);
  });
  const start = performance.now(); await page.locator('#query').fill(target);
  await expect(page.locator('.result-title').first()).toHaveText(target, { timeout: 30000 });
  const nameSearchDuringIndexMs = performance.now() - start;
  const indexWasRunning = await page.locator('#status-dot').evaluate(e => e.classList.contains('busy'));
  await expect(page.locator('#status-text')).toContainText(collection.length.toLocaleString('en-US') + ' items indexed', { timeout: 120000 });
  await sampleMemory();
  const maxRendererTimerGapMs = await page.evaluate(() => { clearInterval(window.sampler); return Math.max(...window.timerGaps); });
  const report = { pdfs: collection.length, lowMemoryMode: true, interfaceReadyMs, nameSearchDuringIndexMs, indexWasRunning, maxRendererTimerGapMs, sampledPeakProcessWorkingSetSumMB: peakWorkingSetMB, limitation: 'One synthetic short-PDF run on the development machine. Working-set sums can double-count shared memory and include Electron processes; not a 2 GB hardware test or proof of zero dropped frames. Search time includes debounce, discovery, IPC and rendering.' };
  await fs.writeFile('.test-data/benchmark-desktop-latest.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
} finally { clearInterval(sampler); await app.close(); }
