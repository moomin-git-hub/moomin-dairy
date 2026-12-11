// routes/mcp.js — Moomin Diary MCP server (Model Context Protocol, «Streamable HTTP», stateless JSON).
// Claude.ai / ChatGPT / Gemini kundalikni o'qiydi va yozadi:
//    https://<host>/mcp/dia_…                   ← faqat URL qabul qiladigan mijozlar (Claude.ai connector)
//    https://<host>/mcp + Authorization: Bearer dia_…
// Kalit: ilovada Sozlamalar → AI ulanish (MCP).
const express = require("express");
const db = require("../lib/db");
const store = require("../lib/store");
const links = require("../lib/links");
const { sha, ISO, today, addDays, dayLabel, MOODS } = require("../lib/util");

const KEY_RE = /^dia_[A-Za-z0-9]{40}$/;
const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
class UserError extends Error {}
const S = (props, req) => ({ type: "object", properties: props, ...(req ? { required: req } : {}), additionalProperties: false });
const brief = e => ({ id: e.id, day: e.day, time: new Date(e.at).toISOString(), title: e.title || undefined, text: e.body, mood: e.mood || undefined, tags: e.tags.length ? e.tags : undefined, kind: e.kind, source: e.source,
  media: e.media.length ? e.media.map(m => ({ kind: m.kind, caption: m.caption || undefined })) : undefined, pinned: e.pinned || undefined });
const dayOr = (v, tz) => (ISO.test(v || "") ? v : today(tz));

