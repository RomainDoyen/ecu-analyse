import { Database } from 'tjs:sqlite';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  date_iso TEXT,
  mtime_ms INTEGER,
  size INTEGER,
  rows INTEGER,
  imported_at TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'importé'
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  scope TEXT,
  body_md TEXT NOT NULL,
  model TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS report_state (
  key TEXT PRIMARY KEY,
  interpretation TEXT,
  model TEXT,
  checks TEXT NOT NULL DEFAULT '[]',
  chat TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  provider TEXT,
  model TEXT,
  scope TEXT,
  chars INTEGER,
  est_tokens INTEGER,
  ok INTEGER NOT NULL
);
`;

let db;

export async function openDatabase(app) {
  if (db) return db;
  const { data } = await app.paths();
  await tjs.makeDir(data, { recursive: true });
  db = new Database(`${data}/bibliotheque.sqlite`);
  db.exec(SCHEMA);
  const reportColumns = db.prepare('PRAGMA table_info(reports)').all().map((col) => col.name);
  if (!reportColumns.includes('chart_png')) db.exec('ALTER TABLE reports ADD COLUMN chart_png TEXT');
  return db;
}

function now() {
  return new Date().toISOString();
}

export function upsertFile(database, row) {
  database.prepare(`
    INSERT INTO files (path, name, date_iso, mtime_ms, size, rows, imported_at, notes, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(path) DO UPDATE SET
      name = excluded.name,
      date_iso = excluded.date_iso,
      mtime_ms = excluded.mtime_ms,
      size = excluded.size,
      rows = excluded.rows,
      status = excluded.status
  `).run(
    row.path,
    row.name,
    row.dateIso || '',
    row.mtimeMs || 0,
    row.size || 0,
    row.rows || 0,
    now(),
    row.notes || '',
    row.status || 'analysé',
  );
}

export async function listFiles(database) {
  const rows = database.prepare('SELECT path, name, date_iso, mtime_ms, size, rows, imported_at, notes, status FROM files ORDER BY date_iso DESC, name').all();
  for (const row of rows) {
    try {
      const st = await tjs.stat(row.path);
      row.missing = !st.isFile;
    } catch {
      row.missing = true;
    }
  }
  return rows;
}

export function setNotes(database, path, notes) {
  database.prepare('UPDATE files SET notes = ? WHERE path = ?').run(notes, path);
}

export function saveReport(database, report) {
  const rows = database.prepare(
    'INSERT INTO reports (title, scope, body_md, model, chart_png, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
  ).all(report.title, report.scope || '', report.body, report.model || '', report.chart || null, now());
  return rows[0]?.id ?? null;
}

export function readReportState(database, key) {
  const row = database.prepare('SELECT interpretation, model, checks, chat FROM report_state WHERE key = ?').all(key)[0];
  if (!row) return null;
  return {
    interpretation: row.interpretation,
    model: row.model || '',
    checks: JSON.parse(row.checks || '[]'),
    chat: JSON.parse(row.chat || '[]'),
  };
}

export function writeReportState(database, key, value) {
  database.prepare(`
    INSERT INTO report_state (key, interpretation, model, checks, chat, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      interpretation = excluded.interpretation,
      model = excluded.model,
      checks = excluded.checks,
      chat = excluded.chat,
      updated_at = excluded.updated_at
  `).run(
    key,
    value.interpretation ?? null,
    value.model || '',
    JSON.stringify(value.checks || []),
    JSON.stringify(value.chat || []),
    now(),
  );
}

export function listReports(database) {
  return database.prepare('SELECT id, title, scope, model, created_at, length(body_md) AS chars FROM reports ORDER BY id DESC LIMIT 40').all();
}

export function readReport(database, id) {
  return database.prepare('SELECT id, title, scope, body_md, model, chart_png, created_at FROM reports WHERE id = ?').all(id)[0] || null;
}

export function logAi(database, row) {
  database.prepare(
    'INSERT INTO ai_log (at, provider, model, scope, chars, est_tokens, ok) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(now(), row.provider || '', row.model || '', row.scope || '', row.chars || 0, row.estTokens || 0, row.ok ? 1 : 0);
}

export function monthTokens(database) {
  const month = now().slice(0, 7);
  const rows = database.prepare(
    "SELECT COALESCE(SUM(est_tokens), 0) AS tokens FROM ai_log WHERE ok = 1 AND at LIKE ?",
  ).all(`${month}%`);
  return rows[0]?.tokens || 0;
}
