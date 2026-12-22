const fs = require('node:fs/promises');
const { createReadStream } = require('node:fs');
const path = require('node:path');
const { createHash, verify } = require('node:crypto');
const { spawn } = require('node:child_process');

const fileIdPattern = /^[\w-]{10,200}$/;
function driveURL(id) {
  if (!fileIdPattern.test(id || '')) throw new Error('Invalid Drive file ID.');
  return `https://drive.usercontent.google.com/download?export=download&id=${id}&confirm=t`;
}
function newer(candidate, current) {
  const parse = value => {
    if (typeof value !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(value)) throw new Error('Invalid release version.');
    return value.split('.').map(Number);
  };
  const a = parse(candidate), b = parse(current);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
function validateEnvelope(envelope, publicKey, current) {
  if (typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string' ||
      !verify(null, Buffer.from(envelope.payload), publicKey, Buffer.from(envelope.signature, 'base64'))) {
    throw new Error('Update signature could not be verified.');
  }
  const manifest = JSON.parse(envelope.payload);
  const hashPattern = /^[a-f0-9]{64}$/;
  const validParts = Array.isArray(manifest.parts) && manifest.parts.length > 0 && manifest.parts.length <= 64 &&
    manifest.parts.every(part => part && fileIdPattern.test(part.installerFileId || '') &&
      Number.isSafeInteger(part.size) && part.size > 0 && part.size <= 32 * 1024 * 1024 && hashPattern.test(part.sha256 || '')) &&
    new Set(manifest.parts.map(part => part.installerFileId)).size === manifest.parts.length &&
    manifest.parts.reduce((sum, part) => sum + part.size, 0) === manifest.size;
  const validSource = manifest.parts === undefined ? fileIdPattern.test(manifest.installerFileId || '') : validParts;
  if (manifest.product !== 'com.powersearchbar.desktop' || manifest.platform !== 'win32-x64' ||
      !validSource || !hashPattern.test(manifest.sha256 || '') ||
      !Number.isSafeInteger(manifest.size) || manifest.size < 1024 || manifest.size > 400 * 1024 * 1024) {
    throw new Error('Invalid update manifest.');
  }
  return newer(manifest.version, current) ? manifest : null;
}
function allowedURL(value) {
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    (['drive.google.com', 'drive.usercontent.google.com', 'docs.google.com'].includes(url.hostname) ||
      url.hostname.endsWith('.googleusercontent.com'));
}
async function responseFor(url, fetcher = fetch, timeoutMs = 120000) {
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (!allowedURL(url)) throw new Error('Unexpected update download host.');
    const response = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const destination = response.headers.get('location');
      await response.body?.cancel();
      if (!destination) throw new Error('Invalid update redirect.');
      url = new URL(destination, url).href;
      continue;
    }
    if (!response.ok || !response.body) throw new Error('Update download unavailable. Try again later.');
    if ((response.headers.get('content-type') || '').includes('text/html')) {
      await response.body.cancel();
      throw new Error('Drive requires sign-in or download confirmation. Ask the publisher to check public downloads.');
    }
    return response;
  }
  throw new Error('Too many update redirects.');
}
async function boundedRead(response, limit) {
  const parts = []; let size = 0;
  for await (const part of response.body) {
    size += part.length;
    if (size > limit) throw new Error('Update metadata exceeds its size limit.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}
class Updater {
  constructor({ directory, version, config, notify = () => {}, fetcher, launch, quit }) {
    Object.assign(this, { directory, version, config, notify, fetcher, quit });
    this.launch = launch || (file => new Promise((resolve, reject) => {
      const child = spawn(file, ['/S'], { detached: true, stdio: 'ignore', windowsHide: true });
      child.once('error', reject); child.once('spawn', () => { child.unref(); resolve(); });
    }));
    this.state = { phase: config.manifestFileId && config.publicKey ? 'idle' : 'unconfigured', message: config.manifestFileId && config.publicKey ? 'Ready to check for updates.' : 'Publisher update service is not enabled yet.' };
  }
  update(phase, message, extra = {}) { this.state = { phase, message, ...extra }; this.notify(this.state); return this.state; }
  async check() {
    if (this.busy || this.ready) return this.state;
    if (!this.config.manifestFileId || !this.config.publicKey) return this.state;
    this.busy = true;
    const folder = path.join(this.directory, 'updates');
    const partial = path.join(folder, 'download.part');
    try {
      this.update('checking', 'Checking for updates…');
      const response = await responseFor(driveURL(this.config.manifestFileId), this.fetcher);
      const manifest = validateEnvelope(JSON.parse((await boundedRead(response, 32768)).toString('utf8')), this.config.publicKey, this.version);
      if (!manifest) return this.update('current', 'You have the latest version.');
      this.update('downloading', `Downloading Power Search ${manifest.version}…`);
      await fs.mkdir(folder, { recursive: true });
      const handle = await fs.open(partial, 'w'); const hash = createHash('sha256'); let size = 0;
      try {
        const parts = manifest.parts || [{ installerFileId: manifest.installerFileId, size: manifest.size, sha256: manifest.sha256 }];
        for (const part of parts) {
          const download = await responseFor(driveURL(part.installerFileId), this.fetcher, 30 * 60 * 1000);
          const partHash = createHash('sha256'); let partSize = 0;
          for await (const chunk of download.body) {
            size += chunk.length; partSize += chunk.length;
            if (size > manifest.size || partSize > part.size) throw new Error('Update download has an unexpected size.');
            partHash.update(chunk); hash.update(chunk); await handle.writeFile(chunk);
          }
          if (partSize !== part.size || partHash.digest('hex') !== part.sha256) throw new Error('Update download checksum did not match. The download was discarded.');
        }
      } finally { await handle.close(); }
      if (size !== manifest.size || hash.digest('hex') !== manifest.sha256) throw new Error('Update checksum did not match. The download was discarded.');
      const file = path.join(folder, `PowerSearch-Setup-${manifest.version}.exe`);
      await fs.rename(partial, file);
      this.ready = { file, manifest };
      return this.update('ready', `Version ${manifest.version} is ready. It will install when you quit, or choose Restart and install.`, { version: manifest.version });
    } catch (error) {
      await fs.rm(partial, { force: true }).catch(() => {});
      return this.update('error', error.message);
    } finally { this.busy = false; }
  }
  async install() {
    if (!this.ready || this.installing) return false;
    this.installing = true;
    try {
      const { file, manifest } = this.ready;
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      if ((await fs.stat(file)).size !== manifest.size || hash.digest('hex') !== manifest.sha256) { this.ready = null; throw new Error('Downloaded installer changed. Check for updates again.'); }
      await this.launch(file); this.ready = null; this.quit(); return true;
    } catch (error) { this.update('error', error.message); return false; }
    finally { this.installing = false; }
  }
}
module.exports = { Updater, driveURL, newer, validateEnvelope, responseFor };
