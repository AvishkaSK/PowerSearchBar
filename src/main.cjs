const { app, BrowserWindow, globalShortcut, Tray, Menu, nativeImage, ipcMain, dialog, shell, screen, clipboard, nativeTheme } = require('electron');
const { Worker } = require('node:worker_threads');
const fs = require('node:fs/promises');
const path = require('node:path');
const { openPDFAtPage } = require('./pdf-open.cjs');
const { defaults, settings } = require('./settings.cjs');
const locations = require('./locations.cjs');
const { sendToWindow } = require('./window-messaging.cjs');
const { Updater } = require('./updater.cjs');
const updateConfig = require('./update-config.json');

let window, tray, worker, quitting = false, dialogOpen = false, config, status = {}, nextId = 0, shortcutWarning = '', workerFailed = false;
let watchers = [], refreshTimer, scanTimer;
let scanPromise, changingScope = false, indexPaused = false, layout = 'bar';
let updater, updateTimer, firstUpdateTimer;
const pending = new Map();
const testDirectory = process.env.POWER_SEARCH_TEST_DATA;
if (testDirectory) app.setPath('userData', path.resolve(testDirectory));
const locked = app.requestSingleInstanceLock();
if (!locked) app.quit();
else {
  app.on('second-instance', () => show());
  app.whenReady().then(start).catch(error => { console.error(error.stack || error.message); if (!testDirectory) dialog.showErrorBox('Power Search could not start', error.stack || error.message); app.quit(); });
}
function call(method, ...args) {
  return new Promise((resolve, reject) => {
    if (workerFailed) return reject(new Error('The search engine stopped. Restart Power Search.'));
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, method, args });
  });
}
function show(focus = true) {
  if (!window || window.isDestroyed()) return;
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const { x, y, width, height } = display.workArea;
  const compact = config.windowSize === 'compact';
  const w = Math.min(compact ? 680 : 760, width - 32), h = Math.min(layout === 'bar' ? 64 : layout === 'setup' ? 300 : layout === 'results' ? 520 : 700, height - 40);
  window.setBounds({ x: Math.round(x + (width - w) / 2), y: Math.round(y + Math.min(110, (height - h) / 3)), width: w, height: h });
  if (focus) { window.show(); window.focus(); window.webContents.send('focus-search'); }
}
function hide() {
  if (config && !config.runInBackground) { app.quit(); return; }
  if (window && !window.isDestroyed()) window.hide();
}
function bindShortcut(shortcut) {
  if (!globalShortcut.register(shortcut, () => window?.isVisible() && window.isFocused() ? hide() : show())) throw new Error(`The shortcut ${shortcut} is already in use. Choose another in Settings.`);
}
function activeRoots() { return locations.activeRoots(config); }
async function scan(force = false, location = null) {
  if (scanPromise) return scanPromise;
  if (status.busy || changingScope || indexPaused) return status;
  scanPromise = call('scan', config, force, location);
  try { return await scanPromise; } finally { scanPromise = null; }
}
async function changeScope(scope, roots) {
  if (!['folders', 'pc'].includes(scope)) throw new Error('Choose All this PC or Selected folders.');
  if (changingScope) throw new Error('Please wait while the search location changes.');
  if (status.busy && !scanPromise) throw new Error('Finish the current document operation before changing search location.');
  changingScope = true;
  try {
    const pcRoots = scope === 'pc' ? await locations.discoverPCRoots() : config.pcRoots || [];
    clearTimeout(refreshTimer);
    if (scanPromise) { await call('cancel'); await scanPromise; }
    config = { ...config, searchScope: scope, pcRoots, ...(roots ? { roots } : {}) }; indexPaused = false;
    await saveConfig(); await call('prune', activeRoots()); watchRoots();
  } finally { changingScope = false; }
  scan().catch(report);
  return config;
}
async function changeFolders(update, resume = false) {
  if (changingScope) throw new Error('Please wait while the search location changes.');
  if (status.busy && !scanPromise) throw new Error('Finish the current document operation before changing folders.');
  changingScope = true;
  const wasScanning = !!scanPromise;
  try {
    clearTimeout(refreshTimer);
    if (scanPromise) {
      const running = scanPromise;
      await call('cancel');
      await running;
    }
    config = update(config);
    await saveConfig();
    await call('prune', activeRoots());
    watchRoots();
  } finally { changingScope = false; }
  if (resume || wasScanning && !indexPaused) { indexPaused = false; scan().catch(report); }
  return config;
}
function watchRoots() {
  watchers.forEach(w => w.close()); watchers = [];
  if (config.lowMemoryMode) return;
  const nativeFs = require('node:fs');
  for (const root of activeRoots()) {
    try {
      const watcher = nativeFs.watch(root, { recursive: true }, () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => scan().catch(report), 4000); });
      watcher.on('error', error => report(error)); watchers.push(watcher);
    } catch (error) { report(error); }
  }
}
function report(error) { sendToWindow(window, 'app-error', error.message); }
async function saveConfig() {
  const file = path.join(app.getPath('userData'), 'settings.json');
  await fs.writeFile(file + '.tmp', JSON.stringify(config, null, 2)); await fs.rename(file + '.tmp', file);
}
async function validFile(file) {
  if (typeof file !== 'string' || !await call('contains', file)) throw new Error('This file is not in the current search index.');
  const real = await fs.realpath(file);
  const allowed = activeRoots().some(root => { const rel = path.relative(root, real); return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); });
  if (!allowed) throw new Error('This file is outside the current search location.');
  return real;
}
async function nativeDialog(action) {
  dialogOpen = true;
  try { return await action(); } finally { dialogOpen = false; if (window && !window.isDestroyed() && window.isVisible()) window.focus(); }
}
async function start() {
  await fs.mkdir(app.getPath('userData'), { recursive: true });
  try { config = { ...defaults, ...JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'settings.json'), 'utf8')) }; }
  catch { config = { ...defaults }; }
  config.semanticEnabled = false;
  if (config.searchScope === 'pc') {
    try { config.pcRoots = await locations.discoverPCRoots(); }
    catch (error) { config.pcRoots = []; shortcutWarning = error.message; }
  }
  worker = new Worker(path.join(__dirname, 'worker.mjs'), { workerData: { directory: app.getPath('userData') } });
  worker.on('message', message => {
    if (message.event === 'status') { status = message.state; sendToWindow(window, 'status', status); return; }
    const request = pending.get(message.id);
    if (request) { pending.delete(message.id); message.error ? request.reject(new Error(message.error)) : request.resolve(message.result); }
  });
  worker.on('error', error => { workerFailed = true; for (const p of pending.values()) p.reject(error); pending.clear(); report(error); });
  worker.on('exit', code => { if (!quitting) { workerFailed = true; const error = new Error(`Search worker stopped (${code}). Restart Power Search.`); for (const p of pending.values()) p.reject(error); pending.clear(); report(error); } });
  updater = new Updater({ directory: app.getPath('userData'), version: app.getVersion(), config: updateConfig,
    notify: state => sendToWindow(window, 'update-status', state), quit: () => app.quit() });
  window = new BrowserWindow({ width: 880, height: 700, show: false, frame: false, transparent: true,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    backgroundColor: '#00000000', resizable: false, skipTaskbar: true, hasShadow: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true } });
  window.on('blur', () => { if (!dialogOpen && config.closeOnBlur) hide(); });
  window.on('close', event => { if (!quitting && config.runInBackground) { event.preventDefault(); hide(); } else if (!quitting) app.quit(); });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  ipcMain.handle('api', async (event, method, args = {}) => {
    if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) throw new Error('Unauthorized IPC request');
    switch (method) {
      case 'init': return { config, status, version: app.getVersion(), shortcutWarning, update: updater.state };
      case 'checkUpdates': return updater.check();
      case 'installUpdate': return updater.install();
      case 'license': return shell.openPath(path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'LICENSE.txt'));
      case 'notices': return shell.openPath(app.isPackaged ? path.join(process.resourcesPath, 'THIRD_PARTY_NOTICES.md') : path.join(app.getAppPath(), 'docs', 'THIRD_PARTY_NOTICES.md'));
      case 'hide': hide(); return;
      case 'contactSupport': return shell.openExternal('mailto:microworker0624@gmail.com?subject=Power%20Search%20support');
      case 'layout': {
        if (!['bar', 'setup', 'results', 'expanded'].includes(args.view)) throw new Error('Invalid layout.');
        if (layout !== args.view) { layout = args.view; if (window.isVisible()) show(false); }
        return;
      }
      case 'scope': return changeScope(args.scope);
      case 'quit': quitting = true; app.quit(); return;
      case 'search': {
        if (typeof args.query !== 'string' || args.query.length > 2000 || !['all', 'files', 'local', 'local-name', 'local-content', 'deep', 'ai', 'image'].includes(args.mode)) throw new Error('Invalid query');
        const fileType = args.fileType ?? 'all';
        if (!['all', 'audio', 'video', 'documents', 'pdf', 'presentations', 'images'].includes(fileType)) throw new Error('Invalid file type.');
        return call('find', { ...config, fileType }, args.query, args.mode);
      }
      case 'suggest': {
        if (typeof args.query !== 'string' || args.query.length > 2000) throw new Error('Invalid query');
        return call('suggest', config, args.query);
      }
      case 'preview': {
        const file = await validFile(args.path);
        if (path.extname(file).toLowerCase() !== '.pdf') throw new Error('Choose a PDF to preview.');
        return call('preview', file, args.page || 1);
      }
      case 'open': {
        const file = await validFile(args.path);
        if (/\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|vb|js|jse|wsf|wsh|scr|msi|msp|hta|lnk|url|reg|cpl|py|pyw|jar|sh|bash|application|appref-ms|msc|sct|scf|gadget)$/i.test(file)) throw new Error('Executable files and shortcuts cannot be launched from search. Use Show in folder to inspect this file.');
        const result = await openPDFAtPage(file, path.extname(file).toLowerCase() === '.pdf' ? args.page : null, file => shell.openPath(file));
        await call('opened', args.path); hide(); return result;
      }
      case 'reveal': shell.showItemInFolder(await validFile(args.path)); return;
      case 'chooseFolders': {
        if (changingScope || status.busy && !scanPromise) throw new Error('Finish the current operation before changing folders.');
        const result = await nativeDialog(() => dialog.showOpenDialog(window, { title: 'Choose folders to search', properties: ['openDirectory', 'multiSelections'] }));
        if (!result.canceled) {
          const roots = await Promise.all(result.filePaths.map(file => fs.realpath(file)));
          return changeScope('folders', [...new Set([...config.roots, ...roots])]);
        }
        return config;
      }
      case 'removeFolder': {
        if (typeof args.path !== 'string' || !config.roots.includes(args.path)) throw new Error('Choose an indexed folder to remove.');
        return changeFolders(current => ({ ...current,
          roots: current.roots.filter(root => root !== args.path),
          disabledRoots: current.disabledRoots.filter(root => root !== args.path) }));
      }
      case 'toggleFolder': {
        if (!config.roots.includes(args.path) || typeof args.enabled !== 'boolean') throw new Error('Invalid indexed location.');
        return changeFolders(current => ({ ...current, disabledRoots: [
          ...current.disabledRoots.filter(root => root !== args.path), ...(!args.enabled ? [args.path] : [])
        ] }), args.enabled);
      }
      case 'reindexFolder': {
        if (!activeRoots().includes(args.path)) throw new Error('Choose an enabled indexed location.');
        return scan(true, args.path);
      }
      case 'clearIndex': {
        if (args.path && !config.roots.includes(args.path)) throw new Error('Invalid indexed location.');
        return call('clear', args.path || null);
      }
      case 'settings': {
        const updated = settings(config, args);
        if (updated.shortcut !== config.shortcut) {
          bindShortcut(updated.shortcut); globalShortcut.unregister(config.shortcut);
        }
        const resized = updated.windowSize !== config.windowSize;
        const memoryChanged = updated.lowMemoryMode !== config.lowMemoryMode;
        config = updated; shortcutWarning = ''; nativeTheme.themeSource = ['light', 'system'].includes(config.theme) ? config.theme : 'dark';
        if (memoryChanged) watchRoots();
        if (resized && window.isVisible()) show();
        tray.setToolTip(`Power Search · ${config.shortcut}`);
        if (!testDirectory) app.setLoginItemSettings({ openAtLogin: config.launchAtLogin, args: ['--background'] });
        await saveConfig(); return config;
      }
      case 'scan': indexPaused = false; return scan(!!args.force);
      case 'cancel': if (scanPromise) indexPaused = true; return call('cancel');
      case 'semantic': return call('semantic', config);
      case 'models': return call('models', config);
      case 'chooseAIPDFs': {
        const result = await nativeDialog(() => dialog.showOpenDialog(window, { title: 'Choose indexed PDFs for AI', properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF documents', extensions: ['pdf'] }] }));
        if (result.canceled) return null;
        if (result.filePaths.length > 100) throw new Error('Choose up to 100 PDFs.');
        for (const file of result.filePaths) await validFile(file);
        return result.filePaths;
      }
      case 'chooseAIFolder': {
        const result = await nativeDialog(() => dialog.showOpenDialog(window, { title: 'Choose a folder within an enabled indexed location', properties: ['openDirectory'] }));
        if (result.canceled) return null;
        const folder = await fs.realpath(result.filePaths[0]);
        const { inRoots } = await import('./search.mjs');
        if (!inRoots(folder, activeRoots())) throw new Error('Choose a folder within an enabled indexed location.');
        return folder;
      }
      case 'resetConversation': {
        if (typeof args.session !== 'string' || args.session.length > 100) throw new Error('Invalid conversation session.');
        return call('resetConversation', args.session);
      }
      case 'answer': {
        if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 2000) throw new Error('Enter a question (up to 2,000 characters).');
        const { normalizeScope } = await import('./grounding.mjs');
        const scope = normalizeScope(args.scope || args.path);
        if (scope.paths) for (const file of scope.paths) {
          if (scope.type === 'pdfs' && path.extname(file).toLowerCase() !== '.pdf') throw new Error('Select PDFs only.');
          await validFile(file);
        }
        if (scope.type === 'folder') {
          const real = await fs.realpath(scope.path), { inRoots } = await import('./search.mjs');
          if (!inRoots(real, activeRoots()) || !(await fs.stat(real)).isDirectory()) throw new Error('Choose a folder within an enabled indexed location.');
          scope.path = real;
        }
        if (args.session !== undefined && (typeof args.session !== 'string' || args.session.length > 100)) throw new Error('Invalid conversation session.');
        return call('answer', config, args.query, scope, args.session);
      }
      case 'summarize': {
        const files = args.paths || [args.path];
        if (!Array.isArray(files) || !files.length || files.length > 100) throw new Error('Select between 1 and 100 PDFs.');
        for (const file of files) { if (typeof file !== 'string' || path.extname(file).toLowerCase() !== '.pdf') throw new Error('Select PDFs only.'); await validFile(file); }
        return call('summarize', config, [...new Set(files)]);
      }
      case 'visuals': await validFile(args.path); return call('visuals', config, args.path);
      case 'image': {
        const result = await nativeDialog(() => dialog.showOpenDialog(window, { title: 'Search using an image', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] }));
        if (result.canceled) return null;
        const file = result.filePaths[0];
        if ((await fs.stat(file)).size > 15 * 1024 * 1024) throw new Error('Choose an image under 15 MB.');
        return call('image', config, (await fs.readFile(file)).toString('base64'));
      }
      case 'pasteImage': {
        const image = clipboard.readImage(); if (image.isEmpty()) throw new Error('Copy an image or screenshot first.');
        const png = image.toPNG(); if (png.length > 15 * 1024 * 1024) throw new Error('Clipboard image exceeds 15 MB.');
        return call('image', config, png.toString('base64'));
      }
      case 'dropImage': {
        if (typeof args.dataURL !== 'string' || args.dataURL.length > 21 * 1024 * 1024) throw new Error('Choose an image under 15 MB.');
        return call('image', config, args.dataURL);
      }
      default: throw new Error('Unknown operation');
    }
  });
  const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 32, height: 32 });
  tray = new Tray(icon); tray.setToolTip('Power Search · Ctrl + Space');
  tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open Power Search', click: show }, { label: 'Settings', click: () => { show(); sendToWindow(window, 'open-settings'); } }, { type: 'separator' }, { label: 'Quit Power Search', click: () => { quitting = true; app.quit(); } }]));
  tray.on('click', show);
  try { bindShortcut(config.shortcut); } catch (error) { shortcutWarning = error.message; }
  nativeTheme.themeSource = ['light', 'system'].includes(config.theme) ? config.theme : 'dark';
  await window.loadFile(path.join(__dirname, 'ui', 'index.html'));
  if (!process.argv.includes('--background') || !config.runInBackground) show();
  await call('prune', activeRoots()); watchRoots(); scan().catch(report);
  scanTimer = setInterval(() => scan().catch(report), 5 * 60 * 1000);
  const checkUpdates = () => { if (app.isPackaged && !testDirectory && config.automaticUpdates) updater.check().catch(report); };
  firstUpdateTimer = setTimeout(checkUpdates, 15000);
  updateTimer = setInterval(checkUpdates, 6 * 60 * 60 * 1000);
}
app.on('before-quit', event => {
  if (updater?.ready && config.automaticUpdates && !updater.installing) {
    event.preventDefault(); updater.install().then(installed => { if (!installed) { quitting = true; app.exit(1); } }); return;
  }
  quitting = true;
});
app.on('will-quit', () => { globalShortcut.unregisterAll(); watchers.forEach(w => w.close()); clearTimeout(refreshTimer); clearInterval(scanTimer); clearTimeout(firstUpdateTimer); clearInterval(updateTimer); worker?.terminate(); });
app.on('window-all-closed', () => {});
