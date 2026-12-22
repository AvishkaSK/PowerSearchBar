import { DatabaseSync } from 'node:sqlite';

// Exact cosine retrieval uses the vectors loaded from this local SQLite store.
export class IndexStore {
  constructor(file) { this.file = file; }
  open() {
    const db = new DatabaseSync(this.file);
    db.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS documents (path TEXT PRIMARY KEY, metadata TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS passages (source_path TEXT NOT NULL REFERENCES documents(path) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL, page INTEGER, text TEXT NOT NULL, embedding TEXT, model TEXT, metadata TEXT NOT NULL,
        PRIMARY KEY(source_path, ordinal));
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT);`);
    return db;
  }
  load() {
    const db = this.open();
    try {
      const entries = new Map(db.prepare('SELECT * FROM documents').all().map(row => [row.path, JSON.parse(row.metadata)]));
      for (const row of db.prepare('SELECT * FROM passages ORDER BY source_path, ordinal').all()) {
        const entry = entries.get(row.source_path); entry.chunks ||= [];
        entry.chunks.push({ ...JSON.parse(row.metadata), page: row.page, text: row.text,
          ...(row.embedding ? { vector: JSON.parse(row.embedding), model: row.model } : {}) });
      }
      return { entries, lastScan: JSON.parse(db.prepare("SELECT value FROM state WHERE key='lastScan'").get()?.value || 'null') };
    } finally { db.close(); }
  }
  save(entries, lastScan) {
    const db = this.open();
    try {
      db.exec('BEGIN IMMEDIATE');
      const doc = db.prepare('INSERT INTO documents VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET metadata=excluded.metadata');
      const remove = db.prepare('DELETE FROM documents WHERE path=?');
      for (const row of db.prepare('SELECT path FROM documents').all()) if (!entries.has(row.path)) remove.run(row.path);
      const clear = db.prepare('DELETE FROM passages WHERE source_path=?');
      const passage = db.prepare('INSERT INTO passages VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const entry of entries.values()) {
        const { chunks, ...metadata } = entry;
        const serialized = JSON.stringify(metadata);
        const previous = db.prepare('SELECT metadata FROM documents WHERE path=?').get(entry.path);
        const rows = (chunks || []).map((c, ordinal) => {
          const { page, text, vector, model, ...extra } = c;
          return [entry.path, ordinal, page ?? null, text, vector ? JSON.stringify(vector) : null, model || null, JSON.stringify(extra)];
        });
        const existing = db.prepare('SELECT * FROM passages WHERE source_path=? ORDER BY ordinal').all(entry.path);
        if (previous?.metadata === serialized && JSON.stringify(existing.map(r => [r.source_path, r.ordinal, r.page, r.text, r.embedding, r.model, r.metadata])) === JSON.stringify(rows)) continue;
        doc.run(entry.path, serialized); clear.run(entry.path);
        for (const row of rows) passage.run(...row);
      }
      db.prepare("INSERT INTO state VALUES ('lastScan', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(lastScan));
      db.exec('COMMIT');
    } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
    finally { db.close(); }
  }
}
