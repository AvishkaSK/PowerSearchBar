import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { Indexer } from '../src/indexer.mjs';
import { chunks, search } from '../src/search.mjs';
import { makePDF } from './fixture.mjs';
import pdfOpen from '../src/pdf-open.cjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'deep-pdf-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const a = path.join(root, 'lectures'), b = path.join(root, 'labs');
  await fs.mkdir(a); await fs.mkdir(b);
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const part of req) body += part;
    body = JSON.parse(body); requests.push({ route: req.url, body });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url === '/api/embed' ? { embeddings: body.input.map(text => /electric|magnetic|field propagation/i.test(text) ? [1, 0, 0] : [0, 1, 0]) } : { message: { content: '1. Electromagnetic Waves\nOscillating fields carry energy [1], page 14.\n2. Applications\nAntenna radiation [2], page 8.' } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const config = { roots: [a, b], disabledRoots: [], semanticEnabled: true, endpoint: `http://127.0.0.1:${server.address().port}`, embeddingModel: 'embedding', chatModel: 'chat' };
  const index = new Indexer(path.join(root, 'index')); await index.init();
  return { root, a, b, config, index, requests };
}

test('content-only PDF matching preserves page 14 and semantic vectors across restart', async t => {
  const { a, config, index, requests, root } = await fixture(t);
  const file = path.join(a, 'aaaaaa.pdf');
  await makePDF(file, Array.from({ length: 14 }, (_, i) => i === 13 ? 'Electromagnetic waves consist of oscillating electric and magnetic fields.' : 'Course introduction.'));
  await makePDF(path.join(a, 'electromagnetic waves.pdf'), ['A recipe for baking bread.']);
  await index.scan(config);
  const found = await index.find(config, 'electromagnetic waves', 'deep');
  assert.deepEqual(found.results.map(r => r.name), ['aaaaaa.pdf']);
  assert.equal(found.results[0].page, 14); assert.match(found.results[0].snippet, /oscillating/);
  assert.deepEqual(search([...index.entries.values()], 'electromagnetic waves', 'files').map(r => r.name), ['electromagnetic waves.pdf']);
  const reopened = new Indexer(path.join(root, 'index')); await reopened.init();
  reopened.extractPDF = () => { throw new Error('Unchanged PDFs must not be extracted'); };
  const calls = requests.filter(r => r.route === '/api/embed').length;
  await reopened.scan(config);
  assert.equal(requests.filter(r => r.route === '/api/embed').length, calls);
  const semantic = await reopened.find(config, 'field propagation', 'deep');
  assert.equal(semantic.results[0].name, 'aaaaaa.pdf'); assert.equal(semantic.results[0].page, 14);
  const db = new DatabaseSync(path.join(root, 'index/index.sqlite'));
  try { const record = db.prepare('SELECT * FROM passages WHERE source_path=? AND page=14').get(file); assert.ok(JSON.parse(record.embedding).length); assert.match(record.text, /Electromagnetic/); }
  finally { db.close(); }
});

test('incremental changes, targeted rebuild, disabled locations, clear and deletion', async t => {
  const { a, b, config, index, requests } = await fixture(t);
  const first = path.join(a, 'document1.pdf'), second = path.join(b, 'labsheet.pdf');
  await makePDF(first, ['Electric and magnetic fields.']); await makePDF(second, ['Antenna radiation.']);
  await index.scan(config);
  const original = index.extractPDF.bind(index), processed = [];
  index.extractPDF = async file => { processed.push(file); return original(file); };
  await index.scan(config); assert.deepEqual(processed, []);
  await makePDF(first, ['Updated lecture about electric field propagation and radio signals.']);
  await index.scan(config); assert.deepEqual(processed, [first]);
  processed.length = 0; await index.scan(config, true, b); assert.deepEqual(processed, [second]);
  assert.ok(index.entries.get(first).chunks[0].vector);
  const added = path.join(a, 'final.pdf'); await makePDF(added, ['Magnetic induction.']); await index.scan(config); assert.ok(index.entries.has(added));
  config.disabledRoots = [b]; await index.prune([a]); await index.scan(config);
  assert.equal(index.entries.has(second), false);
  await assert.rejects(index.summarize(config, [second]), /accessible PDF/);
  config.disabledRoots = []; await index.scan(config, false, b); assert.ok(index.entries.has(second));
  await index.clear(b); assert.ok(index.entries.has(first)); assert.equal(index.entries.has(second), false);
  await fs.unlink(first); await index.scan(config); assert.equal(index.entries.has(first), false);
  await index.clear(); assert.equal(index.state.count, 0);
  assert.equal((await index.find(config, 'magnetic', 'deep')).results.length, 0);
  assert.ok(requests.some(r => r.route === '/api/embed'));
});

