// routes/api.js — ilova (PWA) uchun REST API.
const express = require("express");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const db = require("../lib/db");
const store = require("../lib/store");
const storage = require("../lib/storage");
const links = require("../lib/links");
const ai = require("../lib/ai");
const tg = require("../lib/tg");
const { sign, requireAuth, forget, checkInitData } = require("../lib/auth");
const { ISO, today, addDays, dayLabel, rid, sha, encOn, dec, mediaSig } = require("../lib/util");

const r = express.Router();
const up = multer({ storage: multer.memoryStorage(), limits: { fileSize: storage.UPLOAD_MAX, files: 2 } });
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const dayParam = req => (ISO.test(req.params.day || "") ? req.params.day : null);

/* ===================== kirish ===================== */
const pubUser = u => ({ id: u.id, email: u.email, name: u.name, tz: u.tz, settings: u.settings || {}, telegram: u.tg_chat_id ? { linked: true, username: u.tg_username || null } : { linked: false } });
r.post("/auth/register", wrap(async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase(), pass = String(req.body.password || ""), name = String(req.body.name || "").trim().slice(0, 60);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad(res, "Email noto'g'ri");
  if (pass.length < 6) return bad(res, "Parol kamida 6 belgi bo'lsin");
  if (String(process.env.SIGNUP_CLOSED || "") === "1" && (await db.one("SELECT count(*)::int n FROM users")).n > 0) return bad(res, "Ro'yxatdan o'tish yopiq", 403);
  if (await db.one("SELECT 1 FROM users WHERE email=$1", [email])) return bad(res, "Bu email bilan hisob bor — kiring", 409);
  const u = await db.one("INSERT INTO users(email,pass_hash,name) VALUES($1,$2,$3) RETURNING *", [email, await bcrypt.hash(pass, 10), name || email.split("@")[0]]);
  res.json({ token: sign(u), user: pubUser(u) });
}));
r.post("/auth/login", wrap(async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const u = await db.one("SELECT * FROM users WHERE email=$1", [email]);
  if (!u || !u.pass_hash || !(await bcrypt.compare(String(req.body.password || ""), u.pass_hash))) return bad(res, "Email yoki parol noto'g'ri", 401);
  res.json({ token: sign(u), user: pubUser(u) });
}));
// Telegram Mini App ichida ochilganda — parolsiz kirish (bot tokeni bilan imzolangan initData)
r.post("/auth/telegram", wrap(async (req, res) => {
  const tu = checkInitData(String(req.body.initData || ""), tg.token());
  if (!tu || !tu.id) return bad(res, "Telegram ma'lumoti tasdiqlanmadi", 401);
  let u = await db.one("SELECT * FROM users WHERE tg_chat_id=$1", [tu.id]);
  if (!u) return res.status(404).json({ error: "Bu Telegram hisobi kundalikka ulanmagan. Ilovada ro'yxatdan o'ting yoki kiring, so'ng Sozlamalar → Telegram → Ulash.", needLink: true });
  res.json({ token: sign(u), user: pubUser(u) });
}));

r.use(requireAuth);

