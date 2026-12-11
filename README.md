# Moomin Diary — onlayn interaktiv kundalik

Har kuningiz bir sahifa bo'ladi: yozuvlar, rasm va video, ovozli yozuvlar, kayfiyat va shukronalik. AI kuningizga mos savollar beradi va javoblaringizdan tayyor yozuv tuzadi. Hisob va Vaqt Banki raqamlari kundalikka o'zi tushadi. Telegram bot va MCP (Claude, ChatGPT, Gemini) orqali ham yozish mumkin.

| Qism | Nima qiladi |
|---|---|
| **PWA** (`public/index.html`) | Bugun · Kalendar (yil piksellarda, oy rasmlari bilan) · Xotiralar (galereya) · Tahlil · Qidiruv · Kitob (PDF). M3 Expressive, yorug' va qorong'i rejim, PIN va barmoq izi bilan qulf, oflayn yozish |
| **Server** (`server.js`) | Node.js + Express + Postgres (Neon). Yozuv matnlari AES-256-GCM bilan shifrlanadi (`ENC_KEY`) |
| **Telegram bot** (`bot.js`) | Matn, rasm, video, albom va ovozni kundalikka yozadi. Kechki «kayfiyat → 3 savol → tayyor yozuv» oqimi. Buyruqlar: /bugun /xotira /hafta. Mini App ichida parolsiz kirish |
| **MCP** (`routes/mcp.js`) | `https://<server>/mcp/dia_…`: get_day, list_entries, add_entry, set_day, diary_stats, on_this_day, linked_stats… |
| **PDF kundalik** (`lib/pdf.js`) | Har kuni (standart 23:50) bot ikkita fayl yuboradi: shu kunning PDF'i va oldingi kunlar ham kirgan «Moomin Diary 2026» yil kitobi (muqova, yil piksellarda, bosiladigan mundarija). Ilovadan ham yuklab olish mumkin: kun, oy, yil yoki istalgan davr |
| **Ulangan ilovalar** (`lib/links.js`) | Hisob (MCP kaliti `hsb_…` yoki ulash kaliti `hb_…`), Vaqt Banki va Mo'min (LINK API) |

## Rasm va video qayerda saqlanadi

1. **Telegram omborxona kanali (standart).** Bepul va hajmi cheksiz. Bazada faqat `file_id` turadi. Ilova videoni yuklashdan oldin telefonda 720p ga siqadi (≤ 20 MB), chunki Bot API ilovaga shu hajmgacha faylni qaytaradi. Undan katta fayllar kanalda saqlanib qoladi va «Telegramda ochish» tugmasi bilan ochiladi.
2. **S3 (ixtiyoriy).** Neon Object Storage yoki Cloudflare R2: `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET`. Bu o'zgaruvchilar berilsa, server o'zi S3 ga o'tadi.
3. **Eskizlar (kichik nusxalar, ~30 KB) Postgres'da.** Kalendar va galereya shu tufayli bir zumda ochiladi.

## O'rnatish (Render + Neon)

1. **Neon** → mavjud loyihangizda yangi baza oching (masalan, `diary`) → *Connection string*ni nusxalang.
2. **Telegram** → @BotFather → `/newbot` → tokenni oling.
3. **Render** → *New → Web Service* → `moomin-git-hub/moomin-dairy` repozitoriyasini tanlang. **Branch: `diary`**, Build: `npm install --omit=dev`, Start: `node server.js`.
   Environment o'zgaruvchilari:
   | Kalit | Qiymat |
   |---|---|
   | `DATABASE_URL` | Neon connection string |
   | `JWT_SECRET` | istalgan uzun tasodifiy matn |
   | `ENC_KEY` | istalgan uzun tasodifiy matn. **Nusxasini saqlab qo'ying:** u yo'qolsa, yozuvlarni ochib bo'lmaydi |
   | `CRON_KEY` | istalgan tasodifiy matn |
   | `TELEGRAM_BOT_TOKEN` | BotFather'dan olingan token |
   | `GEMINI_API_KEY` | aistudio.google.com → API key (AI savollar, ovoz → matn, tahlil uchun) |
   | `ADMIN_EMAILS` | o'z emailingiz |
   | `SIGNUP_CLOSED` | `1` bo'lsa, birinchi hisobdan keyin ro'yxatdan o'tish yopiladi |
4. Deploy tugagach, ilovani oching → ro'yxatdan o'ting → **Sozlamalar → Telegram → Ulash**.
5. **Omborxona:** Telegramda yopiq kanal oching → botni kanalga **admin** qilib qo'shing → Sozlamalar → Omborxona bo'limidagi `/omborxona XXXX` buyrug'ini kanalga yozing.
6. **Eslatmalar uchun cron.** cron-job.org saytida har 5 daqiqaga quyidagi vazifani qo'ying:
   `GET https://<server>/api/cron?key=<CRON_KEY>`. Bu Render free serverini ham uyg'oq tutadi.
7. **Hisob va Vaqt Banki:** Sozlamalar → Ulangan ilovalar → Ilova ulash.
8. **Claude'ga ulash:** Sozlamalar → AI ulanish (MCP) → manzil yarating → Claude → Settings → Connectors → *Add custom connector*.

## Ishlab chiqish

```bash
npm install
npm run build        # src/ → public/index.html va public/sw.js (bitta fayl PWA)
DATABASE_URL=postgres://localhost/diary JWT_SECRET=dev ENC_KEY=dev node server.js
TEST_DATABASE_URL=postgres://localhost/diary_test npm test
```

`src/app.js`, `src/styles.css` yoki `src/sw.js` o'zgarsa, `npm run build` ni ishga tushiring. Versiyani `package.json` da ko'taring, shunda foydalanuvchilarda «Yangi versiya tayyor» chiqadi.

PDF shriftlari: Literata va Roboto (`fonts/`, SIL Open Font License / Apache 2.0).

© Normo'min Boynazarov
