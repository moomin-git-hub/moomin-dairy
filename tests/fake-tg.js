// tests/fake-tg.js — Telegram Bot API'ning soxta nusxasi (lokal sinov uchun). PORT=4555
const http = require("http");
const sent = [], queue = [], files = {};
let msgId = 1000, waiting = null;
const json = (res, o) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c); const raw = Buffer.concat(chunks);
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/_push") { queue.push(JSON.parse(raw)); if (waiting) { const w = waiting; waiting = null; w(); } return json(res, { ok: true }); }
  if (u.pathname === "/_sent") return json(res, sent);
  if (u.pathname.startsWith("/file/")) { const b = files[u.pathname.split("/").pop()] || Buffer.from("fakefile"); res.setHeader("content-length", b.length); return res.end(b); }
  const method = u.pathname.split("/").pop();
  let body = {}; const ct = req.headers["content-type"] || "";
  if (ct.includes("json")) body = JSON.parse(raw || "{}");
  else if (ct.includes("multipart")) body = { multipart: true, size: raw.length, text: raw.toString("latin1").slice(0, 400) };
  if (method === "getUpdates") {
    if (!queue.length) await new Promise(r => { waiting = r; setTimeout(r, 1500); });
    const out = queue.splice(0).map((x, i) => ({ update_id: Date.now() + i, ...x })); return json(res, { ok: true, result: out });
  }
  sent.push({ method, body });
  const chat = { id: body.chat_id || -100123, type: "private", title: "Vault" };
  switch (method) {
    case "getMe": return json(res, { ok: true, result: { id: 1, is_bot: true, username: "MoominDiaryTestBot" } });
    case "getFile": return json(res, { ok: true, result: { file_id: body.file_id, file_path: "voice/" + body.file_id } });
    case "sendDocument": case "sendVideo": case "sendAudio": return json(res, { ok: true, result: { message_id: ++msgId, chat: { id: -100555 }, document: { file_id: "DOC" + msgId }, video: method === "sendVideo" ? { file_id: "VID" + msgId } : undefined } });
    case "copyMessage": return json(res, { ok: true, result: { message_id: ++msgId } });
    default: return json(res, { ok: true, result: { message_id: ++msgId, chat, text: body.text } });
  }
}).listen(+process.env.PORT || 4555, () => console.log("fake tg up"));
