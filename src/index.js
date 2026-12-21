// Al Qasr — Cloudflare Worker backend
// - Statik sayt public/ papkasidan beriladi (ASSETS)
// - /api/menu, /api/reserve, /api/content (video/vakansiya/rahbar/brend)
// - /api/feedback (taklif/shikoyat), /api/vacancy-apply (ariza)
// - /api/admin/...  admin API (sessiya tokeni; oddiy admin va yashirin superadmin)

const LANGS = ["uz", "ru", "en"];
const TYPES = { table: "Oddiy stol", family: "Oilaviy xona", vip: "VIP xona", banquet: "Banket / bayram" };
const STATUSES = ["new", "confirmed", "cancelled", "done"];
const TAGS = ["veg", "spicy", "signature"];
const ALLERGENS = ["gluten", "dairy", "egg", "nuts", "fish"];
// Murojaat turlari + Telegram topic (message_thread_id) uchun env kaliti
const FB_KINDS = {
  suggest:   { label: "💡 Taklif",   topic: "TG_TOPIC_SUGGEST" },
  inquiry:   { label: "✉️ Murojaat", topic: "TG_TOPIC_INQUIRY" },
  complaint: { label: "⚠️ Shikoyat", topic: "TG_TOPIC_COMPLAINT" },
};
const SESSION_TTL = 30 * 86400 * 1000; // 30 kun

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
const str = (v, n = 200) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, n);
const htmlEsc = s => String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const parseList = (v, allowed) => {
  try { return (Array.isArray(v) ? v : JSON.parse(v || "[]")).filter(x => allowed.includes(x)); } catch { return []; }
};
const i18nFields = (d, keys, max = 120) => {
  const o = {};
  for (const k of keys) for (const l of LANGS) o[`${k}_${l}`] = str(d[k]?.[l], max);
  return o;
};
const triple = (r, k) => ({ uz: r[`${k}_uz`], ru: r[`${k}_ru`] || r[`${k}_uz`], en: r[`${k}_en`] || r[`${k}_uz`] });

// O'zbekiston raqami -> "+998 90 123 45 67" yoki null
function normPhone(v) {
  let d = String(v ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("998")) d = d.slice(3);
  if (d.length !== 9) return null;
  return `+998 ${d.slice(0, 2)} ${d.slice(2, 5)} ${d.slice(5, 7)} ${d.slice(7)}`;
}

async function hasDb(env) {
  if (!env.DB) return false;
  try { await env.DB.prepare("SELECT 1 FROM dishes LIMIT 1").first(); return true; } catch { return false; }
}
// Yangi jadvallar (0003 migratsiyasi) qo'llanganmi
async function hasSections(env) {
  if (!env.DB) return false;
  try { await env.DB.prepare("SELECT 1 FROM settings LIMIT 1").first(); return true; } catch { return false; }
}

