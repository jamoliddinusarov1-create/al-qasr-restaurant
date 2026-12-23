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
// Telegram guruhidagi bo'limlar (topic): env kaliti -> guruhdagi nomi.
const TG_TOPICS = { TG_TOPIC_BOOKING: "Bronlar", TG_TOPIC_FEEDBACK: "Murojaatlar" };
// Xabar turlari, hammasi "Murojaatlar" bo'limiga boradi.
// "inquiry" saytdan olib tashlangan, faqat bazadagi eski yozuvlar uchun turibdi.
const FB_KINDS = {
  suggest:   { label: "💡 Taklif" },
  inquiry:   { label: "✉️ Murojaat" },
  complaint: { label: "⚠️ Shikoyat" },
};
const FB_OPEN = ["suggest", "complaint"]; // saytdan qabul qilinadigan turlar
const SESSION_TTL = 30 * 86400 * 1000; // 30 kun

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LOGIN_MAX = 5;                             // bitta IP uchun xato urinishlar soni
const LOGIN_LOCKS = [15 * MIN, HOUR, DAY];       // 1-, 2-, 3-bloklash muddati
const FORM_LIMITS = [["10m", 10, 10 * MIN], ["1d", 60, DAY]]; // har forma uchun, bitta IP
const DUP_WINDOW = MIN;                          // bir xil telefon + forma
const MAX_MEDIA = 25_000_000;
// Ilgari kodda va README'da ochiq turgan parol. Hech qachon qabul qilinmaydi.
const LEAKED_PASSWORDS = ["alqasr2026"];
const isLeaked = pw => LEAKED_PASSWORDS.includes(String(pw));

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

// ---------- cheklovlar (D1: rate_limits, 0004 migratsiyasi) ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Faqat Cloudflare qo'yadigan sarlavha ishlatiladi (X-Forwarded-For ni mijoz soxtalashtira oladi).
// IPv6 da bitta foydalanuvchi butun /64 ga ega, shuning uchun /64 bo'yicha hisoblanadi.
function clientIp(req) {
  const ip = (req.headers.get("CF-Connecting-IP") || "unknown").toLowerCase();
  if (!ip.includes(":")) return ip;
  if (ip.includes(".")) return ip.slice(ip.lastIndexOf(":") + 1); // ::ffff:1.2.3.4
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return full.slice(0, 4).map(x => x.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}
// Bitta SQL so'rovda sanaydi, parallel so'rovlar cheklovni aylanib o'ta olmaydi
async function hit(env, key, windowMs) {
  const now = Date.now();
  if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM rate_limits WHERE reset_at <= ?").bind(now).run();
  return env.DB.prepare(
    `INSERT INTO rate_limits (key,hits,reset_at) VALUES (?1,1,?2)
     ON CONFLICT(key) DO UPDATE SET
       hits = CASE WHEN reset_at <= ?3 THEN 1 ELSE hits + 1 END,
       reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END
     RETURNING hits, reset_at`
  ).bind(key, now + windowMs, now).first();
}
const release = (env, key) => env.DB.prepare("DELETE FROM rate_limits WHERE key = ?").bind(key).run().catch(() => {});
const tooMany = resetAt => {
  const sec = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
  return json({ ok: false, error: "too_many", retry_after: sec }, 429, { "Retry-After": String(sec) });
};
// Ommaviy formalar. Hisoblagich ishlamasa (masalan migratsiya yo'q), bron yo'qolmasligi uchun o'tkazib yuboriladi.
async function formGuard(req, env, form) {
  if (req.headers.get("Sec-Fetch-Site") === "cross-site") return json({ ok: false, error: "forbidden" }, 403);
  if (!env.DB) return null;
  try {
    const ip = clientIp(req);
    for (const [name, max, win] of FORM_LIMITS) {
      const h = await hit(env, `form:${form}:${name}:${ip}`, win);
      if (h.hits > max) return tooMany(h.reset_at);
    }
  } catch (e) { console.error("rate_limit", e); }
  return null;
}
// true = birinchi marta (yoki hisoblagich ishlamadi), false = muddat ichida takror
async function claim(env, key, windowMs) {
  if (!env.DB) return true;
  try { return (await hit(env, key, windowMs)).hits === 1; } catch (e) { console.error("claim", e); return true; }
}
const duplicate = () => json({ ok: false, error: "duplicate", retry_after: DUP_WINDOW / 1000 }, 409);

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
  if (!(await hasSections(env))) return { source: "empty", leader: leaderFrom({}), brands: [], videos: [], vacancies: [] };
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
  };
}

