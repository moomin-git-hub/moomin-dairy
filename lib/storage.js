// lib/storage.js — rasm, video va ovozli yozuvlar qayerda turadi.
//
//  tg  — (standart) sizning yopiq Telegram kanalingiz = bepul, cheksiz omborxona. Bazada faqat file_id.
//        Kanal ochib, botni admin qiling va kanalga /omborxona deb yozing — bot kanalni o'zi taniydi.
//        Bot API 20 MB gacha faylni qaytara oladi: ilova videoni yuklashdan oldin o'zi siqadi; kattarog'i
//        «Telegramda ochish» havolasi bilan ochiladi (fayl baribir kanalda saqlanib turadi).
//  s3  — Neon Object Storage / Cloudflare R2 / istalgan S3: AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID,
//        AWS_SECRET_ACCESS_KEY, S3_BUCKET (ixtiyoriy AWS_REGION). Berilsa — avtomatik shu ishlatiladi.
//  db  — hech narsa sozlanmagan bo'lsa: kichik rasmlar Postgres'ning o'zida (DB_MEDIA_MAX_MB, standart 6).
//  STORAGE_DRIVER=tg|s3|db — majburan tanlash.
const db = require("./db");
const tg = require("./tg");
const { rid } = require("./util");

const S3C = {
  bucket: String(process.env.S3_BUCKET || "").trim(), endpoint: String(process.env.AWS_ENDPOINT_URL_S3 || process.env.S3_ENDPOINT || "").trim(),
  id: String(process.env.AWS_ACCESS_KEY_ID || "").trim(), secret: String(process.env.AWS_SECRET_ACCESS_KEY || "").trim(), region: String(process.env.AWS_REGION || "auto").trim()
};
let s3client = null, S3 = null;
function s3() {
  if (s3client) return s3client;
  if (!(S3C.bucket && S3C.endpoint && S3C.id && S3C.secret)) return null;
  S3 = require("@aws-sdk/client-s3");
  s3client = new S3.S3Client({ region: S3C.region, endpoint: S3C.endpoint, forcePathStyle: true, credentials: { accessKeyId: S3C.id, secretAccessKey: S3C.secret },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
  return s3client;
}
const DB_MAX = Number(process.env.DB_MEDIA_MAX_MB || 6) * 1024 * 1024;
const UPLOAD_MAX = Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024;

async function vault() {
  const env = String(process.env.TG_VAULT_CHAT || "").trim();
  if (env) return { chat_id: Number(env) || env, title: "TG_VAULT_CHAT" };
  return db.kvGet("vault");
}
async function driver() {
  const forced = String(process.env.STORAGE_DRIVER || "").trim();
  if (forced === "s3" && s3()) return "s3";
  if (forced === "db") return "db";
  if (forced === "tg" && tg.enabled() && (await vault())) return "tg";
  if (s3()) return "s3";
  if (tg.enabled() && (await vault())) return "tg";
  return "db";
}
async function info() {
  const d = await driver(), v = await vault();
  return { driver: d, vault: v ? { title: v.title || "", ok: true } : null, s3: !!s3(), tg: tg.enabled(), uploadMaxMB: Math.round(UPLOAD_MAX / 1048576), dbMaxMB: Math.round(DB_MAX / 1048576), tgServeMaxMB: 20 };
}

const ext = mime => ({ "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png", "image/heic": "heic", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "audio/ogg": "ogg", "audio/webm": "webm", "audio/mpeg": "mp3", "audio/mp4": "m4a" }[mime] || "bin");

/** Ilovadan kelgan faylni saqlash. f = {buf, mime, kind, day, entryId, width, height, duration, caption, thumb} */
async function put(uid, f) {
  if (!f.buf || !f.buf.length) throw Object.assign(new Error("Fayl bo'sh"), { status: 400 });
  if (f.buf.length > UPLOAD_MAX) throw Object.assign(new Error(`Fayl juda katta (≤ ${Math.round(UPLOAD_MAX / 1048576)} MB)`), { status: 413 });
  const id = rid("m"), d = await driver();
  const row = { id, user_id: uid, entry_id: f.entryId || null, day: f.day, kind: f.kind, mime: f.mime, size: f.buf.length, width: f.width || null, height: f.height || null, duration: f.duration || null, driver: d, caption: f.caption || null, thumb: f.thumb || null };
  if (d === "s3") {
    row.s3_key = `diary/${uid}/${f.day}/${id}.${ext(f.mime)}`;
    await s3().send(new S3.PutObjectCommand({ Bucket: S3C.bucket, Key: row.s3_key, Body: f.buf, ContentType: f.mime }));
  } else if (d === "tg") {
    const v = await vault();
    const name = `${f.day}_${id}.${ext(f.mime)}`;
    const cap = `📔 ${f.day} · ${f.kind}${f.caption ? "\n" + String(f.caption).slice(0, 900) : ""}`;
    let msg;
    if (f.kind === "video") msg = await tg.upload("sendVideo", { chat_id: v.chat_id, caption: cap, supports_streaming: true, width: f.width || undefined, height: f.height || undefined, duration: f.duration ? Math.round(f.duration) : undefined, disable_notification: true }, "video", { buf: f.buf, mime: f.mime, name, thumb: f.thumbJpeg });
    else if (f.kind === "voice" && /ogg/.test(f.mime)) msg = await tg.upload("sendVoice", { chat_id: v.chat_id, caption: cap, disable_notification: true }, "voice", { buf: f.buf, mime: f.mime, name });
    else if (f.kind === "voice" && /mpeg|mp4|m4a/.test(f.mime)) msg = await tg.upload("sendAudio", { chat_id: v.chat_id, caption: cap, disable_notification: true }, "audio", { buf: f.buf, mime: f.mime, name });
    else msg = await tg.upload("sendDocument", { chat_id: v.chat_id, caption: cap, disable_notification: true }, "document", { buf: f.buf, mime: f.mime, name });
    const obj = msg.video || msg.audio || msg.voice || msg.document || (msg.photo && msg.photo[msg.photo.length - 1]);
    if (!obj) throw new Error("Telegram faylni qaytarmadi");
    row.tg_file_id = obj.file_id; row.tg_chat_id = msg.chat.id; row.tg_msg_id = msg.message_id;
  } else {
    if (f.buf.length > DB_MAX) throw Object.assign(new Error(`Omborxona sozlanmagan: bazaga faqat ${Math.round(DB_MAX / 1048576)} MB gacha fayl sig'adi. Sozlamalar → Omborxona bo'limiga qarang.`), { status: 413 });
    row.data = f.buf;
  }
  await insert(row);
  return row;
}

/** Telegram botga yuborilgan rasm/video/ovoz — fayl Telegram'da allaqachon bor, nusxasini omborxona kanaliga ham qo'yamiz. */
async function putFromTelegram(uid, f) {
  const id = rid("m"), v = await vault();
  const row = { id, user_id: uid, entry_id: f.entryId || null, day: f.day, kind: f.kind, mime: f.mime, size: f.size || 0, width: f.width || null, height: f.height || null, duration: f.duration || null, driver: "tg", tg_file_id: f.fileId, caption: f.caption || null, thumb: null };
  if (v && f.fromChat && f.messageId) {
    try {
      const c = await tg.call("copyMessage", { chat_id: v.chat_id, from_chat_id: f.fromChat, message_id: f.messageId, disable_notification: true, caption: `📔 ${f.day} · ${f.kind}${f.caption ? "\n" + String(f.caption).slice(0, 900) : ""}` });
      row.tg_chat_id = v.chat_id; row.tg_msg_id = c.message_id;
    } catch (e) { console.warn("[storage] copyMessage:", e.message); }
  }
  if (f.thumbFileId) { try { row.thumb = await tg.downloadBuffer(f.thumbFileId, 20000); } catch (e) { console.warn("[storage] thumb:", e.message); } }
  // kichik rasmni (≤20 MB) S3 bor bo'lsa o'sha yerga ham ko'chiramiz — tezroq ochiladi
  if (s3() && (f.size || 0) <= 20 * 1048576) {
    try {
      const buf = await tg.downloadBuffer(f.fileId, 90000);
      row.s3_key = `diary/${uid}/${f.day}/${id}.${ext(f.mime)}`;
      await s3().send(new S3.PutObjectCommand({ Bucket: S3C.bucket, Key: row.s3_key, Body: buf, ContentType: f.mime }));
      row.driver = "s3"; row.size = buf.length;
    } catch (e) { console.warn("[storage] tg→s3:", e.message); row.s3_key = null; }
  }
  await insert(row);
  return row;
}

async function insert(r) {
  await db.query(`INSERT INTO media(id,user_id,entry_id,day,kind,mime,size,width,height,duration,driver,tg_file_id,tg_chat_id,tg_msg_id,s3_key,data,thumb,caption)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
  [r.id, r.user_id, r.entry_id, r.day, r.kind, r.mime, r.size, r.width, r.height, r.duration, r.driver, r.tg_file_id || null, r.tg_chat_id || null, r.tg_msg_id || null, r.s3_key || null, r.data || null, r.thumb || null, r.caption || null]);
}

/** HTTP javobga faylni oqim bilan berish (video uchun Range qo'llanadi) */
async function serve(m, req, res) {
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  res.setHeader("Accept-Ranges", "bytes");
  const range = req.get("range");
  if (m.driver === "db" || m.data) {
    const b = m.data; if (!b) return res.status(404).end();
    return sendBuf(res, b, m.mime, range);
  }
  if (m.driver === "s3" && m.s3_key && s3()) {
    try {
      const o = await s3().send(new S3.GetObjectCommand({ Bucket: S3C.bucket, Key: m.s3_key, ...(range ? { Range: range } : {}) }));
      res.status(range && o.ContentRange ? 206 : 200);
      res.setHeader("Content-Type", m.mime);
      if (o.ContentLength != null) res.setHeader("Content-Length", o.ContentLength);
      if (o.ContentRange) res.setHeader("Content-Range", o.ContentRange);
      return pipe(o.Body, res);
    } catch (e) { if (!m.tg_file_id) throw e; }
  }
  if (m.tg_file_id) {
    if ((+m.size || 0) > 20 * 1048576) return res.status(413).json({ error: "Fayl 20 MB dan katta — Telegramda oching", tgLink: true });
    const r = await tg.download(m.tg_file_id, range ? { Range: range } : {});
    if (!r.ok && r.status !== 206) return res.status(502).end();
    res.status(r.status);
    res.setHeader("Content-Type", m.mime);
    for (const h of ["content-length", "content-range"]) { const v = r.headers.get(h); if (v) res.setHeader(h, v); }
    return pipe(r.body, res);
  }
  res.status(404).end();
}
function sendBuf(res, b, mime, range) {
  res.setHeader("Content-Type", mime);
  const m = range && /bytes=(\d*)-(\d*)/.exec(range);
  if (m) {
    let s = m[1] ? +m[1] : b.length - +m[2], e = m[1] && m[2] ? +m[2] : b.length - 1;
    if (!m[1]) e = b.length - 1;
    if (s >= b.length || s < 0) { res.status(416).setHeader("Content-Range", `bytes */${b.length}`); return res.end(); }
    e = Math.min(e, b.length - 1);
    res.status(206).setHeader("Content-Range", `bytes ${s}-${e}/${b.length}`);
    res.setHeader("Content-Length", e - s + 1); return res.end(b.subarray(s, e + 1));
  }
  res.setHeader("Content-Length", b.length); res.end(b);
}
async function pipe(body, res) {
  if (!body) return res.end();
  if (typeof body.getReader === "function") {           // web stream (fetch)
    const rd = body.getReader();
    res.on("close", () => rd.cancel().catch(() => {}));
    for (;;) { const { done, value } = await rd.read(); if (done) break; if (!res.write(Buffer.from(value))) await new Promise(r => res.once("drain", r)); }
    return res.end();
  }
  body.pipe(res);                                       // node stream (S3)
}

/** faylning o'zi (PDF uchun). raw — media jadvalidagi qator */
async function getBuffer(raw) {
  if (raw.data) return raw.data;
  if (raw.s3_key && s3()) {
    const o = await s3().send(new S3.GetObjectCommand({ Bucket: S3C.bucket, Key: raw.s3_key }));
    const ch = []; for await (const c of o.Body) ch.push(Buffer.from(c)); return Buffer.concat(ch);
  }
  if (raw.tg_file_id && (+raw.size || 0) <= 20 * 1048576) return tg.downloadBuffer(raw.tg_file_id, 60000);
  return null;
}

async function remove(m) {
  if (m.s3_key && s3()) await s3().send(new S3.DeleteObjectCommand({ Bucket: S3C.bucket, Key: m.s3_key })).catch(e => console.warn("[storage] delete:", e.message));
  if (m.driver === "tg" && m.tg_chat_id && m.tg_msg_id) await tg.call("deleteMessage", { chat_id: m.tg_chat_id, message_id: m.tg_msg_id }).catch(() => {});
  await db.query("DELETE FROM media WHERE id=$1", [m.id]);
}

module.exports = { driver, info, vault, put, putFromTelegram, serve, remove, getBuffer, UPLOAD_MAX };