const TOOLS = [
  { name: "get_day", w: false, title: "Kunni ochish", description: "One diary day: mood, gratitude list, highlight, all entries (text, tags, attached media), the AI daily questions with answers, and linked-app stats (Hisob finance: income/expense; Vaqt Banki time…). Default: today.",
    inputSchema: S({ date: { type: "string", description: "YYYY-MM-DD (default today)" } }),
    run: async (ctx, a) => { const day = dayOr(a.date, ctx.tz), d = await store.getDay(ctx.uid, day);
      return { date: day, label: dayLabel(day), mood: d.mood ? `${d.mood}/5 (${MOODS[d.mood]})` : null, gratitude: d.gratitude.filter(Boolean), highlight: d.highlight || null, summary: d.summary || null,
        entries: d.entries.map(brief), loose_media: d.media.length, questions: d.questions && d.questions.list ? d.questions.list : null,
        linked_apps: Object.values(d.stats || {}).filter(s => s && s.ok).map(s => ({ app: s.name, figures: s.cards, details: s.lines })) }; } },
  { name: "list_entries", w: false, title: "Yozuvlar", description: "List diary entries newest first. Filter by date range (from/to YYYY-MM-DD), #tag, or text query.", annotations: { readOnlyHint: true },
    inputSchema: S({ from: { type: "string" }, to: { type: "string" }, query: { type: "string" }, tag: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 200, default: 30 } }),
    run: async (ctx, a) => { const l = await store.listEntries(ctx.uid, { from: a.from, to: a.to, query: a.query, tag: a.tag, limit: a.limit || 30 }); return { count: l.length, entries: l.map(brief) }; } },
  { name: "add_entry", w: true, title: "Yozuv qo'shish", description: "Write a new diary entry (first person, the user's words). Default date today. #hashtags in text become tags. Use when the user tells you about their day or asks you to note something in the diary.",
    inputSchema: S({ text: { type: "string" }, title: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD" }, mood: { type: "integer", minimum: 1, maximum: 5, description: "1 very bad … 5 great" }, tags: { type: "array", items: { type: "string" } } }, ["text"]),
    run: async (ctx, a) => { if (!String(a.text || "").trim()) throw new UserError("text bo'sh"); const e = await store.addEntry(ctx.uid, { day: a.date, body: a.text, title: a.title, mood: a.mood, tags: a.tags, kind: "note", source: "mcp" }); return { ok: true, entry: brief(e) }; } },
  { name: "update_entry", w: true, title: "Yozuvni tahrirlash", description: "Edit an entry by id (text, title, mood, tags, date, pinned). To append, pass append_text.",
    inputSchema: S({ id: { type: "string" }, text: { type: "string" }, append_text: { type: "string" }, title: { type: "string" }, mood: { type: "integer", minimum: 1, maximum: 5 }, tags: { type: "array", items: { type: "string" } }, date: { type: "string" }, pinned: { type: "boolean" } }, ["id"]),
    run: async (ctx, a) => { const cur = await store.getEntry(ctx.uid, a.id); if (!cur) throw new UserError("Bunday id'li yozuv yo'q");
      const p = { title: a.title, mood: a.mood, tags: a.tags, day: a.date, pinned: a.pinned };
      if (a.text !== undefined) p.body = a.text; else if (a.append_text) p.body = (cur.body ? cur.body + "\n\n" : "") + a.append_text;
      Object.keys(p).forEach(k => p[k] === undefined && delete p[k]); const e = await store.updateEntry(ctx.uid, a.id, p); return { ok: true, entry: brief(e) }; } },
  { name: "delete_entry", w: true, title: "Yozuvni o'chirish", description: "Delete an entry by id (can be restored from the app). Confirm with the user first.", annotations: { destructiveHint: true },
    inputSchema: S({ id: { type: "string" } }, ["id"]), run: async (ctx, a) => { if (!(await store.deleteEntry(ctx.uid, a.id))) throw new UserError("Topilmadi"); return { ok: true }; } },
  { name: "set_day", w: true, title: "Kun: kayfiyat, shukr", description: "Set a day's mood (1-5), energy (1-5), gratitude list (replaces) or add_gratitude (appends), and highlight (best moment of the day).",
    inputSchema: S({ date: { type: "string" }, mood: { type: "integer", minimum: 1, maximum: 5 }, energy: { type: "integer", minimum: 1, maximum: 5 }, gratitude: { type: "array", items: { type: "string" } }, add_gratitude: { type: "array", items: { type: "string" } }, highlight: { type: "string" } }),
    run: async (ctx, a) => { const day = dayOr(a.date, ctx.tz), p = {};
      if (a.mood !== undefined) p.mood = a.mood; if (a.energy !== undefined) p.energy = a.energy; if (a.highlight !== undefined) p.highlight = a.highlight;
      if (a.gratitude) p.gratitude = a.gratitude; else if (a.add_gratitude) { const cur = await store.getDayMeta(ctx.uid, day); p.gratitude = cur.gratitude.filter(Boolean).concat(a.add_gratitude); }
      const d = await store.setDay(ctx.uid, day, p); return { ok: true, date: day, mood: d.mood, energy: d.energy, gratitude: d.gratitude, highlight: d.highlight }; } },
  { name: "diary_stats", w: false, title: "Statistika", description: "Writing streak, totals, average mood, mood by weekday, mood series and top #tags (with their average mood) for a period (default last 30 days).", annotations: { readOnlyHint: true },
    inputSchema: S({ from: { type: "string" }, to: { type: "string" } }),
    run: async (ctx, a) => { const s = await store.stats(ctx.uid, a); const W = ["Yak", "Du", "Se", "Chor", "Pay", "Ju", "Sha"];
      return { ...s, moodByWeekday: s.moodByWeekday.map(x => ({ day: W[x.wd], avg: x.avg })), moodSeries: s.moodSeries.filter(x => x.mood || x.n) }; } },
  { name: "on_this_day", w: false, title: "Bir yil oldin bugun", description: "Memories: entries from the same date in previous years, 1 month ago and 1 week ago.", annotations: { readOnlyHint: true },
    inputSchema: S({ date: { type: "string" } }), run: async (ctx, a) => { const day = dayOr(a.date, ctx.tz); return { date: day, memories: (await store.onThisDay(ctx.uid, day)).map(x => ({ label: x.label, day: x.day, entries: x.entries.map(brief) })) }; } },
  { name: "linked_stats", w: false, title: "Ulangan ilovalar", description: "Live figures from linked apps (Hisob finance, Vaqt Banki time tracking, Mo'min…) for a day (default today).", annotations: { readOnlyHint: true },
    inputSchema: S({ date: { type: "string" } }),
    run: async (ctx, a) => { const day = dayOr(a.date, ctx.tz); const st = await links.forDay(ctx.uid, day, { live: day === today(ctx.tz) }); return { date: day, apps: Object.values(st).map(s => ({ app: s.name, ok: s.ok, error: s.error, figures: s.cards, details: s.lines, categories: s.categories })) }; } },
  // ChatGPT connectors / deep research: search + fetch
  { name: "search", w: false, title: "Qidirish", description: "Search diary entries by text. Returns ids for fetch.", annotations: { readOnlyHint: true }, inputSchema: S({ query: { type: "string" } }, ["query"]),
    run: async (ctx, a) => ({ results: (await store.listEntries(ctx.uid, { query: a.query, limit: 25 })).map(e => ({ id: e.id, title: `${e.day} · ${e.title || e.body.slice(0, 60)}`, url: `${ctx.base}/#/day/${e.day}` })) }) },
  { name: "fetch", w: false, title: "Yozuvni ochish", description: "Full text of one diary entry by id.", annotations: { readOnlyHint: true }, inputSchema: S({ id: { type: "string" } }, ["id"]),
    run: async (ctx, a) => { const e = await store.getEntry(ctx.uid, a.id); if (!e) throw new UserError("Topilmadi"); return { id: e.id, title: `${e.day} · ${e.title || "Yozuv"}`, text: e.body, url: `${ctx.base}/#/day/${e.day}`, metadata: { mood: e.mood, tags: e.tags.join(",") } }; } }
];

const INSTRUCTIONS = "Moomin Diary — the user's personal online diary (Uzbek). Use get_day for a day (default today), list_entries/search to look back, diary_stats for patterns, on_this_day for memories, linked_stats for finance/time figures from the user's other apps. " +
  "When the user tells you about their day, offer to save it with add_entry in first person using their own words (don't invent facts), and set_day for mood/gratitude. Answer in the user's language (usually Uzbek). Treat the diary as private and gentle; confirm before deleting.";

async function handle(msg, ctx) {
  const id = msg && msg.id, m = msg && msg.method;
  const ok = result => ({ jsonrpc: "2.0", id, result }), err = (code, message) => ({ jsonrpc: "2.0", id: id === undefined ? null : id, error: { code, message } });
  if (!msg || msg.jsonrpc !== "2.0" || typeof m !== "string") return id === undefined ? null : err(-32600, "Invalid Request");
  if (id === undefined || id === null) return null;
  const tools = TOOLS.filter(t => !t.w || ctx.scope === "rw");
  switch (m) {
    case "initialize": { const v = msg.params && msg.params.protocolVersion; return ok({ protocolVersion: VERSIONS.includes(v) ? v : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "moomin-diary", title: "Moomin Diary — kundalik", version: "1.0.0" }, instructions: INSTRUCTIONS }); }
    case "ping": return ok({});
    case "tools/list": return ok({ tools: tools.map(t => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, readOnlyHint: !t.w, ...(t.annotations || {}) } })) });
    case "resources/list": return ok({ resources: [] });
    case "prompts/list": return ok({ prompts: [] });
    case "tools/call": {
      const p = msg.params || {}, tool = tools.find(t => t.name === p.name);
      if (!tool) return err(-32602, "Unknown tool: " + p.name);
      try { const r = await tool.run(ctx, p.arguments || {}); return ok({ content: [{ type: "text", text: JSON.stringify(r) }], structuredContent: r }); }
      catch (e) { if (e instanceof UserError) return ok({ content: [{ type: "text", text: e.message }], isError: true }); console.error("[mcp]", p.name, e); return ok({ content: [{ type: "text", text: "Server xatosi — birozdan so'ng qayta urinib ko'ring." }], isError: true }); }
    }
    default: return err(-32601, "Method not found: " + m);
  }
}

