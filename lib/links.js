// lib/links.js — ulangan ilovalar (Hisob, Vaqt Banki, Mo'min…) statistikasi kundalikda avtomatik ko'rinadi.
//  kind "hisob": Hisob ilovasi. Kalit:
//      hsb_…  (Sozlamalar → Bog'langan ilovalar → AI ulanish/MCP) — eng to'liq: kunlik kirim/chiqim, toifalar, eng katta xarajatlar
//      hb_…   (ulash kaliti) — faqat kunlik/oylik jamlar
//  kind "link": LINK API v1 (Mo'min / Vaqt Banki / boshqa) — GET <url>/api/link/summary, sarlavhada X-Link-Key.
// Har kun oxirida (cron) va kun ochilganda raqamlar days.stats ga yoziladi — keyin tarixda ham ko'rinadi.
const db = require("./db");
const { enc, dec, fmtSum } = require("./util");

const PRESETS = {
  hisob: { name: "Hisob", url: "https://moomin-finance-pro.onrender.com", icon: "wallet" },
  vaqt: { name: "Vaqt Banki", url: "https://vaqt-banki.onrender.com", icon: "timer" },
  momin: { name: "Mo'min", url: "", icon: "spa" }
};
const cleanUrl = u => String(u || "").trim().replace(/\/+$/, "").replace(/\/(mcp|api)(\/.*)?$/, "");

async function list(uid) {
  const rows = await db.all("SELECT id,kind,name,url,secret,last_ok,last_error,created_at FROM links WHERE user_id=$1 ORDER BY id", [uid]);
  return rows.map(r => { const s = dec(r.secret) || ""; return { id: r.id, kind: r.kind, name: r.name, url: r.url, keyHint: s.slice(0, 6) + "…" + s.slice(-4), mode: r.kind === "hisob" ? (s.startsWith("hsb_") ? "mcp" : "ext") : "link", lastOk: r.last_ok, lastError: r.last_error }; });
}
async function add(uid, a) {
  const kind = a.kind === "hisob" ? "hisob" : "link";
  const secret = String(a.key || "").trim();
  if (kind === "hisob" && !/^(hsb_[A-Za-z0-9]{40}|hb_[0-9a-f]{36})$/.test(secret)) throw Object.assign(new Error("Hisob kaliti hsb_… (MCP) yoki hb_… (ulash kaliti) ko'rinishida bo'lishi kerak"), { status: 400 });
  if (kind === "link" && !/^[A-Za-z0-9_-]{6,120}$/.test(secret)) throw Object.assign(new Error("Ulash kaliti noto'g'ri"), { status: 400 });
  const url = cleanUrl(a.url || (PRESETS[a.preset] || {}).url);
  if (!/^https?:\/\/[^\s]+$/.test(url)) throw Object.assign(new Error("Ilova manzili kerak (https://…)"), { status: 400 });
  // serverda ichki tarmoqqa so'rov yuborilmasin (SSRF) — productionda faqat ochiq https manzillar
  if (process.env.NODE_ENV === "production" && (!/^https:\/\//.test(url) || /^https:\/\/(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[|0\.)/i.test(url))) throw Object.assign(new Error("Faqat ochiq https:// manzil"), { status: 400 });
  const name = String(a.name || (PRESETS[a.preset] || {}).name || (kind === "hisob" ? "Hisob" : "Ilova")).slice(0, 40);
  const r = await db.one("INSERT INTO links(user_id,kind,name,url,secret) VALUES($1,$2,$3,$4,$5) RETURNING id", [uid, kind, name, url, enc(secret)]);
  const tz = (await db.one("SELECT tz FROM users WHERE id=$1", [uid]) || {}).tz;
  const test = await fetchOne({ id: r.id, kind, name, url, secret: enc(secret) }, require("./util").today(tz)).catch(e => ({ ok: false, error: e.message }));
  return { id: r.id, test };
}
async function remove(uid, id) { await db.query("DELETE FROM links WHERE id=$1 AND user_id=$2", [id, uid]); }

async function getJSON(url, opt = {}) {
  const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(opt.timeout || 25000) });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* */ }
  if (r.status === 401) throw new Error("Kalit noto'g'ri");
  if (r.status === 404) throw new Error("Ilova bu ulanishni qo'llamaydi (404)");
  if (!r.ok) throw new Error((j && (j.error && (j.error.message || j.error))) || "HTTP " + r.status);
  if (!j) throw new Error("Javob JSON emas");
  return j;
}
async function mcpCall(url, key, name, args) {
  const j = await getJSON(url + "/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer " + key },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }), timeout: 40000 });
  if (j.error) throw new Error(j.error.message || "MCP xatosi");
  const r = j.result || {};
  if (r.isError) throw new Error(((r.content || [])[0] || {}).text || "MCP xatosi");
  if (r.structuredContent) return r.structuredContent;
  try { return JSON.parse(((r.content || [])[0] || {}).text || "{}"); } catch (e) { return {}; }
}

