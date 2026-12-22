const path = require('node:path');
const fs = require('node:fs/promises');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

function pageArguments(executable, file, page) {
  if (!Number.isSafeInteger(page) || page < 1) return null;
  const name = path.win32.basename(executable).toLowerCase();
  if (name === 'sumatrapdf.exe') return ['-page', String(page), file];
  if (['acrobat.exe', 'acrord32.exe'].includes(name)) return ['/A', `page=${page}`, file];
  return null;
}
async function defaultPDFExecutable() {
  const { stdout } = await run('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.pdf\\UserChoice', '/v', 'ProgId'], { windowsHide: true, timeout: 3000 });
  const id = stdout.match(/ProgId\s+REG_SZ\s+([^\r\n]+)/)?.[1].trim();
  if (!id || !/^[\w.{}-]+$/.test(id)) return null;
  const command = (await run('reg.exe', ['query', `HKCR\\${id}\\shell\\open\\command`, '/ve'], { windowsHide: true, timeout: 3000 })).stdout;
  return command.match(/REG_(?:EXPAND_)?SZ\s+"([^"]+\.exe)"/i)?.[1] || null;
}
async function openPDFAtPage(file, page, fallback, options = {}) {
  const platform = options.platform || process.platform;
  if (platform === 'win32' && Number.isSafeInteger(page) && page > 0) {
    try {
      const executable = await (options.resolveExecutable || defaultPDFExecutable)();
      const args = executable && pageArguments(executable, file, page);
      if (args) {
        await (options.stat || fs.stat)(executable);
        await (options.launch || ((exe, args) => new Promise((resolve, reject) => {
          const child = spawn(exe, args, { windowsHide: true, stdio: 'ignore' });
          let timer;
          child.once('error', error => { clearTimeout(timer); reject(error); });
          child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error('PDF viewer failed to open')); });
          child.once('spawn', () => { timer = setTimeout(() => { child.unref(); resolve(); }, 800); });
        })))(executable, args);
        return { pageRequested: true };
      }
    } catch { /* Missing association or failed launch: use the registered normal-open route. */ }
  }
  const error = await fallback(file);
  if (error) throw new Error(error);
  return { pageRequested: false };
}
module.exports = { openPDFAtPage, pageArguments };
