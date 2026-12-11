// lib/store.js — kundalik ma'lumot qatlami. API, MCP va Telegram bot hammasi shu funksiyalardan foydalanadi.
const db = require("./db");
const { enc, dec, rid, ISO, today, addDays, mediaUrl, clamp } = require("./util");

const TAG_RE = /(^|\s)#([\p{L}\p{N}_'-]{2,30})/gu;
const cleanTags = (arr, body) => {
  const s = new Set((Array.isArray(arr) ? arr : []).map(x => String(x || "").replace(/^#/, "").trim().toLowerCase().slice(0, 30)).filter(Boolean));
  if (body) for (const m of String(body).matchAll(TAG_RE)) s.add(m[2].toLowerCase());
  return [...s].slice(0, 15);
};
const moodOk = v => (v == null || v === "" ? null : clamp(Math.round(+v) || 3, 1, 5));

async function user(uid) { return db.one("SELECT id,email,name,tz,settings,tg_chat_id,tg_username,created_at FROM users WHERE id=$1", [uid]); }
async function tzOf(uid) { const u = await db.one("SELECT tz FROM users WHERE id=$1", [uid]); return (u && u.tz) || "Asia/Tashkent"; }
async function setSettings(uid, patch) {
  const r = await db.one("UPDATE users SET settings = settings || $2::jsonb WHERE id=$1 RETURNING settings", [uid, JSON.stringify(patch || {})]);
  return r ? r.settings : {};
}

/* ---------- media → ommaviy ko'rinish ---------- */
const TG_MAX = 20 * 1024 * 1024;
function pubMedia(m, uid) {
  const o = { id: m.id, kind: m.kind, mime: m.mime, size: +m.size || 0, w: m.width, h: m.height, duration: m.duration, day: m.day, entryId: m.entry_id, caption: dec(m.caption) || "",
    url: mediaUrl(m, uid), thumb: m.has_thumb ? mediaUrl(m, uid, "t") : null };
  if (m.driver === "tg" && (+m.size || 0) > TG_MAX) { o.big = true; o.url = null; }
  if (m.driver === "tg" && m.tg_chat_id && m.tg_msg_id) { const c = String(m.tg_chat_id); o.tgLink = c.startsWith("-100") ? `https://t.me/c/${c.slice(4)}/${m.tg_msg_id}` : null; }
  return o;
}
const MEDIA_COLS = "id,user_id,entry_id,day,kind,mime,size,width,height,duration,driver,tg_chat_id,tg_msg_id,caption,created_at,(thumb IS NOT NULL) AS has_thumb";

/* ---------- yozuvlar ---------- */
function pubEntry(e, media, uid) {
  return { id: e.id, day: e.day, at: e.at, kind: e.kind, source: e.source, title: dec(e.title) || "", body: dec(e.body) || "", mood: e.mood, tags: e.tags || [], pinned: !!e.pinned,
    meta: e.meta || {}, updatedAt: e.updated_at, media: (media || []).filter(m => m.entry_id === e.id).map(m => pubMedia(m, uid)) };
}

async function addEntry(uid, a) {
  const tz = await tzOf(uid);
  const day = ISO.test(a.day || "") ? a.day : today(tz);
  const body = String(a.body ?? "").slice(0, 50000), title = String(a.title ?? "").slice(0, 200);
  const id = rid("e");
  const at = a.at ? new Date(a.at) : new Date();
  await db.query(`INSERT INTO entries(id,user_id,day,at,kind,source,title,body,mood,tags,meta) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [id, uid, day, isNaN(at) ? new Date() : at, a.kind || "note", a.source || "app", enc(title) || null, enc(body) || null, moodOk(a.mood), cleanTags(a.tags, body), JSON.stringify(a.meta || {})]);
  if (a.mood != null && a.mood !== "") await setDay(uid, day, { mood: a.mood }, { onlyIfEmpty: true });
  return getEntry(uid, id);
}
async function getEntry(uid, id) {
  const e = await db.one("SELECT * FROM entries WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL", [id, uid]);
  if (!e) return null;
  const media = await db.all(`SELECT ${MEDIA_COLS} FROM media WHERE entry_id=$1 ORDER BY created_at`, [id]);
  return pubEntry(e, media, uid);
}
async function updateEntry(uid, id, a) {
  const e = await db.one("SELECT * FROM entries WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL", [id, uid]);
  if (!e) return null;
  const body = a.body !== undefined ? String(a.body || "").slice(0, 50000) : dec(e.body) || "";
  const sets = [], vals = [id, uid];
  const put = (col, v) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
  if (a.body !== undefined) put("body", enc(body) || null);
  if (a.title !== undefined) put("title", enc(String(a.title || "").slice(0, 200)) || null);
  if (a.mood !== undefined) put("mood", moodOk(a.mood));
  if (a.tags !== undefined || a.body !== undefined) put("tags", cleanTags(a.tags !== undefined ? a.tags : e.tags, body));
  if (a.pinned !== undefined) put("pinned", !!a.pinned);
  if (ISO.test(a.day || "")) { put("day", a.day); await db.query("UPDATE media SET day=$2 WHERE entry_id=$1", [id, a.day]); }
  if (a.meta && typeof a.meta === "object") put("meta", JSON.stringify({ ...(e.meta || {}), ...a.meta }));
  if (sets.length) await db.query(`UPDATE entries SET ${sets.join(",")}, updated_at=now() WHERE id=$1 AND user_id=$2`, vals);
  return getEntry(uid, id);
}
async function deleteEntry(uid, id) {
  const r = await db.query("UPDATE entries SET deleted_at=now() WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL", [id, uid]);
  return r.rowCount > 0;
}
async function restoreEntry(uid, id) {
  const r = await db.query("UPDATE entries SET deleted_at=NULL WHERE id=$1 AND user_id=$2", [id, uid]);
  return r.rowCount > 0;
}

async function listEntries(uid, o = {}) {
  const vals = [uid], where = ["e.user_id=$1", "e.deleted_at IS NULL"];
  if (ISO.test(o.from || "")) { vals.push(o.from); where.push(`e.day >= $${vals.length}`); }
  if (ISO.test(o.to || "")) { vals.push(o.to); where.push(`e.day <= $${vals.length}`); }
  if (o.tag) { vals.push(String(o.tag).replace(/^#/, "").toLowerCase()); where.push(`$${vals.length} = ANY(e.tags)`); }
  if (o.kind) { vals.push(o.kind); where.push(`e.kind = $${vals.length}`); }
  if (o.pinned) where.push("e.pinned");
  const q = String(o.query || "").trim().toLowerCase();
  const limit = clamp(+o.limit || 50, 1, q ? 200 : 1000);
  // matn shifrlangan — qidiruv server xotirasida (shaxsiy kundalik uchun yetarlicha tez)
  const rows = await db.all(`SELECT e.* FROM entries e WHERE ${where.join(" AND ")} ORDER BY e.day DESC, e.at DESC LIMIT ${q ? 5000 : limit}`, vals);
  let list = rows.map(e => ({ e, title: dec(e.title) || "", body: dec(e.body) || "" }));
  if (q) list = list.filter(x => (x.title + " " + x.body + " " + (x.e.tags || []).join(" ")).toLowerCase().includes(q)).slice(0, limit);
  const ids = list.map(x => x.e.id);
  const media = ids.length ? await db.all(`SELECT ${MEDIA_COLS} FROM media WHERE entry_id = ANY($1) ORDER BY created_at`, [ids]) : [];
  return list.map(x => pubEntry(x.e, media, uid));
}

/* ---------- kun ---------- */
const DAY_TEXT = ["gratitude", "highlight", "summary"];
function pubDayRow(r, day) {
  if (!r) return { day, mood: null, energy: null, gratitude: [], highlight: "", stats: {}, questions: null, summary: "" };
  let gratitude = []; try { gratitude = JSON.parse(dec(r.gratitude) || "[]"); } catch (e) { gratitude = []; }
  let questions = null; if (r.questions && r.questions.e) { try { questions = JSON.parse(dec(r.questions.e)); } catch (e) { questions = null; } } else questions = r.questions || null;
  return { day, mood: r.mood, energy: r.energy, gratitude, highlight: dec(r.highlight) || "", stats: r.stats || {}, questions, summary: dec(r.summary) || "", updatedAt: r.updated_at };
}
async function setDay(uid, day, patch, opt = {}) {
  if (!ISO.test(day || "")) throw new Error("bad day");
  await db.query("INSERT INTO days(user_id,day) VALUES($1,$2) ON CONFLICT DO NOTHING", [uid, day]);
  const sets = [], vals = [uid, day];
  const put = (col, v) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
  if (patch.mood !== undefined) { if (opt.onlyIfEmpty) { vals.push(moodOk(patch.mood)); sets.push(`mood=COALESCE(mood,$${vals.length})`); } else put("mood", moodOk(patch.mood)); }
  if (patch.energy !== undefined) put("energy", moodOk(patch.energy));
  if (patch.gratitude !== undefined) put("gratitude", enc(JSON.stringify((Array.isArray(patch.gratitude) ? patch.gratitude : []).map(x => String(x || "").slice(0, 300)).slice(0, 10))));
  if (patch.highlight !== undefined) put("highlight", enc(String(patch.highlight || "").slice(0, 1000)) || null);
  if (patch.summary !== undefined) put("summary", enc(String(patch.summary || "").slice(0, 8000)) || null);
  if (patch.questions !== undefined) put("questions", patch.questions == null ? null : JSON.stringify({ e: enc(JSON.stringify(patch.questions)) }));
  if (patch.stats !== undefined) { vals.push(JSON.stringify(patch.stats || {})); sets.push(`stats = stats || $${vals.length}::jsonb`); }
  if (sets.length) await db.query(`UPDATE days SET ${sets.join(",")}, updated_at=now() WHERE user_id=$1 AND day=$2`, vals);
  return getDayMeta(uid, day);
}
async function getDayMeta(uid, day) { return pubDayRow(await db.one("SELECT * FROM days WHERE user_id=$1 AND day=$2", [uid, day]), day); }
async function getDay(uid, day) {
  const [meta, entries, loose] = await Promise.all([
    getDayMeta(uid, day),
    listEntries(uid, { from: day, to: day, limit: 500 }),
    db.all(`SELECT ${MEDIA_COLS} FROM media WHERE user_id=$1 AND day=$2 AND entry_id IS NULL ORDER BY created_at`, [uid, day])
  ]);
  return { ...meta, entries: entries.sort((a, b) => new Date(a.at) - new Date(b.at)), media: loose.map(m => pubMedia(m, uid)) };
}

/* ---------- kalendar, xotiralar, statistika ---------- */
async function calendar(uid, from, to) {
  const rows = await db.all(`
    SELECT x.day, d0.mood, COALESCE(e.n,0) AS n, COALESCE(m.n,0) AS media, m.first AS media_id
    FROM (SELECT day FROM days WHERE user_id=$1 AND day BETWEEN $2 AND $3
          UNION SELECT DISTINCT day FROM entries WHERE user_id=$1 AND deleted_at IS NULL AND day BETWEEN $2 AND $3
          UNION SELECT DISTINCT day FROM media WHERE user_id=$1 AND day BETWEEN $2 AND $3) x
    LEFT JOIN days d0 ON d0.user_id=$1 AND d0.day=x.day
    LEFT JOIN (SELECT day, count(*) n FROM entries WHERE user_id=$1 AND deleted_at IS NULL AND day BETWEEN $2 AND $3 GROUP BY day) e ON e.day=x.day
    LEFT JOIN (SELECT day, count(*) n, (array_agg(id ORDER BY (kind='photo') DESC, created_at))[1] AS first FROM media WHERE user_id=$1 AND day BETWEEN $2 AND $3 AND thumb IS NOT NULL GROUP BY day) m ON m.day=x.day
    ORDER BY x.day`, [uid, from, to]);
  // yozuvdagi kayfiyat kun kayfiyati bo'lmasa — o'rtachasi
  const em = await db.all(`SELECT day, round(avg(mood))::int AS mood FROM entries WHERE user_id=$1 AND deleted_at IS NULL AND mood IS NOT NULL AND day BETWEEN $2 AND $3 GROUP BY day`, [uid, from, to]);
  const emMap = Object.fromEntries(em.map(r => [r.day, r.mood]));
  return rows.map(r => ({ day: r.day, mood: r.mood || emMap[r.day] || null, n: +r.n, media: +r.media, thumb: r.media_id ? mediaUrl({ id: r.media_id }, uid, "t") : null }));
}

async function onThisDay(uid, day) {
  const out = [];
  const md = day.slice(5);
  const yrs = await listEntries(uid, { to: addDays(day, -300), limit: 1000 });
  const byYear = {};
  for (const e of yrs) if (e.day.slice(5) === md) (byYear[e.day.slice(0, 4)] = byYear[e.day.slice(0, 4)] || []).push(e);
  for (const y of Object.keys(byYear).sort().reverse()) out.push({ label: `${+day.slice(0, 4) - +y} yil oldin`, day: byYear[y][0].day, entries: byYear[y].slice(0, 3) });
  for (const [n, label] of [[30, "1 oy oldin"], [7, "1 hafta oldin"]]) {
    const d = addDays(day, -n), l = await listEntries(uid, { from: d, to: d, limit: 3 });
    if (l.length) out.push({ label, day: d, entries: l });
  }
  return out;
}

async function stats(uid, o = {}) {
  const tz = await tzOf(uid), t = today(tz);
  const from = ISO.test(o.from || "") ? o.from : addDays(t, -29), to = ISO.test(o.to || "") ? o.to : t;
  const days = await db.all(`SELECT DISTINCT day FROM entries WHERE user_id=$1 AND deleted_at IS NULL ORDER BY day DESC`, [uid]);
  const set = new Set(days.map(r => r.day));
  let streak = 0, d = set.has(t) ? t : addDays(t, -1);
  while (set.has(d)) { streak++; d = addDays(d, -1); }
  let best = 0, run = 0, prev = null;
  for (const r of [...days].reverse()) { run = prev && addDays(prev, 1) === r.day ? run + 1 : 1; best = Math.max(best, run); prev = r.day; }
  const tot = await db.one(`SELECT count(*)::int n, count(DISTINCT day)::int days FROM entries WHERE user_id=$1 AND deleted_at IS NULL`, [uid]);
  const med = await db.one(`SELECT count(*) FILTER (WHERE kind='photo')::int photos, count(*) FILTER (WHERE kind='video')::int videos, COALESCE(sum(size),0)::bigint bytes FROM media WHERE user_id=$1`, [uid]);
  const cal = await calendar(uid, from, to);
  const moods = cal.filter(x => x.mood);
  const avg = moods.length ? Math.round(moods.reduce((a, x) => a + x.mood, 0) / moods.length * 10) / 10 : null;
  const wd = [0, 0, 0, 0, 0, 0, 0].map(() => ({ s: 0, n: 0 }));
  for (const x of moods) { const k = new Date(x.day + "T12:00:00Z").getUTCDay(); wd[k].s += x.mood; wd[k].n++; }
  const range = await listEntries(uid, { from, to, limit: 1000 });
  const words = range.reduce((a, e) => a + (e.body.match(/\S+/g) || []).length, 0);
  const tagCount = {}; for (const e of range) for (const g of e.tags) tagCount[g] = (tagCount[g] || 0) + 1;
  const tagMood = {}; for (const e of range) { const m = e.mood || (cal.find(c => c.day === e.day) || {}).mood; if (!m) continue; for (const g of e.tags) { tagMood[g] = tagMood[g] || { s: 0, n: 0 }; tagMood[g].s += m; tagMood[g].n++; } }
  return {
    today: t, from, to, streak, bestStreak: best, totalEntries: tot.n, daysWritten: tot.days, photos: med.photos, videos: med.videos, mediaBytes: +med.bytes,
    avgMood: avg, wordsInRange: words, entriesInRange: range.length,
    moodSeries: cal.map(x => ({ day: x.day, mood: x.mood, n: x.n })),
    moodByWeekday: wd.map((x, i) => ({ wd: i, avg: x.n ? Math.round(x.s / x.n * 10) / 10 : null })),
    topTags: Object.entries(tagCount).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([tag, n]) => ({ tag, n, mood: tagMood[tag] ? Math.round(tagMood[tag].s / tagMood[tag].n * 10) / 10 : null }))
  };
}

async function gallery(uid, o = {}) {
  const vals = [uid], where = ["user_id=$1"];
  if (o.kind) { vals.push(o.kind); where.push(`kind=$${vals.length}`); }
  if (ISO.test(o.before || "")) { vals.push(o.before); where.push(`day < $${vals.length}`); }
  const rows = await db.all(`SELECT ${MEDIA_COLS} FROM media WHERE ${where.join(" AND ")} AND kind IN ('photo','video') ORDER BY day DESC, created_at DESC LIMIT ${clamp(+o.limit || 120, 1, 500)}`, vals);
  return rows.map(m => pubMedia(m, uid));
}

module.exports = { user, tzOf, setSettings, addEntry, getEntry, updateEntry, deleteEntry, restoreEntry, listEntries, setDay, getDay, getDayMeta, calendar, onThisDay, stats, gallery, pubMedia, MEDIA_COLS, TG_MAX, cleanTags };