test('multi-PDF summaries include all selected passages and exclude every unselected document', async t => {
  const { a, config, index, requests } = await fixture(t);
  const first = path.join(a, 'aaaaaa.pdf'), second = path.join(a, 'labsheet.pdf'), excluded = path.join(a, 'private.pdf');
  await makePDF(first, ['Electric and magnetic fields.']); await makePDF(second, ['Antenna radiation.']); await makePDF(excluded, ['UNSELECTED_SECRET']);
  await index.scan(config);
  index.entries.get(first).chunks = Array.from({ length: 20 }, (_, i) => ({ page: i + 1, text: `SELECTED_SECTION_${i + 1} ` + 'waves '.repeat(300) }));
  index.entries.get(second).chunks = [{ page: 8, text: 'SELECTED_LAB Antenna radiation.' }];
  const result = await index.summarize(config, [first, second, first]);
  const prompts = requests.filter(r => r.route === '/api/chat').map(r => r.body.messages[1].content).join('\n');
  assert.match(prompts, /SELECTED_SECTION_1 /); assert.match(prompts, /SELECTED_SECTION_20 /); assert.match(prompts, /SELECTED_LAB/);
  assert.doesNotMatch(prompts, /UNSELECTED_SECRET|private\.pdf/);
  assert.deepEqual([...new Set(result.sources.map(s => s.path))], [first, second]);
  assert.ok(result.sources.some(s => s.path === first && s.page === 20));
  assert.ok(result.sources.some(s => s.path === second && s.page === 8));
  await assert.rejects(index.summarize(config, []), /between 1 and 100/);
  await assert.rejects(index.summarize(config, [first, path.join(a, 'missing.pdf')]), /accessible PDF/);
});

test('legacy JSON index migrates to SQLite and clear persists without recovering old data', async t => {
  const { root } = await fixture(t);
  const directory = path.join(root, 'legacy'); await fs.mkdir(directory);
  const entry = { path: path.join(root, 'old.pdf'), name: 'old.pdf', ext: '.pdf', chunks: [{ text: 'Old extracted passage', page: 14, vector: [1, 0], model: 'old' }] };
  await fs.writeFile(path.join(directory, 'index.json'), JSON.stringify({ version: 1, lastScan: 123, entries: [entry] }));
  const index = new Indexer(directory); await index.init();
  assert.deepEqual(index.entries.get(entry.path), entry); assert.equal(index.state.lastScan, 123);
  await assert.rejects(fs.stat(path.join(directory, 'index.json')), /ENOENT/);
  await index.clear();
  const reopened = new Indexer(directory); await reopened.init(); assert.equal(reopened.state.count, 0);
});

test('text cleanup and chunks retain words and overlap without exceeding the bound', () => {
  assert.deepEqual(chunks('  Electro-\nmagnetic   waves\u00ad \n propagate. '), ['Electromagnetic waves\npropagate.']);
  const parts = chunks(('A useful sentence about electromagnetic fields. ').repeat(90));
  assert.ok(parts.length > 1); assert.ok(parts.every(c => c.length <= 1600 && !c.startsWith('lectromagnetic')));
  assert.ok(parts[0].includes(parts[1].slice(0, 100)));
});

test('supported default viewers receive page arguments and launch errors fall back to normal-open', async () => {
  const file = 'C:\\Study folder\\aaaaaa.pdf', executable = 'C:\\Program Files\\SumatraPDF.exe';
  assert.deepEqual(pdfOpen.pageArguments(executable, file, 14), ['-page', '14', file]);
  assert.deepEqual(pdfOpen.pageArguments('C:\\Adobe\\Acrobat.exe', file, 8), ['/A', 'page=8', file]);
  let opened = false, launched;
  const options = { platform: 'win32', resolveExecutable: async () => executable, stat: async () => {}, launch: async (exe, args) => { launched = { exe, args }; } };
  assert.equal((await pdfOpen.openPDFAtPage(file, 14, async () => { opened = true; return ''; }, options)).pageRequested, true);
  assert.deepEqual(launched.args, ['-page', '14', file]); assert.equal(opened, false);
  options.launch = async () => { throw new Error('launch failed'); };
  assert.equal((await pdfOpen.openPDFAtPage(file, 14, async () => { opened = true; return ''; }, options)).pageRequested, false); assert.equal(opened, true);
  await assert.rejects(pdfOpen.openPDFAtPage(file, 0, async () => 'No default application', options), /No default application/);
});
