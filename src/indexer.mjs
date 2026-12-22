import fs from 'node:fs/promises';
import path from 'node:path';
import { chunks, search, inRoots, activeRoots, tokens, matchesFileType } from './search.mjs';
import { IndexStore } from './store.mjs';
import { embed, chat, documentChat } from './ai.mjs';
import { normalizeScope, scopedEntries, retrievalQuery, retrieveEvidence, groundedResponse, NOT_FOUND } from './grounding.mjs';
import { prepareImage, analyzeImage } from './image-search.mjs';

const ignored = new Set(['node_modules', '.git', '$recycle.bin', 'system volume information', 'windows', '.cache', 'appdata']);
const textTypes = new Set(['.txt', '.md', '.csv', '.json', '.log', '.js', '.ts', '.java', '.py', '.html', '.css']);
const MAX_PDF_BYTES = 100 * 1024 * 1024;
export class Indexer {
  constructor(directory, notify = () => {}) {
    this.directory = directory; this.notify = notify; this.entries = new Map(); this.busy = false;
    this.conversations = new Map(); this.answering = false;
    this.state = { busy: false, count: 0, pdfs: 0, chunks: 0, embedded: 0, errors: [], lastScan: null };
  }
  async init() {
    await fs.mkdir(this.directory, { recursive: true });
    this.store = new IndexStore(path.join(this.directory, 'index.sqlite'));
    try {
      const saved = this.store.load(); this.entries = saved.entries; this.state.lastScan = saved.lastScan;
      if (!this.entries.size) {
        const legacy = path.join(this.directory, 'index.json');
        try {
          const old = JSON.parse(await fs.readFile(legacy, 'utf8'));
          if (old.version === 1) { this.entries = new Map(old.entries.map(e => [e.path, e])); this.state.lastScan = old.lastScan; await this.persist(); await fs.unlink(legacy); }
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    } catch (error) { if (error.code !== 'ENOENT') this.state.errors = ['The saved index could not be loaded. Rebuild it from Settings.']; }
    this.update();
  }
  update(extra = {}) {
    let pdfs = 0, passages = 0, embedded = 0;
    for (const entry of this.entries.values()) {
      if (entry.ext === '.pdf') pdfs++;
      passages += entry.chunks?.length || 0;
      for (const chunk of entry.chunks || []) if (chunk.vector) embedded++;
    }
    Object.assign(this.state, { count: this.entries.size, pdfs, chunks: passages, embedded }, extra);
    this.notify(this.state);
  }
  async persist() {
    this.store.save(this.entries, this.state.lastScan);
    this.suggestionCache = null;
  }
  async extractPDF(file, maxText = 2 * 1024 * 1024) {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(file)), useSystemFonts: true, isEvalSupported: false });
    let pdf;
    try {
      pdf = await task.promise;
      const metadata = await pdf.getMetadata();
      const output = { pages: pdf.numPages, title: String(metadata.info?.Title || ''), author: String(metadata.info?.Author || ''), chunks: [] };
      let extracted = 0;
      for (let page = 1; page <= pdf.numPages; page++) {
        if (this.cancelled) throw new Error('Indexing stopped.');
        const p = await pdf.getPage(page);
        const text = (await p.getTextContent()).items.map(item => item.str + (item.hasEOL ? '\n' : ' ')).join('').trim().slice(0, maxText - extracted);
        extracted += text.length;
        output.chunks.push(...chunks(text).map(text => ({ page, text })));
        p.cleanup();
        if (extracted >= maxText) { output.error = 'Document text limit reached. Only the first part is searchable.'; break; }
        if (page % 10 === 0) await new Promise(resolve => setImmediate(resolve));
      }
      if (!output.chunks.length) output.error = 'No extractable text. Use “Index visuals” for scanned pages (requires a vision model).';
      return output;
    } finally { await task.destroy(); }
  }
  async scan(config, force = false, location = null) {
    if (this.busy) throw new Error('Indexing is already running.');
    this.busy = true; this.cancelled = false;
    const errors = [], seen = new Set(), roots = activeRoots(config);
    if (location && !roots.includes(location)) { this.busy = false; throw new Error('Choose an enabled indexed location.'); }
    this.update({ busy: true, task: 'Scanning folders', errors: [] });
    try {
      const queue = location ? [location] : [...roots], candidates = new Map(), visitedFolders = new Set(); let head = 0, lastProgress = 0;
      const itemLimit = config.lowMemoryMode ? 25000 : 250000;
      let limitReached = false, textBudget = config.lowMemoryMode ? 16 * 1024 * 1024 : 128 * 1024 * 1024;
      this.update({ phase: 'discovery', completed: 0, total: null, percent: null });
      while (head < queue.length && !this.cancelled) {
        const folder = queue[head++]; let items;
        if (visitedFolders.has(folder)) continue;
        visitedFolders.add(folder);
        try { items = await fs.readdir(folder, { withFileTypes: true }); }
        catch (error) { errors.push(folder + ': ' + error.message); if (!['ENOENT', 'ENOTDIR'].includes(error.code)) for (const old of this.entries.keys()) if (inRoots(old, [folder])) seen.add(old); continue; }
        for (const item of items) {
          if (this.cancelled) break;
          if (candidates.size >= itemLimit) { limitReached = true; break; }
          if (item.isSymbolicLink() || ignored.has(item.name.toLowerCase()) || item.name.startsWith('.')) continue;
          const file = path.join(folder, item.name);
          if (!inRoots(file, roots) || candidates.has(file)) continue;
          try {
            const stat = await fs.lstat(file);
            if (stat.isSymbolicLink() || !inRoots(await fs.realpath(file), roots)) continue;
            if (stat.isDirectory()) queue.push(file);
            else if (!stat.isFile()) continue;
            seen.add(file); candidates.set(file, { stat, name: item.name });
            const previous = this.entries.get(file);
            if (!previous) this.entries.set(file, { path: file, name: item.name, ext: stat.isDirectory() ? '' : path.extname(file).toLowerCase(), isDirectory: stat.isDirectory(), size: stat.size, mtime: stat.mtimeMs });
          } catch (error) { errors.push(file + ': ' + error.message); if (this.entries.has(file)) seen.add(file); }
          if (Date.now() - lastProgress > 400) { this.update({ task: 'Finding files · ' + candidates.size.toLocaleString() + ' items' }); lastProgress = Date.now(); await new Promise(resolve => setImmediate(resolve)); }
        }
        if (limitReached) { errors.push(`Index limit reached (${itemLimit.toLocaleString()} items). Choose fewer folders or turn off low-memory mode.`); break; }
      }
      const total = [...candidates.values()].filter(c => !c.stat.isDirectory()).length;
      let completed = 0, reused = 0, processed = 0;
      this.update({ phase: 'extraction', total, completed, percent: 0 });
      for (const [file, { stat, name }] of candidates) {
        if (this.cancelled) break;
        const existing = this.entries.get(file);
        // Newly discovered files have metadata immediately, but must still be extracted.
        const unchanged = !force && existing?.indexed && existing.mtime === stat.mtimeMs && existing.size === stat.size;
        const legacyUnchanged = !force && existing && existing.indexed === undefined && (existing.chunks || existing.error || !['.pdf', ...textTypes].includes(existing.ext)) && existing.mtime === stat.mtimeMs && existing.size === stat.size;
        if (unchanged || legacyUnchanged) { reused++; for (const c of existing.chunks || []) textBudget -= c.text.length; }
        else {
          const entry = { path: file, name, ext: stat.isDirectory() ? '' : path.extname(file).toLowerCase(), isDirectory: stat.isDirectory(), size: stat.size, mtime: stat.mtimeMs, openedAt: existing?.openedAt, indexed: true };
          try {
            if (entry.ext === '.pdf') {
              const maxBytes = config.lowMemoryMode ? 20 * 1024 * 1024 : MAX_PDF_BYTES;
              if (stat.size > maxBytes) entry.error = `PDF exceeds the ${maxBytes / 1024 / 1024} MB extraction limit. Filename search is available.`;
              else if (textBudget <= 0) entry.error = 'Text indexing budget reached. Filename search is available.';
              else { try { Object.assign(entry, await this.extractPDF(file, Math.min(textBudget, config.lowMemoryMode ? 200000 : 2 * 1024 * 1024))); } catch (error) { entry.error = 'PDF extraction failed: ' + error.message; } }
            } else if (textTypes.has(entry.ext) && stat.size < 1024 * 1024 && textBudget > 0) entry.chunks = chunks((await fs.readFile(file, 'utf8')).slice(0, Math.min(textBudget, config.lowMemoryMode ? 200000 : 1024 * 1024))).map(text => ({ page: null, text }));
            for (const c of entry.chunks || []) textBudget -= c.text.length;
            if (this.cancelled) break;
            this.entries.set(file, entry); processed++;
          } catch (error) { errors.push(file + ': ' + error.message); }
        }
        if (this.entries.get(file)?.error && errors.length < 40) errors.push(file + ': ' + this.entries.get(file).error);
        if (!stat.isDirectory()) completed++;
        if (completed % 25 === 0 || completed === total) {
          if (Date.now() - lastProgress > 400 || completed === total) {
            this.update({ task: 'Indexing · ' + completed + ' / ' + total + ' documents', completed, total, percent: total ? Math.round(completed / total * 100) : 100, reused, processed });
            lastProgress = Date.now();
          }
          await new Promise(resolve => setImmediate(resolve));
        }
      }
      if (!this.cancelled) {
        for (const file of this.entries.keys()) if (!inRoots(file, roots) || (!limitReached && (!location || inRoots(file, [location])) && !seen.has(file))) this.entries.delete(file);
        this.state.lastScan = Date.now();
      }
      await this.persist();
    } finally { this.busy = false; this.update({ busy: false, task: this.cancelled ? 'Indexing stopped' : 'Index up to date', errors: errors.slice(0, 40) }); }
    if (config.semanticEnabled && !this.cancelled) {
      try { await this.semantic(config); }
      catch (error) { this.update({ errors: [...errors, `Semantic indexing: ${error.message}`].slice(0, 40), task: 'Text index ready · semantic indexing incomplete' }); }
    }
    return this.state;
  }
  async prune(roots) {
    if (this.busy) throw new Error('Stop indexing before changing locations.');
    for (const file of this.entries.keys()) if (!inRoots(file, roots)) this.entries.delete(file);
    await this.persist(); this.update();
  }
  async clear(location = null) {
    if (this.busy) throw new Error('Stop indexing before clearing the index.');
    for (const file of this.entries.keys()) if (!location || inRoots(file, [location])) this.entries.delete(file);
    this.state.lastScan = null; await this.persist(); this.update({ task: 'Index cleared' });
    return this.state;
  }
  async semantic(config) {
    if (this.busy) throw new Error('Wait for the current indexing operation to finish.');
    this.busy = true; this.cancelled = false;
    this.update({ busy: true, task: 'Building semantic index', phase: 'embedding', total: null });
    try {
      const pending = [...this.entries.values()].filter(e => e.ext === '.pdf' && inRoots(e.path, activeRoots(config))).flatMap(e => e.chunks || []).filter(c => c.model !== config.embeddingModel || !c.vector);
      for (let i = 0; i < pending.length && !this.cancelled; i += 8) {
        const batch = pending.slice(i, i + 8), vectors = await embed(config, batch.map(c => c.text));
        batch.forEach((c, j) => { c.vector = vectors[j]; c.model = config.embeddingModel; });
        this.update({ task: `Embedding passages · ${Math.min(i + 8, pending.length)} / ${pending.length}`, total: pending.length, completed: Math.min(i + 8, pending.length), percent: Math.round(Math.min(i + 8, pending.length) / pending.length * 100) });
      }
    } finally { await this.persist(); this.busy = false; this.update({ busy: false, task: 'Semantic indexing finished' }); }
    return this.state;
  }
  async find(config, query, mode, scope) {
    let vector = null, warning = '';
    const entries = [...this.entries.values()].filter(e => inRoots(e.path, activeRoots(config)) && (!scope || e.path === scope) && matchesFileType(e, config.fileType));
    if (query && mode === 'deep' && !config.semanticEnabled) warning = 'Searching PDF text. Enable semantic matches in Settings to find related concepts with different wording.';
    if (query && mode !== 'files' && !mode.startsWith('local') && config.semanticEnabled) {
      if (entries.some(e => e.chunks?.some(c => c.model === config.embeddingModel && c.vector))) {
        try { [vector] = await embed(config, [query], 10000); } catch (error) { warning = error.message; }
        if (!warning && entries.some(e => e.ext === '.pdf' && e.chunks?.some(c => c.model !== config.embeddingModel || !c.vector))) warning = 'Some PDF passages still need embeddings. Semantic matches cover indexed passages; PDF text matches remain available.';
      } else warning = 'Semantic index is empty. Build it in Settings. Showing text matches.';
    }
    return { results: search(entries, query, mode, vector, config.embeddingModel, config), warning };
  }
  suggest(config, query) {
    const prefix = tokens(query).at(-1);
    if (!prefix || prefix.length < 3) return [];
    const key = JSON.stringify(activeRoots(config));
    if (this.suggestionCache?.key !== key) {
      const words = new Map();
      for (const entry of this.entries.values()) {
        if (entry.ext !== '.pdf' || !inRoots(entry.path, activeRoots(config))) continue;
        for (const chunk of entry.chunks || []) for (const word of new Set(tokens(chunk.text))) {
          if (word.length >= 3 && word.length < 40) words.set(word, (words.get(word) || 0) + 1);
        }
      }
      this.suggestionCache = { key, words };
    }
    return [...this.suggestionCache.words].filter(([word]) => word.startsWith(prefix) && word.length > prefix.length).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([word]) => query.replace(/[\p{L}\p{N}]+\s*$/u, word));
  }
  resetConversation(session = 'default') { this.conversations.delete(session); return true; }
  async answer(config, question, scope, session = 'default') {
    if (this.answering) throw new Error('Wait for the current answer to finish.');
    if (typeof question !== 'string' || !question.trim() || question.length > 2000) throw new Error('Enter a question (up to 2,000 characters).');
    if (typeof session !== 'string' || session.length > 100) throw new Error('Invalid conversation session.');
    this.answering = true;
    try {
      scope = normalizeScope(scope);
      const entries = scopedEntries(this.entries.values(), config, scope);
      const scopeKey = JSON.stringify([scope, activeRoots(config)]);
      const saved = this.conversations.get(session);
      const history = saved?.scopeKey === scopeKey ? saved.turns : [];
      const query = retrievalQuery(question, history);
      let vector = null, warning = '';
      if (entries.some(e => e.chunks?.some(c => c.model === config.embeddingModel && c.vector))) {
        try { [vector] = await embed(config, [query], 10000); } catch (error) { warning = `${error.message} Using extracted text matches only.`; }
      } else warning = 'Using extracted text matches only. Build the semantic index in Settings for related wording.';
      if (vector && entries.some(e => e.chunks?.some(c => c.model !== config.embeddingModel || !c.vector))) warning = 'Some passages lack compatible embeddings; those passages use text matching.';
      // Readability and containment are rechecked for each candidate document, including deleted files.
      const evidence = retrieveEvidence(entries, query, vector, config.embeddingModel, Math.min(18000, Math.max(1600, ((config.maxContext || 16384) - 2500) * 2)));
      const readable = new Map();
      for (const e of evidence) if (!readable.has(e.path)) {
        try {
          const real = await fs.realpath(e.path);
          if (!inRoots(real, activeRoots(config)) || scope.type === 'folder' && !inRoots(real, [scope.path])) { readable.set(e.path, false); continue; }
          const handle = await fs.open(real, 'r');
          let stat; try { stat = await handle.stat(); } finally { await handle.close(); }
          const entry = this.entries.get(e.path);
          const unchanged = stat.isFile() && stat.mtimeMs === entry?.mtime && stat.size === entry?.size;
          readable.set(e.path, unchanged);
        }
        catch { readable.set(e.path, false); }
      }
      const filtered = evidence.filter(e => readable.get(e.path));
      if (filtered.length !== evidence.length) warning += ' Some source files changed or are no longer readable. Refresh the index in Settings to update their content.';
      const response = filtered.length ? groundedResponse(await documentChat(config, question, query, history, filtered), filtered, warning) : { answer: NOT_FOUND, sources: [], warning };
      this.conversations.set(session, { scopeKey, turns: [...history, { question, answer: response.answer.slice(0, 6000) }].slice(-6) });
      if (this.conversations.size > 20) this.conversations.delete(this.conversations.keys().next().value);
      return { ...response, retrievalQuery: query };
    } finally { this.answering = false; }
  }
  async summarize(config, files) {
    if (this.busy) throw new Error('Wait for the current document operation to finish.');
    files = [...new Set(Array.isArray(files) ? files : [files])];
    if (!files.length || files.length > 100) throw new Error('Select between 1 and 100 PDFs.');
    const entries = files.map(file => {
      const entry = this.entries.get(file);
      if (!inRoots(file, activeRoots(config)) || entry?.ext !== '.pdf' || !entry.chunks?.length) throw new Error(`Cannot summarize ${entry?.name || file}: select an accessible PDF with extracted text or indexed visuals.`);
      return entry;
    });
    this.busy = true; this.cancelled = false;
    this.update({ busy: true, task: 'Preparing selected PDF summary', total: null });
    try {
      for (const entry of entries) {
        const real = await fs.realpath(entry.path), stat = await fs.stat(real);
        if (!inRoots(real, activeRoots(config)) || !stat.isFile() || stat.mtimeMs !== entry.mtime || stat.size !== entry.size) throw new Error(`${entry.name} changed or is inaccessible. Refresh the index before summarizing.`);
      }
      // Snapshot only selected content before the first model call.
      const sources = [], sourceIds = new Map(), groups = [];
      let current = '';
      for (const entry of entries) for (const c of entry.chunks) {
        const key = JSON.stringify([entry.path, c.page]);
        if (!sourceIds.has(key)) { sources.push({ path: entry.path, name: entry.name, page: c.page }); sourceIds.set(key, sources.length); }
        const passage = `\n[${sourceIds.get(key)}] ${entry.name}, page ${c.page}\n${c.text}`;
        if (current.length + passage.length > Math.min(18000, Math.max(1600, ((config.maxContext || 16384) - 2500) * 2)) && current) { groups.push(current); current = ''; }
        current += passage;
      }
      if (current) groups.push(current);
      const summaries = [];
      for (let i = 0; i < groups.length; i++) {
        if (this.cancelled) throw new Error('Summary stopped.');
        this.update({ task: `Summarizing section ${i + 1} of ${groups.length}` });
        summaries.push(await chat(config, `Create a structured summary with numbered topic headings, key ideas, conclusions, applications and caveats where supported. Use ONLY these selected PDF excerpts. Preserve the exact [number] citations and page numbers. Keep it under 700 words.\nEXCERPTS:\n${groups[i]}`));
      }
      let layer = summaries;
      while (layer.length > 1) {
        const next = [];
        for (let i = 0; i < layer.length; i += 4) {
          if (this.cancelled) throw new Error('Summary stopped.');
          next.push(await chat(config, `Combine these selected PDF section summaries into a structured summary with numbered topic headings. Identify agreements or differences where supported. Use ONLY these summaries; preserve their exact [number] and page citations. Keep it under 700 words.\n${layer.slice(i, i + 4).join('\n\n')}`));
        }
        layer = next;
      }
      if (this.cancelled) throw new Error('Summary stopped.');
      return { answer: layer[0], sources, warning: entries.filter(e => e.error).map(e => `${e.name}: ${e.error}`).join('\n') };
    } finally { this.busy = false; this.update({ busy: false, task: this.cancelled ? 'Summary stopped' : 'Summary operation finished' }); }
  }
  async visuals(config, file) {
    if (this.busy) throw new Error('Wait for indexing to finish.');
    const entry = this.entries.get(file);
    if (entry?.ext !== '.pdf') throw new Error('Select a PDF first.');
    if (entry.size > MAX_PDF_BYTES) throw new Error('Visual indexing is limited to PDFs under 100 MB.');
    this.busy = true; this.cancelled = false; this.update({ busy: true, task: 'Reading PDF visuals', phase: 'visual', total: null });
    let task;
    try {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const { createCanvas } = await import('@napi-rs/canvas');
      task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(file)), useSystemFonts: true, isEvalSupported: false });
      const pdf = await task.promise;
      for (let number = 1; number <= pdf.numPages && !this.cancelled; number++) {
        if (entry.chunks?.some(c => c.visual && c.page === number && c.visionModel === config.visionModel)) continue;
        const page = await pdf.getPage(number), original = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(1.5, 1200 / Math.max(original.width, original.height)) });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        const text = await chat(config, 'Describe this document page for search. Transcribe visible headings and labels. Explain diagrams, charts, axes, trends, and visual relationships. Be specific; do not guess unreadable text.', [canvas.toBuffer('image/png').toString('base64')], true);
        entry.chunks ||= [];
        entry.chunks = entry.chunks.filter(c => !c.visual || c.page !== number);
        entry.chunks.push(...chunks(text).map(text => ({ text, page: number, visual: true, visionModel: config.visionModel })));
        page.cleanup(); this.update({ task: `Indexing visuals · page ${number} / ${pdf.numPages}`, completed: number, total: pdf.numPages, percent: Math.round(number / pdf.numPages * 100) });
      }
      if (entry.chunks?.length) delete entry.error;
    } finally { if (task) await task.destroy(); await this.persist(); this.busy = false; this.update({ busy: false, task: 'Visual indexing finished' }); }
    if (config.semanticEnabled && !this.cancelled) await this.semantic(config);
    return this.state;
  }
  async image(config, base64) {
    const image = await prepareImage(base64);
    const analysis = await analyzeImage(config, image.base64);
    const found = await this.find(config, analysis.query, 'image');
    found.results = found.results.map(r => ({ ...r, relevance: r.similarity >= 0.75 || r.score >= 60 ? 'Very relevant' : r.similarity >= 0.5 || r.score >= 35 ? 'Relevant' : 'Related' }));
    return { ...found, ...analysis, uploadedImage: 'data:image/png;base64,' + image.base64,
      method: 'Local vision interpretation matched against PDF text and indexed visual descriptions. Direct visual embeddings are not used.' };
  }
}