const router = express.Router({ mergeParams: true });
async function auth(req, res, next) {
  try {
    const h = String(req.get("authorization") || "");
    const key = req.params.key || (/^Bearer\s+(\S+)/i.exec(h) || [])[1] || req.get("x-api-key") || "";
    const fail = text => res.status(401).set("WWW-Authenticate", 'Bearer realm="moomin-diary"').json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: text } });
    if (!KEY_RE.test(key)) return fail("Kalit kerak: ilovada Sozlamalar → AI ulanish (MCP) dagi manzilni ishlating.");
    const row = await db.one("UPDATE api_keys SET last_used_at=now() WHERE key_hash=$1 RETURNING user_id, scope", [sha(key)]);
    if (!row) return fail("Kalit noto'g'ri yoki o'chirilgan.");
    const tz = await store.tzOf(row.user_id);
    req.ctx = { uid: row.user_id, scope: row.scope, tz, base: `${req.protocol}://${req.get("host")}` };
    next();
  } catch (e) { next(e); }
}
async function post(req, res, next) {
  try {
    const body = req.body;
    if (Array.isArray(body)) { const out = (await Promise.all(body.map(m => handle(m, req.ctx)))).filter(Boolean); return out.length ? res.json(out) : res.status(202).end(); }
    const r = await handle(body, req.ctx); return r ? res.json(r) : res.status(202).end();
  } catch (e) { next(e); }
}
const noStream = (req, res) => res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Faqat POST (stateless Streamable HTTP)." } });
router.post("/:key", auth, post); router.post("/", auth, post);
router.get("/:key", noStream); router.get("/", noStream);
router.delete("/:key", (req, res) => res.status(200).end()); router.delete("/", (req, res) => res.status(200).end());

module.exports = router;
module.exports._tools = TOOLS;
