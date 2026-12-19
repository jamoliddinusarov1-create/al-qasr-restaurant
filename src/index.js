// Al Qasr — Cloudflare Worker backend
// - Statik sayt public/ papkasidan beriladi (ASSETS)
// - /api/menu          GET   menyu (D1 dan, bo'lmasa public/data/menu.json dan)
// - /api/reserve       POST  bron: D1 ga yoziladi va Telegram botga yuboriladi
// - /api/admin/...     admin API (Authorization: Bearer <ADMIN_PASSWORD>)

const LANGS = ["uz", "ru", "en"];
const TYPES = { table: "Oddiy stol", family: "Oilaviy xona", vip: "VIP xona", banquet: "Banket / bayram" };
const STATUSES = ["new", "confirmed", "cancelled", "done"];
const TAGS = ["veg", "spicy", "signature"];
const ALLERGENS = ["gluten", "dairy", "egg", "nuts", "fish"];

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

async function hasDb(env) {
  if (!env.DB) return false;
  try { await env.DB.prepare("SELECT 1 FROM dishes LIMIT 1").first(); return true; } catch { return false; }
}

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
  // Baza hali sozlanmagan bo'lsa: statik fayl
  const r = await env.ASSETS.fetch(new URL("/data/menu.json", req.url));
  const m = await r.json();
  return { ...m, source: "static" };
}

// ---------- telegram ----------
async function sendTelegram(env, text) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) return { ok: false, reason: "not_configured" };
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok && body.ok, reason: body.description };
}

// ---------- reservation ----------
async function reserve(req, env) {
  let d;
  try { d = await req.json(); } catch { return json({ ok: false, error: "bad_json" }, 400); }
  if (d.website) return json({ ok: true }); // bot tuzog'i (honeypot)

  const r = {
    name: str(d.name, 80), phone: str(d.phone, 30),
    date: str(d.date, 10), time: str(d.time, 5),
    guests: Math.max(1, Math.min(500, parseInt(d.guests, 10) || 1)),
    type: TYPES[d.type] ? d.type : "table",
    comment: str(d.comment, 500), lang: LANGS.includes(d.lang) ? d.lang : "uz",
  };
  const errors = [];
  if (r.name.length < 2) errors.push("name");
  // O'zbekiston raqami: +998 va 9 ta raqam -> "+998 90 123 45 67"
  let pd = r.phone.replace(/\D/g, "");
  if (pd.length === 12 && pd.startsWith("998")) pd = pd.slice(3);
  if (pd.length !== 9) errors.push("phone");
  else r.phone = `+998 ${pd.slice(0, 2)} ${pd.slice(2, 5)} ${pd.slice(5, 7)} ${pd.slice(7)}`;
  // Sana: bugundan (Toshkent vaqti, UTC+5) 1 yilgacha
  const tash = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  const maxD = new Date(Date.now() + 5 * 3600e3 + 366 * 86400e3).toISOString().slice(0, 10);
  const real = /^\d{4}-\d{2}-\d{2}$/.test(r.date) && new Date(r.date + "T00:00:00Z").toISOString().slice(0, 10) === r.date;
  if (!real || r.date < tash || r.date > maxD) errors.push("date");
  // Vaqt: 24 soatlik, bron 09:00 – 22:30 oralig'ida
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

  const tg = await sendTelegram(env, text);
  if (db && id && tg.ok) await env.DB.prepare("UPDATE reservations SET tg_sent = 1 WHERE id = ?").bind(id).run();

  // Na baza, na Telegram sozlanmagan: demo rejim
  if (!db && tg.reason === "not_configured") return json({ ok: true, demo: true });
  if (!db && !tg.ok) return json({ ok: false, error: "telegram_failed" }, 502);
  return json({ ok: true, id, telegram: tg.ok });
}

// ---------- admin ----------
function authorized(req, env) {
  const pass = env.ADMIN_PASSWORD || "";
  const got = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!pass || got.length !== pass.length) return false;
  let diff = 0;
  for (let i = 0; i < pass.length; i++) diff |= pass.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

