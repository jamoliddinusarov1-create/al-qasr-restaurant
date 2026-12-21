-- Al Qasr: yangi bo'limlar — videolar, vakansiyalar, brendlar, murojaatlar,
-- adminlar (rollar: oddiy admin / yashirin superadmin) va sozlamalar.

-- Videolar (admin yuklaydi: fayl manzili yoki YouTube/Instagram havolasi)
CREATE TABLE IF NOT EXISTS videos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title_uz   TEXT NOT NULL DEFAULT '',
  title_ru   TEXT NOT NULL DEFAULT '',
  title_en   TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL DEFAULT 'link',   -- 'link' (YouTube/Instagram) yoki 'file' (yuklangan)
  url        TEXT NOT NULL DEFAULT '',
  poster     TEXT NOT NULL DEFAULT '',        -- muqova rasmi (/api/img/..)
  duration   TEXT NOT NULL DEFAULT '',
  available  INTEGER NOT NULL DEFAULT 1,
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_videos_sort ON videos(sort, id);

-- Vakansiyalar (bo'sh ish o'rinlari)
CREATE TABLE IF NOT EXISTS vacancies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title_uz   TEXT NOT NULL DEFAULT '',
  title_ru   TEXT NOT NULL DEFAULT '',
  title_en   TEXT NOT NULL DEFAULT '',
  desc_uz    TEXT NOT NULL DEFAULT '',
  desc_ru    TEXT NOT NULL DEFAULT '',
  desc_en    TEXT NOT NULL DEFAULT '',
  employment TEXT NOT NULL DEFAULT 'full',     -- 'full' | 'part'
  salary     TEXT NOT NULL DEFAULT '',
  available  INTEGER NOT NULL DEFAULT 1,
  sort       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vacancies_sort ON vacancies(sort, id);

-- Brendlar / hamkorlar (logolar qatori)
CREATE TABLE IF NOT EXISTS brands (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT '',
  logo TEXT NOT NULL DEFAULT '',   -- rasm manzili (/api/img/..)
  url  TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0
);

-- Sozlamalar (kalit → qiymat): rahbar maydonlari, Yandex xarita va h.k.
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

-- Murojaatlar: taklif / murojaat / shikoyat
CREATE TABLE IF NOT EXISTS feedback (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL DEFAULT 'suggest',   -- suggest | inquiry | complaint
  name       TEXT NOT NULL DEFAULT '',
  phone      TEXT NOT NULL DEFAULT '',
  message    TEXT NOT NULL DEFAULT '',
  has_media  INTEGER NOT NULL DEFAULT 0,
  lang       TEXT NOT NULL DEFAULT 'uz',
  status     TEXT NOT NULL DEFAULT 'new',        -- new | read
  tg_sent    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at DESC);

-- Vakansiya arizalari (ism, telefon, yosh)
CREATE TABLE IF NOT EXISTS applications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  vacancy_id INTEGER,
  position   TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  phone      TEXT NOT NULL DEFAULT '',
  age        INTEGER NOT NULL DEFAULT 0,
  lang       TEXT NOT NULL DEFAULT 'uz',
  status     TEXT NOT NULL DEFAULT 'new',
  tg_sent    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_app_created ON applications(created_at DESC);

-- Adminlar. role='admin' (mijoz) yoki 'super' (egasi, yashirin).
CREATE TABLE IF NOT EXISTS admins (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT NOT NULL UNIQUE,
  pass_hash  TEXT NOT NULL,                      -- pbkdf2$<iter>$<saltHex>$<hashHex>
  role       TEXT NOT NULL DEFAULT 'admin',
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Kirish sessiyalari (token asosida)
CREATE TABLE IF NOT EXISTS sessions (
  token    TEXT PRIMARY KEY,
  admin_id INTEGER,
  role     TEXT NOT NULL DEFAULT 'admin',
  username TEXT NOT NULL DEFAULT '',
  expires  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires);