// ---------- parol (PBKDF2) ----------
const te = new TextEncoder();
const toHex = u8 => [...u8].map(b => b.toString(16).padStart(2, "0")).join("");
const fromHex = h => new Uint8Array((h.match(/.{2}/g) || []).map(x => parseInt(x, 16)));
function timingEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function pbkdf2(pw, salt, iter) {
  const key = await crypto.subtle.importKey("raw", te.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, key, 256);
  return toHex(new Uint8Array(bits));
}
// Cloudflare Workers production runtime PBKDF2 ni 100000 iteratsiya bilan cheklaydi
// (lokal dev'da cheklov yo'q). Shundan oshsa, deploy'da server_error chiqadi.
async function hashPassword(pw, iter = 100000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iter}$${toHex(salt)}$${await pbkdf2(pw, salt, iter)}`;
}
async function verifyPassword(pw, stored) {
  const [alg, iterS, saltHex, hashHex] = String(stored).split("$");
  if (alg !== "pbkdf2" || !hashHex) return false;
  return timingEqual(await pbkdf2(pw, fromHex(saltHex), +iterS), hashHex);
}
const randomToken = () => toHex(crypto.getRandomValues(new Uint8Array(32)));

// ---------- menu ----------
function rowToDish(r) {
  return {
    id: r.id, category: r.category, image: r.image,
    name: { uz: r.name_uz, ru: r.name_ru || r.name_uz, en: r.name_en || r.name_uz },
    ingredients: { uz: r.ing_uz, ru: r.ing_ru || r.ing_uz, en: r.ing_en || r.ing_uz },
    portion: r.portion, price: r.price, halal: !!r.halal, available: !!r.available,
    tags: parseList(r.tags, TAGS), allergens: parseList(r.allergens, ALLERGENS), sort: r.sort,
  };
}

async function getMenu(env, req, { all = false } = {}) {
  if (await hasDb(env)) {
    const cats = await env.DB.prepare("SELECT * FROM categories ORDER BY sort, id").all();
    if (cats.results.length) {
      const dishes = await env.DB.prepare(`SELECT * FROM dishes ${all ? "" : "WHERE available = 1"} ORDER BY sort, id`).all();
      return {
        currency: "UZS", source: "d1",
        categories: cats.results.map(c => ({ id: c.id, sort: c.sort, name: { uz: c.name_uz, ru: c.name_ru, en: c.name_en } })),
        dishes: dishes.results.map(rowToDish),
      };
    }
  }
  const r = await env.ASSETS.fetch(new URL("/data/menu.json", req.url));
  const m = await r.json();
  return { ...m, source: "static" };
}

// ---------- content (video / vakansiya / rahbar / brend) ----------
function rowToVideo(r) {
  return { id: r.id, title: triple(r, "title"), kind: r.kind, url: r.url, poster: r.poster, duration: r.duration, available: !!r.available, sort: r.sort };
}
function rowToVacancy(r) {
  return { id: r.id, title: triple(r, "title"), desc: triple(r, "desc"), employment: r.employment, salary: r.salary, available: !!r.available, sort: r.sort };
}
async function getSettings(env) {
  const rows = (await env.DB.prepare("SELECT key, value FROM settings").all()).results;
  const s = {};
  for (const r of rows) s[r.key] = r.value;
  return s;
}
function leaderFrom(s) {
  return {
    name: s.leader_name || "",
    photo: s.leader_photo || "",
    role: { uz: s.leader_role_uz || "", ru: s.leader_role_ru || "", en: s.leader_role_en || "" },
    quote: { uz: s.leader_quote_uz || "", ru: s.leader_quote_ru || "", en: s.leader_quote_en || "" },
  };
}
async function getContent(env, { all = false } = {}) {
  if (!(await hasSections(env))) return { source: "empty", leader: leaderFrom({}), brands: [], videos: [], vacancies: [], settings: {} };
  const where = all ? "" : "WHERE available = 1";
  const [s, brands, videos, vacancies] = await Promise.all([
    getSettings(env),
    env.DB.prepare("SELECT * FROM brands ORDER BY sort, id").all(),
    env.DB.prepare(`SELECT * FROM videos ${where} ORDER BY sort, id`).all(),
    env.DB.prepare(`SELECT * FROM vacancies ${where} ORDER BY sort, id`).all(),
  ]);
  return {
    source: "d1",
    leader: leaderFrom(s),
    brands: brands.results.map(b => ({ id: b.id, name: b.name, logo: b.logo, url: b.url, sort: b.sort })),
    videos: videos.results.map(rowToVideo),
    vacancies: vacancies.results.map(rowToVacancy),
    settings: { yandex_embed: s.yandex_embed || "", yandex_link: s.yandex_link || "", route_link: s.route_link || "" },
  };
}

// ---------- telegram ----------
async function sendTelegram(env, text, { topic } = {}) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) return { ok: false, reason: "not_configured" };
  const body = { chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true };
  const tid = topic && env[topic];
  if (tid) body.message_thread_id = Number(tid);
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok && d.ok, reason: d.description };
}
async function sendTelegramMedia(env, file, caption, { topic } = {}) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) return { ok: false, reason: "not_configured" };
  const mime = file.type || "";
  const method = mime.startsWith("image/") ? "sendPhoto" : mime.startsWith("video/") ? "sendVideo" : "sendDocument";
  const field = method === "sendPhoto" ? "photo" : method === "sendVideo" ? "video" : "document";
  const fd = new FormData();
  fd.set("chat_id", env.TELEGRAM_CHAT_ID);
  fd.set("caption", caption.slice(0, 1024));
  fd.set("parse_mode", "HTML");
  const tid = topic && env[topic];
  if (tid) fd.set("message_thread_id", String(Number(tid)));
  fd.set(field, file, file.name || "media");
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, { method: "POST", body: fd });
  const d = await r.json().catch(() => ({}));
  return { ok: r.ok && d.ok, reason: d.description };
}

// ---------- reservation ----------
async function reserve(req, env) {
  let d;
  try { d = await req.json(); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  if (d.website) return json({ ok: true }); // honeypot

  const r = {
    name: str(d.name, 80), phone: str(d.phone, 30),
    date: str(d.date, 10), time: str(d.time, 5),
    guests: Math.max(1, Math.min(500, parseInt(d.guests, 10) || 1)),
    type: TYPES[d.type] ? d.type : "table",
    comment: str(d.comment, 500), lang: LANGS.includes(d.lang) ? d.lang : "uz",
  };
  const errors = [];
  if (r.name.length < 2) errors.push("name");
  const phone = normPhone(r.phone);
  if (!phone) errors.push("phone"); else r.phone = phone;
  const tash = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const maxD = new Date(Date.now() + 5 * 3600e3 + 366 * 86400e3).toISOString().slice(0, 10);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(r.date) && new Date(r.date + "T00:00:00Z").toISOString().slice(0, 10) === r.date;
  if (!real || r.date < tash || r.date > maxD) errors.push("date");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) || r.time < "09:00" || r.time > "22:30") errors.push("time");
  if (errors.length) return json({ ok: false, error: "invalid", fields: errors }, 400);

  let id = null;
  const db = await hasDb(env);
  if (db) {
    const res = await env.DB.prepare(
      "INSERT INTO reservations (name,phone,date,time,guests,type,comment,lang) VALUES (?,?,?,?,?,?,?,?) RETURNING id"
    ).bind(r.name, r.phone, r.date, r.time, r.guests, r.type, r.comment, r.lang).first();
    id = res?.id ?? null;
  }

  const text = [
    `🍽 <b>Yangi bron${id ? " #" + id : ""} — Al Qasr</b>`,
    `👤 ${htmlEsc(r.name)}`,
    `📞 ${htmlEsc(r.phone)}`,
    `📅 ${r.date.split("-").reverse().join("/")}  ⏰ ${r.time}`,
    `👥 Mehmonlar: ${r.guests}`,
    `🏷 ${TYPES[r.type]}`,
    r.comment ? `💬 ${htmlEsc(r.comment)}` : "",
    `🌐 Til: ${r.lang.toUpperCase()}`,
  ].filter(Boolean).join("\n");

  const tg = await sendTelegram(env, text, { topic: "TG_TOPIC_BOOKING" });
  if (db && id && tg.ok) await env.DB.prepare("UPDATE reservations SET tg_sent = 1 WHERE id = ?").bind(id).run();
  if (!db && tg.reason === "not_configured") return json({ ok: true, demo: true });
  if (!db && !tg.ok) return json({ ok: false, error: "telegram_failed" }, 502);
  return json({ ok: true, id, telegram: tg.ok });
}

// ---------- feedback (taklif / murojaat / shikoyat) ----------
async function feedback(req, env) {
  const ctype = (req.headers.get("Content-Type") || "").split(";")[0].trim();
  let d = {}, file = null;
  if (ctype === "multipart/form-data") {
    const fd = await req.formData();
    d = { kind: fd.get("kind"), name: fd.get("name"), phone: fd.get("phone"), message: fd.get("message"), lang: fd.get("lang"), website: fd.get("website") };
    const f = fd.get("media");
    if (f && typeof f === "object" && f.size) file = f;
  } else {
    try { d = await req.json(); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  }
  if (d.website) return json({ ok: true }); // honeypot
  const kind = FB_KINDS[d.kind] ? d.kind : "suggest";
  const name = str(d.name, 80), message = str(d.message, 1500), lang = LANGS.includes(d.lang) ? d.lang : "uz";
  const phone = d.phone ? (normPhone(d.phone) || str(d.phone, 30)) : "";
  if (message.length < 3 && !file) return json({ ok: false, error: "invalid", fields: ["message"] }, 400);
  if (file && file.size > 25_000_000) return json({ ok: false, error: "too_large" }, 413);

  const db = await hasSections(env);
  let id = null;
  if (db) {
    const res = await env.DB.prepare(
      "INSERT INTO feedback (kind,name,phone,message,has_media,lang) VALUES (?,?,?,?,?,?) RETURNING id"
    ).bind(kind, name, phone, message, file ? 1 : 0, lang).first();
    id = res?.id ?? null;
  }

  const head = [
    `${FB_KINDS[kind].label} <b>#${id ?? ""} — Al Qasr</b>`,
    name ? `👤 ${htmlEsc(name)}` : "",
    phone ? `📞 ${htmlEsc(phone)}` : "",
    message ? `💬 ${htmlEsc(message)}` : "",
    `🌐 ${lang.toUpperCase()}`,
  ].filter(Boolean).join("\n");

  let tg;
  if (file) tg = await sendTelegramMedia(env, file, head, { topic: FB_KINDS[kind].topic });
  else tg = await sendTelegram(env, head, { topic: FB_KINDS[kind].topic });
  if (db && id && tg.ok) await env.DB.prepare("UPDATE feedback SET tg_sent = 1 WHERE id = ?").bind(id).run();

  if (!db && tg.reason === "not_configured") return json({ ok: true, demo: true });
  if (!db && !tg.ok) return json({ ok: false, error: "telegram_failed" }, 502);
  return json({ ok: true, id, telegram: tg.ok });
}

