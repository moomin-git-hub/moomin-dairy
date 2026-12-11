// lib/tg.js — Telegram Bot API bilan past darajadagi ishlar (so'rov, fayl yuklash/yuklab olish).
const BASE = () => String(process.env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/+$/, "");
function token() { const t = String(process.env.TELEGRAM_BOT_TOKEN || "").trim(); return /^\d+:[\w-]{20,}$/.test(t) ? t : null; }
const enabled = () => !!token();

async function call(method, body, ms = 20000) {
  const t = token(); if (!t) throw new Error("TELEGRAM_BOT_TOKEN yo'q");
  const r = await fetch(`${BASE()}/bot${t}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(ms) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) { const e = new Error(j.description || "HTTP " + r.status); e.code = j.error_code; throw e; }
  return j.result;
}
/** multipart: fayl bilan yuborish (sendDocument / sendVideo / sendPhoto / sendVoice) */
async function upload(method, fields, fileField, file, ms = 120000) {
  const t = token(); if (!t) throw new Error("TELEGRAM_BOT_TOKEN yo'q");
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields || {})) if (v !== undefined && v !== null) fd.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  fd.append(fileField, new Blob([file.buf], { type: file.mime || "application/octet-stream" }), file.name || "file");
  if (file.thumb) fd.append("thumbnail", new Blob([file.thumb], { type: "image/jpeg" }), "thumb.jpg");
  const r = await fetch(`${BASE()}/bot${t}/${method}`, { method: "POST", body: fd, signal: AbortSignal.timeout(ms) });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(j.description || "HTTP " + r.status);
  return j.result;
}
/** bir nechta faylni bitta albom qilib yuborish (hujjatlar, ≤10); izoh oxirgisida */
async function sendDocuments(chat, files, caption, ms = 180000) {
  const t = token(); if (!t) throw new Error("TELEGRAM_BOT_TOKEN yo'q");
  if (files.length === 1) return upload("sendDocument", { chat_id: chat, caption: caption || undefined, parse_mode: "HTML" }, "document", files[0], ms);
  const fd = new FormData(); fd.append("chat_id", String(chat));
  fd.append("media", JSON.stringify(files.map((f, i) => ({ type: "document", media: "attach://f" + i, ...(i === files.length - 1 && caption ? { caption: String(caption).slice(0, 1000), parse_mode: "HTML" } : {}) }))));
  files.forEach((f, i) => fd.append("f" + i, new Blob([f.buf], { type: f.mime || "application/pdf" }), f.name));
  const r = await fetch(`${BASE()}/bot${t}/sendMediaGroup`, { method: "POST", body: fd, signal: AbortSignal.timeout(ms) });
  const j = await r.json().catch(() => ({})); if (!j.ok) throw new Error(j.description || "HTTP " + r.status); return j.result;
}
const pathCache = new Map();            // file_id → {path, at}  (Telegram havolasi kamida 1 soat ishlaydi)
async function filePath(fileId) {
  const c = pathCache.get(fileId);
  if (c && Date.now() - c.at < 50 * 60e3) return c.path;
  const f = await call("getFile", { file_id: fileId });
  if (!f.file_path) throw new Error("file_path yo'q");
  pathCache.set(fileId, { path: f.file_path, at: Date.now() });
  if (pathCache.size > 2000) pathCache.delete(pathCache.keys().next().value);
  return f.file_path;
}
const fileUrl = p => `${BASE()}/file/bot${token()}/${p}`;
async function download(fileId, headers = {}, ms = 120000) {
  const p = await filePath(fileId);
  return fetch(fileUrl(p), { headers, signal: AbortSignal.timeout(ms) });
}
async function downloadBuffer(fileId, ms = 60000) {
  const r = await download(fileId, {}, ms);
  if (!r.ok) throw new Error("download HTTP " + r.status);
  return Buffer.from(await r.arrayBuffer());
}

const send = (chat, text, extra) => call("sendMessage", { chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true, ...(extra || {}) });
const edit = (chat, id, text, extra) => call("editMessageText", { chat_id: chat, message_id: id, text, parse_mode: "HTML", disable_web_page_preview: true, ...(extra || {}) });
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

module.exports = { token, enabled, call, upload, sendDocuments, filePath, fileUrl, download, downloadBuffer, send, edit, esc };
