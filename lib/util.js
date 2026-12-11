// lib/util.js — umumiy yordamchilar: shifrlash, id, sana (foydalanuvchi vaqt zonasi bo'yicha), media imzolari.
const crypto = require("crypto");

/* ---------- matnni shifrlash (AES-256-GCM, ENC_KEY) ----------
   Yozuv matnlari bazada "e1:<base64>" ko'rinishida turadi. ENC_KEY bo'lmasa matn ochiq saqlanadi (faqat lokal sinov uchun).
   DIQQAT: ENC_KEY yo'qolsa, shifrlangan yozuvlarni ochib bo'lmaydi — uni xavfsiz joyda saqlang. */
const RAW_KEY = String(process.env.ENC_KEY || "").trim();
const KEY = RAW_KEY ? crypto.createHash("sha256").update("moomin-diary:" + RAW_KEY).digest() : null;
function enc(s) {
  if (s == null || s === "") return s ?? null;
  if (!KEY) return String(s);
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const ct = Buffer.concat([c.update(String(s), "utf8"), c.final()]);
  return "e1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
function dec(s) {
  if (s == null) return s;
  s = String(s);
  if (!s.startsWith("e1:")) return s;
  if (!KEY) return "🔒 (ENC_KEY yo'q — matnni ochib bo'lmadi)";
  try {
    const b = Buffer.from(s.slice(3), "base64"), d = crypto.createDecipheriv("aes-256-gcm", KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
  } catch (e) { return "🔒 (matn ochilmadi — ENC_KEY o'zgarganmi?)"; }
}
const encOn = () => !!KEY;

/* ---------- id ---------- */
const ALPH = "abcdefghijkmnopqrstuvwxyz23456789";
function rid(prefix = "", n = 14) { const b = crypto.randomBytes(n); let s = ""; for (const x of b) s += ALPH[x % ALPH.length]; return prefix + s; }
const sha = s => crypto.createHash("sha256").update(String(s)).digest("hex");

/* ---------- sana ---------- */
const ISO = /^\d{4}-\d{2}-\d{2}$/;
function partsIn(tz, d = new Date()) {
  let p;
  try { p = new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Asia/Tashkent", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false }).formatToParts(d); }
  catch (e) { return partsIn("Asia/Tashkent", d); }
  const o = Object.fromEntries(p.map(x => [x.type, x.value]));
  return { day: `${o.year}-${o.month}-${o.day}`, hour: Number(o.hour) % 24, minute: Number(o.minute), hm: `${String(Number(o.hour) % 24).padStart(2, "0")}:${o.minute}`, wd: o.weekday };
}
const today = tz => partsIn(tz).day;
function addDays(day, n) { const d = new Date(day + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const dayStr = v => (v instanceof Date ? new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10) : String(v || "").slice(0, 10));
const OYLAR = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const HAFTA = ["yakshanba", "dushanba", "seshanba", "chorshanba", "payshanba", "juma", "shanba"];
function dayLabel(day) { const d = new Date(day + "T12:00:00Z"); return `${d.getUTCDate()}-${OYLAR[d.getUTCMonth()]}, ${HAFTA[d.getUTCDay()]}`; }

/* ---------- media havolalari: /m/<id>/<imzo> — <img>/<video> tokensiz ochadi, imzosiz topib bo'lmaydi ---------- */
const MEDIA_SECRET = String(process.env.JWT_SECRET || "dev-secret") + ":media";
const mediaSig = (id, uid) => crypto.createHmac("sha256", MEDIA_SECRET).update(id + ":" + uid).digest("base64url").slice(0, 22);
const mediaUrl = (m, uid, variant) => `/m/${m.id}/${mediaSig(m.id, uid)}${variant ? "/" + variant : ""}`;

const MOODS = { 1: "juda yomon", 2: "yomon", 3: "o'rtacha", 4: "yaxshi", 5: "a'lo" };
const MOOD_EMOJI = { 1: "😞", 2: "😕", 3: "😐", 4: "🙂", 5: "😄" };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmtSum = n => Math.round(+n || 0).toLocaleString("ru-RU").replace(/ /g, " ");

module.exports = { enc, dec, encOn, rid, sha, ISO, partsIn, today, addDays, dayStr, dayLabel, mediaSig, mediaUrl, MOODS, MOOD_EMOJI, clamp, fmtSum, OYLAR, HAFTA };
