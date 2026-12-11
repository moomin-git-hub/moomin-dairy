// tests/fake-apps.js — Hisob (MCP) va Vaqt Banki (LINK API) ning soxta nusxasi. PORT=4666
const http = require("http");
http.createServer(async (req, res) => {
  const ch = []; for await (const c of req) ch.push(c); const body = ch.length ? JSON.parse(Buffer.concat(ch)) : null;
  res.setHeader("content-type", "application/json");
  if (req.url.startsWith("/mcp")) {
    if (req.headers.authorization !== "Bearer hsb_" + "a".repeat(40)) { res.statusCode = 401; return res.end("{}"); }
    const items = [{ id: 1, type: "chiqim", amount: 25000, category: "Transport", note: "Taksi", time: "09:10" }, { id: 2, type: "chiqim", amount: 61000, category: "Oziq-ovqat", note: "Korzinka | Chilonzor", time: "19:40" }, { id: 3, type: "kirim", amount: 150000, category: "Choy puli", time: "23:00" }, { id: 4, type: "chiqim", amount: 500000, category: "Qarz berdim" }];
    return res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { structuredContent: { found: 4, items }, content: [] } }));
  }
  if (req.url.startsWith("/api/link/summary")) {
    if (req.headers["x-link-key"] !== "VAQT-AAAAA-BBBBB-CCCCC-DDDDD") { res.statusCode = 401; return res.end('{"ok":false}'); }
    return res.end(JSON.stringify({ ok: true, app: "vaqt", name: "Vaqt Banki", summary: { "Bugun": "6 soat 20 daq", "Ish": "8 soat", "O'qish": "1 soat 30 daq", "Telefon": "2 soat" } }));
  }
  res.statusCode = 404; res.end("{}");
}).listen(4666, () => console.log("fake apps up"));
