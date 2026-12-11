// lib/auth.js — JWT sessiyalar. Bir marta kirasiz — sessiya umrbod (100 yil); «Hamma qurilmalardan chiqish» token_ver'ni oshiradi.
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const db = require("./db");

const SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === "production" ? null : "dev-secret");
if (!SECRET) { console.error("JWT_SECRET o'rnatilmagan!"); process.exit(1); }
const DAYS = Number(process.env.SESSION_DAYS || 36500);

const sign = u => jwt.sign({ uid: u.id, v: u.token_ver }, SECRET, { expiresIn: DAYS + "d" });

const verCache = new Map();                     // uid → {v, at}
async function tokenVer(uid) {
  const c = verCache.get(uid);
  if (c && Date.now() - c.at < 60000) return c.v;
  const r = await db.one("SELECT token_ver FROM users WHERE id=$1", [uid]);
  const v = r ? r.token_ver : -1; verCache.set(uid, { v, at: Date.now() }); return v;
}
const forget = uid => verCache.delete(uid);

async function requireAuth(req, res, next) {
  try {
    const h = String(req.get("authorization") || "");
    const t = (/^Bearer\s+(\S+)/i.exec(h) || [])[1];
    if (!t) return res.status(401).json({ error: "Kirish kerak" });
    let p; try { p = jwt.verify(t, SECRET); } catch (e) { return res.status(401).json({ error: "Sessiya tugagan — qayta kiring" }); }
    if ((await tokenVer(p.uid)) !== p.v) return res.status(401).json({ error: "Sessiya bekor qilingan — qayta kiring" });
    req.uid = p.uid; next();
  } catch (e) { next(e); }
}

/** Telegram Mini App initData tekshiruvi (core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app) */
function checkInitData(initData, botToken, maxAgeSec = 86400 * 30) {
  if (!initData || !botToken) return null;
  const p = new URLSearchParams(initData), hash = p.get("hash"); if (!hash) return null;
  p.delete("hash");
  const dcs = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const calc = crypto.createHmac("sha256", secret).update(dcs).digest("hex");
  if (calc.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(calc), Buffer.from(hash))) return null;
  if (Date.now() / 1000 - Number(p.get("auth_date") || 0) > maxAgeSec) return null;
  try { return JSON.parse(p.get("user") || "null"); } catch (e) { return null; }
}

module.exports = { sign, requireAuth, forget, checkInitData };
