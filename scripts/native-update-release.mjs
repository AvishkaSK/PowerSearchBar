import fs from 'node:fs/promises';
import path from 'node:path';
import { generateKeyPairSync, sign, createHash, createPublicKey } from 'node:crypto';

const [action, installer, installerFileId] = process.argv.slice(2);
const keyFile = path.resolve('.release-keys/native-private.pem');
const configFile = path.resolve('native/update-trust.json');
const config = JSON.parse(await fs.readFile(configFile, 'utf8'));
const output = path.resolve('release/native-v1.0.0/latest.json');
if (action === 'init') {
  if (config.publicKeyXml) throw new Error('Publisher key already exists. Do not rotate without a migration.');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 });
  await fs.mkdir(path.dirname(keyFile), { recursive: true });
  await fs.writeFile(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
  const jwk = publicKey.export({ format: 'jwk' });
  config.publicKeyXml = `<RSAKeyValue><Modulus>${Buffer.from(jwk.n, 'base64url').toString('base64')}</Modulus><Exponent>${Buffer.from(jwk.e, 'base64url').toString('base64')}</Exponent></RSAKeyValue>`;
  await fs.writeFile(configFile, JSON.stringify(config, null, 2) + '\n');
  console.log('Native publisher update key created. Keep .release-keys private and back it up.');
} else if (action === 'manifest' || action === 'baseline') {
  const privateKey = await fs.readFile(keyFile);
  if (createPublicKey(privateKey).export({ format: 'jwk' }).kty !== 'RSA') throw new Error('Wrong publisher key.');
  const metadata = JSON.parse(await fs.readFile('package.json', 'utf8'));
  const manifest = { product: 'com.powersearchbar.native', platform: 'windows-anycpu', version: metadata.version };
  if (action === 'manifest') {
    if (!installer || !/^[\w-]{10,200}$/.test(installerFileId || '')) throw new Error('Usage: node scripts/native-update-release.mjs manifest <installer> <Drive file ID>');
    const bytes = await fs.readFile(installer); Object.assign(manifest, { installerFileId, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  }
  const payload = JSON.stringify(manifest);
  const signature = sign('sha256', Buffer.from(payload), privateKey).toString('base64');
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, JSON.stringify({ payload, signature }, null, 2) + '\n');
  console.log(output);
} else throw new Error('Use init, baseline, or manifest.');
