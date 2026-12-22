// Retrieve Microsoft's .NET Standard compatibility facades for .NET Framework 4.6.1.
// Downloads only the relevant members of the official SDK ZIP over HTTPS.
import fs from 'node:fs/promises';
import path from 'node:path';
import { inflateRawSync, crc32 } from 'node:zlib';
const url = 'https://dotnetcli.blob.core.windows.net/dotnet/Sdk/8.0.416/dotnet-sdk-8.0.416-win-x64.zip';
const archiveSize = 285854895;
const destination = path.resolve('native/tools/net461-runtime');
async function range(start, end) {
  const response = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal: AbortSignal.timeout(180000) });
  if (response.status !== 206) throw new Error('Microsoft SDK range request failed.');
  const data = Buffer.from(await response.arrayBuffer());
  if (data.length !== end - start + 1) throw new Error('Incomplete SDK range.');
  return data;
}
const tail = await range(archiveSize - 65557, archiveSize - 1);
let footer = tail.length - 22;
while (footer >= 0 && tail.readUInt32LE(footer) !== 0x06054b50) footer--;
if (footer < 0) throw new Error('SDK ZIP footer missing.');
const offset = tail.readUInt32LE(footer + 16), size = tail.readUInt32LE(footer + 12);
const central = await range(offset, offset + size - 1);
const entries = [];
for (let i = 0; i < central.length && central.readUInt32LE(i) === 0x02014b50;) {
  const nameLength = central.readUInt16LE(i + 28), extra = central.readUInt16LE(i + 30), comment = central.readUInt16LE(i + 32);
  entries.push({ name: central.toString('utf8', i + 46, i + 46 + nameLength), method: central.readUInt16LE(i + 10), crc: central.readUInt32LE(i + 16), compressed: central.readUInt32LE(i + 20), size: central.readUInt32LE(i + 24), offset: central.readUInt32LE(i + 42) });
  i += 46 + nameLength + extra + comment;
}
const libraries = entries.filter(e => e.name.includes('Microsoft.NET.Build.Extensions/net461/lib/') && e.name.endsWith('.dll'));
if (libraries.length < 50) throw new Error('Expected SDK compatibility folder was not found.');
const start = Math.min(...libraries.map(e => e.offset)), end = Math.max(...libraries.map(e => e.offset + 4096 + e.compressed));
if (end - start > 12 * 1024 * 1024) throw new Error('SDK compatibility range is unexpectedly large.');
const group = await range(start, end);
await fs.mkdir(destination, { recursive: true });
async function extract(entry, bytes, base, target) {
  const i = entry.offset - base;
  if (bytes.readUInt32LE(i) !== 0x04034b50) throw new Error('Invalid SDK ZIP member.');
  const position = i + 30 + bytes.readUInt16LE(i + 26) + bytes.readUInt16LE(i + 28);
  const compressed = bytes.subarray(position, position + entry.compressed);
  const output = entry.method === 8 ? inflateRawSync(compressed) : compressed;
  if (output.length !== entry.size || crc32(output) !== entry.crc) throw new Error('SDK ZIP member integrity mismatch.');
  await fs.writeFile(path.join(destination, target), output);
}
for (const entry of libraries) await extract(entry, group, start, path.basename(entry.name));
for (const entry of entries.filter(e => /^(LICENSE\.txt|ThirdPartyNotices\.txt)$/i.test(e.name))) {
  const bytes = await range(entry.offset, entry.offset + 4096 + entry.compressed);
  await extract(entry, bytes, entry.offset, path.basename(entry.name));
}
await fs.writeFile(path.join(destination, 'SOURCE.txt'), `Microsoft .NET SDK 8.0.416: ${url}\nOnly the net461 compatibility DLLs are redistributed.\nHTTPS source and ZIP CRC/size verification; this is not a full-archive SHA verification.\n`);
console.log(`Downloaded ${libraries.length} .NET 4.6.1 compatibility libraries.`);
