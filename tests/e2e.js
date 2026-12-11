// tests/e2e.js — API, media, MCP va Telegram botning asosiy oqimlari.
// Ishga tushirish: TEST_DATABASE_URL=postgres://… npm test   (baza bo'sh bo'lishi kerak)
const { spawn } = require("child_process");
const assert = require("assert");
const DB = process.env.TEST_DATABASE_URL;
if (!DB) { console.log("TEST_DATABASE_URL berilmagan — o'tkazib yuborildi"); process.exit(0); }
const PORT = 3999, B = `http://localhost:${PORT}`;
const fakeTg = spawn(process.execPath, [__dirname + "/fake-tg.js"], { env: { ...process.env, PORT: "4777" } });
const srv = spawn(process.execPath, ["server.js"], { cwd: __dirname + "/..", env: { ...process.env, DATABASE_URL: DB, PORT: String(PORT), JWT_SECRET: "t", ENC_KEY: "k", CRON_KEY: "c", TELEGRAM_BOT_TOKEN: "1:AAAAAAAAAAAAAAAAAAAAAAAAAAAA", TELEGRAM_API_BASE: "http://localhost:4777", APP_URL: "" }, stdio: "inherit" });
const wait = ms => new Promise(r => setTimeout(r, ms));
async function j(path, opt = {}, tok) { const r = await fetch(B + path, { ...opt, headers: { "content-type": "application/json", ...(tok ? { authorization: "Bearer " + tok } : {}), ...(opt.headers || {}) } }); return { st: r.status, b: await r.json().catch(() => null) }; }
(async () => {
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch(B + "/api/health")).ok) break; } catch (e) { /* */ } await wait(250); }
    const reg = await j("/api/auth/register", { method: "POST", body: JSON.stringify({ email: "t" + Date.now() + "@x.uz", password: "123456", name: "Test" }) });
    assert.equal(reg.st, 200); const T = reg.b.token;
    const e = await j("/api/entries", { method: "POST", body: JSON.stringify({ body: "Salom #test", mood: 4 }) }, T);
    assert.equal(e.b.tags[0], "test");
    const me = await j("/api/me", {}, T), day = me.b.today;
    const d = await j("/api/day/" + day, {}, T); assert.equal(d.b.entries.length, 1); assert.equal(d.b.mood, 4);
    const q = await j(`/api/day/${day}/questions`, { method: "POST", body: "{}" }, T); assert.equal(q.b.list.length, 3);
    const c = await j(`/api/day/${day}/questions`, { method: "PUT", body: JSON.stringify({ answers: ["javob"], compose: true }) }, T); assert.ok(c.b.entry.id);
    const fd = new FormData(); fd.append("file", new Blob([Buffer.alloc(2000, 1)], { type: "image/jpeg" }), "a.jpg"); fd.append("thumb", new Blob([Buffer.alloc(300, 2)], { type: "image/jpeg" }), "t.jpg");
    const m = await (await fetch(B + "/api/media", { method: "POST", body: fd, headers: { authorization: "Bearer " + T } })).json();
    const got = await fetch(B + m.url, { headers: { Range: "bytes=0-9" } }); assert.equal(got.status, 206);
    assert.equal((await fetch(B + m.url.replace(/\/[^/]+$/, "/xxxx"))).status, 404);
    const k = (await j("/api/mcp-key", { method: "POST" }, T)).b.key;
    const mc = await j("/mcp/" + k, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "add_entry", arguments: { text: "MCP" } } }) });
    assert.equal(mc.b.result.structuredContent.ok, true);
    assert.equal((await j("/mcp/dia_" + "x".repeat(40), { method: "POST", body: "{}" })).st, 401);
    const s = await j("/api/stats", {}, T); assert.equal(s.b.streak, 1);
    const tgl = await j("/api/telegram", {}, T); assert.ok(tgl.b.link);
    const pr = await fetch(`${B}/api/pdf?from=${day.slice(0, 4)}-01-01&to=${day}`, { headers: { authorization: "Bearer " + T } });
    assert.equal(pr.headers.get("content-type"), "application/pdf"); assert.equal((await pr.arrayBuffer()).slice(0, 4).byteLength, 4);
    console.log("✓ hamma tekshiruvlar o'tdi");
  } catch (e) { console.error("✗", e); process.exitCode = 1; }
  srv.kill(); fakeTg.kill();
})();
