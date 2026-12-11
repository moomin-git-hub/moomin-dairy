// lib/pdf.js — kundalikni chiroyli PDF kitobga aylantirish (pdfkit).
//   • kun PDF: bitta kun, rasmlar to'liq sifatda
//   • kitob PDF: muqova + «yil piksellarda» + mundarija (bosiladigan) + har kun alohida sahifadan; rasmlar eskiz sifatida
// Shriftlar: Literata (matn) va Roboto (yozuvlar) — fonts/ papkasida, SIL Open Font License.
const path = require("path");
const PDFDocument = require("pdfkit");
const db = require("./db");
const store = require("./store");
const storage = require("./storage");
const { dayLabel, OYLAR, HAFTA, fmtSum, addDays } = require("./util");

const F = n => path.join(__dirname, "..", "fonts", n);
const C = { ink: "#1E1B18", muted: "#6B635B", faint: "#B9AFA5", line: "#E3DAD0", paper: "#FCF8F3", card: "#F4EEE7", primary: "#5D4A9C", pc: "#E8DEFF", onpc: "#1D0E52", tert: "#9C3F57", tc: "#FFD9E0", sec: "#F8DFC1",
  m: { 1: "#5B6FB3", 2: "#4E9AA3", 3: "#B79A5A", 4: "#4FA266", 5: "#EE9A2B" } };
const MOOD = { 1: "Juda yomon", 2: "Yomon", 3: "O'rtacha", 4: "Yaxshi", 5: "A'lo" };
const W = 419.53, H = 595.28, M = { top: 50, bottom: 56, left: 46, right: 46 }, CW = W - M.left - M.right;
const strip = s => String(s || "").replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu, "").replace(/[ \t]+\n/g, "\n");

/* ---------- kayfiyat shakli (ilovadagi bilan bir xil) ---------- */
const SHAPE = {
  1: t => 0.9 + 0.045 * Math.cos(6 * t), 2: t => 0.8 + 0.2 * Math.cos(4 * t),
  3: t => 0.94 / Math.pow(Math.pow(Math.abs(Math.cos(t)), 4) + Math.pow(Math.abs(Math.sin(t)), 4), 0.25) * 0.86,
  4: t => 0.9 + 0.1 * Math.cos(9 * t), 5: t => 0.84 + 0.16 * Math.cos(12 * t)
};
function moodShape(doc, x, y, size, n, { face = true, color } = {}) {
  const R = size / 2 * 0.92, cx = x + size / 2, cy = y + size / 2, f = SHAPE[n || 3];
  doc.save();
  for (let i = 0; i <= 120; i++) { const t = i / 120 * Math.PI * 2 - Math.PI / 2, r = R * f(t + (n === 2 ? Math.PI / 4 : 0)); const px = cx + r * Math.cos(t), py = cy + r * Math.sin(t); i ? doc.lineTo(px, py) : doc.moveTo(px, py); }
  doc.closePath().fill(color || (n ? C.m[n] : C.line));
  if (face && n) {
    const k = size / 100, ox = x, oy = y, ink = "#2A2320";
    doc.circle(ox + 38 * k, oy + 44 * k, 4.2 * k).fill(ink).circle(ox + 62 * k, oy + 44 * k, 4.2 * k).fill(ink);
    const mouth = { 1: [66, 54, 66], 2: [64, 58, 64], 3: [62, 62, 62], 4: [58, 70, 58], 5: [56, 76, 56] }[n];
    doc.moveTo(ox + 36 * k, oy + mouth[0] * k).quadraticCurveTo(ox + 50 * k, oy + mouth[1] * k, ox + 64 * k, oy + mouth[2] * k).lineWidth(4.5 * k).lineCap("round").stroke(ink);
  }
  doc.restore();
}

/* ---------- media baytlari ---------- */
async function imageBytes(m, full) {
  if (full && /^image\/(jpeg|png)$/.test(m.mime) && (+m.size || 0) < 9 * 1048576) {
    try { const b = m._raw && await storage.getBuffer(m._raw); if (b && b.length) return b; } catch (e) { /* eskizga qaytamiz */ }
  }
  return m.thumb || null;
}

