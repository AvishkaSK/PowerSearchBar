const $ = id => document.getElementById(id);
const api = (method, args) => window.power.invoke(method, args);
function updateRelease(state) {
  $('update-message').textContent = state.message;
  $('check-updates').disabled = ['checking', 'downloading', 'unconfigured'].includes(state.phase);
  $('install-update').hidden = state.phase !== 'ready';
}
window.power.on('update-status', updateRelease);
$('check-updates').onclick = async () => { try { updateRelease(await api('checkUpdates')); } catch (error) { notice(error.message); } };
$('install-update').onclick = () => api('installUpdate').catch(error => notice(error.message));
for (const method of ['license', 'notices']) $(method).onclick = () => api(method).then(error => { if (error) notice(error); }).catch(error => notice(error.message));
let localFilter = 'all';
let imageResponse = null, previewRequest = 0, selectionAnchor = 0;
const selectedPDFs = new Set();
let aiScope = { type: 'all' }, resultScopePaths = [], chatTurns = [], chatSession = crypto.randomUUID(), chatVisible = false;
let config, status = {}, mode = 'all', results = [], selected = 0, settingsOpen = false, answerOpen = false, searchTimer, generation = 0, aiBusy = false;
let detailsOpen = false, scopeBusy = false, lastLiveRefresh = 0, setupRequested = false, hintDismissed = false;
const hasLocations = () => config.searchScope === 'pc' ? config.pcRoots?.length : config.roots.some(root => !config.disabledRoots?.includes(root));
function renderScope() {
  $('search-scope').value = config.searchScope || 'folders';
  $('scope-folders').hidden = config.searchScope === 'pc';
  const visibleRoots = config.searchScope === 'pc' ? (config.pcRoots || []) : (config.roots || []).filter(root => !config.disabledRoots?.includes(root));
  $('location-detail').textContent = visibleRoots.length ? visibleRoots.join(' · ') : 'No folder selected';
  $('location-detail').title = visibleRoots.join('\n');
  for (const id of ['search-scope', 'scope-folders', 'search-pc', 'add-folders', 'settings-add']) $(id).disabled = scopeBusy || aiBusy;
  $('settings-form').querySelector('button[type=submit]').disabled = scopeBusy;
}
async function switchScope(scope) {
  if (scopeBusy || aiBusy) return;
  scopeBusy = true; generation++; renderScope(); notice('Changing where to search…');
  try {
    config = await api('scope', { scope }); resetSelection(); newChat(); imageResponse = null; answerOpen = false;
    populateSettings(); renderScope(); panels(); await runSearch();
    if (scope === 'pc') notice('Searching local drives. Files appear as they are found. Protected and system folders are skipped.');
  } catch (error) { notice(error.message); }
  finally { scopeBusy = false; renderScope(); $('query').focus(); }
}
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fileIcon = r => `<span class="file-icon ${r.isDirectory ? 'folder' : r.ext === '.pdf' ? 'pdf' : ''}">${r.isDirectory ? '▱' : escapeHTML((r.ext || 'file').replace('.', '').slice(0, 4).toUpperCase())}</span>`;
function resizeWindow() {
  if (!config) return;
  const idle = (!hasLocations() || !$('query').value.trim() && ['all', 'local'].includes(mode)) && !answerOpen && mode !== 'image';
  const view = settingsOpen || answerOpen || mode === 'image' || $('tools').open ? 'expanded' : idle ? (!hasLocations() && setupRequested ? 'setup' : 'bar') : 'results';
  document.body.classList.toggle('compact-bar', view === 'bar');
  api('layout', { view }).catch(error => { $('notice').textContent = error.message; $('notice').hidden = false; });
}
function notice(text = '') { $('notice').textContent = text; $('notice').hidden = !text; resizeWindow(); }
function theme() {
  const light = ['light', 'minimal'].includes(config.theme) || config.theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches;
  document.body.classList.toggle('light', light); document.body.dataset.theme = light ? 'light' : 'dark';
  document.body.classList.toggle('no-animation', !config.animations || config.lowMemoryMode); document.body.dataset.density = config.density;
  document.documentElement.style.setProperty('--glass-opacity', Math.max(75, Math.min(config.transparency ?? 90, 100)) + '%');
  document.documentElement.style.setProperty('--text-scale', config.textSize / 13);
  document.querySelector('.shortcut').textContent = config.shortcut.replace('Control', 'ctrl').replaceAll('+', ' ').toLowerCase();
}
function updateStatus(value) {
  const refresh = status.busy && !value.busy || value.lastScan && status.lastScan !== value.lastScan;
  status = value; $('status-dot').classList.toggle('busy', !!status.busy || aiBusy);
  $('status-text').textContent = status.busy ? status.task : `${(status.count || 0).toLocaleString()} items indexed · ${status.pdfs || 0} PDFs`;
  if (config && !hasLocations()) $('status-text').textContent = 'Choose where to search';
  if (status.errors?.length && !status.busy) $('status-text').textContent += ' · Some files unavailable';
  $('stop').hidden = !status.busy;
  $('quick-stop').hidden = !status.busy && status.task !== 'Indexing stopped';
  $('quick-stop').textContent = status.busy ? 'Pause' : 'Resume';
  $('index-stats').textContent = `${status.count || 0} items · ${status.chunks || 0} passages · ${status.embedded || 0} embeddings${status.lastScan ? ' · Updated ' + new Date(status.lastScan).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}`;
  if (status.busy && status.total !== null && status.total !== undefined) $('index-stats').textContent += ` · ${status.completed} / ${status.total} ${status.phase === 'embedding' ? 'passages' : status.phase === 'visual' ? 'pages' : 'documents'} · ${status.percent}%`;
  $('index-errors').hidden = !status.errors?.length; $('error-list').textContent = status.errors?.join('\n') || '';
  if (refresh && config && !settingsOpen && !answerOpen && !aiBusy) runSearch();
  else if (status.busy && config && !settingsOpen && !answerOpen && !aiBusy && Date.now() - lastLiveRefresh > 1000) { lastLiveRefresh = Date.now(); runSearch(); }
}
async function task(action, busyText) {
  if (aiBusy) { notice('Wait for the current document operation to finish.'); return; }
  try {
    aiBusy = true; renderScope(); renderSelection(); renderAIControls(); notice(busyText || 'Working…'); $('status-dot').classList.add('busy');
    return await action();
  } catch (error) { notice(error.message); }
  finally { aiBusy = false; renderScope(); renderSelection(); renderAIControls(); updateStatus(status); }
}
function panels() {
  renderScope();
  document.querySelector('.search-area').hidden = settingsOpen;
  $('settings-panel').hidden = !settingsOpen;
  const home = (!hasLocations() || !$('query').value.trim() && ['all', 'local'].includes(mode)) && !answerOpen && mode !== 'image';
  $('workspace').hidden = settingsOpen || home && !!hasLocations();
  $('setup-locations').hidden = !!hasLocations();
  if (mode === 'all' || mode === 'local' && localFilter !== 'content') $('empty').querySelector('p').textContent = status.busy ? 'Still finding files. Matches will appear here as they are found.' : config.searchScope === 'pc' ? 'Try a different name or words from the file.' : 'Try a different name or choose another folder.';
  $('home-hint').textContent = hasLocations() ? 'Type a name or words you remember.' : 'Choose where to search. Then just start typing.';
  document.body.classList.toggle('show-details', detailsOpen || !['all', 'local'].includes(mode));
  $('show-details').setAttribute('aria-pressed', String(detailsOpen));
  resizeWindow();
  $('home').hidden = !home;
  $('search-content').hidden = home || answerOpen || mode === 'image' && !imageResponse;
  $('image-panel').hidden = mode !== 'image' || answerOpen || !!imageResponse;
  $('answer-panel').hidden = !answerOpen;
  $('ai-composer').hidden = settingsOpen || mode !== 'ai' || !chatVisible || !answerOpen;
  $('image-context').hidden = mode !== 'image' || !imageResponse || settingsOpen || answerOpen;
  if (settingsOpen || answerOpen || ['ai', 'image'].includes(mode)) $('suggestions').hidden = true;
  renderAIControls();
  renderSelection();
}
function renderSelection() {
  $('selection-bar').hidden = !selectedPDFs.size || settingsOpen || answerOpen;
  $('selection-count').textContent = `${selectedPDFs.size} PDF${selectedPDFs.size === 1 ? '' : 's'} selected`;
  $('ask-selected').disabled = aiBusy;
}
function resetSelection() { selectedPDFs.clear(); renderSelection(); }
async function runSearch() {
  if (!config || settingsOpen || mode === 'image') return;
  const id = ++generation, query = $('query').value, start = performance.now();
  $('clear').hidden = !query;
  try {
    const response = await api('search', { query, fileType: $('file-type').value, mode: mode === 'local' ? ({ all: 'local', name: 'local-name', content: 'local-content' })[localFilter] : mode });
    if (id !== generation || settingsOpen) return;
    results = response.results; selected = 0; renderResults();
    if (!aiBusy && !chatVisible) notice(response.warning || (mode === 'ai' ? 'Press Enter to ask. Answers use only evidence in the selected scope; choose PDFs with the checkboxes or scope picker.' : ''));
    $('result-label').textContent = !query ? 'RECENT & AVAILABLE' : mode === 'deep' ? 'INSIDE YOUR PDFS' : mode === 'ai' ? 'RELEVANT DOCUMENTS' : 'RESULTS';
    $('result-count').textContent = `${results.length === config.maxResults ? results.length + '+' : results.length} · ${Math.round(performance.now() - start)} ms`;
    panels();
    if ($('tools').open && query.trim().length >= 3 && !['ai', 'image'].includes(mode) && !answerOpen) {
      const completions = await api('suggest', { query });
      if (id === generation && !settingsOpen && !answerOpen) renderSuggestions(query, completions);
    } else $('suggestions').hidden = true;
  } catch (error) { if (id === generation) notice(error.message); }
}
function renderResults() {
  const previousScroll = $('results').scrollTop;
  $('results').innerHTML = results.map((r, i) => `<div id="result-${i}" class="result ${i === selected ? 'selected' : ''}" role="option" aria-selected="${i === selected}" data-index="${i}">${r.ext === '.pdf' ? `<input class="pdf-select" type="checkbox" aria-label="Select ${escapeHTML(r.name)} for AI" ${selectedPDFs.has(r.path) ? 'checked' : ''}>` : ''}${fileIcon(r)}<div class="result-copy"><div class="result-title">${escapeHTML(r.name)}</div><div class="result-path" title="${escapeHTML(r.path)}">${escapeHTML(r.path)}</div><div class="result-subtitle">${escapeHTML(r.page ? `Page ${r.page} · ${r.snippet}` : r.snippet !== r.path ? r.snippet : '')}</div></div><span class="result-tag" title="${r.similarity ? 'Cosine similarity: ' + r.similarity.toFixed(3) : 'Relevance score: ' + r.score.toFixed(1)}">${escapeHTML(mode === "image" ? r.relevance || r.match : r.match)}${r.similarity ? `<br>${Math.round(r.similarity * 100)}% similarity` : ''}</span>${i === selected ? '<span class="result-enter">↵</span>' : ''}</div>`).join('');
  $('results').scrollTop = previousScroll;
  $('empty').hidden = results.length > 0; $('query').setAttribute('aria-expanded', String(results.length > 0));
  if (results.length) $('query').setAttribute('aria-activedescendant', `result-${selected}`); else $('query').removeAttribute('aria-activedescendant');
  renderPreview();
  renderSelection();
}
function renderPreview() {
  previewRequest++;
  const r = results[selected];
  if (!r) { $('preview').innerHTML = '<div class="preview-placeholder"><span>⌕</span><p>Your next idea is in here somewhere.</p></div>'; return; }
  const size = r.isDirectory ? 'Folder' : r.size > 1048576 ? (r.size / 1048576).toFixed(1) + ' MB' : (r.size / 1024).toFixed(0) + ' KB';
  $('preview').innerHTML = `${fileIcon(r)}<h2>${escapeHTML(r.name)}</h2><div class="preview-path">${escapeHTML(r.path)}</div><dl class="preview-meta"><div><dt>SIZE</dt><dd>${size}</dd></div><div><dt>MODIFIED</dt><dd>${new Date(r.mtime).toLocaleDateString()}</dd></div>${r.pages ? `<div><dt>PAGES</dt><dd>${r.pages}</dd></div>` : ''}${r.page ? `<div><dt>MATCH ON</dt><dd>Page ${r.page}</dd></div>` : ''}</dl><div class="snippet-label">${escapeHTML(r.match.toUpperCase())}</div><p class="snippet">${escapeHTML(r.snippet)}</p><div class="preview-actions"><button data-action="open" class="primary">Open ${r.isDirectory ? 'folder' : 'file'} <span>↵</span></button><button data-action="reveal" class="secondary">Show in folder <span>↗</span></button>${r.ext === '.pdf' ? '<button data-action="preview" class="secondary">Preview page <span>Ctrl P</span></button>' : ''}</div>`;
}
function select(index, extend = false) {
  if (!results.length) return;
  if (extend) {
    const next = Math.max(0, Math.min(results.length - 1, index));
    for (let i = Math.min(selectionAnchor, next); i <= Math.max(selectionAnchor, next); i++) if (results[i].ext === '.pdf' && selectedPDFs.size < 100) selectedPDFs.add(results[i].path);
  }
  selected = extend ? Math.max(0, Math.min(results.length - 1, index)) : (index + results.length) % results.length; renderResults();
  if (!extend) selectionAnchor = selected;
  $(`result-${selected}`)?.scrollIntoView({ block: 'nearest' });
}
function setMode(next) {
  if (next === 'deep' && !['all', 'pdf', 'documents'].includes($('file-type').value)) $('file-type').value = 'pdf';
  if (next !== 'all') $('tools').open = true;
  if (next === 'ai' && mode !== 'ai') {
    resultScopePaths = results.filter(r => !r.isDirectory).map(r => r.path);
    if (aiScope.type === 'results' && JSON.stringify(aiScope.paths) !== JSON.stringify(resultScopePaths)) changeAIScope({ type: 'results', paths: [...resultScopePaths] });
  }
  generation++; clearTimeout(searchTimer); mode = next; answerOpen = false; results = next === 'image' && imageResponse ? imageResponse.results : [];
  if (next === 'ai' && chatTurns.length) { chatVisible = true; answerOpen = true; renderConversation(); }
  else chatVisible = false;
  document.querySelectorAll('.mode').forEach(button => button.classList.toggle('active', button.dataset.mode === mode));
  $('local-filters').hidden = mode !== 'local';
  $('empty').querySelector('p').textContent = mode === 'local' && localFilter === 'content' ? 'Search extracted PDF or text/code content. Add folders in Settings; scanned PDFs and unsupported formats have no searchable text.' : 'Try a broader phrase or add another folder.';
  $('query').placeholder = mode === 'local' ? (localFilter === 'content' ? 'Search inside PDFs and text files…' : 'Search local files and folders…') : mode === 'ai' ? 'Ask a question about your documents…' : mode === 'deep' ? 'Search ideas, phrases, and PDF content…' : mode === 'image' ? 'Choose an image or paste a screenshot…' : 'Find a file or something inside it…';
  $('scope-label').textContent = ({ all: 'Your files. One search.', local: 'Selected folders on this computer', deep: 'Look beyond the file name', ai: 'Grounded in your documents', image: 'Find an idea by its image' })[mode];
  notice(); if (mode === 'image') renderResults(); panels(); runSearch(); $('query').focus();
}
function showAnswer(response) {
  if (!response) return;
  chatVisible = false; $('conversation').hidden = true; $('answer-text').hidden = false; $('sources').hidden = false;
  answerOpen = true; $('answer-text').textContent = response.answer;
  $('sources').innerHTML = response.sources.map((source, i) => `<button class="source" data-path="${escapeHTML(source.path)}" data-page="${source.page || 1}" title="Open source PDF">[${i + 1}] ${escapeHTML(source.name)} · p. ${source.page || 1}</button>`).join('');
  notice(response.warning || 'AI-generated answer · Check the linked sources for accuracy.'); panels();
}
async function resultAction(action) {
  const r = results[selected]; if (!r) return;
  if (action === 'preview') {
    const request = ++previewRequest;
    try {
      const response = await api('preview', { path: r.path, page: r.page || 1 });
      if (request !== previewRequest) return;
      const image = document.createElement('img'); image.className = 'pdf-page-preview'; image.alt = `${r.name}, page ${response.page}`; image.src = response.dataURL;
      $('preview').prepend(image); notice(`Preview · page ${response.page} of ${response.pages}`);
    } catch (error) { if (request === previewRequest) notice(error.message); }
    return;
  }
  if (action === 'ask') {
    if (aiBusy) return;
    changeAIScope({ type: 'pdfs', paths: [r.path] }); setMode('ai');
    notice('AI scope set to ' + r.name + '. Enter your question and press Enter.'); return;
  }
  if (action === 'visuals') {
    const value = await task(() => api('visuals', { path: r.path }), 'Reading diagrams and scanned pages with your local vision model…');
    if (value) { notice(config.semanticEnabled ? 'Visual content and semantic embeddings indexed.' : 'Visual content indexed. Enable semantic matches and build embeddings for meaning-based visual matches.'); runSearch(); } return;
  }
  try { await api(action, { path: r.path, page: r.page }); } catch (error) { notice(error.message); }
}
function populateSettings() {
  const form = $('settings-form');
  for (const [key, value] of Object.entries(config)) {
    const element = form.elements.namedItem(key); if (!element) continue;
    if (element.type === 'checkbox') element.checked = value; else element.value = value;
  }
  $('folders').innerHTML = config.roots.length ? config.roots.map(root => `<div class="folder-row"><input type="checkbox" class="toggle-folder" data-path="${escapeHTML(root)}" aria-label="Enable indexing ${escapeHTML(root)}" ${config.disabledRoots?.includes(root) ? '' : 'checked'}><span title="${escapeHTML(root)}">▱ &nbsp; ${escapeHTML(root)}</span><button type="button" class="secondary reindex-folder" data-path="${escapeHTML(root)}" ${config.disabledRoots?.includes(root) ? 'disabled' : ''}>Re-index</button><button type="button" class="secondary clear-folder" data-path="${escapeHTML(root)}">Clear</button><button type="button" class="icon-button remove-folder" data-path="${escapeHTML(root)}" aria-label="Remove folder">×</button></div>`).join('') : '<p>No folders selected yet.</p>';
  if (config.searchScope === 'pc') $('folders').querySelectorAll('input,button').forEach(element => { element.disabled = true; element.title = 'Switch to Selected folders to manage this folder.'; });
}
function openSettings() { settingsOpen = true; generation++; populateSettings(); panels(); notice(); }
function closeSettings() { settingsOpen = false; panels(); runSearch(); $('query').focus(); }
async function chooseFolders() {
  if (scopeBusy || aiBusy) return;
  scopeBusy = true; renderScope();
  try {
    const previous = JSON.stringify([config.searchScope, config.roots]);
    config = await api('chooseFolders');
    if (previous !== JSON.stringify([config.searchScope, config.roots])) { resetSelection(); newChat(); imageResponse = null; }
    populateSettings(); panels(); if (!settingsOpen) runSearch();
  }
  catch (error) { notice(error.message); }
  finally { scopeBusy = false; renderScope(); }
}
async function saveSettings() {
  const form = $('settings-form'), values = Object.fromEntries(new FormData(form));
  for (const element of form.elements) {
    if (!element.name) continue;
    if (element.type === 'checkbox') values[element.name] = element.checked;
    else if (element.type === 'number') values[element.name] = Number(element.value);
  }
  config = await api('settings', values); theme(); return config;
}
async function searchImage(method, args) {
  if (aiBusy) return;
  if (mode !== 'image') setMode('image');
  const request = ++generation;
  const response = await task(() => api(method, args), 'Interpreting your image with the local vision model…');
  if (!response || request !== generation || mode !== 'image') return;
  imageResponse = response; results = response.results; selected = 0;
  $('uploaded-image').src = response.uploadedImage;
  $('image-description').textContent = response.concepts.length ? response.concepts.join(' · ') : response.description;
  $('image-method').textContent = response.method;
  renderResults(); panels(); notice(response.warning || 'Matches use local vision interpretation. Check source pages for relevance.');
  $('result-label').textContent = 'RELEVANT DOCUMENTS'; $('result-count').textContent = `${results.length} PDFs`;
}
$('query').addEventListener('pointerdown', () => { hintDismissed = true; $('query').placeholder = ''; if (!hasLocations()) { setupRequested = true; panels(); } });
function compactAfterClear() {
  setupRequested = false; answerOpen = false; $('tools').open = false;
  if (mode !== 'all') setMode('all'); else panels();
}
$('query').addEventListener('input', () => {
  hintDismissed = true; generation++; $('suggestions').hidden = true;
  clearTimeout(searchTimer);
  if (!$('query').value.trim()) compactAfterClear();
  else { if (!hasLocations()) setupRequested = true; answerOpen = false; panels(); }
  searchTimer = setTimeout(runSearch, 130);
});
$('clear').onclick = () => { $('query').value = ''; clearTimeout(searchTimer); generation++; compactAfterClear(); runSearch(); $('query').focus(); };
$('file-type').onchange = () => { if (mode === 'deep' && !['all', 'pdf', 'documents'].includes($('file-type').value)) setMode('all'); else runSearch(); };
$('modes').onclick = event => { const button = event.target.closest('[data-mode]'); if (button) setMode(button.dataset.mode); };
$('search-filters').onclick = event => {
  const button = event.target.closest('[data-filter]'); if (!button) return;
  localFilter = button.dataset.filter;
  document.querySelectorAll('[data-filter]').forEach(item => { const active = item === button; item.classList.toggle('active', active); item.setAttribute('aria-pressed', String(active)); });
  $('filter-hint').textContent = ({ all: 'Names, paths, metadata & supported content', name: 'File names, folder names, paths & extensions', content: 'Inside PDFs and supported text/code files' })[localFilter];
  setMode('local');
};
$('results').onclick = event => {
  const item = event.target.closest('[data-index]'); if (!item) return;
  if (event.target.matches('.pdf-select')) {
    const file = results[Number(item.dataset.index)].path;
    if (event.target.checked && selectedPDFs.size >= 100) { event.target.checked = false; notice('Select up to 100 PDFs.'); return; }
    if (event.target.checked) selectedPDFs.add(file); else selectedPDFs.delete(file);
    if (aiScope.type === 'pdfs' && !aiBusy) changeAIScope({ type: 'pdfs', paths: [...selectedPDFs] });
    renderSelection(); return;
  }
  const index = Number(item.dataset.index);
  if (event.ctrlKey || event.metaKey) { select(index); togglePDF(); return; }
  if (event.shiftKey) { select(index, true); return; }
  select(index); resultAction('open');
};
$('clear-selection').onclick = () => { resetSelection(); renderResults(); };
$('ask-selected').onclick = () => { const paths = [...selectedPDFs]; if (paths.length && !aiBusy) { changeAIScope({ type: 'pdfs', paths }); setMode('ai'); notice('Ask a question using only your selected PDFs.'); } };
$('preview').onclick = event => { const button = event.target.closest('[data-action]'); if (button) resultAction(button.dataset.action); };
async function openSource(event) { const button = event.target.closest('button[data-path]'); if (button) try { await api('open', { path: button.dataset.path, page: button.dataset.page ? Number(button.dataset.page) : undefined }); } catch (error) { notice(error.message); } }
$('sources').onclick = openSource; $('conversation').onclick = openSource;
$('settings').onclick = openSettings; $('close-settings').onclick = closeSettings;
$('hide').onclick = () => api('hide'); $('quit').onclick = () => api('quit');
$('add-folders').onclick = chooseFolders; $('settings-add').onclick = chooseFolders;
$('scope-folders').onclick = chooseFolders;
$('search-scope').onchange = () => switchScope($('search-scope').value);
$('search-pc').onclick = () => switchScope('pc');
$('show-details').onclick = () => { detailsOpen = !detailsOpen; panels(); };
$('tools').ontoggle = () => { if (!$('tools').open && mode !== 'all') setMode('all'); panels(); };
$('quick-stop').onclick = async () => { try { await api(status.busy ? 'cancel' : 'scan'); } catch (error) { notice(error.message); } };
$('folders').onclick = async event => {
  const button = event.target.closest('[data-path]'); if (!button) return;
  if (scopeBusy || aiBusy) { populateSettings(); return; }
  const action = button.matches('.remove-folder') ? 'removeFolder' : button.matches('.toggle-folder') ? 'toggleFolder' : button.matches('.reindex-folder') ? 'reindexFolder' : 'clearIndex';
  const changesAccess = ['removeFolder', 'toggleFolder'].includes(action);
  const args = { path: button.dataset.path, enabled: button.checked };
  if (changesAccess) {
    scopeBusy = true; generation++; renderScope();
    $('folders').querySelectorAll('input,button').forEach(control => { control.disabled = true; });
    notice('Updating folder access…');
  }
  try {
    const value = await api(action, args);
    if (changesAccess) config = value;
    resetSelection(); populateSettings();
    renderScope();
    notice(action === 'reindexFolder' ? 'Location re-indexed.' : action === 'clearIndex' ? 'Location index cleared.' : 'Indexed locations updated.');
  } catch (error) { populateSettings(); notice(error.message); }
  finally { if (changesAccess) { scopeBusy = false; populateSettings(); renderScope(); } }
};
$('theme').onclick = async () => { try { config = await api('settings', { theme: document.body.classList.contains('light') ? 'dark' : 'light' }); theme(); } catch (error) { notice(error.message); } };
$('support').onclick = () => api('contactSupport').catch(error => notice(error.message));
$('settings-form').onsubmit = async event => { event.preventDefault(); try { await saveSettings(); notice('Preferences saved.'); } catch (error) { notice(error.message); } };
$('rescan').onclick = () => task(async () => { await api('scan'); notice('Folder index refreshed.'); }, 'Refreshing the folder index…');
$('clear-index').onclick = () => task(async () => { await api('clearIndex'); resetSelection(); notice('Index cleared. Enabled locations will be indexed on the next refresh.'); }, 'Clearing the saved index…');
$('rebuild').onclick = () => task(async () => { const value = await api('scan', { force: true }); notice(value.errors?.length ? value.errors.join('\n') : config.semanticEnabled ? 'Text index and semantic embeddings rebuilt.' : 'Text index rebuilt.'); }, 'Rebuilding file and PDF text index…');
$('stop').onclick = () => api('cancel');
$('build-semantic').onclick = () => task(async () => { await saveSettings(); await api('semantic'); notice('Semantic index built. Enable semantic matches above to use it.'); }, 'Building semantic embeddings with Ollama…');
$('test-ai').onclick = () => task(async () => {
  await saveSettings(); const response = await api('models'); const names = response.models?.map(m => m.name) || [];
  const available = model => names.includes(model) || names.includes(model + ':latest');
  const missing = [config.embeddingModel, config.chatModel].filter(model => !available(model));
  $('connection-result').textContent = `Connected · ${names.length} installed models${missing.length ? ' · Missing: ' + missing.join(', ') : ' · All configured models installed'}`; notice();
}, 'Connecting to local Ollama…');
$('choose-image').onclick = () => searchImage('image'); $('paste-image').onclick = () => searchImage('pasteImage');
$('replace-image').onclick = () => searchImage('image');
function togglePDF() {
  const r = results[selected]; if (r?.ext !== '.pdf') return;
  if (selectedPDFs.has(r.path)) selectedPDFs.delete(r.path);
  else if (selectedPDFs.size < 100) selectedPDFs.add(r.path);
  else { notice('Select up to 100 PDFs.'); return; }
  renderResults();
}
function renderSuggestions(query, completions) {
  const expanded = completions[0] || query;
  const suggestions = [{ mode: 'local', query, text: `Files: ${query}` }, { mode: 'deep', query: expanded, text: `PDF content: ${expanded}` } ];
  $('suggestions').innerHTML = suggestions.map(s => `<button class="suggestion" data-suggestion-mode="${s.mode}" data-query="${escapeHTML(s.query)}">${escapeHTML(s.text)}</button>`).join('');
  $('suggestions').hidden = false;
}
$('suggestions').onclick = event => {
  const button = event.target.closest('[data-query]'); if (!button) return;
  $('query').value = button.dataset.query;
  setMode(button.dataset.suggestionMode); $('suggestions').hidden = true;
  if (button.dataset.suggestionMode === 'ai') notice('Press Enter to ask using the chosen document scope.');
};
document.addEventListener('dragover', event => event.preventDefault());
document.addEventListener('drop', event => event.preventDefault());
$('close-answer').onclick = () => { answerOpen = false; panels(); notice(); $('query').focus(); };
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); if (settingsOpen) closeSettings(); else if (answerOpen) { answerOpen = false; panels(); } else api('hide'); return; }
  if (event.ctrlKey && event.key === ',') { event.preventDefault(); openSettings(); return; }
  if (settingsOpen) return;
  if (mode === 'image' && event.ctrlKey && event.key.toLowerCase() === 'v') { event.preventDefault(); searchImage('pasteImage'); return; }
  if (event.target !== $('query') || answerOpen && mode !== 'ai') return;
  if (['all', 'local'].includes(mode) && !$('query').value.trim()) return;
  if (event.ctrlKey && event.key.toLowerCase() === 'd') { event.preventDefault(); togglePDF(); return; }
  if (event.ctrlKey && event.key.toLowerCase() === 'p') { event.preventDefault(); resultAction('preview'); return; }
  if (['ArrowDown', 'ArrowUp'].includes(event.key) && results.length) { event.preventDefault(); select(selected + (event.key === 'ArrowDown' ? 1 : -1), event.shiftKey); }
  if (event.key === 'Enter') {
    event.preventDefault(); clearTimeout(searchTimer);
    if (mode === 'ai') showAnswerAsync();
    else if (results.length) resultAction('open');
  }
});
function renderAIControls() {
  $('ai-controls').hidden = mode !== 'ai' || settingsOpen;
  $('ai-scope').value = aiScope.type;
  $('ai-pick').hidden = !['pdfs', 'folder'].includes(aiScope.type);
  $('ai-pick').textContent = aiScope.type === 'folder' ? 'Choose folder' : 'Choose PDFs';
  $('ai-scope-detail').textContent = aiScope.type === 'all' ? 'All accessible indexed PDFs and text documents' : aiScope.type === 'folder' ? aiScope.path || 'Choose an indexed folder first' : `${aiScope.paths?.length || 0} documents · ${aiScope.type === 'results' ? 'Snapshot of results when you chose this scope' : 'Only selected PDFs'}`;
  for (const id of ['ai-scope', 'ai-pick', 'new-chat', 'ai-send']) $(id).disabled = aiBusy;
}
function newChat() {
  if (aiBusy) return;
  api('resetConversation', { session: chatSession }).catch(error => notice(error.message));
  chatSession = crypto.randomUUID(); chatTurns = []; chatVisible = false; answerOpen = false;
  $('conversation').replaceChildren(); $('ai-question').value = ''; panels();
}
function changeAIScope(scope) {
  newChat(); aiScope = scope;
  if (scope.type === 'pdfs') { selectedPDFs.clear(); scope.paths.forEach(file => selectedPDFs.add(file)); renderResults(); }
  renderAIControls();
}
function renderConversation() {
  $('answer-text').hidden = true; $('sources').hidden = true; $('conversation').hidden = false;
  $('conversation').innerHTML = chatTurns.map(turn => `<article class="chat-turn"><div class="chat-question">${escapeHTML(turn.question)}</div><div class="chat-answer">${escapeHTML(turn.answer)}</div><div class="sources">${turn.sources.map(s => `<div><button class="source" data-path="${escapeHTML(s.path)}" ${s.page ? `data-page="${s.page}"` : ''} title="${escapeHTML(s.path)}">[${s.id}] ${escapeHTML(s.name)}${s.page ? ' · p. ' + s.page : ' · text file'}${s.visual ? ' · visual description' : ''}</button><details class="source-evidence"><summary>View retrieved passage</summary><blockquote>${escapeHTML(s.excerpt)}</blockquote></details></div>`).join('')}</div>${turn.warning ? `<p class="chat-warning">${escapeHTML(turn.warning)}</p>` : ''}</article>`).join('');
  panels(); $('answer-panel').scrollTop = $('answer-panel').scrollHeight;
}
async function showAnswerAsync(question = $('query').value) {
  if (aiBusy) return;
  question = question.trim();
  if (!question) { notice('Enter a question first.'); return; }
  if (['pdfs', 'results'].includes(aiScope.type) && !aiScope.paths?.length || aiScope.type === 'folder' && !aiScope.path) { notice('Choose documents for this scope first.'); return; }
  clearTimeout(searchTimer); generation++;
  const session = chatSession;
  const response = await task(() => api('answer', { query: question, scope: aiScope, session }), 'Retrieving document passages and composing a cited answer…');
  if (!response || session !== chatSession) return;
  chatTurns.push({ question, ...response }); chatTurns = chatTurns.slice(-20);
  if (mode === 'ai') { answerOpen = true; chatVisible = true; renderConversation(); $('ai-question').value = ''; $('ai-question').focus(); notice('Answers use retrieved passages. Open a source or view its passage to check the evidence.'); }
}
$('ai-scope').onchange = () => {
  const type = $('ai-scope').value;
  changeAIScope(type === 'pdfs' ? { type, paths: [...selectedPDFs] } : type === 'results' ? { type, paths: [...resultScopePaths] } : type === 'folder' ? { type, path: '' } : { type });
  if (type === 'folder' || type === 'pdfs' && !aiScope.paths.length) $('ai-pick').click();
};
$('ai-pick').onclick = async () => {
  if (aiBusy) return;
  const type = aiScope.type;
  try {
    const value = await api(type === 'folder' ? 'chooseAIFolder' : 'chooseAIPDFs');
    if (value && aiScope.type === type) changeAIScope(type === 'folder' ? { type, path: value } : { type, paths: value });
  } catch (error) { notice(error.message); }
};
$('new-chat').onclick = () => { newChat(); $('query').value = ''; runSearch(); $('query').focus(); };
$('ai-composer').onsubmit = event => { event.preventDefault(); showAnswerAsync($('ai-question').value); };
$('ai-question').onkeydown = event => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); showAnswerAsync($('ai-question').value); } };
window.power.on('focus-search', () => { if (!$('query').value) { hintDismissed = false; setupRequested = false; $('query').placeholder = 'Search your files, PDFs and ideas…'; panels(); } $('query').focus(); $('query').select(); });
window.power.on('open-settings', openSettings); window.power.on('status', updateStatus); window.power.on('app-error', error => notice(error));
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => config && theme());
(async () => { const init = await api('init'); config = init.config; config.semanticEnabled = false; config.defaultMode = 'all'; config.theme = ['light', 'minimal'].includes(config.theme) ? 'light' : 'dark'; theme(); updateStatus(init.status); updateRelease(init.update); $('app-version').textContent = 'v' + init.version; setMode('all'); if (init.shortcutWarning) notice(init.shortcutWarning); $('query').focus(); setTimeout(() => { $('launch-screen').hidden = true; }, config.animations ? 700 : 0); })().catch(error => { $('launch-screen').hidden = true; notice(error.message); });