/** bitta ilovadan kun raqamlari → {app,name,ok,cards:[{label,value,tone}],lines:[{label,value}],at} */
async function fetchOne(link, day) {
  const key = dec(link.secret);
  const out = { id: link.id, app: link.kind, name: link.name, ok: true, cards: [], lines: [], at: new Date().toISOString(), day };
  try {
    if (link.kind === "hisob" && key.startsWith("hsb_")) {
      const d = day;
      const res = await mcpCall(link.url, key, "list_transactions", { from: d, to: d, limit: 200 });
      const txns = (res.transactions || res.items || (Array.isArray(res) ? res : [])).filter(t => t && t.type !== "o'tkazma" && !/qarz|jamg.?arma|investitsiya|qaytar/i.test(String(t.category || "")));
      const sum = ty => txns.filter(t => t.type === ty).reduce((a, t) => a + (+t.amount || 0), 0);
      const inc = sum("kirim"), exp = sum("chiqim");
      out.cards.push({ label: "Chiqim", value: fmtSum(exp) + " so'm", tone: exp ? "neg" : "" }, { label: "Kirim", value: fmtSum(inc) + " so'm", tone: inc ? "pos" : "" }, { label: "Amaliyot", value: String(txns.length) });
      const byCat = {}; txns.filter(t => t.type === "chiqim").forEach(t => { const k = t.category || "Boshqa"; byCat[k] = (byCat[k] || 0) + (+t.amount || 0); });
      out.categories = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, v]) => ({ label, value: v }));
      out.lines = txns.sort((a, b) => (+b.amount || 0) - (+a.amount || 0)).slice(0, 8).map(t => ({ label: `${t.type === "kirim" ? "+" : "−"} ${t.category || ""}${t.note ? " · " + String(t.note).split("|")[0].trim().slice(0, 60) : ""}`, value: fmtSum(t.amount) + " so'm", time: t.time || null }));
      out.totals = { kirim: inc, chiqim: exp, n: txns.length };
    } else if (link.kind === "hisob") {
      const j = await getJSON(`${link.url}/api/ext/summary?day=${encodeURIComponent(day || "")}`, { headers: { "X-Link-Key": key } });
      if (j.encrypted) { out.cards.push({ label: "Holat", value: "PIN bilan shifrlangan" }); out.note = "Hisob PIN bilan shifrlangan — raqamlar ko'rinmaydi"; }
      else {
        out.cards.push({ label: "Chiqim", value: fmtSum(j.today.chiqim) + " so'm", tone: j.today.chiqim ? "neg" : "" }, { label: "Kirim", value: fmtSum(j.today.kirim) + " so'm", tone: j.today.kirim ? "pos" : "" }, { label: "Amaliyot", value: String(j.today.n) });
        out.lines.push({ label: "Oy bo'yicha chiqim", value: fmtSum(j.month.chiqim) + " so'm" }, { label: "Oy bo'yicha kirim", value: fmtSum(j.month.kirim) + " so'm" });
        if (j.month.talim) out.lines.push({ label: "Ta'limga (oy)", value: fmtSum(j.month.talim) + " so'm" });
        out.totals = { kirim: j.today.kirim, chiqim: j.today.chiqim, n: j.today.n };
      }
    } else {
      const j = await getJSON(`${link.url}/api/link/summary${day ? "?day=" + encodeURIComponent(day) : ""}`, { headers: { "X-Link-Key": key } });
      if (j.ok === false) throw new Error(j.error || "Ulanmadi");
      if (j.name && !link.nameSet) out.appName = j.name;
      const s = j.summary || {};
      Object.entries(s).slice(0, 8).forEach(([k, v], i) => (i < 3 ? out.cards : out.lines).push({ label: String(k).slice(0, 40), value: String(v).slice(0, 60) }));
      if (j.details && Array.isArray(j.details)) j.details.slice(0, 10).forEach(x => out.lines.push({ label: String(x.label || x.name || "").slice(0, 60), value: String(x.value || "").slice(0, 60) }));
    }
    await db.query("UPDATE links SET last_ok=now(), last_error=NULL WHERE id=$1", [link.id]);
  } catch (e) {
    out.ok = false; out.error = e.message;
    await db.query("UPDATE links SET last_error=$2 WHERE id=$1", [link.id, String(e.message).slice(0, 200)]).catch(() => {});
  }
  return out;
}

const cache = new Map();   // uid:day → {at, data}
/** Kun uchun barcha ulangan ilovalar statistikasi. today=true bo'lsa jonli olinadi (5 daqiqalik kesh) va kunga yoziladi. */
async function forDay(uid, day, { live = false, force = false } = {}) {
  const rows = await db.all("SELECT * FROM links WHERE user_id=$1 ORDER BY id", [uid]);
  if (!rows.length) return {};
  const store = require("./store");
  const saved = (await store.getDayMeta(uid, day)).stats || {};
  const k = uid + ":" + day, c = cache.get(k);
  if (!force && c && Date.now() - c.at < 5 * 60e3) return c.data;
  const out = {};
  await Promise.all(rows.map(async l => {
    const have = saved["l" + l.id];
    // o'tgan kun: saqlangan bo'lsa shuni ko'rsatamiz; Hisob esa o'tgan kunni ham bera oladi
    if (!live && have && have.ok) { out["l" + l.id] = have; return; }
    if (!live && l.kind === "link") { if (have) out["l" + l.id] = have; return; }   // LINK API faqat «bugun»ni beradi
    const r = await fetchOne(l, day);
    if (r.ok || !have) out["l" + l.id] = r; else out["l" + l.id] = { ...have, stale: true };
  }));
  const okOnes = Object.fromEntries(Object.entries(out).filter(([, v]) => v.ok && !v.stale));
  if (Object.keys(okOnes).length) await store.setDay(uid, day, { stats: okOnes }).catch(() => {});
  cache.set(k, { at: Date.now(), data: out });
  return out;
}
/** AI va bot uchun qisqa matn */
function brief(stats) {
  return Object.values(stats || {}).filter(s => s && s.ok).map(s => `${s.name}: ${s.cards.map(c => `${c.label} ${c.value}`).join(", ")}${s.lines && s.lines.length ? " (" + s.lines.slice(0, 4).map(l => `${l.label} ${l.value}`).join("; ") + ")" : ""}`).join(" | ");
}

module.exports = { PRESETS, list, add, remove, fetchOne, forDay, brief };
