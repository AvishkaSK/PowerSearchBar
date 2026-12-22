import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';

// Signing keys stay outside the app and Git history. Back up .release-keys securely.
const [command, installer, installerFileId] = process.argv.slice(2);
const keyPath = path.resolve('.release-keys/update-private.pem');
const configPath = path.resolve('src/update-config.json');
const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
if (command === 'init') {
  if (config.publicKey) throw new Error('An update key is already configured. Do not rotate it without a migration.');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  await fs.mkdir(path.dirname(keyPath), { recursive: true });
  await fs.writeFile(keyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  config.publicKey = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  await fs.writeFile(configPath, JSON.stringify(config, null, 2) + '\n');
  console.log('Created publisher update key. Back up .release-keys; never upload it.');
} else if (command === 'manifest') {
  if (!installer || !/^[\w-]{10,200}$/.test(installerFileId || '')) throw new Error('Usage: node scripts/update-release.mjs manifest <installer.exe> <Drive installer file ID>');
  const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const bytes = await fs.readFile(installer);
  const payload = JSON.stringify({ product: 'com.powersearchbar.desktop', platform: 'win32-x64', version, installerFileId, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  const signature = sign(null, Buffer.from(payload), await fs.readFile(keyPath)).toString('base64');
  const target = path.resolve('release/latest.json');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, JSON.stringify({ payload, signature }, null, 2) + '\n');
  console.log(target);
} else throw new Error('Use init or manifest.');
