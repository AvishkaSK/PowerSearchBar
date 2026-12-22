import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Indexer } from '../src/indexer.mjs';
import { defaults } from '../src/settings.cjs';
import { makePDF } from './fixture.mjs';

test('low-memory PDF limits preserve filename search and bound extracted text', async t => {
  const directory = await fs.mkdtemp(path.resolve('.test-data/low-memory-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const files = path.join(directory, 'files'); await fs.mkdir(files);
  const oversized = path.join(files, 'large-reference.pdf');
  const handle = await fs.open(oversized, 'w'); await handle.truncate(21 * 1024 * 1024); await handle.close();
  const index = new Indexer(path.join(directory, 'index')); await index.init();
  let extractions = 0; const extract = index.extractPDF.bind(index);
  index.extractPDF = async (...args) => { extractions++; return extract(...args); };
  const config = { ...defaults, roots: [files], lowMemoryMode: true };
  await index.scan(config);
  assert.equal(extractions, 0);
  assert.equal((await index.find(config, 'large-reference', 'all')).results[0].name, 'large-reference.pdf');
  assert.match(index.entries.get(oversized).error, /20 MB/);
  const small = path.join(files, 'small.pdf');
  await makePDF(small, ['A long paragraph about searchable text and bounded document extraction.']);
  const output = await extract(small, 30);
  assert.ok(output.chunks.reduce((total, c) => total + c.text.length, 0) <= 30);
  assert.match(output.error, /text limit/);
});
