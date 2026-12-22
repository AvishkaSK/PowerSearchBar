import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { Updater, validateEnvelope, newer, responseFor } from '../src/updater.cjs';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const bytes = Buffer.alloc(2048, 42);
const manifest = { product: 'com.powersearchbar.desktop', platform: 'win32-x64', version: '1.0.1', installerFileId: 'test_installer_12345', size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
function envelope(data = manifest) {
  const payload = JSON.stringify(data);
  return { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64') };
}
test('publisher signatures, product/platform and monotonic version are required', () => {
  assert.equal(validateEnvelope(envelope(), publicKey, '1.0.0').version, '1.0.1');
  assert.equal(validateEnvelope(envelope(), publicKey, '1.0.1'), null);
  assert.equal(validateEnvelope(envelope(), publicKey, '2.0.0'), null);
  assert.throws(() => validateEnvelope({ ...envelope(), payload: '{}' }, publicKey, '1.0.0'), /signature/);
  assert.throws(() => validateEnvelope(envelope({ ...manifest, platform: 'linux' }), publicKey, '1.0.0'), /manifest/);
  assert.equal(newer('1.10.0', '1.9.9'), true);
  assert.throws(() => newer('1.1.0-rc', '1.0.0'), /version/);
});
test('redirects to unexpected hosts and Drive HTML confirmation pages are rejected', async () => {
  await assert.rejects(responseFor('https://drive.google.com/uc', async () => new Response(null, { status: 302, headers: { location: 'https://example.com/update.exe' } })), /host/);
  await assert.rejects(responseFor('https://drive.google.com/uc', async () => new Response('<html>sign in</html>', { headers: { 'content-type': 'text/html' } })), /sign-in/);
});
test('verified download installs only after final checksum and launches without shell', async t => {
  const directory = await fs.mkdtemp(path.resolve('.test-data/updater-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let launched = false, quit = false;
  const updater = new Updater({ directory, version: '1.0.0', config: { publicKey, manifestFileId: 'manifest_test_12345' },
    fetcher: async url => url.includes('manifest_test') ? new Response(JSON.stringify(envelope())) : new Response(bytes),
    launch: async () => { launched = true; }, quit: () => { quit = true; } });
  assert.equal((await updater.check()).phase, 'ready');
  assert.equal(launched, false);
  await fs.writeFile(updater.ready.file, Buffer.alloc(2048));
  assert.equal(await updater.install(), false);
  assert.equal(launched, false);
  assert.equal((await updater.check()).phase, 'ready');
  assert.equal(await updater.install(), true);
  assert.equal(launched && quit, true);
});
test('bad installer download is discarded and never offered for installation', async t => {
  const directory = await fs.mkdtemp(path.resolve('.test-data/updater-bad-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const updater = new Updater({ directory, version: '1.0.0', config: { publicKey, manifestFileId: 'manifest_test_12345' },
    fetcher: async url => url.includes('manifest_test') ? new Response(JSON.stringify(envelope())) : new Response(Buffer.alloc(2048)), quit() {} });
  assert.equal((await updater.check()).phase, 'error');
  assert.equal(await updater.install(), false);
  await assert.rejects(fs.access(path.join(directory, 'updates', 'download.part')));
});
test('Drive multipart update verifies every piece and the complete reconstructed installer', async t => {
  const directory = await fs.mkdtemp(path.resolve('.test-data/updater-parts-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const pieces = [bytes.subarray(0, 1024), bytes.subarray(1024)];
  const parts = pieces.map((data, i) => ({ installerFileId: `test_piece_${i}_12345`, size: data.length, sha256: createHash('sha256').update(data).digest('hex') }));
  const data = { ...manifest, parts }; delete data.installerFileId;
  assert.throws(() => validateEnvelope(envelope({ ...data, parts: [parts[0]] }), publicKey, '1.0.0'), /manifest/);
  const updater = new Updater({ directory, version: '1.0.0', config: { publicKey, manifestFileId: 'manifest_test_12345' },
    fetcher: async url => url.includes('manifest_test') ? new Response(JSON.stringify(envelope(data))) : new Response(pieces[url.includes('piece_0') ? 0 : 1]), quit() {} });
  assert.equal((await updater.check()).phase, 'ready');
  assert.deepEqual(await fs.readFile(updater.ready.file), bytes);
  const bad = new Updater({ directory, version: '1.0.0', config: { publicKey, manifestFileId: 'manifest_test_12345' },
    fetcher: async url => url.includes('manifest_test') ? new Response(JSON.stringify(envelope(data))) : new Response(Buffer.alloc(1024)), quit() {} });
  assert.equal((await bad.check()).phase, 'error');
  assert.equal(bad.ready, undefined);
});
