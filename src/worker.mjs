import { parentPort, workerData } from 'node:worker_threads';
import { Indexer } from './indexer.mjs';
import { ollama } from './ai.mjs';
import { previewPDF } from './pdf-preview.mjs';
const index = new Indexer(workerData.directory, state => parentPort.postMessage({ event: 'status', state }));
await index.init();
parentPort.on('message', async ({ id, method, args }) => {
  try {
    let result;
    if (method === 'status') result = index.state;
    else if (method === 'cancel') { index.cancelled = true; result = true; }
    else if (method === 'contains') result = index.entries.has(args[0]);
    else if (method === 'opened') { const e = index.entries.get(args[0]); if (e) e.openedAt = Date.now(); result = true; }
    else if (method === 'prune') result = await index.prune(args[0]);
    else if (method === 'models') result = await ollama(args[0], 'tags', null, 5000);
    else if (method === 'preview') result = await previewPDF(...args);
    else if (['scan', 'semantic', 'clear', 'find', 'suggest', 'answer', 'resetConversation', 'summarize', 'visuals', 'image'].includes(method)) result = await index[method](...args);
    else throw new Error('Unknown worker operation');
    parentPort.postMessage({ id, result });
  } catch (error) { parentPort.postMessage({ id, error: error.message }); }
});