r.get("/me", wrap(async (req, res) => {
  const u = await db.one("SELECT * FROM users WHERE id=$1", [req.uid]);
  const me = tg.enabled() ? await require("../bot").botInfo().catch(() => null) : null;
  res.json({ user: pubUser(u), today: today(u.tz), ai: ai.enabled(), encryption: encOn(), storage: await storage.info(), bot: me ? { username: me.username } : null, version: require("../package.json").version });
}));
r.patch("/me", wrap(async (req, res) => {
  const b = req.body || {};
  if (b.name !== undefined) await db.query("UPDATE users SET name=$2 WHERE id=$1", [req.uid, String(b.name).trim().slice(0, 60)]);
  if (b.tz) { try { new Intl.DateTimeFormat("en", { timeZone: b.tz }); await db.query("UPDATE users SET tz=$2 WHERE id=$1", [req.uid, b.tz]); } catch (e) { return bad(res, "Vaqt zonasi noto'g'ri"); } }
  if (b.settings && typeof b.settings === "object") {
    const s = {}, B = b.settings;
    if (B.reminder !== undefined) s.reminder = /^\d{2}:\d{2}$/.test(B.reminder) ? B.reminder : null;
    if (B.morning !== undefined) s.morning = /^\d{2}:\d{2}$/.test(B.morning) ? B.morning : null;
    if (B.weekly !== undefined) s.weekly = !!B.weekly;
    if (B.about !== undefined) s.about = String(B.about || "").slice(0, 1500);
    if (B.questions !== undefined) s.questions = !!B.questions;
    if (B.pdf !== undefined) s.pdf = /^\d{2}:\d{2}$/.test(B.pdf) ? B.pdf : null;
    await store.setSettings(req.uid, s);
  }
  const u = await db.one("SELECT * FROM users WHERE id=$1", [req.uid]);
  res.json({ user: pubUser(u) });
}));
r.post("/auth/password", wrap(async (req, res) => {
  const u = await db.one("SELECT * FROM users WHERE id=$1", [req.uid]);
  if (u.pass_hash && !(await bcrypt.compare(String(req.body.old || ""), u.pass_hash))) return bad(res, "Eski parol noto'g'ri", 401);
  if (String(req.body.password || "").length < 6) return bad(res, "Parol kamida 6 belgi");
  await db.query("UPDATE users SET pass_hash=$2 WHERE id=$1", [req.uid, await bcrypt.hash(String(req.body.password), 10)]);
  res.json({ ok: true });
}));
r.post("/auth/logout-all", wrap(async (req, res) => {
  const u = await db.one("UPDATE users SET token_ver=token_ver+1 WHERE id=$1 RETURNING *", [req.uid]); forget(req.uid);
  res.json({ token: sign(u) });
}));

/* ===================== kun ===================== */
r.get("/day/:day", wrap(async (req, res) => {
  const day = dayParam(req); if (!day) return bad(res, "Sana noto'g'ri");
  const tz = await store.tzOf(req.uid), t = today(tz);
  const d = await store.getDay(req.uid, day);
  d.isToday = day === t; d.label = dayLabel(day);
  res.json(d);
}));
r.get("/day/:day/stats", wrap(async (req, res) => {
  const day = dayParam(req); if (!day) return bad(res, "Sana noto'g'ri");
  const t = today(await store.tzOf(req.uid));
  res.json({ day, stats: await links.forDay(req.uid, day, { live: day === t || req.query.force === "1", force: req.query.force === "1" }) });
}));
r.patch("/day/:day", wrap(async (req, res) => {
  const day = dayParam(req); if (!day) return bad(res, "Sana noto'g'ri");
  const b = req.body || {}, p = {};
  for (const k of ["mood", "energy", "gratitude", "highlight"]) if (b[k] !== undefined) p[k] = b[k];
  res.json(await store.setDay(req.uid, day, p));
}));
async function questionCtx(uid, day) {
  const u = await store.user(uid);
  const d = await store.getDay(uid, day);
  const recent = (await store.listEntries(uid, { from: addDays(day, -4), to: addDays(day, -1), limit: 12 })).map(e => ({ day: e.day, mood: e.mood, text: (e.title ? e.title + ": " : "") + e.body }));
  const st = await links.forDay(uid, day, { live: day === today(u.tz) }).catch(() => ({}));
  return { day, label: dayLabel(day), mood: d.mood, entries: d.entries.map(e => (e.title ? e.title + ": " : "") + e.body), stats: links.brief(st), recent, about: (u.settings || {}).about, d };
}
r.post("/day/:day/questions", wrap(async (req, res) => {
  const day = dayParam(req); if (!day) return bad(res, "Sana noto'g'ri");
  const cur = (await store.getDayMeta(req.uid, day)).questions;
  if (cur && cur.list && cur.list.length && !req.body.fresh) return res.json(cur);
  const ctx = await questionCtx(req.uid, day);
  const g = await ai.dailyQuestions(ctx);
  const q = { list: g.questions.map(t => ({ q: t, a: "" })), ai: g.ai, at: new Date().toISOString(), entryId: null };
  await store.setDay(req.uid, day, { questions: q });
  res.json(q);
}));
r.put("/day/:day/questions", wrap(async (req, res) => {
  const day = dayParam(req); if (!day) return bad(res, "Sana noto'g'ri");
  const cur = (await store.getDayMeta(req.uid, day)).questions || { list: [] };
  const answers = Array.isArray(req.body.answers) ? req.body.answers : [];
  cur.list = cur.list.map((x, i) => ({ ...x, a: answers[i] !== undefined ? String(answers[i] || "").slice(0, 5000) : x.a }));
  let entry = null;
  if (req.body.compose) {
    const u = await store.user(req.uid), meta = await store.getDayMeta(req.uid, day);
    const c = await ai.composeEntry({ label: dayLabel(day), mood: meta.mood, qa: cur.list, about: (u.settings || {}).about });
    if (!c) return bad(res, "Avval kamida bitta savolga javob yozing");
    if (cur.entryId && await store.getEntry(req.uid, cur.entryId)) entry = await store.updateEntry(req.uid, cur.entryId, { title: c.title, body: c.body, meta: { qa: cur.list } });
    else entry = await store.addEntry(req.uid, { day, title: c.title, body: c.body, kind: "ai", source: "questions", meta: { qa: cur.list } });
    cur.entryId = entry.id;
  }
  await store.setDay(req.uid, day, { questions: cur });
  res.json({ questions: cur, entry });
}));
r.get("/memories/:day", wrap(async (req, res) => { const day = dayParam(req); if (!day) return bad(res, "Sana noto'g'ri"); res.json({ items: await store.onThisDay(req.uid, day) }); }));

