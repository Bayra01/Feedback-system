import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS feedback (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id     TEXT    NOT NULL UNIQUE,              -- хэрэглэгчид өгөх лавлах дугаар
  token_id      TEXT    NOT NULL UNIQUE,              -- idempotency: нэг токен = нэг илгээлт
  content_hash  TEXT    NOT NULL,                     -- ижил агуулгыг дахин илгээхийг таних
  name          TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  email         TEXT    NOT NULL CHECK (length(email) <= 254),
  phone_country TEXT,
  phone_e164    TEXT,
  topic         TEXT    NOT NULL CHECK (topic IN ('question','suggestion','complaint')),
  message       TEXT    NOT NULL CHECK (length(message) BETWEEN 10 AND 2000),
  consent_at    TEXT    NOT NULL,
  status        TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','done')),
  ip_hash       TEXT    NOT NULL,                     -- IP-г түүхийгээр нь хадгалахгүй
  user_agent    TEXT,
  created_at    INTEGER NOT NULL                      -- unix ms
);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_email   ON feedback (email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_topic   ON feedback (topic, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_hash    ON feedback (content_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_phone   ON feedback (phone_e164);

CREATE TABLE IF NOT EXISTS feedback_files (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id   INTEGER NOT NULL REFERENCES feedback(id) ON DELETE CASCADE,
  original_name TEXT    NOT NULL,
  stored_path   TEXT    NOT NULL UNIQUE,              -- uploadDir доторх харьцангуй зам
  mime          TEXT    NOT NULL CHECK (mime IN ('image/jpeg','image/png','image/webp','application/pdf')),
  size          INTEGER NOT NULL CHECK (size BETWEEN 1 AND 5242880),
  sha256        TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_feedback ON feedback_files (feedback_id);

-- Бүтэн текстийн хайлт (нэр, и-мэйл, мессеж). unicode61 нь кирил үсгийг том/жижгээр ялгахгүй хайна.
CREATE VIRTUAL TABLE IF NOT EXISTS feedback_fts USING fts5(
  name, email, message, content='feedback', content_rowid='id', tokenize='unicode61'
);
CREATE TRIGGER IF NOT EXISTS feedback_ai AFTER INSERT ON feedback BEGIN
  INSERT INTO feedback_fts(rowid, name, email, message) VALUES (new.id, new.name, new.email, new.message);
END;
CREATE TRIGGER IF NOT EXISTS feedback_ad AFTER DELETE ON feedback BEGIN
  INSERT INTO feedback_fts(feedback_fts, rowid, name, email, message) VALUES ('delete', old.id, old.name, old.email, old.message);
END;
`;

export function openDatabase(dbPath) {
  if (dbPath !== ':memory:') mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);

  // Бүх асуулга параметртэй (prepared) — SQL injection боломжгүй.
  const q = {
    byToken: db.prepare('SELECT public_id, created_at FROM feedback WHERE token_id = ?'),
    byHash: db.prepare('SELECT public_id, created_at FROM feedback WHERE content_hash = ? AND created_at > ? ORDER BY created_at DESC LIMIT 1'),
    countByEmail: db.prepare('SELECT count(*) AS n FROM feedback WHERE email = ? AND created_at > ?'),
    insert: db.prepare(`INSERT INTO feedback
      (public_id, token_id, content_hash, name, email, phone_country, phone_e164, topic, message, consent_at, ip_hash, user_agent, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    insertFile: db.prepare('INSERT INTO feedback_files (feedback_id, original_name, stored_path, mime, size, sha256) VALUES (?, ?, ?, ?, ?, ?)'),
    filesOf: db.prepare('SELECT id, original_name, mime, size FROM feedback_files WHERE feedback_id = ?'),
    fileById: db.prepare('SELECT original_name, stored_path, mime FROM feedback_files WHERE id = ?'),
  };

  return {
    raw: db,
    close: () => db.close(),
    findByToken: (tokenId) => q.byToken.get(tokenId),
    findByHash: (hash, since) => q.byHash.get(hash, since),
    countByEmail: (email, since) => q.countByEmail.get(email, since).n,
    fileById: (id) => q.fileById.get(id),

    /** Санал болон файлын бичлэгийг нэг transaction-д хадгална. */
    save(row, files) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const info = q.insert.run(
          row.publicId, row.tokenId, row.contentHash, row.name, row.email, row.phoneCountry, row.phoneE164,
          row.topic, row.message, new Date(row.createdAt).toISOString(), row.ipHash, row.userAgent, row.createdAt,
        );
        for (const f of files) q.insertFile.run(info.lastInsertRowid, f.originalName, f.storedPath, f.mime, f.size, f.sha256);
        db.exec('COMMIT');
        return Number(info.lastInsertRowid);
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    /** Админы хайлт: бүтэн текст + сэдэв + и-мэйл + огноогоор шүүнэ. */
    search({ text, topic, email, from, to, limit = 20, offset = 0 }) {
      const where = [];
      const params = [];
      let join = '';
      if (text) {
        // Хэрэглэгчийн оруулсан үг бүрийг хашилтанд хийж FTS-ийн тусгай синтаксаас хамгаална.
        const terms = text.split(/\s+/).filter(Boolean).slice(0, 8).map((t) => `"${t.replaceAll('"', '""')}"*`);
        if (terms.length) {
          join = 'JOIN feedback_fts ON feedback_fts.rowid = f.id';
          where.push('feedback_fts MATCH ?');
          params.push(terms.join(' '));
        }
      }
      if (topic) { where.push('f.topic = ?'); params.push(topic); }
      if (email) { where.push('f.email = ?'); params.push(email); }
      if (from) { where.push('f.created_at >= ?'); params.push(from); }
      if (to) { where.push('f.created_at <= ?'); params.push(to); }
      const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = db.prepare(`SELECT count(*) AS n FROM feedback f ${join} ${cond}`).get(...params).n;
      const rows = db
        .prepare(`SELECT f.id, f.public_id, f.name, f.email, f.phone_e164, f.topic, f.message, f.status, f.created_at
                  FROM feedback f ${join} ${cond} ORDER BY f.created_at DESC LIMIT ? OFFSET ?`)
        .all(...params, limit, offset);
      for (const r of rows) r.files = q.filesOf.all(r.id);
      return { total, rows };
    },
  };
}
