// server.js — Moomin Diary: onlayn interaktiv kundalik (Node.js + Express + Postgres/Neon).
const path = require("path");
const express = require("express");
const helmet = require("helmet");
const compression = require("compression");
const { rateLimit } = require("express-rate-limit");
const db = require("./lib/db");
const api = require("./routes/api");
const mcp = require("./routes/mcp");
const bot = require("./bot");
const { encOn } = require("./lib/util");

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "script-src": ["'self'", "'unsafe-inline'", "https://telegram.org"],
      "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      "font-src": ["'self'", "https://fonts.gstatic.com", "data:"],
      "img-src": ["'self'", "data:", "blob:"],
      "media-src": ["'self'", "blob:"],
      "connect-src": ["'self'"],
      "frame-ancestors": ["'self'", "https://web.telegram.org", "https://*.telegram.org"]
    }
  },
  crossOriginEmbedderPolicy: false,
  frameguard: false
}));
app.use(compression({ filter: (req, res) => !/^\/m\//.test(req.path) && compression.filter(req, res) }));
app.use(express.json({ limit: "2mb" }));

app.get("/api/health", async (req, res) => {
  try { await db.query("SELECT 1"); res.json({ ok: true, db: true, enc: encOn(), time: new Date().toISOString() }); }
  catch (e) { res.status(503).json({ ok: false, db: false }); }
});

// cron: GitHub Actions / cron-job.org har 5–10 daqiqada chaqiradi — eslatmalar va kun oxiri raqamlari
const cronKey = () => String(process.env.CRON_KEY || "").trim();
async function cron(req, res) {
  if (!cronKey() || (req.get("x-cron-key") || req.query.key) !== cronKey()) return res.status(401).json({ error: "CRON_KEY noto'g'ri" });
  try { res.json({ ok: true, done: await bot.tick() }); } catch (e) { console.error("[cron]", e); res.status(500).json({ error: e.message }); }
}
app.post("/api/cron", cron); app.get("/api/cron", cron);

const authLimit = rateLimit({ windowMs: 15 * 60e3, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: "Juda ko'p urinish — 15 daqiqadan so'ng qayting" } });
app.use(["/api/auth/login", "/api/auth/register", "/api/auth/telegram"], authLimit);
app.use("/api", rateLimit({ windowMs: 60e3, limit: 300, standardHeaders: true, legacyHeaders: false }));
app.use("/api", api.router);
app.use("/m", api.media);
app.use("/mcp", rateLimit({ windowMs: 60e3, limit: 120 }), mcp);

app.use(express.static(path.join(__dirname, "public"), {
  setHeaders(res, p) {
    if (/sw\.js$|index\.html$|manifest\.webmanifest$/.test(p)) res.setHeader("Cache-Control", "no-cache");
    else res.setHeader("Cache-Control", "public, max-age=604800");
    if (/manifest\.webmanifest$/.test(p)) res.setHeader("Content-Type", "application/manifest+json");
  }
}));
app.get(/^\/(?!api|mcp|m\/|tg\/).*/, (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

app.use((err, req, res, next) => {
  if (err && err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Fayl juda katta" });
  const st = err.status || 500;
  if (st >= 500) console.error("[err]", req.method, req.path, err);
  res.status(st).json({ error: st >= 500 ? "Server xatosi" : err.message });
});

const PORT = Number(process.env.PORT || 3000);
(async () => {
  await db.migrate();
  if (!encOn()) console.warn("⚠️  ENC_KEY o'rnatilmagan — yozuvlar shifrlanmaydi");
  await bot.start(app);
  app.listen(PORT, () => console.log(`Moomin Diary :${PORT}`));
  // server uyg'oq turganda ham eslatmalar o'z vaqtida ketsin
  setInterval(() => bot.tick().catch(e => console.warn("[tick]", e.message)), 5 * 60e3).unref();
})().catch(e => { console.error(e); process.exit(1); });

module.exports = app;
