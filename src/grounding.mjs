import { cosine, inRoots, activeRoots, tokens } from './search.mjs';

export const NOT_FOUND = 'I could not find sufficient information to answer that in the accessible indexed documents within the selected scope.';
const filler = new Set('explain describe tell give please information document documents file files pdf indexed accessible using use based according its their it they them applications application examples example definition define could would should have has been more details detail also'.split(' '));
const terms = text => [...new Set(tokens(text).filter(t => !filler.has(t)).map(t => t.length > 4 ? t.replace(/s$/, '') : t))];

export function normalizeScope(scope) {
  if (!scope) return { type: 'all' };
  if (typeof scope === 'string') return { type: 'pdfs', paths: [scope] };
  if (!['all', 'results', 'pdfs', 'folder'].includes(scope.type)) throw new Error('Choose a valid document scope.');
  if (scope.type === 'results' || scope.type === 'pdfs') {
    if (!Array.isArray(scope.paths) || scope.paths.length > 100 || scope.paths.some(p => typeof p !== 'string')) throw new Error('Choose up to 100 indexed documents.');
    return { type: scope.type, paths: [...new Set(scope.paths)].sort() };
  }
  if (scope.type === 'folder') {
    if (typeof scope.path !== 'string' || !scope.path) throw new Error('Choose an indexed folder.');
    return { type: 'folder', path: scope.path };
  }
  return { type: 'all' };
}

export function scopedEntries(entries, config, scope) {
  const roots = activeRoots(config);
  if (scope.type === 'folder' && !inRoots(scope.path, roots)) throw new Error('This folder is outside the enabled indexed locations.');
  return [...entries].filter(e => inRoots(e.path, roots) && (
    scope.type === 'all' || scope.type === 'folder' && inRoots(e.path, [scope.path]) ||
    ['results', 'pdfs'].includes(scope.type) && scope.paths.includes(e.path) && (scope.type !== 'pdfs' || e.ext === '.pdf')
  ));
}

export function retrievalQuery(question, history) {
  // Resolve referential follow-ups from user turns, never from model-generated facts.
  const followup = /\b(it|its|they|their|them|this|that|those|these|more|also)\b/i.test(question) || terms(question).length === 0 || /^\s*(and\s+)?(what (are|about) (the )?)?(advantages|disadvantages|limitations|benefits|applications|uses|examples)\s*[?!.]*$/i.test(question);
  return followup && history.length ? `${history.slice(-3).map(t => t.question).join('\n')}\n${question}`.slice(-6000) : question;
}

export function retrieveEvidence(entries, query, vector, model, budget = 18000) {
  const wanted = terms(query), candidates = [];
  for (const entry of entries) for (const chunk of entry.chunks || []) {
    if (!chunk.text?.trim() || entry.ext === '.pdf' && (!Number.isInteger(chunk.page) || chunk.page < 1)) continue;
    const words = terms(chunk.text), hits = wanted.filter(t => words.includes(t)).length;
    const coverage = wanted.length ? hits / wanted.length : 0;
    const similarity = vector && chunk.model === model ? cosine(vector, chunk.vector) : 0;
    // A filename or a low semantic similarity is never sufficient evidence.
    if (!(hits > 0 && coverage >= 0.34) && similarity < 0.48) continue;
    candidates.push({ path: entry.path, name: entry.name, page: chunk.page ?? null, text: chunk.text,
      visual: !!chunk.visual, score: coverage + Math.max(0, similarity) });
  }
  candidates.sort((a, b) => b.score - a.score);
  const evidence = [], seen = new Set(); let characters = 0;
  for (const c of candidates) {
    const key = JSON.stringify([c.path, c.page, c.text]);
    if (seen.has(key)) continue;
    const text = c.text.slice(0, 3000);
    if (characters + text.length > budget || evidence.length === 12) continue;
    evidence.push({ ...c, text }); seen.add(key); characters += text.length;
  }
  return evidence;
}

export function groundedResponse(raw, evidence, warning = '') {
  let result;
  try { result = JSON.parse(raw); } catch { return { answer: NOT_FOUND, sources: [], warning: 'The model did not return a verifiable cited answer. Try a more specific question.' }; }
  if (result.found !== true || !Array.isArray(result.blocks) || !result.blocks.length || result.blocks.length > 12) return { answer: NOT_FOUND, sources: [], warning };
  const valid = result.blocks.every(b => typeof b.text === 'string' && b.text.trim() && b.text.length <= 6000 &&
    !/\[\d+\]/.test(b.text) && Array.isArray(b.sources) && b.sources.length &&
    b.sources.every(id => Number.isInteger(id) && id > 0 && id <= evidence.length));
  if (!valid) return { answer: NOT_FOUND, sources: [], warning: 'The model returned missing or invalid citations; its answer was withheld.' };
  const ids = [...new Set(result.blocks.flatMap(b => b.sources))].sort((a, b) => a - b);
  const sources = ids.map(id => { const { path, name, page, text, visual } = evidence[id - 1]; return { id, path, name, page, excerpt: text, visual }; });
  const answer = result.blocks.map(b => `${b.text.trim()} ${[...new Set(b.sources)].map(id => `[${id}]${evidence[id - 1].page ? ' (page ' + evidence[id - 1].page + ')' : ''}`).join(' ')}`).join('\n\n');
  return { answer, sources, warning };
}
