import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { Indexer } from '../src/indexer.mjs';
import { makePDF } from './fixture.mjs';
import { NOT_FOUND, groundedResponse } from '../src/grounding.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'grounded-ai-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const a = path.join(root, 'lectures'), b = path.join(root, 'private'); await fs.mkdir(a); await fs.mkdir(b);
  const first = path.join(a, 'lecture.pdf'), second = path.join(b, 'other.pdf');
  await makePDF(first, ['Course introduction.', 'Electromagnetic radiation consists of oscillating electric and magnetic fields.', 'Electromagnetic radiation is used for radio communication.']);
  await makePDF(second, ['Electromagnetic radiation PRIVATE_SCOPE_SECRET.']);
  const requests = []; let embeddingFailure = false, reply = ({ excerpts }) => ({ found: true, blocks: [{ text: excerpts[0].text, sources: [1] }] });
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw); requests.push({ route: req.url, body }); res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/embed' && embeddingFailure) { res.statusCode = 404; res.end('Embedding model unavailable'); }
    else if (req.url === '/api/embed') res.end(JSON.stringify({ embeddings: body.input.map(() => [1, 0]) }));
    else res.end(JSON.stringify({ message: { content: JSON.stringify(reply(JSON.parse(body.messages[1].content))) } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const config = { roots: [a, b], endpoint: `http://127.0.0.1:${server.address().port}`, embeddingModel: 'embedding', chatModel: 'chat', semanticEnabled: false };
  const index = new Indexer(path.join(root, 'index')); await index.init(); await index.scan(config);
  return { root, a, b, first, second, index, config, requests, setReply(value) { reply = value; }, failEmbeddings() { embeddingFailure = true; } };
}

test('AI retrieves PDF chunks with real pages, scoped evidence and current-turn follow-up citations', async t => {
  const f = await fixture(t), scope = { type: 'pdfs', paths: [f.first] };
  const result = await f.index.answer(f.config, 'What is electromagnetic radiation?', scope, 'session');
  assert.ok(result.sources.length); assert.equal(result.sources[0].page, 2); assert.match(result.answer, /\[1\] \(page 2\)/);
  const followup = await f.index.answer(f.config, 'What are its applications?', scope, 'session');
  assert.match(followup.retrievalQuery, /electromagnetic radiation/);
  const payload = JSON.parse(f.requests.at(-1).body.messages[1].content);
  assert.equal(payload.conversation.length, 1); assert.equal(payload.question, 'What are its applications?');
  assert.ok(payload.excerpts.some(e => e.page === 3));
  assert.doesNotMatch(JSON.stringify(payload), /PRIVATE_SCOPE_SECRET|Course introduction/);
  assert.match(f.requests.at(-1).body.messages[0].content, /previous answers are not evidence/i);
  assert.ok(f.requests.at(-1).body.format);
});

test('all, current results, selected PDFs, and nested folder scopes never widen on empty selection', async t => {
  const f = await fixture(t);
  for (const scope of [{ type: 'results', paths: [f.first] }, { type: 'pdfs', paths: [f.first] }, { type: 'folder', path: f.a }]) {
    await f.index.answer(f.config, 'electromagnetic radiation', scope, 'scope');
    const payload = JSON.parse(f.requests.at(-1).body.messages[1].content);
    assert.deepEqual(payload.conversation, []); assert.ok(payload.excerpts.length); assert.ok(payload.excerpts.every(e => e.file === 'lecture.pdf'));
  }
  await f.index.answer(f.config, 'electromagnetic radiation', { type: 'all' }, 'scope');
  assert.ok(JSON.parse(f.requests.at(-1).body.messages[1].content).excerpts.some(e => e.file === 'other.pdf'));
  const before = f.requests.length;
  for (const scope of [{ type: 'results', paths: [] }, { type: 'pdfs', paths: [] }]) {
    const r = await f.index.answer(f.config, 'electromagnetic radiation', scope);
    assert.equal(r.answer, NOT_FOUND); assert.deepEqual(r.sources, []);
  }
  assert.equal(f.requests.length, before);
  await assert.rejects(f.index.answer(f.config, 'radiation', { type: 'folder', path: path.dirname(f.root) }), /outside/);
});

test('missing evidence, filename-only matches, inaccessible files and model abstention stay honest', async t => {
  const f = await fixture(t);
  const named = path.join(f.a, 'quantum.pdf'); await makePDF(named, ['Bread baking instructions.']); await f.index.scan(f.config);
  const before = f.requests.length;
  assert.equal((await f.index.answer(f.config, 'quantum teleportation')).answer, NOT_FOUND);
  assert.equal(f.requests.length, before, 'Do not ask a model to fill an empty evidence set');
  await makePDF(f.first, ['A changed document with different page content.']);
  const stale = await f.index.answer(f.config, 'radiation', { type: 'pdfs', paths: [f.first] });
  assert.equal(stale.answer, NOT_FOUND); assert.match(stale.warning, /Refresh the index/);
  await fs.unlink(f.first);
  assert.equal((await f.index.answer(f.config, 'radiation', { type: 'pdfs', paths: [f.first] })).answer, NOT_FOUND);
  f.setReply(() => ({ found: false, blocks: [] }));
  assert.equal((await f.index.answer(f.config, 'electromagnetic radiation', { type: 'all' })).answer, NOT_FOUND);
});

test('semantic AI retrieval works regardless of search toggle and rejects incompatible vectors', async t => {
  const f = await fixture(t);
  f.index.entries.get(f.first).chunks.forEach(c => { c.model = 'embedding'; c.vector = c.page === 2 ? [1, 0] : [0, 1]; });
  const r = await f.index.answer(f.config, 'energy moving through space', { type: 'pdfs', paths: [f.first] });
  assert.equal(r.sources[0].page, 2); assert.ok(f.requests.some(r => r.route === '/api/embed'));
  f.config.embeddingModel = 'other-model';
  assert.equal((await f.index.answer(f.config, 'energy moving through space', { type: 'pdfs', paths: [f.first] })).answer, NOT_FOUND);
});

test('unavailable embeddings fall back explicitly and text documents never invent PDF pages', async t => {
  const f = await fixture(t);
  const text = path.join(f.a, 'notes.md'); await fs.writeFile(text, 'Spectroscopy measures electromagnetic radiation.'); await f.index.scan(f.config);
  f.index.entries.get(text).chunks.forEach(c => { c.vector = [1, 0]; c.model = 'embedding'; });
  f.failEmbeddings();
  const r = await f.index.answer(f.config, 'spectroscopy', { type: 'results', paths: [text] });
  assert.match(r.warning, /Using extracted text matches only/); assert.equal(r.sources[0].path, text); assert.equal(r.sources[0].page, null);
  assert.match(r.answer, /\[1\]/); assert.doesNotMatch(r.answer, /page/);
});

test('invalid/missing citations are withheld and source IDs retain original evidence numbering', () => {
  const evidence = [{ path: 'one.pdf', name: 'one.pdf', page: 2, text: 'First fact.' }, { path: 'two.pdf', name: 'two.pdf', page: 9, text: 'Second fact.' }];
  for (const raw of ['Plain uncited hallucination', JSON.stringify({ found: true, blocks: [{ text: 'Claim', sources: [99] }] }), JSON.stringify({ found: true, blocks: [{ text: 'Claim', sources: [] }] }), JSON.stringify({ found: true, blocks: [{ text: 'Claim [99]', sources: [1] }] })]) {
    assert.equal(groundedResponse(raw, evidence).answer, NOT_FOUND);
  }
  const r = groundedResponse(JSON.stringify({ found: true, blocks: [{ text: 'Second fact.', sources: [2] }] }), evidence);
  assert.equal(r.sources[0].id, 2); assert.equal(r.sources[0].page, 9); assert.match(r.answer, /\[2\] \(page 9\)/);
});

test('conversation reset and disabled roots prevent reuse of previous conversation evidence', async t => {
  const f = await fixture(t);
  await f.index.answer(f.config, 'electromagnetic radiation', undefined, 'session');
  f.index.resetConversation('session');
  await f.index.answer(f.config, 'radiation', undefined, 'session');
  assert.deepEqual(JSON.parse(f.requests.at(-1).body.messages[1].content).conversation, []);
  f.config.disabledRoots = [f.b];
  await f.index.answer(f.config, 'radiation', undefined, 'session');
  const payload = JSON.parse(f.requests.at(-1).body.messages[1].content);
  assert.deepEqual(payload.conversation, []); assert.doesNotMatch(JSON.stringify(payload), /PRIVATE_SCOPE_SECRET/);
});
