# Al Qasr restorani: sayt va backend

Bu loyiha to'liq bepul ishlaydi: Cloudflare Workers (sayt va API), D1 (baza) va Telegram bot (bron xabarlari).

Jonli sayt: https://al-qasr-restaurant.jamoliddinusarov1.workers.dev

## Nimalar bor

| Qism | Vazifasi |
|---|---|
| `public/` | Sayt: menyu, videolar, vakansiyalar, taklif/shikoyat, Yandex xarita, 3 til |
| `public/admin/` | Admin panel (`/admin`): bronlar, menyu, videolar, vakansiyalar va arizalar, murojaatlar |
| `src/index.js` | Backend (API): menyu, bron, admin |
| `migrations/` | Baza jadvallari |
| `seed/seed.sql` | Boshlang'ich menyu (53 taom) |
| `.dev.vars.example` | Sozlamalar namunasi (Telegram token, chat ID, admin parol) |

## Yangi bo'limlar

Saytga quyidagilar qo'shildi (brend rasmi va Yandex xaritadan tashqari hammasi admin paneldan boshqariladi):

- **Bizning brendimiz** — bitta brend rasmi: `public/img/brand.jpg`. Almashtirish uchun shu faylni yangisiga almashtiring.
- **Videolar** — YouTube yoki Instagram havolasi bilan qo'shiladi. YouTube muqovasi avtomatik olinadi.
- **Vakansiyalar** — bo'sh ish o'rinlari. Nomzod **ism, telefon, yosh** yozib ariza qoldiradi. Ariza Telegramga yuborilmaydi, faqat admin paneldagi **Vakansiyalar** bo'limida ko'rinadi.
- **Taklif va shikoyatlar** — tur (taklif/shikoyat) tanlanadi, rasm yoki video biriktirsa bo'ladi.
- **Yandex xarita** — Google o'rniga Yandex xaritasi. Embed va havola `public/js/config.js` da yozilgan (`yandexEmbed`, `yandexLink`).

Bron va taklif/shikoyat Telegram guruhiga boradi, vakansiya arizasi esa bormaydi (nomzodning shaxsiy ma'lumotlari). Bronlar guruhning **Bronlar** topic'iga, taklif va shikoyatlar **Murojaatlar** topic'iga tushadi, **General**'ga hech narsa yuborilmaydi. Topic ID lari `wrangler.jsonc` da: `TG_TOPIC_BOOKING` va `TG_TOPIC_FEEDBACK` (topic ichidagi xabar havolasida `t.me/c/<guruh>/<topic>/<xabar>`, o'rtadagi raqam). ID yozilmagan bo'lsa, xabar yuborilmaydi, yozuv admin panelda qoladi. Taklif va shikoyatlar admin paneldagi **Murojaatlar** bo'limida ham ko'rinadi.

### Yashirin superadmin

Ikki darajali kirish bor:

- **Oddiy admin (mijoz)** — `ADMIN_USER` / `ADMIN_PASSWORD` bilan kiradi. Odatiy bo'limlarni boshqaradi.
- **Superadmin (egasi, yashirin)** — `SUPERADMIN_USER` / `SUPERADMIN_PASSWORD` bilan kiradi. Qo'shimcha **Adminlar** bo'limi ochiladi: u yerda mijoz adminini qo'shish, parolini **masofadan** o'zgartirish yoki o'chirish mumkin.

Mijoz panelida superadmin haqida hech narsa ko'rinmaydi — **Adminlar** bo'limi faqat superadmin kirganda chiqadi. Shu sababli superadmin login-parolni faqat o'zingiz biling va mijozga bermang.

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

`/admin` sahifasiga kirib, `.dev.vars` faylidagi `ADMIN_PASSWORD` parolini kiriting. Standart parol yo'q: `ADMIN_PASSWORD` bo'sh bo'lsa, kirib bo'lmaydi.
- **Bronlar** bo'limida to'rtta ko'rinish bor: **Yangi** (tasdiqlash kerak), **Bugun**, **Keyingi kunlar** va **Tarix** (kelgan, bekor qilingan, sanasi o'tgan). Har bir bron faqat bittasida turadi. O'chirish va qaytarish **Tarix** ichida.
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

## Xavfsizlik

- **Login:** bitta IP'dan 5 ta xato urinishdan keyin 15 daqiqa, takrorlansa 1 soat, keyin 24 soat bloklanadi. Blokni qo'lda ochish: `npx wrangler d1 execute alqasr-db --remote --command "DELETE FROM rate_limits WHERE key LIKE 'login:%' OR key LIKE 'lock:%'"`
- **Formalar:** har bir forma uchun bitta IP'dan 10 daqiqada 10 ta, kuniga 60 ta so'rov. Bir xil telefon + forma 60 soniya ichida takrorlansa, bloklanadi.
- **Telegram:** bron va taklif/shikoyat xabari fonda yuboriladi, vakansiya arizasi yuborilmaydi. Yetib bormagan yozuv yonida admin panelda **"Telegramga yuborish"** tugmasi chiqadi. Biriktirilgan fayl bazada saqlanmaydi, qayta yuborishda faqat matn ketadi.
- Admin paroli almashtirilsa yoki admin o'chirilsa, uning ochiq sessiyalari darhol yopiladi.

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

Internetdagi sayt `alqasr-db` D1 bazasiga ulangan (`wrangler.jsonc`).

**Secret'lar:** Cloudflare → Workers & Pages → al-qasr-restaurant → **Settings → Variables and Secrets** bo'limida `ADMIN_PASSWORD`, `TELEGRAM_TOKEN` va `TELEGRAM_CHAT_ID` ni **Secret** turida qo'shing. Secret'lar keyingi deploylarda o'chib ketmaydi.

**Internetdagi bazaga jadvallar va menyuni yuklash (bir marta):**
```
npx wrangler login
npx wrangler d1 migrations apply alqasr-db --remote
npx wrangler d1 execute alqasr-db --remote --file=seed/seed.sql
```
Keyinchalik `migrations/` papkasiga yangi fayl qo'shilsa, faqat ikkinchi buyruqni qayta ishga tushiring.
Diqqat: `seed.sql` menyuni boshlang'ich holatga qaytaradi. Uni internetdagi bazada qayta ishga tushirsangiz, admin paneldagi menyu o'zgarishlari o'chib ketadi (bronlarga ta'sir qilmaydi).

Hammasi Cloudflare'ning bepul tarifida ishlaydi: kuniga 100 000 so'rov va 5 GB gacha D1 baza.

## Rasmlar

Taom rasmlari Unsplash'dan olingan, bepul litsenziyada (ro'yxati `CREDITS.txt` da). `seed/seed.sql` dagi taom va narxlar namuna, haqiqiysi admin panelda kiritiladi.

## Features
- Menu in 3 languages (UZ/RU/EN)
- Online table booking with Telegram notifications
- Admin panel for menu and bookings

## License
All rights reserved.