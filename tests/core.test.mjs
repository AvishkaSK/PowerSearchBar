import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { Indexer } from '../src/indexer.mjs';
import { search, cosine, inRoots } from '../src/search.mjs';
import { makePDF } from './fixture.mjs';

test('real PDF text extraction, page search, persistence and file removal', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'power-search-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const files = path.join(root, 'files'); await fs.mkdir(files);
  const pdf = path.join(files, 'unmemorable-001.pdf');
  await makePDF(pdf, ['Solar panels convert sunlight into electricity.', 'Rainwater collection uses a storage tank and float sensor.']);
  await fs.writeFile(path.join(files, 'meeting.md'), 'The project budget is 4500 dollars.');
  await fs.writeFile(path.join(files, 'broken.pdf'), 'broken document');
  const index = new Indexer(path.join(root, 'index')); await index.init();
  const config = { roots: [files], semanticEnabled: false };
  await index.scan(config);
  assert.equal(index.state.count, 3);
  const match = await index.find(config, 'float sensor', 'deep');
  assert.equal(match.results[0].name, 'unmemorable-001.pdf'); assert.equal(match.results[0].page, 2);
  assert.equal((await index.find(config, 'float sensor', 'files')).results.length, 0);
  assert.equal((await index.find(config, 'budget', 'all')).results[0].ext, '.md');
  assert.match(index.entries.get(path.join(files, 'broken.pdf')).error, /extraction failed/i);
  const reopened = new Indexer(path.join(root, 'index')); await reopened.init(); assert.equal(reopened.state.count, 3);
  await fs.unlink(pdf); await reopened.scan(config); assert.equal((await reopened.find(config, 'float sensor', 'deep')).results.length, 0);
});

test('semantic retrieval finds different wording and rejects incompatible model vectors', () => {
  const entries = [{ name: 'lecture.pdf', path: 'C:\\lectures\\lecture.pdf', ext: '.pdf', mtime: 1,
    chunks: [{ text: 'Photovoltaic conversion', page: 3, vector: [1, 0, 0], model: 'embedding' }] }];
  assert.equal(search(entries, 'energy from sunshine', 'deep', [1, 0, 0], 'embedding')[0].page, 3);
  assert.equal(search(entries, 'energy from sunshine', 'deep', [1, 0, 0], 'other').length, 0);
  assert.equal(cosine([0, 0], [1, 1]), 0); assert.equal(cosine([1], [1, 2]), 0);
  assert.equal(inRoots(path.resolve('outside/file'), [path.resolve('inside')]), false);
  assert.equal(inRoots(path.resolve('inside/file'), [path.resolve('inside')]), true);
});

test('AI evidence includes real pages, summaries cover all sections, and visual indexing renders real PDFs', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'power-ai-test-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let content = ''; for await (const part of req) content += part;
    const body = JSON.parse(content); requests.push({ url: req.url, body });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url === '/api/embed' ? { embeddings: body.input.map(() => [1, 0, 0]) } : { message: { content: body.format ? JSON.stringify({ found: true, blocks: [{ text: 'Water enters the reservoir.', sources: [1] }] }) : 'Water flows into a reservoir [1], page 1.' } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => { server.closeAllConnections(); server.close(); });
  const config = { endpoint: `http://127.0.0.1:${server.address().port}`, embeddingModel: 'embedding', chatModel: 'chat', visionModel: 'vision', semanticEnabled: true, roots: [root] };
  const file = path.join(root, 'diagram.pdf'); await makePDF(file, ['Water enters the reservoir.']);
  const index = new Indexer(path.join(root, 'index')); await index.init(); await index.scan(config);
  await index.semantic(config); assert.equal(index.state.embedded, 1);
  const answer = await index.answer(config, 'reservoir'); assert.equal(answer.sources[0].page, 1); assert.equal(answer.sources[0].path, file);
  index.entries.get(file).chunks = Array.from({ length: 20 }, (_, i) => ({ page: i + 1, text: `SECTION_${i + 1} ` + 'water '.repeat(300) }));
  await index.summarize(config, file);
  const prompts = requests.map(r => r.body.messages?.[1].content || '').join('\n');
  assert.match(prompts, /SECTION_1 /); assert.match(prompts, /SECTION_20 /);
  await index.visuals(config, file);
  assert.ok(requests.some(r => r.body.model === 'vision' && r.body.messages[1].images?.[0].length > 100));
  assert.ok(index.entries.get(file).chunks.some(c => c.visual));
});


test('local filters isolate content and support folders, paths, extensions and metadata', () => {
  const entries = [
    { name: 'budget.pdf', path: 'C:/Study/budget.pdf', ext: '.pdf', size: 2048, mtime: Date.UTC(2026, 9, 7), author: 'Ada Lovelace', chunks: [{ text: 'The reservoir uses a sensor.', page: 1 }] },
    { name: 'notes.md', path: 'C:/Study/notes.md', ext: '.md', size: 100, mtime: 1, chunks: [{ text: 'The budget is approved.' }] },
    { name: 'Study', path: 'C:/Study', ext: '', isDirectory: true, mtime: 1 },
    { name: 'scan.pdf', path: 'C:/Study/scan.pdf', ext: '.pdf', mtime: 1, chunks: [{ text: 'budget', visual: true }] }
  ];
  const names = (q, mode) => search(entries, q, mode).map(r => r.name);
  assert.deepEqual(names('budget', 'local-content'), ['notes.md']);
  assert.deepEqual(names('reservoir', 'local-name'), []);
  assert.deepEqual(names('reservoir', 'local'), ['budget.pdf']);
  assert.deepEqual(names('budget', 'local-name'), ['budget.pdf']);
  assert.ok(names('Study', 'local-name').includes('Study'));
  assert.ok(names('C:/Study/notes', 'local-name').includes('notes.md'));
  assert.deepEqual(names('.md', 'local-name'), ['notes.md']);
  assert.deepEqual(names('Ada Lovelace', 'local'), ['budget.pdf']);
  assert.deepEqual(names('Ada Lovelace', 'local-content'), []);
  assert.deepEqual(names('2026-10-07', 'local'), ['budget.pdf']);
  assert.deepEqual(names('2048 bytes', 'local'), ['budget.pdf']);
  assert.deepEqual(names('folder', 'local'), ['Study']);
  assert.equal(names('', 'local-content').length, 2);
  assert.equal(names('the', 'local-content').length, 2);
});

test('file type filters narrow ranked results before applying the result limit', () => {
  const entries = ['song.MP3', 'film.mp4', 'report.docx', 'slides.pptx', 'photo.jpg', 'paper.pdf'].map((name, i) => ({name, path: `C:/Files/${name}`, ext: name.slice(name.lastIndexOf('.')), mtime: i, chunks: []}));
  entries.push({name: 'song folder', path: 'C:/Files/song folder', ext: '', isDirectory: true, mtime: 1});
  for (const [type, expected] of Object.entries({audio:'song.MP3', video:'film.mp4', presentations:'slides.pptx', images:'photo.jpg', pdf:'paper.pdf'})) {
    assert.deepEqual(search(entries, '', 'all', null, '', {fileType:type}).map(x => x.name), [expected]);
  }
  assert.deepEqual(new Set(search(entries, '', 'all', null, '', {fileType:'documents'}).map(x => x.name)), new Set(['report.docx','paper.pdf']));
  assert.equal(search(entries, '', 'all').length, 7);
});