function dishFields(d) {
  const f = {
    category: str(d.category, 30),
    name_uz: str(d.name?.uz, 120), name_ru: str(d.name?.ru, 120), name_en: str(d.name?.en, 120),
    ing_uz: str(d.ingredients?.uz, 400), ing_ru: str(d.ingredients?.ru, 400), ing_en: str(d.ingredients?.en, 400),
    portion: str(d.portion, 30), price: Math.max(0, parseInt(d.price, 10) || 0),
    image: str(d.image, 300), tags: JSON.stringify(parseList(d.tags, TAGS)),
    allergens: JSON.stringify(parseList(d.allergens, ALLERGENS)),
    halal: d.halal === false ? 0 : 1, available: d.available === false ? 0 : 1,
    sort: parseInt(d.sort, 10) || 0,
  };
  return f;
}

async function admin(req, env, path) {
  if (!authorized(req, env)) return json({ ok: false, error: "unauthorized" }, 401);
  if (!(await hasDb(env))) return json({ ok: false, error: "db_not_ready", hint: "npm run setup" }, 503);
  const m = req.method;
  let match;

  if (path === "/api/admin/ping") return json({ ok: true, telegram: !!(env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT_ID) });

  if (path === "/api/admin/telegram-test" && m === "POST") {
    const tg = await sendTelegram(env, "✅ Al Qasr: Telegram bot ulandi. Bron xabarlari shu yerga keladi.");
    return json({ ok: tg.ok, reason: tg.reason });
  }

  if (path === "/api/admin/reservations" && m === "GET") {
    const url = new URL(req.url);
    const status = url.searchParams.get("status");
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
    if (m === "DELETE") {
      await env.DB.prepare("DELETE FROM reservations WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
  }

  // ---- rasm yuklash ----
  if (path === "/api/admin/images" && m === "POST") {
    const type = (req.headers.get("Content-Type") || "").split(";")[0].trim();
    if (!["image/jpeg", "image/png", "image/webp"].includes(type)) return json({ ok: false, error: "bad_type" }, 400);
    const buf = await req.arrayBuffer();
    if (!buf.byteLength) return json({ ok: false, error: "empty" }, 400);
    if (buf.byteLength > 1_500_000) return json({ ok: false, error: "too_large" }, 413);
    const r = await env.DB.prepare("INSERT INTO images (mime, data, size) VALUES (?, ?, ?) RETURNING id")
      .bind(type, buf, buf.byteLength).first();
    return json({ ok: true, id: r.id, url: `/api/img/${r.id}` });
  }

  // ---- bo'limlar ----
  if (path === "/api/admin/categories" && m === "POST") {
    const d = await req.json().catch(() => ({}));
    const n = { uz: str(d.name?.uz, 60), ru: str(d.name?.ru, 60), en: str(d.name?.en, 60) };
    if (!n.uz) return json({ ok: false, error: "name_required" }, 400);
    // id: o'zbekcha nomdan lotin harflari (masalan "Milliy taomlar" -> "milliy-taomlar")
    let base = n.uz.toLowerCase().replace(/[‘’ʻʼ'`]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "bolim";
    let id = base, i = 2;
    while (await env.DB.prepare("SELECT 1 FROM categories WHERE id = ?").bind(id).first()) id = `${base}-${i++}`;
    const dup = await env.DB.prepare("SELECT id FROM categories WHERE lower(name_uz) = lower(?)").bind(n.uz).first();
    if (dup) return json({ ok: false, error: "duplicate_name" }, 409);
    const sort = Number.isFinite(+d.sort) && d.sort !== "" && d.sort != null ? +d.sort
      : ((await env.DB.prepare("SELECT COALESCE(MAX(sort), -1) + 1 AS s FROM categories").first()).s);
    await env.DB.prepare("INSERT INTO categories (id,name_uz,name_ru,name_en,sort) VALUES (?,?,?,?,?)")
      .bind(id, n.uz, n.ru || n.uz, n.en || n.uz, sort).run();
    return json({ ok: true, id });
  }
  if ((match = path.match(/^\/api\/admin\/categories\/([a-z0-9-]+)$/))) {
    const id = match[1];
    if (m === "PUT") {
      const d = await req.json().catch(() => ({}));
      const n = { uz: str(d.name?.uz, 60), ru: str(d.name?.ru, 60), en: str(d.name?.en, 60) };
      if (!n.uz) return json({ ok: false, error: "name_required" }, 400);
      await env.DB.prepare("UPDATE categories SET name_uz = ?, name_ru = ?, name_en = ?, sort = ? WHERE id = ?")
        .bind(n.uz, n.ru || n.uz, n.en || n.uz, parseInt(d.sort, 10) || 0, id).run();
      return json({ ok: true });
    }
    if (m === "DELETE") {
      const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM dishes WHERE category = ?").bind(id).first();
      if (c.n > 0) return json({ ok: false, error: "category_not_empty", count: c.n }, 409);
      await env.DB.prepare("DELETE FROM categories WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
  }

  if (path === "/api/admin/menu" && m === "GET") return json({ ok: true, ...(await getMenu(env, req, { all: true })) });

  if (path === "/api/admin/dishes" && m === "POST") {
    const f = dishFields(await req.json().catch(() => ({})));
    if (!f.name_uz || !f.category) return json({ ok: false, error: "invalid" }, 400);
    if (!(await env.DB.prepare("SELECT 1 FROM categories WHERE id = ?").bind(f.category).first())) return json({ ok: false, error: "no_category" }, 400);
    const keys = Object.keys(f);
    const r = await env.DB.prepare(`INSERT INTO dishes (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")}) RETURNING id`)
      .bind(...keys.map(k => f[k])).first();
    return json({ ok: true, id: r.id });
  }
  if ((match = path.match(/^\/api\/admin\/dishes\/(\d+)$/))) {
    const id = +match[1];
    if (m === "PUT") {
      const f = dishFields(await req.json().catch(() => ({})));
      if (!f.name_uz || !f.category) return json({ ok: false, error: "invalid" }, 400);
      const keys = Object.keys(f);
      await env.DB.prepare(`UPDATE dishes SET ${keys.map(k => k + " = ?").join(", ")} WHERE id = ?`)
        .bind(...keys.map(k => f[k]), id).run();
      return json({ ok: true });
    }
    if (m === "PATCH") { // tez o'zgartirish: narx yoki mavjudlik
      const d = await req.json().catch(() => ({}));
      if (typeof d.available === "boolean")
        await env.DB.prepare("UPDATE dishes SET available = ? WHERE id = ?").bind(d.available ? 1 : 0, id).run();
      if (d.price !== undefined)
        await env.DB.prepare("UPDATE dishes SET price = ? WHERE id = ?").bind(Math.max(0, parseInt(d.price, 10) || 0), id).run();
      return json({ ok: true });
    }
    if (m === "DELETE") {
      await env.DB.prepare("DELETE FROM dishes WHERE id = ?").bind(id).run();
      return json({ ok: true });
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
      if (path === "/api/reserve" && req.method === "POST") return await reserve(req, env);
      if ((match = path.match(/^\/api\/img\/(\d+)$/)) && req.method === "GET") {
        if (!(await hasDb(env))) return new Response("Not found", { status: 404 });
        const img = await env.DB.prepare("SELECT mime, data FROM images WHERE id = ?").bind(+match[1]).first();
        if (!img) return new Response("Not found", { status: 404 });
        return new Response(new Uint8Array(img.data), { headers: { "Content-Type": img.mime, "Cache-Control": "public, max-age=31536000, immutable" } });
      }
      if (path === "/api/health") return json({ ok: true, v: 3, binding: !!env.DB, db: await hasDb(env), telegram: !!(env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT_ID) });
      if (path.startsWith("/api/admin")) return await admin(req, env, path);
      if (path.startsWith("/api/")) return json({ ok: false, error: "not_found" }, 404);
    } catch (e) {
      console.error(e);
      return json({ ok: false, error: "server_error" }, 500);
    }
    return env.ASSETS.fetch(req);
  },
};
