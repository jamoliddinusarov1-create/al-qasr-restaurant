-- Xavfsizlik: urinishlar hisoblagichi (login bloklash, forma cheklovi, dublikat).
-- Yozuvlar vaqtinchalik: reset_at o'tgach Worker o'zi tozalaydi.
CREATE TABLE IF NOT EXISTS rate_limits (
  key      TEXT PRIMARY KEY,             -- masalan: login:1.2.3.4
  hits     INTEGER NOT NULL DEFAULT 0,
  reset_at INTEGER NOT NULL DEFAULT 0    -- ms (Date.now())
);
CREATE INDEX IF NOT EXISTS idx_rate_reset ON rate_limits(reset_at);

-- Eski standart parol bilan ochilgan bo'lishi mumkin bo'lgan sessiyalarni yopish.
-- Hamma adminlar bir marta qayta kiradi; boshqa ma'lumotga tegilmaydi.
DELETE FROM sessions;
