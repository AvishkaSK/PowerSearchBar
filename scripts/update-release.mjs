import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, generateKeyPairSync, sign, createPublicKey } from 'node:crypto';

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
} else if (command === 'manifest' || command === 'manifest-parts') {
  if (!installer || command === 'manifest' && !/^[\w-]{10,200}$/.test(installerFileId || '')) throw new Error('Use manifest <installer> <Drive file ID> or manifest-parts <installer> <uploaded-parts.json>.');
  const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const bytes = await fs.readFile(installer);
  const source = command === 'manifest' ? { installerFileId } : { parts: JSON.parse(await fs.readFile(installerFileId, 'utf8')).map(({ installerFileId, size, sha256 }) => ({ installerFileId, size, sha256 })) };
  const payload = JSON.stringify({ product: 'com.powersearchbar.desktop', platform: 'win32-x64', version, ...source, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  const key = await fs.readFile(keyPath);
  if (createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString().trim() !== config.publicKey.trim()) throw new Error('Publisher key does not match the application.');
  const signature = sign(null, Buffer.from(payload), key).toString('base64');
  const { validateEnvelope } = await import('../src/updater.cjs');
  validateEnvelope({ payload, signature }, config.publicKey, '0.0.0');
  const target = path.resolve('release/latest.json');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, JSON.stringify({ payload, signature }, null, 2) + '\n');
  console.log(target);
} else throw new Error('Use init, manifest or manifest-parts.');