// ---------- vakansiya ariza (ism, telefon, yosh) ----------
async function vacancyApply(req, env) {
  let d;
  try { d = await req.json(); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  if (d.website) return json({ ok: true }); // honeypot
  const name = str(d.name, 80), lang = LANGS.includes(d.lang) ? d.lang : "uz";
  const age = Math.max(0, Math.min(99, parseInt(d.age, 10) || 0));
  const phone = normPhone(d.phone);
  const vacancyId = parseInt(d.vacancy_id, 10) || null;
  const errors = [];
  if (name.length < 2) errors.push("name");
  if (!phone) errors.push("phone");
  if (age < 14 || age > 80) errors.push("age");
  if (errors.length) return json({ ok: false, error: "invalid", fields: errors }, 400);

  let position = str(d.position, 120);
  const db = await hasSections(env);
  if (db && vacancyId) {
    const v = await env.DB.prepare("SELECT title_uz FROM vacancies WHERE id = ?").bind(vacancyId).first();
    if (v) position = v.title_uz;
  }
  let id = null;
  if (db) {
    const res = await env.DB.prepare(
      "INSERT INTO applications (vacancy_id,position,name,phone,age,lang) VALUES (?,?,?,?,?,?) RETURNING id"
    ).bind(vacancyId, position, name, phone, age, lang).first();
    id = res?.id ?? null;
  }

  const text = [
    `🧑‍🍳 <b>Yangi ariza${id ? " #" + id : ""} — Al Qasr</b>`,
    position ? `📌 Lavozim: ${htmlEsc(position)}` : "",
    `👤 ${htmlEsc(name)}`,
    `📞 ${htmlEsc(phone)}`,
    `🎂 Yosh: ${age}`,
    `🌐 ${lang.toUpperCase()}`,
  ].filter(Boolean).join("\n");

  const tg = await sendTelegram(env, text, { topic: "TG_TOPIC_VACANCY" });
  if (db && id && tg.ok) await env.DB.prepare("UPDATE applications SET tg_sent = 1 WHERE id = ?").bind(id).run();
  if (!db && tg.reason === "not_configured") return json({ ok: true, demo: true });
  if (!db && !tg.ok) return json({ ok: false, error: "telegram_failed" }, 502);
  return json({ ok: true, id, telegram: tg.ok });
}

// ---------- auth ----------
async function bootstrapAdmins(env) {
  // admins jadvali bo'sh bo'lsa, env dan boshlang'ich admin (va super) yaratiladi
  const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM admins").first();
  if (c.n > 0) return;
  const au = (env.ADMIN_USER || "admin").toLowerCase();
  const ap = env.ADMIN_PASSWORD || "alqasr2026";
  await env.DB.prepare("INSERT OR IGNORE INTO admins (username,pass_hash,role) VALUES (?,?,?)")
    .bind(au, await hashPassword(ap), "admin").run();
  if (env.SUPERADMIN_USER && env.SUPERADMIN_PASSWORD) {
    await env.DB.prepare("INSERT OR IGNORE INTO admins (username,pass_hash,role) VALUES (?,?,?)")
      .bind(env.SUPERADMIN_USER.toLowerCase(), await hashPassword(env.SUPERADMIN_PASSWORD), "super").run();
  }
}
async function login(req, env) {
  if (!(await hasSections(env))) return json({ ok: false, error: "db_not_ready", hint: "wrangler d1 migrations apply" }, 503);
  const d = await req.json().catch(() => ({}));
  const username = str(d.username, 60).toLowerCase(), password = String(d.password ?? "");
  if (!username || !password) return json({ ok: false, error: "missing" }, 400);

  let role = null, adminId = null, uname = username;
  // 1) env superadmin (har doim ishlaydi, yashirin)
  if (env.SUPERADMIN_USER && env.SUPERADMIN_PASSWORD &&
      timingEqual(username, env.SUPERADMIN_USER.toLowerCase()) && timingEqual(password, env.SUPERADMIN_PASSWORD)) {
    role = "super";
  }
  if (!role) {
    await bootstrapAdmins(env);
    const row = await env.DB.prepare("SELECT * FROM admins WHERE username = ? AND active = 1").bind(username).first();
    if (row && await verifyPassword(password, row.pass_hash)) { role = row.role; adminId = row.id; uname = row.username; }
    // legacy: DB da yo'q bo'lsa, env ADMIN_PASSWORD
    else if (!row && timingEqual(username, (env.ADMIN_USER || "admin").toLowerCase()) && env.ADMIN_PASSWORD && timingEqual(password, env.ADMIN_PASSWORD)) {
      role = "admin";
    }
  }
  if (!role) return json({ ok: false, error: "bad_credentials" }, 401);

  const token = randomToken(), expires = Date.now() + SESSION_TTL;
  await env.DB.prepare("INSERT INTO sessions (token,admin_id,role,username,expires) VALUES (?,?,?,?,?)")
    .bind(token, adminId, role, uname, expires).run();
  // eski sessiyalarni tozalash (fon)
  await env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(Date.now()).run().catch(() => {});
  return json({ ok: true, token, role, username: uname });
}
async function auth(req, env) {
  const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok) return null;
  if (await hasSections(env)) {
    const s = await env.DB.prepare("SELECT role, username, expires FROM sessions WHERE token = ?").bind(tok).first();
    if (s && s.expires > Date.now()) return { role: s.role, username: s.username };
  }
  // legacy: Bearer == ADMIN_PASSWORD
  if (env.ADMIN_PASSWORD && timingEqual(tok, env.ADMIN_PASSWORD)) return { role: "admin", username: "admin" };
  return null;
}

