import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import locations from '../src/locations.cjs';
import { Indexer } from '../src/indexer.mjs';
import { activeRoots } from '../src/search.mjs';

test('selected and whole-PC roots stay separate and honor disabled folders', () => {
  const config = { roots: ['selected', 'disabled'], disabledRoots: ['disabled'], pcRoots: ['drive-a', 'drive-b'] };
  assert.deepEqual(activeRoots(config), ['selected']);
  assert.deepEqual(activeRoots({ ...config, searchScope: 'pc' }), ['drive-a', 'drive-b']);
  assert.deepEqual(activeRoots({ ...config, searchScope: 'pc', pcRoots: undefined }), []);
});

test('discovers ready local drives', async () => {
  const roots = await locations.discoverPCRoots();
  assert.ok(roots.length);
  for (const root of roots) assert.ok((await fs.stat(root)).isDirectory());
  if (process.platform === 'win32') for (const root of roots) assert.match(root, /^[A-Z]:\\$/);
});

test('whole-PC scan finds files on multiple drives and overlapping folders once', async () => {
  await fs.mkdir('.test-data', { recursive: true });
  const root = await fs.mkdtemp(path.resolve('.test-data/locations-'));
  const first = path.join(root, 'a'), second = path.join(root, 'b'), folder = path.join(first, 'selected');
  await fs.mkdir(folder, { recursive: true }); await fs.mkdir(second);
  await fs.writeFile(path.join(folder, 'selected.txt'), 'Selected document');
  const outside = path.join(second, 'elsewhere.txt'); await fs.writeFile(outside, 'Outside document');
  await fs.mkdir(path.join(second, 'Windows')); await fs.writeFile(path.join(second, 'Windows', 'system.txt'), 'system file');
  const index = new Indexer(path.join(root, 'index')); await index.init();
  const config = { roots: [folder], searchScope: 'pc', pcRoots: [first, second, folder] };
  await index.scan(config);
  assert.equal((await index.find(config, 'Outside', 'all')).results[0].path, outside);
  assert.equal([...index.entries.values()].filter(e => e.name === 'selected.txt').length, 1);
  assert.equal([...index.entries.values()].some(e => e.name === 'system.txt'), false);
  const narrow = { ...config, searchScope: 'folders' }; await index.prune(activeRoots(narrow));
  assert.equal((await index.find(narrow, 'Outside', 'all')).results.length, 0);
  assert.equal((await index.find(narrow, 'selected.txt', 'all')).results.filter(e => !e.isDirectory).length, 1);
});
