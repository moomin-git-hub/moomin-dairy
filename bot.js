// bot.js — Moomin Diary Telegram boti.
//  • Matn yozsangiz — bugungi kundalikka yoziladi (10 daqiqa ichidagi xabarlar bitta yozuvga qo'shiladi).
//  • Rasm, video, albom, dumaloq video — omborxona kanaliga saqlanib, yozuvga biriktiriladi.
//  • Ovozli xabar — Gemini matnga aylantiradi, ovozning o'zi ham saqlanadi.
//  • Kechqurun (Sozlamalar → eslatma vaqti) bot o'zi so'raydi: kayfiyat → 3 ta AI savol → javoblardan tayyor yozuv.
//  • /bugun /savol /kayfiyat /xotira /hafta /eslatma 22:00 /ilova /yordam
//  • Ilova bot menyusidan Mini App sifatida ochiladi va parolsiz kiradi.
const crypto = require("crypto");
const db = require("./lib/db");
const tg = require("./lib/tg");
const store = require("./lib/store");
const storage = require("./lib/storage");
const links = require("./lib/links");
const ai = require("./lib/ai");
const { today, addDays, dayLabel, MOOD_EMOJI, MOODS, partsIn } = require("./lib/util");
const { esc, send } = tg;
const pdf = require("./lib/pdf");

const GROUP_MIN = 10;                    // shu daqiqa ichidagi xabarlar bitta yozuvga qo'shiladi
let me = null, mode = "off", pollOffset = 0, polling = false;