// ---------- admin ----------
function dishFields(d) {
  return {
    category: str(d.category, 30),
    name_uz: str(d.name?.uz, 120), name_ru: str(d.name?.ru, 120), name_en: str(d.name?.en, 120),
    ing_uz: str(d.ingredients?.uz, 400), ing_ru: str(d.ingredients?.ru, 400), ing_en: str(d.ingredients?.en, 400),
    portion: str(d.portion, 30), price: Math.max(0, parseInt(d.price, 10) || 0),
    image: str(d.image, 300), tags: JSON.stringify(parseList(d.tags, TAGS)),
    allergens: JSON.stringify(parseList(d.allergens, ALLERGENS)),
    halal: d.halal === false ? 0 : 1, available: d.available === false ? 0 : 1,
    sort: parseInt(d.sort, 10) || 0,
  };
}
function videoFields(d) {
  return {
    ...i18nFields(d, ["title"], 140),
    kind: d.kind === "file" ? "file" : "link",
    url: str(d.url, 500), poster: str(d.poster, 300), duration: str(d.duration, 12),
    available: d.available === false ? 0 : 1, sort: parseInt(d.sort, 10) || 0,
  };
}
function vacancyFields(d) {
  return {
    ...i18nFields(d, ["title"], 140), ...i18nFields(d, ["desc"], 600),
    employment: d.employment === "part" ? "part" : "full",
    salary: str(d.salary, 60), available: d.available === false ? 0 : 1, sort: parseInt(d.sort, 10) || 0,
  };
}
async function insertRow(env, table, f) {
  const keys = Object.keys(f);
  const r = await env.DB.prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")}) RETURNING id`)
    .bind(...keys.map(k => f[k])).first();
  return r.id;
}
async function updateRow(env, table, id, f) {
  const keys = Object.keys(f);
  await env.DB.prepare(`UPDATE ${table} SET ${keys.map(k => k + " = ?").join(", ")} WHERE id = ?`)
    .bind(...keys.map(k => f[k]), id).run();
}

