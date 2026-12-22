import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { createCanvas } from '@napi-rs/canvas';
import { Indexer } from '../src/indexer.mjs';
import { prepareImage } from '../src/image-search.mjs';
import { previewPDF } from '../src/pdf-preview.mjs';
import { settings, defaults } from '../src/settings.cjs';
import { search } from '../src/search.mjs';
import { ollama } from '../src/ai.mjs';
import { makePDF } from './fixture.mjs';

test('image interpretation finds an unrelated filename by real PDF page; visual descriptions persist', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'image-search-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = path.join(root, 'files'); await fs.mkdir(files);
  const pdf = path.join(files, 'aaaaaa.pdf'); await makePDF(pdf, ['Course introduction.', 'Electromagnetic waves have electric fields and magnetic fields.']);
  await makePDF(path.join(files, 'electromagnetic.pdf'), ['Baking bread and mixing dough.']);
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const body = JSON.parse(raw); requests.push(body); res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ message: { content: JSON.stringify({ description: 'An electromagnetic wave diagram.', concepts: ['electromagnetic waves', 'electric fields', 'magnetic fields'] }) } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => { server.closeAllConnections(); server.close(); });
  const config = { ...defaults, roots: [files], endpoint: `http://127.0.0.1:${server.address().port}` };
  const index = new Indexer(path.join(root, 'index')); await index.init(); await index.scan(config);
  const canvas = createCanvas(100, 80); const context = canvas.getContext('2d'); context.fillStyle = 'white'; context.fillRect(0, 0, 100, 80); context.fillStyle = 'black'; context.fillText('electric field', 2, 30);
  const result = await index.image(config, canvas.toBuffer('image/png').toString('base64'));
  assert.equal(result.results[0].name, 'aaaaaa.pdf'); assert.equal(result.results[0].page, 2);
  assert.equal(result.results.length, 1, 'filename alone is not image evidence');
  assert.equal(result.concepts.length, 3); assert.match(result.uploadedImage, /^data:image\/png;base64,/); assert.match(result.method, /Direct visual embeddings are not used/);
  assert.equal(requests[0].model, config.visionModel); assert.ok(requests[0].messages[1].images[0]);
  await index.visuals(config, pdf);
  const reopened = new Indexer(path.join(root, 'index')); await reopened.init();
  assert.ok(reopened.entries.get(pdf).chunks.some(c => c.visual && c.page === 2 && c.visionModel === config.visionModel));
  assert.deepEqual(reopened.suggest(config, 'electro'), ['electromagnetic']);
  assert.deepEqual(reopened.suggest({ ...config, disabledRoots: [files] }, 'electro'), []);
  const preview = await previewPDF(pdf, 2); assert.equal(preview.page, 2); assert.equal(preview.pages, 2); assert.ok(preview.dataURL.length > 500);
  await assert.rejects(previewPDF(pdf, 3), /does not exist/);
});

test('image input rejects unsupported, damaged and oversized data and resizes valid raster images', async () => {
  for (const input of ['https://example.com/picture.png', Buffer.from('<svg/>').toString('base64'), 'not_base64', 'a'.repeat(21 * 1024 * 1024)]) await assert.rejects(prepareImage(input), /image|PNG|MB/);
  const canvas = createCanvas(2000, 1000);
  const image = await prepareImage('data:image/png;base64,' + canvas.toBuffer('image/png').toString('base64'));
  assert.equal(image.width, 1600); assert.equal(image.height, 800);
  await assert.rejects(prepareImage(Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')), /damaged/);
});

test('settings validate values and search limits, ranking, and explicit filters remain functional', async () => {
  for (const changes of [{ maxResults: 1000 }, { transparency: 0 }, { theme: 'fake' }, { endpoint: 'https://example.com' }, { chatModel: 'model:cloud' }, { closeOnBlur: 'false' }]) assert.throws(() => settings(defaults, changes));
  const updated = settings(defaults, { theme: 'glass', maxResults: 10, closeOnBlur: false, responseStyle: 'concise' });
  assert.equal(updated.closeOnBlur, false); assert.equal(updated.maxResults, 10);
  const entries = Array.from({ length: 100 }, (_, i) => ({ name: `file-${i}.pdf`, path: `C:/files/file-${i}.pdf`, ext: '.pdf', mtime: 1, chunks: [{ page: 1, text: 'electromagnetic waves' }] }));
  assert.equal(search(entries, 'waves', 'deep', null, '', updated).length, 10);
  assert.equal(search(entries, 'waves', 'all', null, '', { searchContent: false }).length, 0);
  assert.equal(search(entries, 'file-1', 'local-name', null, '', { searchNames: false }).length > 0, true);
  assert.equal(search(entries, 'waves', 'local-content', null, '', { searchContent: false }).length > 0, true);
  await assert.rejects(ollama({ endpoint: 'http://127.0.0.1:1' }, 'chat', { model: 'gpt-oss:120b-cloud' }), /Cloud models/);
});

test('textless PDFs, duplicate filenames, rename, progress and cancellation keep the index consistent', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'index-edge-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = path.join(root, 'files'), a = path.join(files, 'a'), b = path.join(files, 'b'); await fs.mkdir(a, { recursive: true }); await fs.mkdir(b);
  await makePDF(path.join(a, 'same.pdf'), ['Electromagnetic radiation.']); await makePDF(path.join(b, 'same.pdf'), ['Pump design.']);
  await makePDF(path.join(files, 'empty.pdf'), ['']);
  const states = [], config = { ...defaults, roots: [files] };
  const index = new Indexer(path.join(root, 'index'), state => states.push(structuredClone(state))); await index.init(); await index.scan(config);
  assert.equal((await index.find(config, 'same.pdf', 'files')).results.filter(r => r.name === 'same.pdf').length, 2);
  assert.match(index.entries.get(path.join(files, 'empty.pdf')).error, /No extractable text/);
  assert.ok(index.state.errors.some(e => e.includes('empty.pdf')));
  assert.ok(states.some(s => s.total === 3 && s.completed === 3 && s.percent === 100));
  await fs.rename(path.join(a, 'same.pdf'), path.join(a, 'renamed.pdf')); await index.scan(config);
  assert.equal(index.entries.has(path.join(a, 'same.pdf')), false); assert.equal((await index.find(config, 'radiation', 'deep')).results[0].name, 'renamed.pdf');
  const saved = index.entries.size; index.notify = () => { index.cancelled = true; };
  await index.scan(config, true); assert.equal(index.entries.size, saved, 'cancelled discovery must not prune existing files');
  index.notify = () => {}; await index.scan(config); assert.equal(index.state.busy, false);
  await fs.writeFile(path.join(a, 'renamed.pdf'), 'changed');
  await assert.rejects(index.summarize(config, [path.join(a, 'renamed.pdf')]), /changed|inaccessible/);
});
