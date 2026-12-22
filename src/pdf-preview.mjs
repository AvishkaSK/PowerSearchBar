import fs from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';

export async function previewPDF(file, number = 1) {
  const stat = await fs.stat(file);
  if (stat.size > 100 * 1024 * 1024) throw new Error('Preview is limited to PDFs under 100 MB.');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(await fs.readFile(file)), useSystemFonts: true, isEvalSupported: false });
  try {
    const pdf = await task.promise;
    if (!Number.isInteger(number) || number < 1 || number > pdf.numPages) throw new Error('This PDF page does not exist.');
    const page = await pdf.getPage(number), original = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(1, 900 / Math.max(original.width, original.height)) });
    if (!Number.isFinite(viewport.width * viewport.height) || viewport.width < 1 || viewport.height < 1) throw new Error('Invalid PDF page dimensions.');
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    return { dataURL: 'data:image/png;base64,' + canvas.toBuffer('image/png').toString('base64'), page: number, pages: pdf.numPages };
  } finally { await task.destroy(); }
}
