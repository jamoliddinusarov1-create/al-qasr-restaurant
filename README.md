# Al Qasr restorani: sayt va backend

Bu loyiha to'liq bepul ishlaydi: Cloudflare Workers (sayt va API), D1 (baza) va Telegram bot (bron xabarlari).

Jonli demo: https://al-qasr-restaurant.jamoliddinusarov1.workers.dev

## Nimalar bor

| Qism | Vazifasi |
|---|---|
| `public/` | Sayt: menyu, 3 til, bron formasi |
| `public/admin/` | Admin panel (`/admin`): bronlarni ko'rish, menyu va narxlarni tahrirlash |
| `src/index.js` | Backend (API): menyu, bron, admin |
| `migrations/` | Baza jadvallari |
| `seed/seed.sql` | Boshlang'ich menyu (53 taom) |
| `.dev.vars.example` | Sozlamalar namunasi (Telegram token, chat ID, admin parol) |

## Noutbukda ishga tushirish (VS Code)

Kompyuteringizda **Node.js 20 yoki undan yangi versiyasi** o'rnatilgan bo'lishi kerak: https://nodejs.org

1. Papkani VS Code'da oching, so'ng **Terminal → New Terminal** ni tanlang.
2. Kerakli paketlarni o'rnating:
   ```
   npm install
   ```
3. Sozlamalar faylini yarating:
   ```
   cp .dev.vars.example .dev.vars
   ```
   (Windows'da: `copy .dev.vars.example .dev.vars`)
   `.dev.vars` faylini oching va Telegram token, chat ID hamda admin parolni yozing (pastdagi yo'riqnomaga qarang).
4. Bazani tayyorlang (jadvallar va menyu):
   ```
   npm run setup
   ```
5. Saytni ishga tushiring:
   ```
   npm run dev
   ```
   Brauzerda oching:
   - Sayt: http://localhost:8787
   - Admin panel: http://localhost:8787/admin

Terminalda to'xtatish uchun `Ctrl + C` ni bosing.

## Telegram bot token va chat ID olish

**Token:**
1. Telegram'da **@BotFather** ni oching va `/newbot` deb yozing.
2. Botga nom bering, masalan `Al Qasr Bron`, keyin username bering (oxiri `bot` bilan tugashi kerak), masalan `alqasr_bron_bot`.
3. BotFather sizga `7712345678:AAH...` ko'rinishidagi token beradi. Uni `.dev.vars` ichidagi `TELEGRAM_TOKEN=` qatoriga yozing.

**Chat ID (xabarlar kimga kelishi):**
- *O'zingizga kelishi uchun:* yangi botingizga `/start` deb yozing. Keyin **@userinfobot** ga `/start` deb yozsangiz, u sizning ID raqamingizni beradi, masalan `123456789`.
- *Guruhga kelishi uchun:* guruh yarating va botni unga qo'shing. Guruhda biror xabar yozing, so'ng brauzerda `https://api.telegram.org/bot<TOKEN>/getUpdates` manzilini oching. U yerdagi `"chat":{"id":-100...}` raqami guruhning ID si bo'ladi (minus belgisi bilan birga yoziladi).

Raqamni `TELEGRAM_CHAT_ID=` qatoriga yozing va `npm run dev` ni qayta ishga tushiring. Admin paneldagi **"Telegram sinovi"** tugmasini bossangiz, botdan sinov xabari kelishi kerak.

## Admin panel

`/admin` sahifasiga kirib, `.dev.vars` faylidagi `ADMIN_PASSWORD` parolini kiriting.
- **Bronlar** bo'limida bronlarni tasdiqlash, bajarilgan yoki bekor qilingan deb belgilash va o'chirish mumkin.
- **Menyu** bo'limida narxni o'zgartirib Enter bosasiz. "Bor" belgisini olib tashlasangiz, taom saytdan yashiriladi. Shu yerda taomni tahrirlash yoki yangi taom qo'shish ham mumkin.
- **Bo'limlar**: "+ Yangi bo'lim" tugmasi bilan yangi bo'lim qo'shiladi (yangi taom oynasidagi "+ Bo'lim" tugmasi ham shu ishni qiladi). Bo'limni qayta nomlash va o'rnini o'zgartirish mumkin. Bo'limni faqat ichida taom qolmaganda o'chirish mumkin. Bo'sh bo'lim saytda ko'rinmaydi.

## Yangilanishlarni olish

GitHub'dagi yangi versiyani olish uchun:
```
git pull
npm install
npm run db:migrate
npm run dev
```
`npm run db:migrate` bazaga yangi jadvallarni qo'shadi (masalan, rasmlar uchun). Mavjud bronlar va menyu o'chmaydi.

## Taom rasmlari

Admin panelda taomni ochib, **"Rasm yuklash"** tugmasini bosing va rasmni tanlang (telefonda galereya yoki kamera ochiladi). Rasm avtomatik ravishda 1200px gacha kichraytiriladi va bazaga saqlanadi (`/api/img/<raqam>` manzilida turadi). Keyin **Saqlash** tugmasini bosish kerak.

## Foydali buyruqlar

| Buyruq | Vazifasi |
|---|---|
| `npm run dev` | Saytni lokal ishga tushirish |
| `npm run setup` | Bazani yaratish va menyuni yuklash |
| `npm run db:seed` | Menyuni boshlang'ich holatiga qaytarish |
| `npm run db:reset` | Bazani butunlay tozalab, qaytadan yaratish (bronlar ham o'chadi) |
| `npm run seed:build` | `public/data/menu.json` dan `seed/seed.sql` ni qayta yaratish |

## Internetdagi sayt (Cloudflare)

GitHub'dagi `main` branchiga yuborilgan har bir o'zgarish Cloudflare'da avtomatik joylanadi (Deploy command: `npx wrangler deploy`).

Internetdagi sayt hozircha **bazasiz** ishlaydi: menyu `public/data/menu.json` faylidan olinadi. Bron formasi esa Telegram'ga xabar yuboradi, lekin buning uchun quyidagi secret'larni qo'shish kerak. Ular qo'shilmaguncha forma demo rejimda ishlaydi.

**Telegram'ni internetdagi saytga ulash:** Cloudflare → Workers & Pages → al-qasr-restaurant → **Settings → Variables and Secrets** bo'limiga kiring. U yerga `TELEGRAM_TOKEN` va `TELEGRAM_CHAT_ID` ni **Secret** turida qo'shing, so'ng saqlang.

**Bazani internetda ham yoqish (keyinroq, mijoz rozi bo'lganda):**
1. `npx wrangler login`
2. `npx wrangler d1 create alqasr-db` buyrug'ini bering. U `database_id` beradi.
3. `wrangler.jsonc` faylida `"env"` blokidagi `d1_databases` ni yuqori darajaga ko'chiring va haqiqiy `database_id` ni yozing.
4. `npx wrangler d1 migrations apply alqasr-db --remote`, so'ng `npx wrangler d1 execute alqasr-db --remote --file=seed/seed.sql`
5. Cloudflare'da `ADMIN_PASSWORD` secret'ini qo'shing va o'zgarishni GitHub'ga push qiling.

Hammasi Cloudflare'ning bepul tarifida ishlaydi: kuniga 100 000 so'rov va 5 GB gacha D1 baza.

## Rasmlar

Taom rasmlari Unsplash'dan olingan, bepul litsenziyada (ro'yxati `CREDITS.txt` da). Narxlar va taomlar taxminiy, demo uchun qo'yilgan.