async function admin(req, env, path) {
  const who = await auth(req, env);
  if (!who) return json({ ok: false, error: "unauthorized" }, 401);
  const m = req.method;
  let match;

  // login/logout/me sessiyadan oldin tekshiriladi (auth bo'lgach)
  if (path === "/api/admin/me") return json({ ok: true, role: who.role, username: who.username });
  if (path === "/api/admin/logout" && m === "POST") {
    const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (await hasSections(env)) await env.DB.prepare("DELETE FROM sessions WHERE token = ?").bind(tok).run().catch(() => {});
    return json({ ok: true });
  }

  if (!(await hasDb(env))) return json({ ok: false, error: "db_not_ready", hint: "wrangler d1 migrations apply" }, 503);
  const sections = await hasSections(env);

  if (path === "/api/admin/ping") return json({ ok: true, role: who.role, sections, telegram: !!(env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT_ID) });
  if (path === "/api/admin/telegram-test" && m === "POST") {
    const tg = await sendTelegram(env, "✅ Al Qasr: Telegram bot ulandi.");
    return json({ ok: tg.ok, reason: tg.reason });
  }

  // ---- reservations ----
  if (path === "/api/admin/reservations" && m === "GET") {
    const status = new URL(req.url).searchParams.get("status");
    const sql = STATUSES.includes(status)
      ? env.DB.prepare("SELECT * FROM reservations WHERE status = ? ORDER BY id DESC LIMIT 300").bind(status)
      : env.DB.prepare("SELECT * FROM reservations ORDER BY id DESC LIMIT 300");
    return json({ ok: true, reservations: (await sql.all()).results });
  }
  if ((match = path.match(/^\/api\/admin\/reservations\/(\d+)$/))) {
    const id = +match[1];
    if (m === "PATCH") {
      const d = await req.json().catch(() => ({}));
      if (!STATUSES.includes(d.status)) return json({ ok: false, error: "bad_status" }, 400);
      await env.DB.prepare("UPDATE reservations SET status = ? WHERE id = ?").bind(d.status, id).run();
      return json({ ok: true });
    }
    if (m === "DELETE") { await env.DB.prepare("DELETE FROM reservations WHERE id = ?").bind(id).run(); return json({ ok: true }); }
  }

  // ---- rasm yuklash (D1 BLOB) ----
  if (path === "/api/admin/images" && m === "POST") {
    const type = (req.headers.get("Content-Type") || "").split(";")[0].trim();
    if (!["image/jpeg", "image/png", "image/webp"].includes(type)) return json({ ok: false, error: "bad_type" }, 400);
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return json({ ok: false, error: "empty" }, 400);
    if (buf.byteLength > 1_500_000) return json({ ok: false, error: "too_large" }, 413);
    const r = await env.DB.prepare("INSERT INTO images (mime, data, size) VALUES (?, ?, ?) RETURNING id").bind(type, buf, buf.byteLength).first();
    return json({ ok: true, id: r.id, url: `/api/img/${r.id}` });
  }

  // ---- categories ----
  if (path === "/api/admin/categories" && m === "POST") {
    const d = await req.json().catch(() => ({}));
    const n = { uz: str(d.name?.uz, 60), ru: str(d.name?.ru, 60), en: str(d.name?.en, 60) };
    if (!n.uz) return json({ ok: false, error: "name_required" }, 400);
    let base = n.uz.toLowerCase().replace(/[‘’ʻʼ'`]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "bolim";
    let id = base, i = 2;
    while (await env.DB.prepare("SELECT 1 FROM categories WHERE id = ?").bind(id).first()) id = `${base}-${i++}`;
    const dup = await env.DB.prepare("SELECT id FROM categories WHERE lower(name_uz) = lower(?)").bind(n.uz).first();
    if (dup) return json({ ok: false, error: "duplicate_name" }, 409);
    const sort = Number.isFinite(+d.sort) && d.sort !== "" && d.sort != null ? +d.sort
      : ((await env.DB.prepare("SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM categories").first()).s);
    await env.DB.prepare("INSERT INTO categories (id,name_uz,name_ru,name_en,sort) VALUES (?,?,?,?,?)").bind(id, n.uz, n.ru || n.uz, n.en || n.uz, sort).run();
    return json({ ok: true, id });
  }
  if ((match = path.match(/^\/api\/admin\/categories\/([a-z0-9-]+)$/))) {
    const id = match[1];
    if (m === "PUT") {
      const d = await req.json().catch(() => ({}));
      const n = { uz: str(d.name?.uz, 60), ru: str(d.name?.ru, 60), en: str(d.name?.en, 60) };
      if (!n.uz) return json({ ok: false, error: "name_required" }, 400);
      await env.DB.prepare("UPDATE categories SET name_uz = ?, name_ru = ?, name_en = ?, sort = ? WHERE id = ?").bind(n.uz, n.ru || n.uz, n.en || n.uz, parseInt(d.sort, 10) || 0, id).run();
      return json({ ok: true });
    }
    if (m === "DELETE") {
      const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM dishes WHERE category = ?").bind(id).first();
      if (c.n > 0) return json({ ok: false, error: "category_not_empty", count: c.n }, 409);
      await env.DB.prepare("DELETE FROM categories WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
  }

  // ---- menu / dishes ----
  if (path === "/api/admin/menu" && m === "GET") return json({ ok: true, ...(await getMenu(env, req, { all: true })) });
  if (path === "/api/admin/dishes" && m === "POST") {
    const f = dishFields(await req.json().catch(() => ({})));
    if (!f.name_uz || !f.category) return json({ ok: false, error: "invalid" }, 400);
    if (!(await env.DB.prepare("SELECT 1 FROM categories WHERE id = ?").bind(f.category).first())) return json({ ok: false, error: "no_category" }, 400);
    return json({ ok: true, id: await insertRow(env, "dishes", f) });
  }
  if ((match = path.match(/^\/api\/admin\/dishes\/(\d+)$/))) {
    const id = +match[1];
    if (m === "PUT") {
      const f = dishFields(await req.json().catch(() => ({})));
      if (!f.name_uz || !f.category) return json({ ok: false, error: "invalid" }, 400);
      await updateRow(env, "dishes", id, f); return json({ ok: true });
    }
    if (m === "PATCH") {
      const d = await req.json().catch(() => ({}));
      if (typeof d.available === "boolean") await env.DB.prepare("UPDATE dishes SET available = ? WHERE id = ?").bind(d.available ? 1 : 0, id).run();
      if (d.price !== undefined) await env.DB.prepare("UPDATE dishes SET price = ? WHERE id = ?").bind(Math.max(0, parseInt(d.price, 10) || 0), id).run();
      return json({ ok: true });
    }
    if (m === "DELETE") { await env.DB.prepare("DELETE FROM dishes WHERE id = ?").bind(id).run(); return json({ ok: true }); }
  }

  // Quyidagi bo'limlar 0003 migratsiyasini talab qiladi
  if (path.match(/^\/api\/admin\/(content|videos|vacancies|brands|settings|feedback|applications|admins)/) && !sections)
    return json({ ok: false, error: "db_not_ready", hint: "wrangler d1 migrations apply" }, 503);

  // ---- content (admin ko'rinishi: hammasi) ----
  if (path === "/api/admin/content" && m === "GET") return json({ ok: true, ...(await getContent(env, { all: true })) });

  // ---- videos ----
  if (path === "/api/admin/videos" && m === "POST") {
    const f = videoFields(await req.json().catch(() => ({})));
    if (!f.title_uz || !f.url) return json({ ok: false, error: "invalid" }, 400);
    return json({ ok: true, id: await insertRow(env, "videos", f) });
  }
  if ((match = path.match(/^\/api\/admin\/videos\/(\d+)$/))) {
    const id = +match[1];
    if (m === "PUT") { const f = videoFields(await req.json().catch(() => ({}))); if (!f.title_uz || !f.url) return json({ ok: false, error: "invalid" }, 400); await updateRow(env, "videos", id, f); return json({ ok: true }); }
    if (m === "DELETE") { await env.DB.prepare("DELETE FROM videos WHERE id = ?").bind(id).run(); return json({ ok: true }); }
  }

  // ---- vacancies ----
  if (path === "/api/admin/vacancies" && m === "POST") {
    const f = vacancyFields(await req.json().catch(() => ({})));
    if (!f.title_uz) return json({ ok: false, error: "invalid" }, 400);
    return json({ ok: true, id: await insertRow(env, "vacancies", f) });
  }
  if ((match = path.match(/^\/api\/admin\/vacancies\/(\d+)$/))) {
    const id = +match[1];
    if (m === "PUT") { const f = vacancyFields(await req.json().catch(() => ({}))); if (!f.title_uz) return json({ ok: false, error: "invalid" }, 400); await updateRow(env, "vacancies", id, f); return json({ ok: true }); }
    if (m === "DELETE") { await env.DB.prepare("DELETE FROM vacancies WHERE id = ?").bind(id).run(); return json({ ok: true }); }
  }

  // ---- brands ----
  if (path === "/api/admin/brands" && m === "POST") {
    const d = await req.json().catch(() => ({}));
    const f = { name: str(d.name, 80), logo: str(d.logo, 300), url: str(d.url, 300), sort: parseInt(d.sort, 10) || 0 };
    if (!f.logo && !f.name) return json({ ok: false, error: "invalid" }, 400);
    return json({ ok: true, id: await insertRow(env, "brands", f) });
  }
  if ((match = path.match(/^\/api\/admin\/brands\/(\d+)$/))) {
    const id = +match[1];
    if (m === "PUT") { const d = await req.json().catch(() => ({})); await updateRow(env, "brands", id, { name: str(d.name, 80), logo: str(d.logo, 300), url: str(d.url, 300), sort: parseInt(d.sort, 10) || 0 }); return json({ ok: true }); }
    if (m === "DELETE") { await env.DB.prepare("DELETE FROM brands WHERE id = ?").bind(id).run(); return json({ ok: true }); }
  }

  // ---- settings (rahbar + yandex) ----
  if (path === "/api/admin/settings" && m === "GET") return json({ ok: true, settings: await getSettings(env) });
  if (path === "/api/admin/settings" && m === "PUT") {
    const d = await req.json().catch(() => ({}));
    const allowed = ["leader_name", "leader_photo", "leader_role_uz", "leader_role_ru", "leader_role_en",
      "leader_quote_uz", "leader_quote_ru", "leader_quote_en", "yandex_embed", "yandex_link", "route_link"];
    const stmts = [];
    for (const k of allowed) if (k in d) stmts.push(env.DB.prepare("INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(k, str(d[k], 600)));
    if (stmts.length) await env.DB.batch(stmts);
    return json({ ok: true });
  }

  // ---- feedback (murojaatlar) ----
  if (path === "/api/admin/feedback" && m === "GET") {
    const rows = (await env.DB.prepare("SELECT * FROM feedback ORDER BY id DESC LIMIT 300").all()).results;
    return json({ ok: true, feedback: rows });
  }
  if ((match = path.match(/^\/api\/admin\/feedback\/(\d+)$/))) {
    const id = +match[1];
    if (m === "PATCH") { const d = await req.json().catch(() => ({})); await env.DB.prepare("UPDATE feedback SET status = ? WHERE id = ?").bind(d.status === "read" ? "read" : "new", id).run(); return json({ ok: true }); }
    if (m === "DELETE") { await env.DB.prepare("DELETE FROM feedback WHERE id = ?").bind(id).run(); return json({ ok: true }); }
  }

  // ---- applications (vakansiya arizalari) ----
  if (path === "/api/admin/applications" && m === "GET") {
    const rows = (await env.DB.prepare("SELECT * FROM applications ORDER BY id DESC LIMIT 300").all()).results;
    return json({ ok: true, applications: rows });
  }
  if ((match = path.match(/^\/api\/admin\/applications\/(\d+)$/))) {
    const id = +match[1];
    if (m === "PATCH") { const d = await req.json().catch(() => ({})); await env.DB.prepare("UPDATE applications SET status = ? WHERE id = ?").bind(d.status === "read" ? "read" : "new", id).run(); return json({ ok: true }); }
    if (m === "DELETE") { await env.DB.prepare("DELETE FROM applications WHERE id = ?").bind(id).run(); return json({ ok: true }); }
  }

  // ---- admins (FAQAT superadmin) ----
  if (path.startsWith("/api/admin/admins")) {
    if (who.role !== "super") return json({ ok: false, error: "forbidden" }, 403);
    if (path === "/api/admin/admins" && m === "GET") {
      const rows = (await env.DB.prepare("SELECT id, username, role, active, created_at FROM admins ORDER BY id").all()).results;
      return json({ ok: true, admins: rows });
    }
    if (path === "/api/admin/admins" && m === "POST") {
      const d = await req.json().catch(() => ({}));
      const username = str(d.username, 60).toLowerCase().replace(/[^a-z0-9_.-]/g, "");
      const password = String(d.password ?? "");
      const role = d.role === "super" ? "super" : "admin";
      if (username.length < 3 || password.length < 6) return json({ ok: false, error: "invalid" }, 400);
      if (await env.DB.prepare("SELECT 1 FROM admins WHERE username = ?").bind(username).first()) return json({ ok: false, error: "duplicate" }, 409);
      const id = await insertRow(env, "admins", { username, pass_hash: await hashPassword(password), role, active: 1 });
      return json({ ok: true, id });
    }
    if ((match = path.match(/^\/api\/admin\/admins\/(\d+)$/))) {
      const id = +match[1];
      if (m === "PATCH") {
        const d = await req.json().catch(() => ({}));
        if (typeof d.password === "string" && d.password.length >= 6) await env.DB.prepare("UPDATE admins SET pass_hash = ? WHERE id = ?").bind(await hashPassword(d.password), id).run();
        if (typeof d.active === "boolean") await env.DB.prepare("UPDATE admins SET active = ? WHERE id = ?").bind(d.active ? 1 : 0, id).run();
        return json({ ok: true });
      }
      if (m === "DELETE") {
        const row = await env.DB.prepare("SELECT role FROM admins WHERE id = ?").bind(id).first();
        if (row?.role === "super") {
          const supers = await env.DB.prepare("SELECT COUNT(*) AS n FROM admins WHERE role = 'super' AND active = 1").first();
          if (supers.n <= 1) return json({ ok: false, error: "last_super" }, 409);
        }
        await env.DB.prepare("DELETE FROM admins WHERE id = ?").bind(id).run();
        return json({ ok: true });
      }
    }
  }

  return json({ ok: false, error: "not_found" }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    let match;
    try {
      if (path === "/api/menu" && req.method === "GET") return json(await getMenu(env, req), 200, { "Cache-Control": "public, max-age=60" });
      if (path === "/api/content" && req.method === "GET") return json(await getContent(env), 200, { "Cache-Control": "public, max-age=30" });
      if (path === "/api/reserve" && req.method === "POST") return await reserve(req, env);
      if (path === "/api/feedback" && req.method === "POST") return await feedback(req, env);
      if (path === "/api/vacancy-apply" && req.method === "POST") return await vacancyApply(req, env);
      if (path === "/api/admin/login" && req.method === "POST") return await login(req, env);
      if ((match = path.match(/^\/api\/img\/(\d+)$/)) && req.method === "GET") {
        if (!(await hasDb(env))) return new Response("Not found", { status: 404 });
        const img = await env.DB.prepare("SELECT mime, data FROM images WHERE id = ?").bind(+match[1]).first();
        if (!img) return new Response("Not found", { status: 404 });
        return new Response(new Uint8Array(img.data), { headers: { "Content-Type": img.mime, "Cache-Control": "public, max-age=31536000, immutable" } });
      }
      if (path === "/api/health") return json({ ok: true, v: 4, binding: !!env.DB, db: await hasDb(env), sections: await hasSections(env), telegram: !!(env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT_ID) });
      if (path.startsWith("/api/admin")) return await admin(req, env, path);
      if (path.startsWith("/api/")) return json({ ok: false, error: "not_found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ ok: false, error: "server_error" }, 500);
    }
    return env.ASSETS.fetch(req);
  },
};