/* ===================== yozuvlar ===================== */
r.get("/entries", wrap(async (req, res) => res.json({ items: await store.listEntries(req.uid, { from: req.query.from, to: req.query.to, query: req.query.q, tag: req.query.tag, kind: req.query.kind, pinned: req.query.pinned === "1", limit: req.query.limit }) })));
r.post("/entries", wrap(async (req, res) => {
  const b = req.body || {};
  if (!String(b.body || "").trim() && !String(b.title || "").trim() && !b.allowEmpty) return bad(res, "Yozuv bo'sh");
  const e = await store.addEntry(req.uid, { day: b.day, title: b.title, body: b.body, mood: b.mood, tags: b.tags, kind: b.kind === "voice" ? "voice" : "note", source: "app", at: b.at, meta: b.meta && typeof b.meta === "object" ? { loc: b.meta.loc, weather: b.meta.weather } : {} });
  if (Array.isArray(b.mediaIds) && b.mediaIds.length) { await db.query("UPDATE media SET entry_id=$3, day=$4 WHERE user_id=$1 AND id = ANY($2)", [req.uid, b.mediaIds, e.id, e.day]); return res.json(await store.getEntry(req.uid, e.id)); }
  res.json(e);
}));
r.get("/entries/:id", wrap(async (req, res) => { const e = await store.getEntry(req.uid, req.params.id); return e ? res.json(e) : bad(res, "Topilmadi", 404); }));
r.patch("/entries/:id", wrap(async (req, res) => {
  const e = await store.updateEntry(req.uid, req.params.id, req.body || {}); if (!e) return bad(res, "Topilmadi", 404);
  if (Array.isArray(req.body.mediaIds)) { await db.query("UPDATE media SET entry_id=$3, day=$4 WHERE user_id=$1 AND id = ANY($2)", [req.uid, req.body.mediaIds, e.id, e.day]); return res.json(await store.getEntry(req.uid, e.id)); }
  res.json(e);
}));
r.delete("/entries/:id", wrap(async (req, res) => res.json({ ok: await store.deleteEntry(req.uid, req.params.id) })));
r.post("/entries/:id/restore", wrap(async (req, res) => res.json({ ok: await store.restoreEntry(req.uid, req.params.id) })));

