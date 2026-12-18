# Al Qasr — demo sayt

Oddiy statik sayt (HTML + CSS + JS, build kerak emas). Cloudflare Pages'da **bepul** ishlaydi.

## Tuzilma
Sayt fayllari `public/` papkasida (faqat shu papka internetga chiqadi).
- `index.html` — sahifa
- `css/style.css` — dizayn (qora + oltin)
- `js/i18n.js` — UZ / RU / EN matnlari
- `js/app.js` — menyu, qidiruv, filtrlar, galereya, bron formasi
- `js/config.js` — Worker manzili, telefon, xarita
- `data/menu.json` — **menyu** (taom, narx, porsiya, tarkib, belgilar). Taom qo'shish/o'zgartirish faqat shu faylda.
- `img/` — rasmlar (Unsplash, bepul litsenziya; ro'yxat `img/CREDITS.txt`da)
- `worker/` — bron formasini Telegram botga yuboruvchi Cloudflare Worker

## Saytni bepul joylash (Cloudflare Workers, GitHub orqali)
Sozlamalar `wrangler.jsonc` faylida. Cloudflare'da Settings → Build bo'limida:
- Build command: bo'sh
- Deploy command: `npx wrangler deploy`
- Root directory: `/`

`main` ga har bir push avtomatik joylanadi.

## Telegram bron (ixtiyoriy, bepul)
1. Telegram'da @BotFather → /newbot → token oling.
2. Botga yozing yoki guruhga qo'shing, chat ID ni oling (masalan @userinfobot orqali).
3. `cd worker && npx wrangler deploy`
4. `npx wrangler secret put TELEGRAM_TOKEN` va `npx wrangler secret put TELEGRAM_CHAT_ID`
5. Worker manzilini `js/config.js` dagi `bookingEndpoint` ga yozing.

Bo'sh qoldirilsa, forma demo rejimda ishlaydi.

## Lokal ko'rish
`cd public && python3 -m http.server 8080` → http://localhost:8080

Jonli demo: https://al-qasr-restaurant.jamoliddinusarov1.workers.dev
