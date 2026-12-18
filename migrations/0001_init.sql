-- Al Qasr: boshlang'ich jadvallar
CREATE TABLE IF NOT EXISTS categories (
  id      TEXT PRIMARY KEY,
  name_uz TEXT NOT NULL,
  name_ru TEXT NOT NULL,
  name_en TEXT NOT NULL,
  sort    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS dishes (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  category   TEXT NOT NULL REFERENCES categories(id),
  name_uz    TEXT NOT NULL,
  name_ru    TEXT NOT NULL DEFAULT '',
  name_en    TEXT NOT NULL DEFAULT '',
  ing_uz     TEXT NOT NULL DEFAULT '',
  ing_ru     TEXT NOT NULL DEFAULT '',
  ing_en     TEXT NOT NULL DEFAULT '',
  portion    TEXT NOT NULL DEFAULT '',
  price      INTEGER NOT NULL DEFAULT 0,
  image      TEXT NOT NULL DEFAULT '',
  tags       TEXT NOT NULL DEFAULT '[]',
  allergens  TEXT NOT NULL DEFAULT '[]',
  halal      INTEGER NOT NULL DEFAULT 1,
  available  INTEGER NOT NULL DEFAULT 1,
  sort       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_dishes_cat ON dishes(category, sort);

CREATE TABLE IF NOT EXISTS reservations (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  phone      TEXT NOT NULL,
  date       TEXT NOT NULL,
  time       TEXT NOT NULL,
  guests     INTEGER NOT NULL DEFAULT 1,
  type       TEXT NOT NULL DEFAULT 'table',
  comment    TEXT NOT NULL DEFAULT '',
  lang       TEXT NOT NULL DEFAULT 'uz',
  status     TEXT NOT NULL DEFAULT 'new',
  tg_sent    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_res_created ON reservations(created_at DESC);
