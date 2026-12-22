const defaults = {
  roots: [], disabledRoots: [], searchScope: 'folders', theme: 'dark', shortcut: 'Control+Space', endpoint: 'http://127.0.0.1:11434',
  embeddingModel: 'embeddinggemma', chatModel: 'qwen2.5:3b', visionModel: 'llama3.2-vision',
  semanticEnabled: false, launchAtLogin: false, closeOnBlur: true, animations: true,
  runInBackground: true, automaticUpdates: true,
  lowMemoryMode: require('node:os').totalmem() <= 3 * 1024 ** 3,
  defaultMode: 'all', maxResults: 60, ranking: 'balanced', searchNames: true, searchContent: true,
  transparency: 90, windowSize: 'compact', density: 'compact', textSize: 13,
  maxContext: 16384, responseStyle: 'balanced', grounding: 'strict'
};
const choices = {
  theme: ['dark', 'light'],
  defaultMode: ['all', 'local', 'deep'], ranking: ['balanced', 'semantic', 'keyword'],
  windowSize: ['compact', 'comfortable'], density: ['compact', 'comfortable'],
  responseStyle: ['concise', 'balanced', 'detailed'], grounding: ['strict']
};
function settings(current, changes = {}) {
  const result = { ...defaults, ...current };
  for (const key of Object.keys(defaults)) {
    if (!(key in changes) || ['roots', 'disabledRoots', 'searchScope'].includes(key)) continue;
    const value = changes[key];
    if (choices[key]) {
      if (!choices[key].includes(value)) throw new Error(`Invalid ${key}.`);
    } else if (typeof defaults[key] === 'boolean') {
      if (typeof value !== 'boolean') throw new Error(`Invalid ${key}.`);
    } else if (typeof defaults[key] === 'number') {
      const ranges = { maxResults: [10, 100], transparency: [75, 100], textSize: [12, 17], maxContext: [4096, 32768] };
      const [min, max] = ranges[key];
      if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${key}: use ${min}–${max}.`);
    } else if (typeof value !== 'string' || !value.trim() || value.length > 300) throw new Error(`Invalid ${key}.`);
    result[key] = value;
  }
  const url = new URL(result.endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('Only a local Ollama endpoint without credentials is supported.');
  for (const key of ['embeddingModel', 'chatModel', 'visionModel']) if (/(?:[:/-])cloud(?:$|[:/-])/i.test(result[key])) throw new Error('Use an installed local model. Cloud models are disabled to keep documents local.');
  return result;
}
module.exports = { defaults, settings };
