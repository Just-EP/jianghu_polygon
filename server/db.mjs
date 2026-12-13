import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DB_PATH = process.env.DB_PATH || "./data/jianghu.db";
mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA busy_timeout = 3000;");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  email      TEXT    NOT NULL UNIQUE,
  pass_hash  TEXT    NOT NULL,
  pass_salt  TEXT    NOT NULL,
  created_at INTEGER NOT NULL,
  last_login INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS codes (
  email        TEXT    PRIMARY KEY,
  code_hash    TEXT    NOT NULL,
  salt         TEXT    NOT NULL,
  expires_at   INTEGER NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  sent_at      INTEGER NOT NULL,
  window_start INTEGER NOT NULL,
  send_count   INTEGER NOT NULL DEFAULT 1,
  purpose      TEXT    NOT NULL DEFAULT 'register'
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT    PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS saves (
  user_id    INTEGER PRIMARY KEY,
  data       TEXT    NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
`);

/* ---------------- 迁移：老库补 purpose 列 ---------------- */
const codeCols = db.prepare("PRAGMA table_info(codes)").all();
if (!codeCols.some((c) => c.name === "purpose")) {
  db.exec("ALTER TABLE codes ADD COLUMN purpose TEXT NOT NULL DEFAULT 'register'");
  console.log("[db] codes 表已补 purpose 列");
}

/* ---------------- 账号 ---------------- */
export const q = {
  userByEmail: db.prepare("SELECT * FROM users WHERE email = ?"),
  userById: db.prepare("SELECT id, email, created_at FROM users WHERE id = ?"),
  insertUser: db.prepare(
    "INSERT INTO users (email, pass_hash, pass_salt, created_at) VALUES (?, ?, ?, ?)"
  ),
  touchLogin: db.prepare("UPDATE users SET last_login = ? WHERE id = ?"),
  setPassword: db.prepare("UPDATE users SET pass_hash = ?, pass_salt = ? WHERE id = ?"),

  /* 验证码 */
  getCode: db.prepare("SELECT * FROM codes WHERE email = ?"),
  upsertCode: db.prepare(`
    INSERT INTO codes (email, code_hash, salt, expires_at, attempts, sent_at, window_start, send_count, purpose)
    VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET
      code_hash = excluded.code_hash,
      salt = excluded.salt,
      expires_at = excluded.expires_at,
      attempts = 0,
      sent_at = excluded.sent_at,
      window_start = excluded.window_start,
      send_count = excluded.send_count,
      purpose = excluded.purpose
  `),
  bumpAttempts: db.prepare("UPDATE codes SET attempts = attempts + 1 WHERE email = ?"),
  dropCode: db.prepare("DELETE FROM codes WHERE email = ?"),

  /* 会话 */
  insertSession: db.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ),
  sessionByHash: db.prepare("SELECT * FROM sessions WHERE token_hash = ?"),
  dropSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
  dropUserSessions: db.prepare("DELETE FROM sessions WHERE user_id = ?"),
  purgeSessions: db.prepare("DELETE FROM sessions WHERE expires_at < ?"),

  /* 存档 */
  getSave: db.prepare("SELECT data, updated_at FROM saves WHERE user_id = ?"),
  putSave: db.prepare(`
    INSERT INTO saves (user_id, data, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
  `),
  dropSave: db.prepare("DELETE FROM saves WHERE user_id = ?"),
};

/** 启动时清一次过期会话 */
q.purgeSessions.run(Date.now());