const publicBase = () => { const u = String(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || "").trim().replace(/\/+$/, ""); return /^https:\/\//i.test(u) ? u : null; };
const hookSecret = () => crypto.createHash("sha256").update("diary-tg:" + (tg.token() || "")).digest("hex").slice(0, 40);
const vaultCode = () => crypto.createHash("sha256").update("vault:" + (tg.token() || "")).digest("hex").slice(0, 8).toUpperCase();
async function botInfo() { if (!me) me = await tg.call("getMe"); return me; }

/* ---------- holat (savol-javob oqimi, oxirgi yozuv, albomlar) ---------- */
async function getState(chat) { const r = await db.one("SELECT state FROM tg_state WHERE chat_id=$1", [chat]); return (r && r.state) || {}; }
async function setState(chat, s) { await db.query("INSERT INTO tg_state(chat_id,state) VALUES($1,$2) ON CONFLICT (chat_id) DO UPDATE SET state=EXCLUDED.state, updated_at=now()", [chat, JSON.stringify(s || {})]); }

/* ---------- klaviaturalar ---------- */
// path: "" yoki kun "YYYY-MM-DD" — Telegram hash'ni o'zi band qiladi, shuning uchun kun ?d= orqali beriladi
const appBtn = (text = "📔 Kundalikni ochish", day = "") => publicBase() ? { text, web_app: { url: publicBase() + "/" + (day ? "?d=" + day : "") } } : null;
const kb = rows => ({ reply_markup: { inline_keyboard: rows.map(r => r.filter(Boolean)).filter(r => r.length) } });
const moodRow = prefix => [1, 2, 3, 4, 5].map(n => ({ text: MOOD_EMOJI[n], callback_data: `${prefix}:${n}` }));
const md = s => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/^#{1,3}\s*(.+)$/gm, "<b>$1</b>").replace(/^\s*[-*]\s+/gm, "• ");
const chunks = (s, n = 3800) => { const out = []; let t = String(s); while (t.length > n) { let i = t.lastIndexOf("\n", n); if (i < n / 2) i = n; out.push(t.slice(0, i)); t = t.slice(i); } out.push(t); return out; };

/* ---------- foydalanuvchi ---------- */
const userByChat = chat => db.one("SELECT * FROM users WHERE tg_chat_id=$1", [chat]);

const HELP = () => `📔 <b>Moomin Diary</b> — kundaligingiz Telegramda ham.

✍️ Shunchaki yozing — bugungi kundalikka tushadi.
📷 Rasm / 🎬 video / 🎤 ovoz yuboring — saqlanadi va yozuvga biriktiriladi.

/bugun — bugungi kun xulosasi
/savol — AI 3 ta savol beradi, javoblardan yozuv tuzadi
/kayfiyat — bugungi kayfiyat
/xotira — «bir yil oldin bugun» va eski xotiralar
/hafta — oxirgi 7 kun AI tahlili
/pdf — bugungi kun PDF + butun kundalik kitobi
/kitob — yil kitobi (/kitob oy — shu oy)
/eslatma 22:00 — kechki eslatma vaqti (/eslatma_off — o'chirish)
/pdf_vaqt 23:50 — har kungi PDF vaqti (/pdf_off — o'chirish)
/ilova — ilovani ochish`;

/* ---------- asosiy ishlovchi (har bir chat uchun navbat — albom qismlari bir-birini bosib ketmasin) ---------- */
const queues = new Map();
function handleUpdate(u) {
  const chat = (u.message && u.message.chat.id) || (u.callback_query && u.callback_query.message && u.callback_query.message.chat.id) || (u.channel_post && u.channel_post.chat.id) || 0;
  const prev = queues.get(chat) || Promise.resolve();
  const next = prev.then(() => handleOne(u)).catch(() => {});
  queues.set(chat, next);
  next.finally(() => { if (queues.get(chat) === next) queues.delete(chat); });
  return next;
}
async function handleOne(u) {
  try {
    if (u.channel_post) return onChannelPost(u.channel_post);
    if (u.callback_query) return onCallback(u.callback_query);
    const m = u.message; if (!m || !m.chat || m.chat.type !== "private") return;
    const chat = m.chat.id, text = String(m.text || "").trim();

    const st = /^\/start(?:@\w+)?(?:\s+(\S+))?/i.exec(text);
    if (st) return onStart(m, st[1]);
    const user = await userByChat(chat);
    if (!user) return send(chat, `Assalomu alaykum! Bu bot <b>Moomin Diary</b> kundaligingiz bilan ishlaydi.\n\nUlash uchun: ilovada <b>Sozlamalar → Telegram → Ulash</b> tugmasini bosing.`, kb([[appBtn("📔 Ilovani ochish")]]));

    if (/^\/(yordam|help)/i.test(text)) return send(chat, HELP(), kb([[appBtn()]]));
    if (/^\/ilova/i.test(text)) return send(chat, "Kundalik ilovasi:", kb([[appBtn()]]));
    if (/^\/bugun/i.test(text)) return cmdToday(user, chat);
    if (/^\/kayfiyat/i.test(text)) return send(chat, "Bugungi kayfiyatingiz qanday?", kb([moodRow("dm:" + today(user.tz))]));
    if (/^\/savol/i.test(text)) return startQA(user, chat, today(user.tz), { askMood: false });
    if (/^\/xotira/i.test(text)) return cmdMemories(user, chat);
    if (/^\/hafta/i.test(text)) return cmdWeek(user, chat);
    const pv = /^\/pdf_(vaqt|off)(?:@\w+)?(?:\s+(\d{1,2})(?::(\d{2}))?)?/i.exec(text);
    if (pv) {
      if (pv[1] === "off") { await store.setSettings(user.id, { pdf: null }); return send(chat, "🔕 Har kungi PDF o'chirildi. Qayta yoqish: /pdf_vaqt 23:50"); }
      if (!pv[2]) return send(chat, `Har kungi PDF vaqti: <b>${esc(pdfTime(user) || "o'chiq")}</b>\nO'zgartirish: /pdf_vaqt 23:50`);
      const v = `${String(Math.min(23, +pv[2])).padStart(2, "0")}:${String(Math.min(59, +(pv[3] || 0))).padStart(2, "0")}`;
      await store.setSettings(user.id, { pdf: v }); return send(chat, `📔 Har kuni <b>${v}</b> da kun PDF'i va butun kundalik kitobini yuboraman.`);
    }
    const pd = /^\/pdf(?:@\w+)?(?:\s+(\d{4}-\d{2}-\d{2}))?\s*$/i.exec(text);
    if (pd) return sendPdfs(user, chat, pd[1] || today(user.tz), { force: true });
    const kb0 = /^\/kitob(?:@\w+)?(?:\s+(oy|yil|hammasi))?/i.exec(text);
    if (kb0) return sendBook(user, chat, (kb0[1] || "yil").toLowerCase());
    const es = /^\/eslatma(_off)?(?:@\w+)?(?:\s+(\d{1,2})(?::(\d{2}))?)?/i.exec(text);
    if (es) {
      if (es[1]) { await store.setSettings(user.id, { reminder: null }); return send(chat, "🔕 Kechki eslatma o'chirildi. Qayta yoqish: /eslatma 22:00"); }
      if (!es[2]) return send(chat, `Hozirgi eslatma: <b>${esc((user.settings || {}).reminder || "o'chiq")}</b>\nO'zgartirish: /eslatma 22:00`);
      const h = Math.min(23, +es[2]), mi = Math.min(59, +(es[3] || 0)), v = `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
      await store.setSettings(user.id, { reminder: v }); return send(chat, `🔔 Har kuni <b>${v}</b> da kuningiz haqida so'rayman.`);
    }
    if (/^\/\w+/.test(text)) return send(chat, "Bunday buyruq yo'q. /yordam");

    const state = await getState(chat);
    const day = today(user.tz);

    // ovoz → matn
    if (m.voice || m.audio) return onVoice(user, chat, m, state, day);
    // rasm / video
    const media = pickMedia(m);
    if (media) return onMedia(user, chat, m, media, state, day);

    if (!text) return;
    if (state.qa && state.qa.day) return onAnswer(user, chat, text, state);
    return onText(user, chat, m, text, state, day);
  } catch (e) {
    console.error("[bot]", e);
    const chat = (u.message && u.message.chat.id) || (u.callback_query && u.callback_query.message && u.callback_query.message.chat.id);
    if (chat) send(chat, "⚠️ Xatolik yuz berdi, birozdan so'ng qayta urinib ko'ring.").catch(() => {});
  }
}

async function onStart(m, code) {
  const chat = m.chat.id;
  if (code) {
    const u = await db.one("SELECT * FROM users WHERE tg_link_code=$1", [code]);
    if (!u) return send(chat, "Ulash havolasi eskirgan. Ilovada Sozlamalar → Telegram bo'limidan yangisini oling.");
    await db.query("UPDATE users SET tg_chat_id=NULL, tg_username=NULL WHERE tg_chat_id=$1 AND id<>$2", [chat, u.id]);
    await db.query("UPDATE users SET tg_chat_id=$2, tg_username=$3, tg_link_code=NULL WHERE id=$1", [u.id, chat, m.from.username || null]);
    if (!(u.settings || {}).reminder && (u.settings || {}).reminder !== null) await store.setSettings(u.id, { reminder: "22:00" });
    await send(chat, `✅ Ulandi, ${esc(u.name || "do'stim")}!\n\n${HELP()}\n\n🔔 Kechki eslatma: <b>${esc((u.settings || {}).reminder || "22:00")}</b> (o'zgartirish: /eslatma 21:30)`, kb([[appBtn()]]));
    return;
  }
  const u = await userByChat(chat);
  return send(chat, u ? HELP() : `Assalomu alaykum! <b>Moomin Diary</b> — onlayn interaktiv kundalik.\n\nUlash: ilovada <b>Sozlamalar → Telegram → Ulash</b>.`, kb([[appBtn()]]));
}

/* ---------- matn ---------- */
async function recentEntry(user, state, day) {
  const le = state.last;
  if (!le || le.day !== day || Date.now() - le.at > GROUP_MIN * 60e3) return null;
  return store.getEntry(user.id, le.id);
}
async function onText(user, chat, m, text, state, day) {
  let e = await recentEntry(user, state, day);
  if (e) e = await store.updateEntry(user.id, e.id, { body: (e.body ? e.body + "\n\n" : "") + text });
  else e = await store.addEntry(user.id, { day, body: text, source: "tg", kind: "note" });
  state.last = { id: e.id, day, at: Date.now() }; await setState(chat, state);
  const words = (e.body.match(/\S+/g) || []).length;
  return send(chat, `✓ Kundalikka yozildi · ${words} so'z${e.mood ? " · " + MOOD_EMOJI[e.mood] : ""}`, { reply_to_message_id: m.message_id, ...kb([moodRow("em:" + e.id), [{ text: "↩️ Bekor qilish", callback_data: "del:" + e.id }, appBtn("✏️ Ilovada", day)]]) });
}

/* ---------- media ---------- */
function pickMedia(m) {
  if (m.photo && m.photo.length) { const big = m.photo[m.photo.length - 1], small = m.photo.find(p => p.width >= 320) || m.photo[0]; return { kind: "photo", fileId: big.file_id, size: big.file_size, width: big.width, height: big.height, mime: "image/jpeg", thumb: small.file_id }; }
  if (m.video) return { kind: "video", fileId: m.video.file_id, size: m.video.file_size, width: m.video.width, height: m.video.height, duration: m.video.duration, mime: m.video.mime_type || "video/mp4", thumb: (m.video.thumbnail || m.video.thumb || {}).file_id };
  if (m.video_note) return { kind: "video", fileId: m.video_note.file_id, size: m.video_note.file_size, width: m.video_note.length, height: m.video_note.length, duration: m.video_note.duration, mime: "video/mp4", thumb: (m.video_note.thumbnail || m.video_note.thumb || {}).file_id };
  if (m.animation) return { kind: "video", fileId: m.animation.file_id, size: m.animation.file_size, width: m.animation.width, height: m.animation.height, duration: m.animation.duration, mime: m.animation.mime_type || "video/mp4", thumb: (m.animation.thumbnail || {}).file_id };
  if (m.document && /^(image|video)\//.test(m.document.mime_type || "")) return { kind: m.document.mime_type.startsWith("video") ? "video" : "photo", fileId: m.document.file_id, size: m.document.file_size, mime: m.document.mime_type, thumb: (m.document.thumbnail || {}).file_id };
  return null;
}
async function onMedia(user, chat, m, md0, state, day) {
  const caption = String(m.caption || "").trim();
  let entry = null;
  state.groups = state.groups || {};
  if (m.media_group_id && state.groups[m.media_group_id]) entry = await store.getEntry(user.id, state.groups[m.media_group_id]);
  if (!entry && !caption) entry = await recentEntry(user, state, day);
  if (entry && caption) entry = await store.updateEntry(user.id, entry.id, { body: (entry.body ? entry.body + "\n\n" : "") + caption });
  if (!entry) entry = await store.addEntry(user.id, { day, body: caption, source: "tg", kind: "note" });
  await storage.putFromTelegram(user.id, { ...md0, day: entry.day, entryId: entry.id, caption: null, fromChat: chat, messageId: m.message_id, thumbFileId: md0.thumb });
  if (m.media_group_id) { state.groups[m.media_group_id] = entry.id; const ks = Object.keys(state.groups); if (ks.length > 20) delete state.groups[ks[0]]; }
  state.last = { id: entry.id, day, at: Date.now() }; await setState(chat, state);
  if (m.media_group_id && state.groupAck === m.media_group_id) return;           // albom uchun bitta javob
  if (m.media_group_id) { state.groupAck = m.media_group_id; await setState(chat, state); }
  const big = (md0.size || 0) > 20 * 1048576;
  return send(chat, `${md0.kind === "video" ? "🎬" : "📷"} Saqlandi va yozuvga biriktirildi${big ? "\n(20 MB dan katta — ilovada «Telegramda ochish» orqali ko'rinadi)" : ""}`, { reply_to_message_id: m.message_id, ...kb([[appBtn("✏️ Ilovada ko'rish", day)]]) });
}

/* ---------- ovoz ---------- */
async function onVoice(user, chat, m, state, day) {
  const v = m.voice || m.audio;
  const wait = await send(chat, ai.enabled() ? "🎤 Tinglayapman…" : "🎤 Ovoz saqlanmoqda…", { reply_to_message_id: m.message_id });
  let text = null;
  if (ai.enabled() && (v.file_size || 0) <= 18 * 1048576) { try { text = await ai.transcribe(await tg.downloadBuffer(v.file_id), v.mime_type || "audio/ogg"); } catch (e) { console.warn("[bot] voice:", e.message); } }
  if (state.qa && state.qa.day && text) { await tg.call("deleteMessage", { chat_id: chat, message_id: wait.message_id }).catch(() => {}); return onAnswer(user, chat, text, state); }
  const e = await store.addEntry(user.id, { day, body: text || "", title: text ? "" : "Ovozli yozuv", source: "tg", kind: "voice" });
  await storage.putFromTelegram(user.id, { kind: "voice", fileId: v.file_id, size: v.file_size, duration: v.duration, mime: (v.mime_type || "audio/ogg").split(";")[0], day, entryId: e.id, fromChat: chat, messageId: m.message_id });
  state.last = { id: e.id, day, at: Date.now() }; await setState(chat, state);
  return tg.edit(chat, wait.message_id, text ? `✓ Yozildi:\n<i>${esc(text.slice(0, 3000))}</i>` : "✓ Ovozli yozuv saqlandi" + (ai.enabled() ? " (matnga aylantirib bo'lmadi)" : ""), kb([moodRow("em:" + e.id), [{ text: "↩️ Bekor qilish", callback_data: "del:" + e.id }]]));
}

/* ---------- kun savollari oqimi ---------- */
async function startQA(user, chat, day, { askMood = true } = {}) {
  const meta = await store.getDayMeta(user.id, day);
  if (askMood && !meta.mood) {
    return send(chat, `🌙 <b>${esc(dayLabel(day))}</b>\nKuningiz qanday o'tdi?`, kb([moodRow("dm:" + day), [{ text: "Keyinroq", callback_data: "later" }]]));
  }
  const wait = await send(chat, "✨ Bugungi savollarni tayyorlayapman…");
  let q = meta.questions;
  const answered = q && q.list && q.list.some(x => x.a);
  if (!q || !q.list || !q.list.length || answered) {
    const ctx = await qCtx(user, day);
    const g = await ai.dailyQuestions(ctx);
    q = { list: g.questions.map(t => ({ q: t, a: "" })), ai: g.ai, at: new Date().toISOString(), entryId: null };
    await store.setDay(user.id, day, { questions: q });
  }
  const state = await getState(chat); state.qa = { day, i: 0 }; await setState(chat, state);
  await tg.call("deleteMessage", { chat_id: chat, message_id: wait.message_id }).catch(() => {});
  return askQ(chat, q, 0);
}
async function qCtx(user, day) {
  const d = await store.getDay(user.id, day);
  const recent = (await store.listEntries(user.id, { from: addDays(day, -4), to: addDays(day, -1), limit: 10 })).map(e => ({ day: e.day, mood: e.mood, text: e.body }));
  const st = await links.forDay(user.id, day, { live: day === today(user.tz) }).catch(() => ({}));
  return { day, label: dayLabel(day), mood: d.mood, entries: d.entries.map(e => (e.title ? e.title + ": " : "") + e.body), stats: links.brief(st), recent, about: (user.settings || {}).about };
}
function askQ(chat, q, i) {
  return send(chat, `<b>${i + 1}/${q.list.length}.</b> ${esc(q.list[i].q)}\n\n<i>Yozing yoki ovozli xabar yuboring.</i>`, kb([[{ text: "⏭ O'tkazib yuborish", callback_data: "qs" }, { text: "✅ Yakunlash", callback_data: "qd" }]]));
}
async function onAnswer(user, chat, text, state) {
  const day = state.qa.day, meta = await store.getDayMeta(user.id, day), q = meta.questions;
  if (!q || !q.list) { delete state.qa; await setState(chat, state); return; }
  const i = state.qa.i; q.list[i].a = q.list[i].a ? q.list[i].a + "\n" + text : text;
  await store.setDay(user.id, day, { questions: q });
  return nextQ(user, chat, state, q);
}
async function nextQ(user, chat, state, q) {
  state.qa.i++;
  if (state.qa.i < q.list.length) { await setState(chat, state); return askQ(chat, q, state.qa.i); }
  return finishQA(user, chat, state);
}
async function finishQA(user, chat, state) {
  const day = state.qa.day; delete state.qa; await setState(chat, state);
  const meta = await store.getDayMeta(user.id, day), q = meta.questions;
  if (!q || !q.list.some(x => String(x.a || "").trim())) return send(chat, "Mayli, boshqa safar 🙂 Xohlagan payt shunchaki yozib yuboravering.");
  const wait = await send(chat, "✍️ Javoblaringizdan yozuv tuzyapman…");
  const c = await ai.composeEntry({ label: dayLabel(day), mood: meta.mood, qa: q.list, about: (user.settings || {}).about });
  let e;
  if (q.entryId && await store.getEntry(user.id, q.entryId)) e = await store.updateEntry(user.id, q.entryId, { title: c.title, body: c.body, meta: { qa: q.list } });
  else e = await store.addEntry(user.id, { day, title: c.title, body: c.body, kind: "ai", source: "questions", meta: { qa: q.list } });
  q.entryId = e.id; await store.setDay(user.id, day, { questions: q });
  return tg.edit(chat, wait.message_id, `📔 <b>${esc(e.title || "Bugungi yozuv")}</b>\n\n${md(e.body).slice(0, 3500)}\n\n✓ Kundalikka saqlandi.`, kb([[appBtn("✏️ Tahrirlash", day)]]));
}

/* ---------- callback tugmalar ---------- */
async function onCallback(cq) {
  const chat = cq.message && cq.message.chat.id, data = String(cq.data || "");
  const ack = (text) => tg.call("answerCallbackQuery", { callback_query_id: cq.id, text: text || undefined }).catch(() => {});
  const user = chat ? await userByChat(chat) : null;
  if (!user) return ack("Avval ulang");
  let m;
  if ((m = /^em:(\w+):(\d)$/.exec(data))) {                     // yozuv kayfiyati
    const e = await store.updateEntry(user.id, m[1], { mood: +m[2] }); if (!e) return ack("Yozuv topilmadi");
    await store.setDay(user.id, e.day, { mood: +m[2] }, { onlyIfEmpty: true });
    await tg.call("editMessageReplyMarkup", { chat_id: chat, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [[{ text: `${MOOD_EMOJI[m[2]]} ${MOODS[m[2]]}`, callback_data: "noop" }]] } }).catch(() => {});
    return ack(MOOD_EMOJI[m[2]] + " belgilandi");
  }
  if ((m = /^dm:(\d{4}-\d{2}-\d{2}):(\d)$/.exec(data))) {       // kun kayfiyati
    await store.setDay(user.id, m[1], { mood: +m[2] });
    await tg.edit(chat, cq.message.message_id, `Kayfiyat: ${MOOD_EMOJI[m[2]]} <b>${MOODS[m[2]]}</b>`).catch(() => {});
    ack();
    if (((user.settings || {}).questions) !== false) return startQA(user, chat, m[1], { askMood: false });
    return;
  }
  if ((m = /^del:(\w+)$/.exec(data))) {
    const ok = await store.deleteEntry(user.id, m[1]);
    if (ok) await tg.edit(chat, cq.message.message_id, "🗑 Yozuv o'chirildi.", kb([[{ text: "↩️ Qaytarish", callback_data: "und:" + m[1] }]])).catch(() => {});
    return ack(ok ? "O'chirildi" : "Topilmadi");
  }
  if ((m = /^und:(\w+)$/.exec(data))) { await store.restoreEntry(user.id, m[1]); await tg.edit(chat, cq.message.message_id, "↩️ Yozuv qaytarildi.").catch(() => {}); return ack(); }
  if (data === "qs" || data === "qd") {
    const state = await getState(chat);
    if (!state.qa) return ack("Savollar tugagan");
    await tg.call("editMessageReplyMarkup", { chat_id: chat, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    ack();
    if (data === "qd") return finishQA(user, chat, state);
    const q = (await store.getDayMeta(user.id, state.qa.day)).questions;
    return nextQ(user, chat, state, q);
  }
  if (data === "qa") { ack(); return startQA(user, chat, today(user.tz)); }
  if (data === "later") { await tg.edit(chat, cq.message.message_id, "Mayli 🙂 Xohlagan payt /savol deb yozing.").catch(() => {}); return ack(); }
  return ack();
}

/* ---------- buyruqlar ---------- */
async function cmdToday(user, chat) {
  const day = today(user.tz), d = await store.getDay(user.id, day);
  const st = await links.forDay(user.id, day, { live: true }).catch(() => ({}));
  const med = d.entries.reduce((a, e) => a + e.media.length, 0) + d.media.length;
  let s = `📅 <b>${esc(dayLabel(day))}</b>\n`;
  s += `Kayfiyat: ${d.mood ? MOOD_EMOJI[d.mood] + " " + MOODS[d.mood] : "belgilanmagan"}\n`;
  s += `Yozuvlar: <b>${d.entries.length}</b>${med ? ` · media: ${med}` : ""}\n`;
  for (const e of d.entries.slice(-5)) s += `\n• ${esc(new Date(e.at).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit", timeZone: user.tz }))} — ${esc((e.title || e.body || "📷").replace(/\s+/g, " ").slice(0, 90))}`;
  for (const v of Object.values(st)) if (v && v.ok) s += `\n\n<b>${esc(v.name)}</b>: ${v.cards.map(c => `${esc(c.label)} ${esc(c.value)}`).join(" · ")}`;
  if (d.gratitude && d.gratitude.filter(Boolean).length) s += `\n\n🤲 Shukr: ${d.gratitude.filter(Boolean).map(esc).join("; ")}`;
  return send(chat, s, kb([[{ text: "✨ Savollar", callback_data: "qa" }, appBtn("📔 Ochish", day)]]));
}
async function cmdMemories(user, chat) {
  const day = today(user.tz), items = await store.onThisDay(user.id, day);
  if (!items.length) {
    const any = await store.listEntries(user.id, { to: addDays(day, -7), limit: 200 });
    if (!any.length) return send(chat, "Hali eski xotiralar yo'q — yozishda davom eting, bir kun bu yerda chiroyli xotiralar paydo bo'ladi 🌱");
    const e = any[Math.floor(Math.random() * any.length)];
    return send(chat, `🎲 <b>Tasodifiy xotira · ${esc(dayLabel(e.day))}</b>\n\n${md((e.title ? e.title + "\n" : "") + e.body).slice(0, 3500)}`, kb([[appBtn("📔 O'sha kunni ochish", e.day)]]));
  }
  for (const it of items.slice(0, 3)) {
    const e = it.entries[0];
    await send(chat, `🕰 <b>${esc(it.label)} · ${esc(dayLabel(it.day))}</b>\n\n${md((e.title ? e.title + "\n" : "") + e.body).slice(0, 3000)}`, kb([[appBtn("📔 O'sha kunni ochish", it.day)]]));
  }
}
async function cmdWeek(user, chat) {
  if (!ai.enabled()) return send(chat, "AI kaliti o'rnatilmagan (GEMINI_API_KEY).");
  const wait = await send(chat, "🧠 Oxirgi 7 kunni tahlil qilyapman…");
  const to = today(user.tz), from = addDays(to, -6);
  const text = await require("./routes/api").reviewText(user.id, from, to);
  if (!text) return tg.edit(chat, wait.message_id, "Oxirgi 7 kunda yozuv yo'q.");
  const parts = chunks(md(text));
  await tg.edit(chat, wait.message_id, `📊 <b>Haftalik tahlil</b> (${from} — ${to})\n\n` + parts[0]);
  for (const p of parts.slice(1)) await send(chat, p);
}

/* ---------- PDF kundalik ---------- */
const pdfTime = u => { const s = u.settings || {}; return s.pdf === undefined ? "23:50" : s.pdf; };
const appBase = () => publicBase();
async function hasContent(uid, day) { const c = (await store.calendar(uid, day, day))[0]; return !!(c && (c.n || c.mood || c.media)); }
async function sendPdfs(user, chat, day, { force = false } = {}) {
  if (!force && !(await hasContent(user.id, day))) return false;
  await tg.call("sendChatAction", { chat_id: chat, action: "upload_document" }).catch(() => {});
  const year = day.slice(0, 4);
  const [d, book] = await Promise.all([
    pdf.build(user.id, { from: day, to: day, mode: "day", full: true, appUrl: appBase() }),
    pdf.build(user.id, { from: year + "-01-01", to: day, mode: "book", title: "Moomin Diary " + year, appUrl: appBase() })
  ]);
  let bk = book, label = `«Moomin Diary ${year}» kitobi`;
  if (book.buf.length > 48 * 1048576) {          // Telegram 50 MB chegarasi — oylik kitobga o'tamiz
    bk = await pdf.build(user.id, { from: day.slice(0, 7) + "-01", to: day, mode: "book", title: `Moomin Diary · ${OY(day)}`, appUrl: appBase() });
    label = `«${OY(day)}» kitobi (yillik kitob 50 MB dan oshdi)`;
  }
  const pg = (bk.toc.find(t => t.day === day) || {}).page;
  const files = [{ buf: d.buf, name: `${day} — ${dayLabel(day).split(",")[0]}.pdf`, mime: "application/pdf" }];
  if (bk.days) files.push({ buf: bk.buf, name: bk.name, mime: "application/pdf" });
  await tg.sendDocuments(chat, files, `📔 <b>${esc(dayLabel(day))}</b> kundaligi${bk.days ? `\n📚 ${esc(label)}: ${bk.days} kun, ${bk.pages} sahifa${pg ? ` · bu kun ${pg}-sahifada` : ""}` : ""}`);
  return true;
}
const OY = day => `${require("./lib/util").OYLAR[+day.slice(5, 7) - 1]} ${day.slice(0, 4)}`;
async function sendBook(user, chat, kind) {
  const t = today(user.tz);
  await tg.call("sendChatAction", { chat_id: chat, action: "upload_document" }).catch(() => {});
  const o = kind === "oy" ? { from: t.slice(0, 7) + "-01", title: `Moomin Diary · ${OY(t)}` } : kind === "hammasi" ? { from: "2000-01-01", title: "Moomin Diary" } : { from: t.slice(0, 4) + "-01-01", title: "Moomin Diary " + t.slice(0, 4) };
  const b = await pdf.build(user.id, { ...o, to: t, mode: "book", appUrl: appBase() });
  if (!b.days) return send(chat, "Bu davrda hali yozuv yo'q.");
  if (b.buf.length > 49 * 1048576) return send(chat, "Kitob 50 MB dan katta chiqdi — /kitob oy bilan oylik kitobni oling yoki ilovadan yuklab oling.");
  return tg.sendDocuments(chat, [{ buf: b.buf, name: b.name, mime: "application/pdf" }], `📚 <b>${esc(o.title)}</b> · ${b.days} kun, ${b.pages} sahifa`);
}

/* ---------- omborxona kanali ---------- */
async function onChannelPost(p) {
  const text = String(p.text || "").trim();
  const m = /^\/(omborxona|vault)(?:@\w+)?(?:\s+(\S+))?/i.exec(text);
  if (!m) return;
  if (String(m[2] || "").toUpperCase() !== vaultCode()) return send(p.chat.id, "❌ Kod noto'g'ri. To'g'ri buyruqni ilovadagi Sozlamalar → Omborxona bo'limidan oling.");
  await db.kvSet("vault", { chat_id: p.chat.id, title: p.chat.title || "" });
  await tg.call("deleteMessage", { chat_id: p.chat.id, message_id: p.message_id }).catch(() => {});
  return send(p.chat.id, `✅ <b>${esc(p.chat.title || "Kanal")}</b> — Moomin Diary omborxonasi sifatida ulandi.\nRasm va videolaringiz shu yerda saqlanadi. Kanalni o'chirmang va botni admin'likdan olmang.`);
}

/* ---------- vaqtli ishlar (cron har 5-15 daqiqada chaqiradi) ---------- */
async function wasSent(uid, what, day) { const r = await db.query("INSERT INTO sent_log(user_id,what,day) VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [uid, what, day]); return r.rowCount === 0; }
const unSent = (uid, what, day) => db.query("DELETE FROM sent_log WHERE user_id=$1 AND what=$2 AND day=$3", [uid, what, day]).catch(() => {});
const minutes = hm => { const [h, m] = String(hm).split(":").map(Number); return h * 60 + m; };
async function tick() {
  const users = await db.all("SELECT * FROM users");
  const done = [];
  for (const u of users) {
    const p = partsIn(u.tz), now = p.hour * 60 + p.minute, s = u.settings || {};
    try {
      // kun oxirida ulangan ilovalar raqamlarini saqlab qo'yamiz (tarix uchun)
      if (now >= 23 * 60 + 30 && !(await wasSent(u.id, "snap", p.day))) { await links.forDay(u.id, p.day, { live: true, force: true }).catch(() => {}); done.push(`snap:${u.id}`); }
      if (!u.tg_chat_id || !tg.enabled()) continue;
      if (s.reminder && now >= minutes(s.reminder) && now - minutes(s.reminder) < 180 && !(await wasSent(u.id, "evening", p.day))) {
        const n = (await store.listEntries(u.id, { from: p.day, to: p.day, limit: 50 })).length;
        await startQA(u, u.tg_chat_id, p.day, { askMood: true });
        if (n === 0) await send(u.tg_chat_id, "Bugun hali hech narsa yozmadingiz — 2 daqiqa ajrating, kelajakdagi o'zingiz rahmat aytadi 🌱").catch(() => {});
        done.push(`evening:${u.id}`);
      }
      if (s.morning && now >= minutes(s.morning) && now - minutes(s.morning) < 180 && !(await wasSent(u.id, "morning", p.day))) {
        const mem = await store.onThisDay(u.id, p.day);
        await send(u.tg_chat_id, `☀️ <b>Xayrli tong!</b> ${esc(dayLabel(p.day))}\nBugun uchun bitta niyatingizni yozib qo'ying.${mem.length ? `\n\n🕰 ${esc(mem[0].label)}: ${esc(((mem[0].entries[0] || {}).title || (mem[0].entries[0] || {}).body || "").slice(0, 200))}` : ""}`).catch(() => {});
        done.push(`morning:${u.id}`);
      }
      const pt = pdfTime(u);
      if (pt) {
        if (now >= minutes(pt) && !(await wasSent(u.id, "pdf", p.day))) { if (await sendPdfs(u, u.tg_chat_id, p.day).catch(e => { console.warn("[pdf]", e.message); unSent(u.id, "pdf", p.day); return false; })) done.push(`pdf:${u.id}`); }
        // server uxlab qolgan bo'lsa — kechagi PDF ertalabgacha yetkaziladi
        const y = addDays(p.day, -1);
        if (p.hour < 6 && minutes(pt) > now && !(await wasSent(u.id, "pdf", y))) { if (await sendPdfs(u, u.tg_chat_id, y).catch(e => { console.warn("[pdf]", e.message); unSent(u.id, "pdf", y); return false; })) done.push(`pdf-y:${u.id}`); }
      }
      if (s.weekly && p.wd === "Sun" && now >= 20 * 60 && !(await wasSent(u.id, "weekly", p.day))) { await cmdWeek(u, u.tg_chat_id).catch(() => {}); done.push(`weekly:${u.id}`); }
    } catch (e) { console.warn("[tick]", u.id, e.message); }
  }
  return done;
}

/* ---------- ishga tushirish ---------- */
async function start(app) {
  if (!tg.enabled()) { console.log("[bot] TELEGRAM_BOT_TOKEN yo'q — bot o'chiq"); return; }
  const secret = hookSecret();
  app.post("/tg/" + secret, (req, res) => {
    if (req.get("x-telegram-bot-api-secret-token") !== secret) return res.sendStatus(401);
    res.sendStatus(200);
    handleUpdate(req.body || {});
  });
  try {
    const info = await botInfo();
    const base = publicBase();
    await tg.call("setMyCommands", { commands: [
      { command: "bugun", description: "Bugungi kun xulosasi" }, { command: "savol", description: "AI savollari → tayyor yozuv" },
      { command: "kayfiyat", description: "Bugungi kayfiyat" }, { command: "xotira", description: "Bir yil oldin bugun" },
      { command: "hafta", description: "Haftalik AI tahlil" }, { command: "pdf", description: "Bugungi PDF + kundalik kitobi" }, { command: "kitob", description: "Yil kitobi (PDF)" }, { command: "eslatma", description: "Kechki eslatma vaqti" }, { command: "ilova", description: "Ilovani ochish" }] }).catch(() => {});
    if (base) {
      await tg.call("setWebhook", { url: `${base}/tg/${secret}`, secret_token: secret, allowed_updates: ["message", "callback_query", "channel_post"], drop_pending_updates: false });
      await tg.call("setChatMenuButton", { menu_button: { type: "web_app", text: "Kundalik", web_app: { url: base + "/" } } }).catch(() => {});
      mode = "webhook";
    } else if (process.env.TG_POLLING !== "0") { await tg.call("deleteWebhook", {}); mode = "polling"; poll(); }
    console.log(`[bot] @${info.username} · ${mode}`);
  } catch (e) { console.warn("[bot] start:", e.message); }
}
async function poll() {
  if (polling) return; polling = true;
  while (mode === "polling") {
    try {
      const ups = await tg.call("getUpdates", { offset: pollOffset, timeout: 25, allowed_updates: ["message", "callback_query", "channel_post"] }, 35000);
      for (const u of ups) { pollOffset = u.update_id + 1; await handleUpdate(u); }
    } catch (e) { await new Promise(r => setTimeout(r, 3000)); }
  }
  polling = false;
}

module.exports = { start, tick, handleUpdate, botInfo, vaultCode, hookSecret, sendPdfs };