// ---------- telegram ----------
async function tgCall(env, method, init, timeoutMs) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, { method: "POST", ...init, signal: AbortSignal.timeout(timeoutMs) });
    const d = await r.json().catch(() => ({}));
    return { ok: !!(r.ok && d.ok), reason: d.description || (r.ok ? undefined : `http_${r.status}`) };
  } catch (e) {
    // Xato matnida token bo'lishi mumkin, shuning uchun faqat turi qaytariladi
    return { ok: false, reason: e?.name === "TimeoutError" ? "timeout" : "network" };
  }
}
// General bo'limiga hech narsa yuborilmaydi: topic ID si yozilmagan bo'lsa, xabar ketmaydi.
// (1 — General'ning o'zi, shuning uchun u ham qabul qilinmaydi.)
function tgTarget(env, topic) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) return { reason: "not_configured" };
  const tid = Number(env[topic]);
  return Number.isInteger(tid) && tid > 1 ? { tid } : { reason: "topic_not_configured" };
}
async function sendTelegram(env, text, { topic }) {
  const { tid, reason } = tgTarget(env, topic);
  if (!tid) return { ok: false, reason };
  const body = { chat_id: env.TELEGRAM_CHAT_ID, message_thread_id: tid, text, parse_mode: "HTML", disable_web_page_preview: true };
  return tgCall(env, "sendMessage", { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, 8000);
}
async function sendTelegramMedia(env, file, caption, { topic, asDocument = false }) {
  const { tid, reason } = tgTarget(env, topic);
  if (!tid) return { ok: false, reason };
  const mime = file.type || "";
  const method = asDocument ? "sendDocument" : mime.startsWith("image/") ? "sendPhoto" : mime.startsWith("video/") ? "sendVideo" : "sendDocument";
  const field = method === "sendPhoto" ? "photo" : method === "sendVideo" ? "video" : "document";
  const fd = new FormData();
  fd.set("chat_id", env.TELEGRAM_CHAT_ID);
  fd.set("caption", caption);
  fd.set("parse_mode", "HTML");
  fd.set("message_thread_id", String(tid));
  fd.set(field, file, file.name || "media");
  return tgCall(env, method, { body: fd }, 18000);
}

// Baza qatoridan Telegram xabari. Birinchi yuborish ham, qayta yuborish ham shu yerdan o'tadi.
// DIQQAT: applications (vakansiya arizalari) bu yerga QO'SHILMASIN. Nomzodning shaxsiy
// ma'lumotlarini guruh a'zolari ko'rmasligi shart, ariza faqat admin panelda ko'rinadi.
const FORMS = {
  reservations: {
    topic: "TG_TOPIC_BOOKING",
    text: r => [
      `🍽 <b>Yangi bron${r.id ? " #" + r.id : ""} — Al Qasr</b>`,
      `👤 ${htmlEsc(r.name)}`,
      `📞 ${htmlEsc(r.phone)}`,
      `📅 ${r.date.split("-").reverse().join("/")}  ⏰ ${r.time}`,
      `👥 Mehmonlar: ${r.guests}`,
      `🏷 ${TYPES[r.type]}`,
      r.comment ? `💬 ${htmlEsc(r.comment)}` : "",
      `🌐 Til: ${r.lang.toUpperCase()}`,
    ],
  },
  feedback: {
    topic: "TG_TOPIC_FEEDBACK",
    text: r => [
      `${FB_KINDS[r.kind].label} <b>${r.id ? "#" + r.id + " " : ""}— Al Qasr</b>`,
      r.name ? `👤 ${htmlEsc(r.name)}` : "",
      r.phone ? `📞 ${htmlEsc(r.phone)}` : "",
      r.message ? `💬 ${htmlEsc(r.message)}` : "",
      `🌐 ${r.lang.toUpperCase()}`,
    ],
  },
};
// Yozuvni Telegramga yuboradi va tg_sent ni belgilaydi.
// feedback.has_media: 0 = fayl yo'q, 1 = fayl bor, 2 = fayl Telegramga yetib bormagan
async function deliver(env, table, row, file = null) {
  const lock = `tg:${table}:${row.id}`;
  if (row.id && !(await claim(env, lock, MIN))) return { ok: false, reason: "in_progress" };
  const lines = FORMS[table].text(row).filter(Boolean), text = lines.join("\n"), opt = { topic: FORMS[table].topic };
  let tg, mediaLost = false;
  if (row.has_media) {
    // Telegram izohi 1024 belgigacha: uzun matn alohida xabar bo'lib ketadi
    const long = text.length > 1024;
    let media = { ok: false, reason: "no_file" };
    if (file) {
      media = await sendTelegramMedia(env, file, long ? lines[0] : text, opt);
      // Masalan 10 MB dan katta rasm: sendPhoto rad etadi, hujjat sifatida o'tadi
      if (!media.ok && !["timeout", "network", "not_configured", "topic_not_configured"].includes(media.reason))
        media = await sendTelegramMedia(env, file, long ? lines[0] : text, { ...opt, asDocument: true });
    }
    mediaLost = !media.ok;
    tg = media.ok && !long ? media
      : await sendTelegram(env, text + (mediaLost ? "\n📎 Mijoz fayl biriktirgan, lekin fayl yetib kelmadi" : ""), opt);
  } else tg = await sendTelegram(env, text, opt);

  if (!tg.ok) console.error("telegram", table, row.id, tg.reason);
  if (row.id) {
    if (tg.ok) await env.DB.prepare(`UPDATE ${table} SET tg_sent = 1 WHERE id = ?`).bind(row.id).run();
    if (mediaLost) await env.DB.prepare("UPDATE feedback SET has_media = 2 WHERE id = ?").bind(row.id).run();
    await release(env, lock);
  }
  return tg;
}
// Yozuv bazada bo'lsa javob darhol qaytadi, Telegram fonda ketadi.
// Baza bo'lmasa Telegram yagona nusxa, shuning uchun natijasi kutiladi.
async function finishForm(env, ctx, table, row, file) {
  if (row.id) {
    ctx.waitUntil(deliver(env, table, row, file).catch(e => console.error("deliver", e)));
    return json({ ok: true, id: row.id });
  }
  const tg = await deliver(env, table, row, file);
  return tg.ok ? json({ ok: true, id: null }) : json({ ok: false, error: "telegram_failed" }, 502);
}
// Takrorni bloklab, bazaga yozadi. Yozish xato bersa, mijoz darhol qayta urina oladi.
async function saveForm(env, ctx, table, dupKey, row, { db, file = null }) {
  const key = `dup:${table}:${dupKey}`;
  if (!(await claim(env, key, DUP_WINDOW))) return duplicate();
  try {
    return await finishForm(env, ctx, table, db ? { ...row, id: await insertRow(env, table, row) } : row, file);
  } catch (e) {
    if (env.DB) await release(env, key);
    throw e;
  }
}

// ---------- reservation ----------
async function reserve(req, env, ctx) {
  const blocked = await formGuard(req, env, "reserve");
  if (blocked) return blocked;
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

  return saveForm(env, ctx, "reservations", r.phone, r, { db: await hasDb(env) });
}

// ---------- feedback (taklif / shikoyat) ----------
async function feedback(req, env, ctx) {
  const blocked = await formGuard(req, env, "feedback");
  if (blocked) return blocked;
  if (+req.headers.get("Content-Length") > MAX_MEDIA + 100_000) return json({ ok: false, error: "too_large" }, 413);
  const ctype = (req.headers.get("Content-Type") || "").split(";")[0].trim();
  let d = {}, file = null;
  if (ctype === "multipart/form-data") {
    let fd;
    try { fd = await req.formData(); } catch { return json({ ok: false, error: "bad_form" }, 400); }
    d = { kind: fd.get("kind"), name: fd.get("name"), phone: fd.get("phone"), message: fd.get("message"), lang: fd.get("lang"), website: fd.get("website") };
    const f = fd.get("media");
    if (f && typeof f === "object" && f.size) file = f;
  } else {
    try { d = await req.json(); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  }
  if (d.website) return json({ ok: true }); // honeypot
  const kind = FB_OPEN.includes(d.kind) ? d.kind : "suggest";
  const name = str(d.name, 80), message = str(d.message, 1500), lang = LANGS.includes(d.lang) ? d.lang : "uz";
  const phone = d.phone ? (normPhone(d.phone) || str(d.phone, 30)) : "";
  if (message.length < 3 && !file) return json({ ok: false, error: "invalid", fields: ["message"] }, 400);
  if (file && file.size > MAX_MEDIA) return json({ ok: false, error: "too_large" }, 413);

  // Telefon ixtiyoriy: u bo'lmasa takror IP + matn bo'yicha aniqlanadi
  const who = normPhone(phone) || `${clientIp(req)}:${toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(message + (file ? `|${file.name}|${file.size}` : "")))))}`;
  const row = { kind, name, phone, message, has_media: file ? 1 : 0, lang };
  return saveForm(env, ctx, "feedback", `${kind}:${who}`, row, { db: await hasSections(env), file });
}

// ---------- vakansiya ariza (ism, telefon, yosh) ----------
async function vacancyApply(req, env) {
  const blocked = await formGuard(req, env, "apply");
  if (blocked) return blocked;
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

  // Ariza faqat bazaga yoziladi, Telegramga hech qachon yuborilmaydi
  if (!(await hasSections(env))) return json({ ok: false, error: "db_not_ready" }, 503);
  let position = str(d.position, 120);
  if (vacancyId) {
    const v = await env.DB.prepare("SELECT title_uz FROM vacancies WHERE id = ?").bind(vacancyId).first();
    if (v) position = v.title_uz;
  }
  const row = { vacancy_id: vacancyId, position, name, phone, age, lang };
  const key = `dup:applications:${phone}:${vacancyId || ""}`;
  if (!(await claim(env, key, DUP_WINDOW))) return duplicate();
  try {
    return json({ ok: true, id: await insertRow(env, "applications", row) });
  } catch (e) {
    await release(env, key);
    throw e;
  }
}

// ---------- auth ----------
async function bootstrapAdmins(env) {
  // admins jadvali bo'sh bo'lsa, env dan boshlang'ich admin (va super) yaratiladi
  const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM admins").first();
  if (c.n > 0) return true;
  // Secret yo'q (yoki eski ochiq parol) bo'lsa admin yaratilmaydi: standart parol yo'q
  const ap = env.ADMIN_PASSWORD;
  if (!ap || isLeaked(ap)) return false;
  const au = (env.ADMIN_USER || "admin").toLowerCase();
  await env.DB.prepare("INSERT OR IGNORE INTO admins (username,pass_hash,role) VALUES (?,?,?)")
    .bind(au, await hashPassword(ap), "admin").run();
  if (env.SUPERADMIN_USER && env.SUPERADMIN_PASSWORD) {
    await env.DB.prepare("INSERT OR IGNORE INTO admins (username,pass_hash,role) VALUES (?,?,?)")
      .bind(env.SUPERADMIN_USER.toLowerCase(), await hashPassword(env.SUPERADMIN_PASSWORD), "super").run();
  }
  return true;
}
const dropSessions = (env, adminId) => env.DB.prepare("DELETE FROM sessions WHERE admin_id = ?").bind(adminId).run();
// Mavjud bo'lmagan login ham xuddi shuncha vaqt oladi (loginni taxmin qilib bo'lmasin)
const DUMMY_HASH = `pbkdf2$100000$${"0".repeat(32)}$${"0".repeat(64)}`;

async function login(req, env) {
  const notReady = () => json({ ok: false, error: "db_not_ready", hint: "wrangler d1 migrations apply" }, 503);
  if (!(await hasSections(env))) return notReady();
  // Urinish parol tekshirilishidan OLDIN sanaladi. Hisoblagichsiz login ishlamaydi.
  const ip = clientIp(req), key = `login:${ip}`;
  let h;
  try { h = await hit(env, key, LOGIN_LOCKS[0]); } catch (e) { console.error("login_limit", e); return notReady(); }
  if (h.hits > LOGIN_MAX) return tooMany(h.reset_at);

  const res = await checkLogin(req, env);
  if (res.ok || res.status === 503) { // 503 = secret/baza sozlanmagan, bu taxmin emas
    // Faqat shu urinish qaytariladi: to'g'ri kirish oldingi xatolarni o'chirmaydi
    await env.DB.prepare("UPDATE rate_limits SET hits = hits - 1 WHERE key = ? AND hits > 0").bind(key).run();
    return res;
  }
  if (h.hits >= LOGIN_MAX) {
    const n = (await hit(env, `lock:${ip}`, DAY)).hits;
    const until = Date.now() + LOGIN_LOCKS[Math.min(n, LOGIN_LOCKS.length) - 1];
    await env.DB.prepare("UPDATE rate_limits SET reset_at = ? WHERE key = ?").bind(until, key).run();
    console.warn("login_locked", ip, n);
    return tooMany(until);
  }
  await sleep(300 * 2 ** (h.hits - 1)); // 0.3, 0.6, 1.2, 2.4 soniya
  return res;
}
async function checkLogin(req, env) {
  const d = await req.json().catch(() => ({}));
  const username = str(d.username, 60).toLowerCase(), password = String(d.password ?? "");
  if (!username || !password) return json({ ok: false, error: "missing" }, 400);
  if (isLeaked(password)) return json({ ok: false, error: "default_password_blocked" }, 403);

  let role = null, adminId = null, uname = username;
  // 1) env superadmin (har doim ishlaydi, yashirin)
  if (env.SUPERADMIN_USER && env.SUPERADMIN_PASSWORD &&
      timingEqual(username, env.SUPERADMIN_USER.toLowerCase()) && timingEqual(password, env.SUPERADMIN_PASSWORD)) {
    role = "super";
  }
  if (!role) {
    if (!(await bootstrapAdmins(env))) return json({ ok: false, error: "admin_not_configured" }, 503);
    const row = await env.DB.prepare("SELECT * FROM admins WHERE username = ? AND active = 1").bind(username).first();
    let ok = await verifyPassword(password, row ? row.pass_hash : DUMMY_HASH);
    // Bazada hali eski ochiq parol tursa, uni yangi ADMIN_PASSWORD secret bilan almashtirish mumkin
    if (row && !ok && env.ADMIN_PASSWORD && username === (env.ADMIN_USER || "admin").toLowerCase() && timingEqual(password, env.ADMIN_PASSWORD)) {
      for (const old of LEAKED_PASSWORDS) if (await verifyPassword(old, row.pass_hash)) {
        await env.DB.prepare("UPDATE admins SET pass_hash = ? WHERE id = ?").bind(await hashPassword(password), row.id).run();
        await dropSessions(env, row.id);
        ok = true;
      }
    }
    if (row && ok) { role = row.role; adminId = row.id; uname = row.username; }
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
  const url = str(d.url, 500);
  return {
    ...i18nFields(d, ["title"], 140),
    kind: /\.(mp4|webm|mov)([?#]|$)/i.test(url) ? "file" : "link",
    url: /^https?:\/\//i.test(url) ? url : "", duration: str(d.duration, 12),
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
    // Har bo'limga bittadan sinov xabari, natijasi alohida qaytadi
    const topics = await Promise.all(Object.entries(TG_TOPICS).map(async ([topic, name]) => {
      const tg = await sendTelegram(env, `✅ Al Qasr: "${name}" bo'limi ulandi.`, { topic });
      return { name, ok: tg.ok, reason: tg.reason };
    }));
    return json({ ok: true, topics });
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

  // ---- Telegramga qayta yuborish (vakansiya arizalari bundan mustasno) ----
  if ((match = path.match(/^\/api\/admin\/(reservations|feedback)\/(\d+)\/resend$/)) && m === "POST") {
    const row = await env.DB.prepare(`SELECT * FROM ${match[1]} WHERE id = ?`).bind(+match[2]).first();
    if (!row) return json({ ok: false, error: "not_found" }, 404);
    if (row.tg_sent) return json({ ok: false, error: "already_sent" }, 409);
    const tg = await deliver(env, match[1], row);
    return tg.ok ? json({ ok: true }) : json({ ok: false, error: tg.reason === "in_progress" ? "in_progress" : "telegram_failed", reason: tg.reason }, tg.reason === "in_progress" ? 409 : 502);
  }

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

  // ---- settings (rahbar) ----
  if (path === "/api/admin/settings" && m === "GET") return json({ ok: true, settings: await getSettings(env) });
  if (path === "/api/admin/settings" && m === "PUT") {
    const d = await req.json().catch(() => ({}));
    const allowed = ["leader_name", "leader_photo", "leader_role_uz", "leader_role_ru", "leader_role_en",
      "leader_quote_uz", "leader_quote_ru", "leader_quote_en"];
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
      if (username.length < 3 || password.length < 6 || isLeaked(password)) return json({ ok: false, error: "invalid" }, 400);
      if (await env.DB.prepare("SELECT 1 FROM admins WHERE username = ?").bind(username).first()) return json({ ok: false, error: "duplicate" }, 409);
      const id = await insertRow(env, "admins", { username, pass_hash: await hashPassword(password), role, active: 1 });
      return json({ ok: true, id });
    }
    if ((match = path.match(/^\/api\/admin\/admins\/(\d+)$/))) {
      const id = +match[1];
      if (m === "PATCH") {
        const d = await req.json().catch(() => ({}));
        if (isLeaked(d.password)) return json({ ok: false, error: "invalid" }, 400);
        if (typeof d.password === "string" && d.password.length >= 6) {
          await env.DB.prepare("UPDATE admins SET pass_hash = ? WHERE id = ?").bind(await hashPassword(d.password), id).run();
          await dropSessions(env, id); // eski parol bilan ochilgan sessiyalar yopiladi
        }
        if (typeof d.active === "boolean") await env.DB.prepare("UPDATE admins SET active = ? WHERE id = ?").bind(d.active ? 1 : 0, id).run();
        if (d.active === false) await dropSessions(env, id);
        return json({ ok: true });
      }
      if (m === "DELETE") {
        const row = await env.DB.prepare("SELECT role FROM admins WHERE id = ?").bind(id).first();
        if (row?.role === "super") {
          const supers = await env.DB.prepare("SELECT COUNT(*) AS n FROM admins WHERE role = 'super' AND active = 1").first();
          if (supers.n <= 1) return json({ ok: false, error: "last_super" }, 409);
        }
        await env.DB.prepare("DELETE FROM admins WHERE id = ?").bind(id).run();
        await dropSessions(env, id);
        return json({ ok: true });
      }
    }
  }

  return json({ ok: false, error: "not_found" }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    let match;
    try {
      if (path === "/api/menu" && req.method === "GET") return json(await getMenu(env, req), 200, { "Cache-Control": "public, max-age=60" });
      if (path === "/api/content" && req.method === "GET") return json(await getContent(env), 200, { "Cache-Control": "public, max-age=30" });
      if (path === "/api/reserve" && req.method === "POST") return await reserve(req, env, ctx);
      if (path === "/api/feedback" && req.method === "POST") return await feedback(req, env, ctx);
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
