import fs from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { Indexer } from '../src/indexer.mjs';
import { makePDF } from '../tests/fixture.mjs';
import { defaults } from '../src/settings.cjs';

const count = Number(process.env.POWER_SEARCH_BENCH_COUNT || 5000);
if (!Number.isInteger(count) || count < 10 || count > 50000) throw new Error('Use 10–50000 PDFs.');
const root = path.resolve('.test-data', `benchmark-${Date.now()}`), files = path.join(root, 'pdfs');
await fs.mkdir(files, { recursive: true });
const dataset = JSON.parse(await fs.readFile(new URL('../docs/evaluation-dataset.json', import.meta.url), 'utf8'));
for (const item of dataset) await makePDF(path.join(files, item.file), item.pages);
for (let i = dataset.length; i < count; i++) await makePDF(path.join(files, `archive-${String(i).padStart(5, '0')}.pdf`), [`Inventory record ${i}. Office supplies, stationery, pencils and filing cabinets.`]);
let peakRSS = process.memoryUsage().rss;
const sampler = setInterval(() => { peakRSS = Math.max(peakRSS, process.memoryUsage().rss); }, 20);
const config = { ...defaults, roots: [files], semanticEnabled: false };
const index = new Indexer(path.join(root, 'index')); await index.init();
const cpu = process.cpuUsage(), start = performance.now();
await index.scan(config); const indexingMs = performance.now() - start;
const originalExtract = index.extractPDF.bind(index); let extractions = 0;
index.extractPDF = async (...args) => { extractions++; return originalExtract(...args); };
const incrementalStart = performance.now(); await index.scan(config); const unchangedScanMs = performance.now() - incrementalStart;
if (extractions) throw new Error('Unchanged PDFs were reprocessed.');
const keyword = [], keywordParaphrase = [], times = [];
for (const item of dataset) keywordParaphrase.push(score(item, (await index.find(config, item.semanticQuestion, 'deep')).results));
for (let pass = 0; pass < 20; pass++) for (const item of dataset) {
  const started = performance.now(), result = await index.find(config, item.question, 'deep'); times.push(performance.now() - started);
  if (pass === 0) keyword.push(score(item, result.results));
}
let semantic = null;
if (process.argv.includes('--semantic')) {
  config.semanticEnabled = true; config.embeddingModel = process.env.POWER_SEARCH_EMBED_MODEL || defaults.embeddingModel;
  await index.semantic(config); semantic = [];
  for (const item of dataset) semantic.push(score(item, (await index.find(config, item.semanticQuestion, 'deep')).results));
}
clearInterval(sampler); peakRSS = Math.max(peakRSS, process.memoryUsage().rss);
times.sort((a, b) => a - b); const usage = process.cpuUsage(cpu);
const report = { generatedAt: new Date().toISOString(), pdfCount: index.state.pdfs, passages: index.state.chunks, indexingMs, unchangedScanMs, unchangedExtractions: extractions,
  search: { samples: times.length, medianMs: times[Math.floor(times.length / 2)], p95Ms: times[Math.floor(times.length * 0.95)], maxMs: times.at(-1) },
  process: { sampledPeakRSSMB: peakRSS / 1024 ** 2, cpuUserMs: usage.user / 1000, cpuSystemMs: usage.system / 1000 },
  databaseBytes: (await fs.stat(path.join(root, 'index', 'index.sqlite'))).size,
  keyword, keywordParaphrase, semantic, vectors: { count: index.state.embedded, model: semantic ? config.embeddingModel : null },
  limitations: 'Synthetic PDFs contain one or two short pages. This measures indexing/retrieval plumbing, not 5000 long textbooks or live AI quality. Compare keywordParaphrase and semantic using identical questions. Semantic evaluation requires --semantic and a running local model. Answer correctness, hallucination rate and satisfaction need human ratings.' };
await fs.writeFile(path.join(root, 'report.json'), JSON.stringify(report, null, 2));
await fs.writeFile(path.resolve('.test-data/benchmark-latest.json'), JSON.stringify(report, null, 2));
await fs.writeFile(path.join(root, 'human-ratings.csv'), 'question_id,mode,answer_correct_0_or_1,hallucination_0_or_1,satisfaction_1_to_5,notes\n' + dataset.flatMap(item => ['keyword', 'semantic'].map(mode => `${item.id},${mode},,,,`)).join('\n'));
console.log(JSON.stringify(report, null, 2));
function score(item, results) {
  const top = results.slice(0, 5), relevant = r => item.relevant.some(e => e.file === r.name && e.page === r.page), hits = top.filter(relevant).length;
  return { id: item.id, precisionAt5: hits / 5, recallAt5: item.relevant.length ? hits / item.relevant.length : null,
    reciprocalRank: top.findIndex(relevant) < 0 ? 0 : 1 / (top.findIndex(relevant) + 1),
    ndcgAt5: item.relevant.length ? top.reduce((sum, r, i) => sum + (relevant(r) ? 1 / Math.log2(i + 2) : 0), 0) / item.relevant.slice(0, 5).reduce((sum, _, i) => sum + 1 / Math.log2(i + 2), 0) : null,
    abstained: !results.length, returned: results.length };
}
