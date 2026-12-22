import path from 'node:path';
import locations from './locations.cjs';

export const fileTypes = {
  audio: ['.mp3','.wav','.m4a','.aac','.flac','.ogg','.wma','.opus'],
  video: ['.mp4','.mkv','.avi','.mov','.webm','.wmv','.m4v','.mpeg','.mpg'],
  documents: ['.pdf','.doc','.docx','.odt','.rtf','.txt','.md','.csv','.xls','.xlsx','.ods'],
  pdf: ['.pdf'], presentations: ['.ppt','.pptx','.odp'],
  images: ['.png','.jpg','.jpeg','.webp','.gif','.bmp','.tif','.tiff','.svg','.heic']
};
export function matchesFileType(entry, type = 'all') {
  if (type === 'all') return true;
  return !entry.isDirectory && !!fileTypes[type]?.includes((entry.ext || '').toLowerCase());
}

const stop = new Set('a an the is are was were to of in on and or for with how what why does do can me my find show about from this that'.split(' '));
export function tokens(text) {
  return String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(t => !stop.has(t)) || [];
}
export function chunks(text, size = 1600, overlap = 200) {
  text = String(text).normalize('NFKC').replace(/\u00ad/g, '').replace(/(\p{L})-\s*\n\s*(\p{L})/gu, '$1$2').replace(/[\t \u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  if (size <= overlap || overlap < 0) throw new Error('Invalid chunk size or overlap');
  const output = [];
  for (let i = 0; i < text.length;) {
    let end = Math.min(i + size, text.length);
    if (end < text.length) {
      const section = text.slice(i, end), minimum = Math.floor(size * 0.6);
      const boundaries = [...section.matchAll(/[.!?](?=\s)|\n/g)].map(m => m.index + 1);
      const boundary = boundaries.filter(n => n >= minimum).at(-1) || section.lastIndexOf(' ');
      if (boundary >= minimum) end = i + boundary;
    }
    output.push(text.slice(i, end).trim());
    if (end >= text.length) break;
    let next = Math.max(i + 1, end - overlap);
    while (next < end && /\S/.test(text[next - 1]) && /\S/.test(text[next])) next++;
    i = next;
  }
  return output;
}
export function cosine(a, b) {
  if (!a?.length || a.length !== b?.length) return 0;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] ** 2; bb += b[i] ** 2; }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}
function subsequence(needle, text) {
  let i = 0;
  for (const c of text) if (c === needle[i]) i++;
  return i === needle.length;
}
export function search(entries, query, mode = 'all', vector = null, embeddingModel = '', options = {}) {
  const q = query.toLowerCase().trim(), terms = tokens(query);
  const contentOnly = ['local-content', 'deep', 'image'].includes(mode) || options.searchNames === false && ['all', 'local'].includes(mode);
  const namesOnly = mode === 'files' || mode === 'local-name' || options.searchContent === false && ['all', 'local'].includes(mode);
  const local = mode.startsWith('local');
  const results = [];
  for (const entry of entries) {
    if (!matchesFileType(entry, options.fileType)) continue;
    if (contentOnly && !entry.chunks?.some(c => (['deep', 'image'].includes(mode) || !c.visual) && c.text?.trim())) continue;
    if (['deep', 'ai', 'image'].includes(mode) && entry.ext !== '.pdf') continue;
    const name = entry.name.toLowerCase(), full = entry.path.toLowerCase();
    let score = 0, match = 'File name', best = null;
    if (!q) score = entry.openedAt ? 200 + entry.openedAt / 1e12 : 1 + entry.mtime / 1e13;
    else {
      if (!contentOnly) {
        if (name === q) score = 150;
        else if (name.startsWith(q)) score = 110;
        else if (name.includes(q)) score = 90;
        else if (full.includes(q)) { score = 55; match = 'File path'; }
        else if (q.length >= 3 && q.length <= 25 && subsequence(q, name)) score = 16;
        if (terms.length) score += terms.filter(t => name.includes(t)).length / terms.length * 25;
        if (entry.ext && [entry.ext, entry.ext.slice(1)].includes(q)) { score += 55; match = 'File extension'; }
      }
      if (!namesOnly) {
        const metadata = (local ? `${entry.title || ''} ${entry.author || ''} ${entry.ext || ''} ${entry.isDirectory ? 'folder' : 'file'} ${Number.isFinite(entry.mtime) ? new Date(entry.mtime).toISOString().slice(0, 10) : ''} ${entry.size ?? ''} bytes` : `${entry.title || ''} ${entry.author || ''}`).toLowerCase();
        if (!contentOnly && terms.length && terms.every(t => metadata.includes(t))) { score += 35; match = local ? 'File metadata' : 'PDF metadata'; }
        for (const chunk of entry.chunks || []) {
          if (local && chunk.visual) continue;
          const lower = chunk.text.toLowerCase();
          const hits = terms.filter(t => lower.includes(t)).length;
          const lexical = (terms.length ? hits / terms.length * 45 : 0) + (lower.includes(q) ? 25 : 0);
          const sim = !local && vector && chunk.model === embeddingModel ? cosine(vector, chunk.vector) : 0;
          const semanticWeight = mode === 'deep' || mode === 'image' || options.ranking === 'semantic' ? 110 : options.ranking === 'keyword' ? 35 : 70;
          const contentScore = lexical + (sim > 0.3 ? sim * semanticWeight : 0);
          if (contentScore > (best?.score || 0)) best = { ...chunk, score: contentScore, sim };
        }
        if (best) { score += best.score; match = best.visual ? 'Visual content' : best.sim > 0.3 ? 'Semantic match' : entry.ext === '.pdf' ? 'PDF content' : 'File content'; }
      }
    }
    if (score > 0) {
      let snippet = best?.text || entry.error || entry.path;
      if (best) {
        const index = Math.max(0, snippet.toLowerCase().indexOf(terms[0] || q) - 60);
        snippet = (index ? '…' : '') + snippet.slice(index, index + 240);
      }
      results.push({ path: entry.path, name: entry.name, ext: entry.ext, isDirectory: entry.isDirectory,
        size: entry.size, mtime: entry.mtime, pages: entry.pages, match, page: best?.page,
        snippet, score, similarity: best?.sim || null, error: entry.error, title: entry.title });
    }
  }
  return results.sort((a, b) => b.score - a.score || b.mtime - a.mtime || a.path.localeCompare(b.path)).slice(0, Math.min(100, Math.max(10, options.maxResults || 60)));
}
export function inRoots(file, roots) {
  return roots.some(root => { const relative = path.relative(root, file); return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)); });
}
export function activeRoots(config) {
  return locations.activeRoots(config);
}
