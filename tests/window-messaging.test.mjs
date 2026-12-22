import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { sendToWindow } = createRequire(import.meta.url)('../src/window-messaging.cjs');
test('background updates skip missing or destroyed windows and web contents', () => {
  let sent = []; const contents = { isDestroyed: () => false, send: (...args) => sent.push(args) };
  assert.equal(sendToWindow(null, 'status', {}), false);
  assert.equal(sendToWindow({ isDestroyed: () => true }, 'status', {}), false);
  assert.equal(sendToWindow({ isDestroyed: () => false, webContents: { isDestroyed: () => true } }, 'status', {}), false);
  assert.equal(sendToWindow({ isDestroyed: () => false, webContents: contents }, 'status', {busy:true}), true);
  assert.deepEqual(sent, [['status', {busy:true}]]);
});