/* ===================== media ===================== */
const KINDS = ["photo", "video", "voice"];
r.post("/media", up.fields([{ name: "file", maxCount: 1 }, { name: "thumb", maxCount: 1 }]), wrap(async (req, res) => {
  const f = req.files && req.files.file && req.files.file[0]; if (!f) return bad(res, "Fayl yo'q");
  const th = req.files.thumb && req.files.thumb[0];
  const b = req.body || {};
  const kind = KINDS.includes(b.kind) ? b.kind : /^video\//.test(f.mimetype) ? "video" : /^audio\//.test(f.mimetype) ? "voice" : "photo";
  if (!/^(image|video|audio)\//.test(f.mimetype)) return bad(res, "Faqat rasm, video yoki audio");
  const tz = await store.tzOf(req.uid);
  let day = ISO.test(b.day || "") ? b.day : today(tz), entryId = null;
  if (b.entryId) { const e = await store.getEntry(req.uid, b.entryId); if (!e) return bad(res, "Yozuv topilmadi", 404); entryId = e.id; day = e.day; }
  const thumb = th && th.size < 400 * 1024 ? th.buffer : null;
  const row = await storage.put(req.uid, { buf: f.buffer, mime: f.mimetype.split(";")[0], kind, day, entryId, width: +b.width || null, height: +b.height || null, duration: +b.duration || null, caption: b.caption ? String(b.caption).slice(0, 1000) : null, thumb, thumbJpeg: thumb });
  const m = await db.one(`SELECT ${store.MEDIA_COLS} FROM media WHERE id=$1`, [row.id]);
  res.json(store.pubMedia(m, req.uid));
}));
r.patch("/media/:id", wrap(async (req, res) => {
  const m = await db.one("SELECT id FROM media WHERE id=$1 AND user_id=$2", [req.params.id, req.uid]); if (!m) return bad(res, "Topilmadi", 404);
  if (req.body.entryId !== undefined) {
    if (req.body.entryId) { const e = await store.getEntry(req.uid, req.body.entryId); if (!e) return bad(res, "Yozuv topilmadi", 404); await db.query("UPDATE media SET entry_id=$2, day=$3 WHERE id=$1", [m.id, e.id, e.day]); }
    else await db.query("UPDATE media SET entry_id=NULL WHERE id=$1", [m.id]);
  }
  if (req.body.caption !== undefined) await db.query("UPDATE media SET caption=$2 WHERE id=$1", [m.id, require("../lib/util").enc(String(req.body.caption || "").slice(0, 1000)) || null]);
  res.json(store.pubMedia(await db.one(`SELECT ${store.MEDIA_COLS} FROM media WHERE id=$1`, [m.id]), req.uid));
}));
r.delete("/media/:id", wrap(async (req, res) => {
  const m = await db.one("SELECT * FROM media WHERE id=$1 AND user_id=$2", [req.params.id, req.uid]); if (!m) return bad(res, "Topilmadi", 404);
  await storage.remove(m); res.json({ ok: true });
}));
r.get("/gallery", wrap(async (req, res) => res.json({ items: await store.gallery(req.uid, { kind: req.query.kind, before: req.query.before, limit: req.query.limit }) })));
r.post("/transcribe", up.single("file"), wrap(async (req, res) => {
  if (!ai.enabled()) return bad(res, "AI kaliti (GEMINI_API_KEY) o'rnatilmagan", 503);
  if (!req.file) return bad(res, "Audio yo'q");
  const text = await ai.transcribe(req.file.buffer, req.file.mimetype);
  if (!text) return bad(res, "Ovozni matnga aylantirib bo'lmadi", 502);
  res.json({ text });
}));

/* ===================== kalendar, tahlil ===================== */
r.get("/calendar", wrap(async (req, res) => {
  const t = today(await store.tzOf(req.uid));
  const from = ISO.test(req.query.from || "") ? req.query.from : t.slice(0, 4) + "-01-01", to = ISO.test(req.query.to || "") ? req.query.to : t.slice(0, 4) + "-12-31";
  res.json({ from, to, today: t, days: await store.calendar(req.uid, from, to) });
}));
r.get("/stats", wrap(async (req, res) => res.json(await store.stats(req.uid, { from: req.query.from, to: req.query.to }))));
r.post("/review", wrap(async (req, res) => {
  if (!ai.enabled()) return bad(res, "AI kaliti (GEMINI_API_KEY) o'rnatilmagan", 503);
  const t = today(await store.tzOf(req.uid));
  const to = ISO.test(req.body.to || "") ? req.body.to : t, from = ISO.test(req.body.from || "") ? req.body.from : addDays(to, -6);
  const text = await reviewText(req.uid, from, to);
  if (!text) return bad(res, "Bu davrda yozuv yo'q yoki AI javob bermadi", 404);
  res.json({ from, to, text });
}));
async function reviewText(uid, from, to) {
  const u = await store.user(uid);
  const entries = await store.listEntries(uid, { from, to, limit: 1000 });
  const cal = await store.calendar(uid, from, to);
  const days = cal.map(c => ({ day: c.day, mood: c.mood, text: entries.filter(e => e.day === c.day).map(e => (e.title ? e.title + ". " : "") + e.body).join("\n") })).filter(d => d.text);
  for (const d of days) { const meta = await store.getDayMeta(uid, d.day); d.stats = links.brief(meta.stats); }
  return ai.review({ label: `${from} — ${to}`, days, about: (u.settings || {}).about });
}

/* ===================== ulangan ilovalar ===================== */
r.get("/links", wrap(async (req, res) => res.json({ items: await links.list(req.uid), presets: links.PRESETS })));
r.post("/links", wrap(async (req, res) => res.json(await links.add(req.uid, req.body || {}))));
r.delete("/links/:id", wrap(async (req, res) => { await links.remove(req.uid, +req.params.id); res.json({ ok: true }); }));

/* ===================== MCP kaliti ===================== */
r.get("/mcp-key", wrap(async (req, res) => {
  const k = await db.one("SELECT hint, created_at, last_used_at FROM api_keys WHERE user_id=$1 ORDER BY id DESC LIMIT 1", [req.uid]);
  res.json({ key: k ? { hint: k.hint, createdAt: k.created_at, lastUsedAt: k.last_used_at } : null });
}));
r.post("/mcp-key", wrap(async (req, res) => {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const key = "dia_" + [...crypto.randomBytes(40)].map(b => A[b % 62]).join("");
  await db.query("DELETE FROM api_keys WHERE user_id=$1", [req.uid]);
  await db.query("INSERT INTO api_keys(user_id,key_hash,hint,name) VALUES($1,$2,$3,'AI')", [req.uid, sha(key), key.slice(0, 8) + "…" + key.slice(-4)]);
  res.json({ key });
}));
r.delete("/mcp-key", wrap(async (req, res) => { await db.query("DELETE FROM api_keys WHERE user_id=$1", [req.uid]); res.json({ ok: true }); }));

/* ===================== Telegram ===================== */
r.get("/telegram", wrap(async (req, res) => {
  if (!tg.enabled()) return res.json({ enabled: false });
  const bot = require("../bot");
  const me = await bot.botInfo().catch(() => null);
  let u = await db.one("SELECT tg_chat_id, tg_username, tg_link_code FROM users WHERE id=$1", [req.uid]);
  if (!u.tg_link_code) { const c = rid("", 16); await db.query("UPDATE users SET tg_link_code=$2 WHERE id=$1", [req.uid, c]); u.tg_link_code = c; }
  const admin = await isAdmin(req.uid);
  res.json({ enabled: true, bot: me && me.username, linked: !!u.tg_chat_id, username: u.tg_username, link: me ? `https://t.me/${me.username}?start=${u.tg_link_code}` : null, vault: (await storage.info()).vault, admin, vaultCmd: admin ? "/omborxona " + bot.vaultCode() : null });
}));
r.post("/telegram/unlink", wrap(async (req, res) => { await db.query("UPDATE users SET tg_chat_id=NULL, tg_username=NULL, tg_link_code=NULL WHERE id=$1", [req.uid]); res.json({ ok: true }); }));

async function isAdmin(uid) {
  const emails = String(process.env.ADMIN_EMAILS || "").toLowerCase().split(/[,\s]+/).filter(Boolean);
  const u = await db.one("SELECT email FROM users WHERE id=$1", [uid]);
  if (emails.length) return !!(u && emails.includes(String(u.email || "").toLowerCase()));
  const first = await db.one("SELECT min(id) AS id FROM users");
  return first && +first.id === +uid;
}

/* ===================== PDF ===================== */
r.get("/pdf", wrap(async (req, res) => {
  const t = today(await store.tzOf(req.uid));
  const to = ISO.test(req.query.to || "") ? req.query.to : t, from = ISO.test(req.query.from || "") ? req.query.from : to.slice(0, 4) + "-01-01";
  if (from > to) return bad(res, "Sana oralig'i noto'g'ri");
  const mode = req.query.mode === "day" || from === to ? "day" : "book";
  const base = String(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  const title = mode === "book" ? (from.slice(0, 4) === to.slice(0, 4) && from.endsWith("-01-01") ? "Moomin Diary " + from.slice(0, 4) : "Moomin Diary") : undefined;
  const b = await require("../lib/pdf").build(req.uid, { from, to, mode, full: mode === "day", title, appUrl: base });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(b.name)}`);
  res.setHeader("X-Pdf-Pages", b.pages); res.setHeader("X-Pdf-Days", b.days);
  res.end(b.buf);
}));
r.post("/pdf/telegram", wrap(async (req, res) => {
  const u = await db.one("SELECT * FROM users WHERE id=$1", [req.uid]);
  if (!u.tg_chat_id) return bad(res, "Avval Telegramni ulang");
  const day = ISO.test(req.body.day || "") ? req.body.day : today(u.tz);
  await require("../bot").sendPdfs(u, u.tg_chat_id, day, { force: true });
  res.json({ ok: true });
}));

/* ===================== eksport ===================== */
r.get("/export", wrap(async (req, res) => {
  const u = await store.user(req.uid);
  const entries = await store.listEntries(req.uid, { limit: 1000 });
  let more = entries.length === 1000 ? await store.listEntries(req.uid, { to: addDays(entries[entries.length - 1].day, -1), limit: 1000 }) : [];
  const all = entries.concat(more);
  const days = await db.all("SELECT * FROM days WHERE user_id=$1 ORDER BY day", [req.uid]);
  const dmeta = await Promise.all(days.map(d => store.getDayMeta(req.uid, d.day)));
  res.setHeader("Content-Disposition", `attachment; filename="moomin-diary-${today(u.tz)}.json"`);
  res.json({ app: "Moomin Diary", exportedAt: new Date().toISOString(), user: { name: u.name, email: u.email }, days: dmeta, entries: all });
}));

module.exports = { router: r, reviewText };

/* ---------- media fayllari: /m/:id/:sig(/t) ---------- */
const media = express.Router();
media.get("/:id/:sig{/:v}", wrap(async (req, res) => {
  const m = await db.one("SELECT * FROM media WHERE id=$1", [req.params.id]);
  if (!m || mediaSig(m.id, m.user_id) !== req.params.sig) return res.status(404).end();
  if (req.params.v === "t") {
    if (!m.thumb) return res.status(404).end();
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable"); res.setHeader("Content-Type", "image/jpeg");
    return res.end(m.thumb);
  }
  await storage.serve(m, req, res);
}));
module.exports.media = media;
