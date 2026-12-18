// Cloudflare Worker: saytdagi bron formasini Telegram botga yuboradi.
// Bepul: Cloudflare Workers free tarifi kuniga 100 000 so'rovgacha.
// Sozlash (README.md ga qarang):
//   wrangler secret put TELEGRAM_TOKEN   -> @BotFather bergan token
//   wrangler secret put TELEGRAM_CHAT_ID -> xabar keladigan chat yoki guruh ID
//   ALLOWED_ORIGIN (wrangler.toml)       -> saytingiz manzili, masalan https://alqasr.pages.dev

const types = { table: "Oddiy stol", family: "Oilaviy xona", vip: "VIP xona", banquet: "Banket / bayram" };
const clean = (v, n = 200) => String(v ?? "").replace(/[<>]/g, "").slice(0, n).trim();

export default {
  async fetch(req, env) {
    const origin = env.ALLOWED_ORIGIN || "*";
    const cors = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });

    let d;
    try { d = await req.json(); } catch { return new Response("Bad JSON", { status: 400, headers: cors }); }
    const name = clean(d.name, 80), phone = clean(d.phone, 30);
    if (!name || phone.replace(/\D/g, "").length < 9) return new Response("Invalid", { status: 400, headers: cors });

    const text = [
      "🍽 <b>Yangi bron — Al Qasr</b>",
      `👤 ${name}`,
      `📞 ${phone}`,
      `📅 ${clean(d.date, 10)}  ⏰ ${clean(d.time, 5)}`,
      `👥 Mehmonlar: ${clean(d.guests, 4)}`,
      `🏷 ${types[d.type] || clean(d.type, 20)}`,
      d.comment ? `💬 ${clean(d.comment, 500)}` : "",
      `🌐 Til: ${clean(d.lang, 2)}`,
    ].filter(Boolean).join("\n");

    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML" }),
    });
    return new Response(JSON.stringify({ ok: r.ok }), {
      status: r.ok ? 200 : 502,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  },
};
