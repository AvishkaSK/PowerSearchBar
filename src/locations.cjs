const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);

function activeRoots(config) {
  return config.searchScope === 'pc' ? config.pcRoots || [] : (config.roots || []).filter(root => !(config.disabledRoots || []).includes(root));
}

async function discoverPCRoots() {
  if (process.platform !== 'win32') return ['/'];
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference = 'Stop'; @([System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.DriveType -in 'Fixed', 'Removable' } | ForEach-Object { $_.Name }) | ConvertTo-Json -Compress"],
  { windowsHide: true, timeout: 15000 });
  const drives = JSON.parse(stdout.trim() || '[]');
  const roots = [...new Set([].concat(drives).filter(drive => /^[A-Z]:\\$/i.test(drive)).map(drive => drive.toUpperCase()))];
  if (!roots.length) throw new Error('No local drives are available. Choose folders instead.');
  return roots;
}

module.exports = { activeRoots, discoverPCRoots };