/* ---------- matn (qalin **…**, #teg) ---------- */
function richText(doc, text, opt = {}) {
  const paras = strip(text).split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  for (const [pi, p] of paras.entries()) {
    const parts = p.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).flatMap(s => s.startsWith("**") ? [{ t: s.slice(2, -2), b: true }] : s.split(/((?:^|(?<=\s))#[\p{L}\p{N}_'-]{2,30})/u).filter(Boolean).map(t => ({ t, tag: /^#/.test(t) })));
    parts.forEach((s, i) => {
      doc.font(s.b ? "serif-b" : "serif").fillColor(s.tag ? C.tert : C.ink).fontSize(opt.size || 11.2);
      doc.text(s.t, { continued: i < parts.length - 1, lineGap: 3.2, width: CW, align: "left" });
    });
    if (pi < paras.length - 1) doc.moveDown(0.55);
  }
  doc.fillColor(C.ink);
}

function ensure(doc, h) { if (doc.y + h > H - M.bottom) doc.addPage(); }
function chip(doc, x, y, text, { bg = C.card, fg = C.ink, font = "sans-m", size = 8.5, padX = 8, h = 18 } = {}) {
  doc.font(font).fontSize(size);
  const w = doc.widthOfString(text) + padX * 2;
  doc.roundedRect(x, y, w, h, h / 2).fill(bg);
  doc.fillColor(fg).text(text, x + padX, y + (h - size) / 2 - 0.6, { lineBreak: false });
  return w;
}

/* ---------- bitta kun ---------- */
async function renderDay(doc, d, { full, appUrl, dest, outline }) {
  doc.addPage();
  if (dest) doc.addNamedDestination(dest);
  if (outline) doc.outline.addItem(dayLabel(d.day));
  const dt = new Date(d.day + "T12:00:00Z");
  // sarlavha
  doc.font("sans-m").fontSize(8.5).fillColor(C.muted).text(`${HAFTA[dt.getUTCDay()].toUpperCase()}  ·  ${dt.getUTCFullYear()}`, M.left, M.top, { characterSpacing: 1.2 });
  doc.font("serif-b").fontSize(30).fillColor(C.ink).text(`${dt.getUTCDate()}-${OYLAR[dt.getUTCMonth()]}`, M.left, M.top + 14, { width: CW - 70 });
  if (d.mood) { moodShape(doc, W - M.right - 58, M.top - 4, 58, d.mood); doc.font("sans-m").fontSize(8).fillColor(C.muted).text(MOOD[d.mood], W - M.right - 78, M.top + 58, { width: 98, align: "center" }); }
  doc.y = Math.max(doc.y, M.top + 76) + 4;
  doc.moveTo(M.left, doc.y).lineTo(W - M.right, doc.y).lineWidth(0.8).stroke(C.line);
  doc.y += 12;

  // kunning eng yorqin lahzasi
  if (d.highlight) {
    doc.font("serif-i").fontSize(12.5);
    const h = doc.heightOfString(strip(d.highlight), { width: CW - 32, lineGap: 2 }) + 24;
    ensure(doc, h);
    const y = doc.y; doc.roundedRect(M.left, y, CW, h, 14).fill(C.pc);
    doc.fillColor(C.onpc).font("serif-i").fontSize(12.5).text("“" + strip(d.highlight) + "”", M.left + 16, y + 12, { width: CW - 32, lineGap: 2 });
    doc.y = y + h + 12;
  }

  // ulangan ilovalar raqamlari
  const apps = Object.values(d.stats || {}).filter(s => s && s.ok && s.cards && s.cards.length);
  for (const s of apps) {
    ensure(doc, 56);
    const y = doc.y;
    doc.font("sans-b").fontSize(8.5).fillColor(C.muted).text(String(s.appName || s.name).toUpperCase(), M.left, y, { characterSpacing: 1 });
    let x = M.left, yy = y + 14;
    for (const c of s.cards.slice(0, 4)) {
      const t = `${c.label}: ${c.value}`; doc.font("sans-m").fontSize(8.5);
      if (x + doc.widthOfString(t) + 16 > W - M.right) { x = M.left; yy += 22; }
      x += chip(doc, x, yy, t, { bg: c.tone === "neg" ? C.tc : c.tone === "pos" ? "#D2F2DA" : C.card }) + 6;
    }
    doc.y = yy + 24;
    const lines = (s.lines || []).slice(0, 6);
    if (lines.length) {
      for (const l of lines) {
        ensure(doc, 14); const ly = doc.y;
        doc.font("sans").fontSize(8.5).fillColor(C.muted).text(`${l.time ? l.time + "  " : ""}${strip(l.label)}`, M.left + 4, ly, { width: CW - 100, lineBreak: false, ellipsis: true });
        doc.font("sans-m").fillColor(C.ink).text(strip(l.value), W - M.right - 96, ly, { width: 96, align: "right", lineBreak: false });
        doc.y = ly + 13;
      }
      doc.y += 6;
    }
  }
  if (apps.length) doc.y += 4;

  // yozuvlar
  if (!d.entries.length && !d.media.length) {
    doc.font("serif-i").fontSize(11).fillColor(C.muted).text("Bu kun uchun yozuv yo'q.", M.left, doc.y + 6);
  }
  for (const [ei, e] of d.entries.entries()) {
    ensure(doc, 70);
    if (ei) { const y = doc.y + 4; moodShape(doc, W / 2 - 5, y, 10, 4, { face: false, color: C.faint }); doc.y = y + 22; }
    const t = new Intl.DateTimeFormat("uz-UZ", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: d.tz || "Asia/Tashkent" }).format(new Date(e.at));
    const src = e.kind === "voice" ? "ovozli" : { tg: "Telegram", mcp: "AI orqali", questions: "kun savollari" }[e.source] || "";
    const hy = doc.y;
    doc.font("sans-m").fontSize(8.5).fillColor(C.muted).text(`${t}${src ? "  ·  " + src : ""}${e.pinned ? "  ·  muhim" : ""}`, M.left, hy, { characterSpacing: 0.4 });
    if (e.mood) moodShape(doc, W - M.right - 14, hy - 3, 14, e.mood, { face: false });
    doc.y += 3;
    if (e.title) { doc.font("serif-b").fontSize(14.5).fillColor(C.ink).text(strip(e.title), M.left, doc.y, { width: CW, lineGap: 1 }); doc.y += 3; }
    if (e.body) richText(doc, e.body);
    // rasm va videolar
    const vis = e.media.filter(m => m.kind !== "voice");
    if (vis.length) await mediaBlock(doc, vis, { full, appUrl, day: d.day });
    const voices = e.media.filter(m => m.kind === "voice");
    if (voices.length) { ensure(doc, 18); doc.font("sans").fontSize(8.5).fillColor(C.muted).text(`Ovozli yozuv${voices.length > 1 ? "lar: " + voices.length : ""} — ilovada tinglang`, M.left, doc.y + 4); }
    doc.y += 8;
  }
  if (d.media.length) await mediaBlock(doc, d.media.filter(m => m.kind !== "voice"), { full, appUrl, day: d.day });

  // shukronalik
  const g = (d.gratitude || []).filter(Boolean);
  if (g.length) {
    ensure(doc, 40 + g.length * 18); doc.y += 6;
    doc.font("sans-b").fontSize(8.5).fillColor(C.muted).text("SHUKRONALIK", M.left, doc.y, { characterSpacing: 1.2 }); doc.y += 6;
    g.forEach((x, i) => {
      ensure(doc, 20); const y = doc.y;
      doc.circle(M.left + 8, y + 7, 8).fill(C.sec);
      doc.font("sans-b").fontSize(8).fillColor("#271904").text(String(i + 1), M.left, y + 3, { width: 16, align: "center" });
      doc.font("serif").fontSize(11).fillColor(C.ink).text(strip(x), M.left + 24, y, { width: CW - 24, lineGap: 2 });
      doc.y += 4;
    });
  }
}

async function mediaBlock(doc, list, { full, appUrl, day }) {
  const items = [];
  for (const m of list.slice(0, 9)) { const b = await imageBytes(m, full && m.kind === "photo").catch(() => null); if (b) { try { items.push({ m, img: doc.openImage(b) }); } catch (e) { /* buzuq rasm */ } } }
  if (!items.length) return;
  doc.y += 8;
  const gap = 6;
  const one = items.length === 1;
  const cols = one ? 1 : items.length === 2 || items.length === 4 ? 2 : 3;
  const cw = (CW - gap * (cols - 1)) / cols;
  for (let i = 0; i < items.length; i += cols) {
    const row = items.slice(i, i + cols);
    const ch = one ? Math.min(250, cw * row[0].img.height / row[0].img.width) : cw * 0.78;
    ensure(doc, ch + 4);
    const y = doc.y;
    row.forEach((it, k) => {
      const x = M.left + k * (cw + gap), w = one ? Math.min(cw, ch * it.img.width / it.img.height) : cw;
      doc.save(); doc.roundedRect(x, y, w, ch, 10).clip();
      doc.image(it.img, x, y, { cover: [w, ch], align: "center", valign: "center" }); doc.restore();
      if (it.m.kind === "video") {
        doc.save(); doc.circle(x + w / 2, y + ch / 2, 16).fillOpacity(0.55).fill("#000");
        doc.fillOpacity(1).polygon([x + w / 2 - 5, y + ch / 2 - 8], [x + w / 2 - 5, y + ch / 2 + 8], [x + w / 2 + 9, y + ch / 2]).fill("#fff"); doc.restore();
        const label = `Video${it.m.duration ? " · " + Math.floor(it.m.duration / 60) + ":" + String(Math.round(it.m.duration % 60)).padStart(2, "0") : ""}`;
        chip(doc, x + 6, y + ch - 22, label, { bg: "#000000", fg: "#FFFFFF", size: 7.5, h: 16 });
        if (appUrl) doc.link(x, y, w, ch, it.m.tgLink || `${appUrl}/?d=${day}`);
      }
    });
    doc.y = y + ch + gap;
  }
  doc.y += 2;
}

/* ---------- kitob: muqova, yil piksellarda, mundarija ---------- */
function cover(doc, { title, subtitle, name, stats, moodDays, year }) {
  doc.addPage();
  moodShape(doc, W / 2 - 60, 96, 120, 5);
  doc.font("serif-b").fontSize(34).fillColor(C.ink).text(title, M.left, 250, { width: CW, align: "center" });
  doc.font("sans-m").fontSize(11).fillColor(C.muted).text(subtitle, M.left, doc.y + 6, { width: CW, align: "center", characterSpacing: 0.6 });
  if (name) doc.font("serif-i").fontSize(13).fillColor(C.primary).text(name, M.left, doc.y + 14, { width: CW, align: "center" });
  doc.font("sans").fontSize(9.5).fillColor(C.muted).text(stats, M.left, doc.y + 18, { width: CW, align: "center" });
  // yil piksellarda
  if (year) {
    const top = 420, cell = 8.4, gap = 1.6, left = M.left + 22;
    doc.font("sans-b").fontSize(7.5).fillColor(C.muted).text("YIL PIKSELLARDA", M.left, top - 16, { width: CW, align: "center", characterSpacing: 1.2 });
    const OY3 = ["Yan", "Fev", "Mar", "Apr", "May", "Iyn", "Iyl", "Avg", "Sen", "Okt", "Noy", "Dek"];
    for (let m = 0; m < 12; m++) {
      const y = top + m * (cell + gap);
      doc.font("sans").fontSize(6).fillColor(C.muted).text(OY3[m], M.left, y + 1.2, { width: 20, lineBreak: false });
      const dim = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
      for (let dd = 1; dd <= dim; dd++) {
        const k = `${year}-${String(m + 1).padStart(2, "0")}-${String(dd).padStart(2, "0")}`, v = moodDays[k];
        doc.roundedRect(left + (dd - 1) * (cell + gap), y, cell, cell, 1.6).fill(v === undefined ? "#EEE7DF" : v ? C.m[v] : C.faint);
      }
    }
  }
}
const PER = 28;
function tocPages(n) { return Math.max(1, Math.ceil(n / PER)); }
function drawToc(doc, startPage, items) {
  const per = PER;
  items.forEach((it, i) => {
    const p = startPage + Math.floor(i / per), row = i % per;
    doc.switchToPage(p);
    if (row === 0) doc.font("serif-b").fontSize(22).fillColor(C.ink).text(Math.floor(i / per) ? "Mundarija (davomi)" : "Mundarija", M.left, M.top, { lineBreak: false });
    const y = M.top + 44 + row * 15;
    if (it.mood) moodShape(doc, M.left, y - 1, 10, it.mood, { face: false }); else doc.circle(M.left + 5, y + 4, 2).fill(C.faint);
    doc.font("serif").fontSize(10).fillColor(C.ink).text(it.label, M.left + 18, y, { width: CW - 70, lineBreak: false, ellipsis: true });
    doc.font("sans").fontSize(9).fillColor(C.muted).text(String(it.page), W - M.right - 40, y + 0.6, { width: 40, align: "right", lineBreak: false });
    doc.goTo(M.left, y - 2, CW, 14, it.dest);
  });
}

/* ---------- yig'ish ---------- */
async function loadDays(uid, from, to) {
  const tz = await store.tzOf(uid);
  const cal = await store.calendar(uid, from, to);
  const metaRows = await db.all("SELECT day FROM days WHERE user_id=$1 AND day BETWEEN $2 AND $3 AND (gratitude IS NOT NULL OR highlight IS NOT NULL)", [uid, from, to]);
  const daysSet = new Set(cal.filter(c => c.n || c.media || c.mood).map(c => c.day).concat(metaRows.map(r => r.day)));
  const out = [];
  for (const day of [...daysSet].sort()) {
    const d = await store.getDay(uid, day);
    // media: eskiz baytlari va saqlash ma'lumoti (to'liq rasm uchun)
    const ids = d.entries.flatMap(e => e.media.map(m => m.id)).concat(d.media.map(m => m.id));
    if (ids.length) {
      const raw = await db.all("SELECT id, mime, size, driver, tg_file_id, s3_key, data, thumb FROM media WHERE id = ANY($1)", [ids]);
      const map = Object.fromEntries(raw.map(r => [r.id, r]));
      const fill = m => Object.assign(m, { thumb: map[m.id] && map[m.id].thumb, _raw: map[m.id] });
      d.entries.forEach(e => e.media.forEach(fill)); d.media.forEach(fill);
    }
    d.tz = tz;
    if (d.entries.length || d.media.length || d.mood || (d.gratitude || []).some(Boolean) || d.highlight) out.push(d);
  }
  return out;
}

/**
 * @param {number} uid
 * @param {{from:string,to:string,mode:"day"|"book",title?:string,full?:boolean,appUrl?:string}} o
 * @returns {Promise<{buf:Buffer,pages:number,days:number,name:string}>}
 */
async function build(uid, o) {
  const u = await store.user(uid);
  const days = await loadDays(uid, o.from, o.to);
  const doc = new PDFDocument({ size: [W, H], margins: M, autoFirstPage: false, bufferPages: true, info: { Title: o.title || "Moomin Diary", Author: u.name || "", Creator: "Moomin Diary" } });
  doc.registerFont("serif", F("Literata-Regular.ttf")); doc.registerFont("serif-b", F("Literata-SemiBold.ttf")); doc.registerFont("serif-i", F("Literata-Italic.ttf"));
  doc.registerFont("sans", F("Roboto-Regular.ttf")); doc.registerFont("sans-m", F("Roboto-Medium.ttf")); doc.registerFont("sans-b", F("Roboto-Bold.ttf"));
  doc.on("pageAdded", () => { doc.save(); doc.rect(0, 0, W, H).fill(C.paper); doc.restore(); doc.fillColor(C.ink); });
  const chunks = []; doc.on("data", c => chunks.push(c));
  const done = new Promise(r => doc.on("end", r));

  let tocStart = -1;
  if (o.mode === "book") {
    const y0 = +o.from.slice(0, 4), sameYear = o.from.slice(0, 4) === o.to.slice(0, 4);
    const moodDays = {}; for (const d of days) moodDays[d.day] = d.mood || 0;
    const nEntries = days.reduce((a, d) => a + d.entries.length, 0), nMedia = days.reduce((a, d) => a + d.entries.reduce((b, e) => b + e.media.length, 0) + d.media.length, 0);
    const f0 = days.length ? days[0].day : o.from, t0 = days.length ? days[days.length - 1].day : o.to;
    cover(doc, { title: o.title || "Moomin Diary", subtitle: `${dayLabel(f0).split(",")[0]} ${f0.slice(0, 4)} — ${dayLabel(t0).split(",")[0]} ${t0.slice(0, 4)}`, name: u.name, stats: `${days.length} kun  ·  ${nEntries} yozuv  ·  ${nMedia} rasm va video`, moodDays, year: sameYear ? y0 : null });
    if (days.length > 1) { tocStart = doc.bufferedPageRange().count; for (let i = 0; i < tocPages(days.length); i++) doc.addPage(); }
  }
  const toc = [];
  for (const d of days) {
    const dest = "d" + d.day, startIdx = doc.bufferedPageRange().count;      // renderDay yangi sahifadan boshlaydi
    await renderDay(doc, d, { full: !!o.full, appUrl: o.appUrl, dest, outline: o.mode === "book" });
    toc.push({ dest, page: startIdx + 1, mood: d.mood, label: dayLabel(d.day) + (d.entries[0] && d.entries[0].title ? " — " + strip(d.entries[0].title) : "") });
  }
  if (tocStart >= 0) drawToc(doc, tocStart, toc);
  // sahifa raqamlari va pastki yozuv
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    if (o.mode === "book" && i === 0) continue;
    doc.switchToPage(i);
    const keep = doc.page.margins.bottom; doc.page.margins.bottom = 0;
    doc.font("sans").fontSize(7.5).fillColor(C.faint).text(`Moomin Diary  ·  ${i + 1}`, M.left, H - 32, { width: CW, align: "center", lineBreak: false });
    doc.page.margins.bottom = keep;
  }
  doc.end(); await done;
  const name = o.mode === "day" ? `Moomin Diary ${o.from}.pdf` : `Moomin Diary ${o.from.slice(0, 4) === o.to.slice(0, 4) ? o.to.slice(0, 4) : o.from + " — " + o.to}.pdf`;
  return { buf: Buffer.concat(chunks), pages: range.count, days: days.length, name, toc: toc.map(t => ({ day: t.dest.slice(1), page: t.page })) };
}

module.exports = { build, loadDays };
