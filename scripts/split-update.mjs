import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const [installer, directory] = process.argv.slice(2);
if (!installer || !directory) throw new Error('Usage: node scripts/split-update.mjs <installer.exe> <output-directory>');
const target = path.resolve(directory); await fs.mkdir(target, { recursive: true });
const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'));
const input = await fs.open(installer, 'r'); const parts = []; let position = 0;
try {
  while (true) {
    const buffer = Buffer.alloc(8 * 1024 * 1024);
    const { bytesRead } = await input.read(buffer, 0, buffer.length, position);
    if (!bytesRead) break;
    const bytes = buffer.subarray(0, bytesRead);
    const name = `PowerSearch-${version}.part-${String(parts.length + 1).padStart(2, '0')}.bin`;
    const file = path.join(target, name); await fs.writeFile(file, bytes);
    parts.push({ path: file, name, size: bytesRead, sha256: createHash('sha256').update(bytes).digest('hex') });
    position += bytesRead;
  }
} finally { await input.close(); }
await fs.writeFile(path.join(target, 'parts-local.json'), JSON.stringify(parts, null, 2) + '\n');
console.log(JSON.stringify({ directory: target, parts: parts.length, bytes: position }));
