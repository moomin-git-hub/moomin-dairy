// lib/db.js — Postgres (Neon) ulanishi va sxema. Server ishga tushganda sxema o'zi yaratiladi / yangilanadi.
const { Pool, types } = require("pg");
types.setTypeParser(1082, v => v);           // DATE → "YYYY-MM-DD" (vaqt zonasi siljimasin)
types.setTypeParser(20, v => (Math.abs(+v) < 9e15 ? +v : v));   // BIGINT → son

const url = process.env.DATABASE_URL || "postgres://localhost/diary";
const pool = new Pool({
  connectionString: url,
  ssl: /localhost|127\.0\.0\.1|sslmode=disable/.test(url) ? false : { rejectUnauthorized: false },
  max: Number(process.env.PG_POOL || 6),
  idleTimeoutMillis: 30000
});
pool.on("error", e => console.error("[db]", e.message));

const query = (text, params) => pool.query(text, params);
const one = async (text, params) => (await pool.query(text, params)).rows[0] || null;
const all = async (text, params) => (await pool.query(text, params)).rows;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT UNIQUE,
  pass_hash     TEXT,
  name          TEXT NOT NULL DEFAULT '',
  tz            TEXT NOT NULL DEFAULT 'Asia/Tashkent',
  token_ver     INT  NOT NULL DEFAULT 1,
  settings      JSONB NOT NULL DEFAULT '{}'::jsonb,
  tg_chat_id    BIGINT UNIQUE,
  tg_username   TEXT,
  tg_link_code  TEXT UNIQUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS entries (
  id          TEXT PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind        TEXT NOT NULL DEFAULT 'note',
  source      TEXT NOT NULL DEFAULT 'app',
  title       TEXT,
  body        TEXT,
  mood        SMALLINT,
  tags        TEXT[] NOT NULL DEFAULT '{}',
  meta        JSONB NOT NULL DEFAULT '{}'::jsonb,
  pinned      BOOLEAN NOT NULL DEFAULT false,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS entries_user_day ON entries(user_id, day DESC) WHERE deleted_at IS NULL;
CREATE TABLE IF NOT EXISTS days (
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  mood        SMALLINT,
  energy      SMALLINT,
  gratitude   TEXT,
  highlight   TEXT,
  stats       JSONB NOT NULL DEFAULT '{}'::jsonb,
  questions   JSONB,
  summary     TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);
CREATE TABLE IF NOT EXISTS media (
  id          TEXT PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_id    TEXT REFERENCES entries(id) ON DELETE SET NULL,
  day         DATE NOT NULL,
  kind        TEXT NOT NULL,
  mime        TEXT NOT NULL,
  size        BIGINT NOT NULL DEFAULT 0,
  width       INT, height INT, duration REAL,
  driver      TEXT NOT NULL,
  tg_file_id  TEXT, tg_chat_id BIGINT, tg_msg_id BIGINT,
  s3_key      TEXT,
  data        BYTEA,
  thumb       BYTEA,
  caption     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_user_day ON media(user_id, day DESC);
CREATE INDEX IF NOT EXISTS media_entry ON media(entry_id);
CREATE TABLE IF NOT EXISTS links (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  name        TEXT NOT NULL,
  url         TEXT NOT NULL,
  secret      TEXT NOT NULL,
  last_ok     TIMESTAMPTZ,
  last_error  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS api_keys (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_hash    TEXT UNIQUE NOT NULL,
  hint        TEXT NOT NULL,
  name        TEXT NOT NULL DEFAULT 'AI',
  scope       TEXT NOT NULL DEFAULT 'rw',
  last_used_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS tg_state (
  chat_id     BIGINT PRIMARY KEY,
  state       JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sent_log (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  what    TEXT NOT NULL,
  day     DATE NOT NULL,
  PRIMARY KEY (user_id, what, day)
);
`;

async function migrate() {
  await pool.query(SCHEMA);
}

async function kvGet(k) { const r = await one("SELECT v FROM kv WHERE k=$1", [k]); return r ? r.v : null; }
async function kvSet(k, v) { await query("INSERT INTO kv(k,v) VALUES($1,$2) ON CONFLICT (k) DO UPDATE SET v=EXCLUDED.v, updated_at=now()", [k, JSON.stringify(v)]); }

module.exports = { pool, query, one, all, migrate, kvGet, kvSet };
