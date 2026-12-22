import { createCanvas } from '@napi-rs/canvas';
import fs from 'node:fs/promises';
function render(size) {
const canvas = createCanvas(size, size), c = canvas.getContext('2d');
c.scale(size / 256, size / 256);
c.fillStyle = '#0a1410'; c.beginPath(); c.roundRect(0, 0, 256, 256, 56); c.fill();
const glow = c.createLinearGradient(40, 30, 200, 220); glow.addColorStop(0, '#b8ff9a'); glow.addColorStop(1, '#36d96b');
c.strokeStyle = glow; c.lineWidth = 18; c.lineCap = 'round'; c.beginPath(); c.arc(113, 111, 54, 0, Math.PI * 2); c.stroke();
c.beginPath(); c.moveTo(154, 153); c.lineTo(199, 198); c.stroke();
c.fillStyle = '#75f58b'; c.beginPath(); c.moveTo(112, 79); c.lineTo(120, 103); c.lineTo(144, 111); c.lineTo(120, 119); c.lineTo(112, 143); c.lineTo(104, 119); c.lineTo(80, 111); c.lineTo(104, 103); c.closePath(); c.fill();
return canvas.toBuffer('image/png');
}
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map(render);
await fs.mkdir('src/assets', { recursive: true });
await fs.writeFile('src/assets/icon.png', images.at(-1));
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
for (let i = 0; i < sizes.length; i++) {
  const entry = 6 + i * 16;
  header[entry] = header[entry + 1] = sizes[i] === 256 ? 0 : sizes[i];
  header.writeUInt16LE(1, entry + 4); header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(images[i].length, entry + 8); header.writeUInt32LE(offset, entry + 12);
  offset += images[i].length;
}
await fs.writeFile('src/assets/icon.ico', Buffer.concat([header, ...images]));
