/* Moomin Diary — ilova kodi (bitta faylga yig'iladi: node build.js) */
"use strict";
const VERSION = "__VERSION__";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ic = (n, cls = "") => `<span class="ms ${cls}" aria-hidden="true">${n}</span>`;
const LS = { get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* to'la */ } }, del: k => { try { localStorage.removeItem(k); } catch (e) { /* */ } } };
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const fmtSum = n => Math.round(+n || 0).toLocaleString("ru-RU").replace(/ /g, " ");

/* ---------- sana (o'zbekcha) ---------- */
const OY = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const OY3 = ["Yan", "Fev", "Mar", "Apr", "May", "Iyn", "Iyl", "Avg", "Sen", "Okt", "Noy", "Dek"];
const HAF = ["yakshanba", "dushanba", "seshanba", "chorshanba", "payshanba", "juma", "shanba"];
const HAF2 = ["Du", "Se", "Ch", "Pa", "Ju", "Sh", "Ya"];
const D = s => new Date(s + "T12:00:00Z");
const iso = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const dayLong = s => { const d = D(s); return `${d.getUTCDate()}-${OY[d.getUTCMonth()]}`; };
const dayFull = s => { const d = D(s); return `${d.getUTCDate()}-${OY[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${HAF[d.getUTCDay()]}`; };
const wdName = s => HAF[D(s).getUTCDay()];
function todayTz() { try { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz(), year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`; } catch (e) { return iso(new Date()); } }
const tz = () => (S.me && S.me.user.tz) || "Asia/Tashkent";
const hm = at => new Date(at).toLocaleTimeString("uz-UZ", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: tz() });
const hourNow = () => +new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: tz() }).format(new Date()) % 24;
const relDay = s => { const t = todayTz(); if (s === t) return "Bugun"; if (s === addDays(t, -1)) return "Kecha"; return dayLong(s); };
const dur = s => { s = Math.round(s || 0); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/* ---------- holat ---------- */
const S = { token: LS.get("md_token", null), me: null, route: null, day: null, data: null, cal: null, gallery: null, galKind: "", ins: 30, saveTimers: {} };

/* ---------- API ---------- */
class ApiError extends Error { constructor(m, st, j) { super(m); this.status = st; this.data = j; } }
async function api(path, { method = "GET", body, form, signal } = {}) {
  const h = {}; if (S.token) h.Authorization = "Bearer " + S.token;
  let b; if (form) b = form; else if (body !== undefined) { h["Content-Type"] = "application/json"; b = JSON.stringify(body); }
  let r;
  try { r = await fetch("/api" + path, { method, headers: h, body: b, signal }); }
  catch (e) { if (e.name === "AbortError") throw e; throw new ApiError("Internet yo'q — ulanishni tekshiring", 0); }
  let j = null; try { j = await r.json(); } catch (e) { /* bo'sh javob */ }
  if (r.status === 401 && S.token && !path.startsWith("/auth/")) { logout(true); throw new ApiError((j && j.error) || "Qayta kiring", 401, j); }
  if (!r.ok) throw new ApiError((j && j.error) || "Xatolik (" + r.status + ")", r.status, j);
  return j;
}
function upload(path, form, onProg) {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest(); x.open("POST", "/api" + path); x.setRequestHeader("Authorization", "Bearer " + S.token);
    x.upload.onprogress = e => e.lengthComputable && onProg && onProg(e.loaded / e.total);
    x.onload = () => { let j = null; try { j = JSON.parse(x.responseText); } catch (e) { /* */ } x.status < 300 ? res(j) : rej(new ApiError((j && j.error) || "Yuklab bo'lmadi (" + x.status + ")", x.status)); };
    x.onerror = () => rej(new ApiError("Internet uzildi", 0)); x.send(form);
  });
}

/* ---------- snackbar ---------- */
let snackT = null;
function snack(msg, action, fn, ms = 4200) {
  const el = $("#snack"); clearTimeout(snackT);
  el.innerHTML = `<span class="msg">${esc(msg)}</span>${action ? `<button class="btn text">${esc(action)}</button>` : ""}`;
  if (action) $("button", el).onclick = () => { el.classList.remove("on"); fn && fn(); };
  requestAnimationFrame(() => el.classList.add("on"));
  snackT = setTimeout(() => el.classList.remove("on"), ms);
}
const err = e => snack(e && e.message ? e.message : String(e));

/* ---------- kayfiyat shakllari (M3 Expressive) ---------- */
const MOOD = { 1: "Juda yomon", 2: "Yomon", 3: "O'rtacha", 4: "Yaxshi", 5: "A'lo" };
const SHAPE_FN = {
  1: t => 0.9 + 0.045 * Math.cos(6 * t),                                   // yumshoq bulut
  2: t => 0.8 + 0.2 * Math.cos(4 * t),                                     // to'rt yaproq
  3: t => 0.94 / Math.pow(Math.pow(Math.abs(Math.cos(t)), 4) + Math.pow(Math.abs(Math.sin(t)), 4), 0.25) * 0.86,   // yumaloq kvadrat
  4: t => 0.9 + 0.1 * Math.cos(9 * t),                                     // pechenye (cookie)
  5: t => 0.84 + 0.16 * Math.cos(12 * t)                                   // quyosh
};
const PATHS = {};
function shapePath(n) {
  if (PATHS[n]) return PATHS[n];
  const N = 96, R = 46, f = SHAPE_FN[n]; let d = "";
  for (let i = 0; i < N; i++) { const t = i / N * Math.PI * 2 - Math.PI / 2, r = R * f(t + (n === 2 ? Math.PI / 4 : 0)); d += (i ? "L" : "M") + (50 + r * Math.cos(t)).toFixed(2) + " " + (50 + r * Math.sin(t)).toFixed(2); }
  return (PATHS[n] = d + "Z");
}
const MOUTH = { 1: "M36 66 Q50 54 64 66", 2: "M37 64 Q50 58 63 64", 3: "M38 62 Q50 62 62 62", 4: "M36 58 Q50 70 64 58", 5: "M34 56 Q50 76 66 56" };
function moodSvg(n, { face = true, cls = "" } = {}) {
  const c = n ? `var(--m${n})` : "var(--sc-highest)";
  return `<svg viewBox="0 0 100 100" class="${cls}" aria-hidden="true"><path class="shape" d="${shapePath(n || 3)}" style="fill:${c}"/>${face && n ? `<g fill="none" stroke="rgba(0,0,0,.72)" stroke-width="4.5" stroke-linecap="round"><path class="mouth" d="${MOUTH[n]}"/></g><circle cx="38" cy="44" r="4.2" fill="rgba(0,0,0,.72)"/><circle cx="62" cy="44" r="4.2" fill="rgba(0,0,0,.72)"/>` : ""}</svg>`;
}
const miniMood = n => n ? `<span title="${MOOD[n]}">${moodSvg(n, { cls: "mini-mood" })}</span>` : "";

/* ---------- matn ---------- */
function md(text, q) {
  let s = esc(text || "");
  s = s.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[\s(])\*(?!\s)(.+?)\*(?=[\s.,!?)]|$)/g, "$1<i>$2</i>")
    .replace(/(^|\s)#([\p{L}\p{N}_'-]{2,30})/gu, '$1<a class="tag" href="#/search?tag=$2">#$2</a>');
  if (q) { const re = new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")(?![^<]*>)", "gi"); s = s.replace(re, "<mark>$1</mark>"); }
  return s.split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("");
}
const norm = s => String(s || "").toLowerCase().replace(/[‘’ʼʻ`´]/g, "'");

/* ======================================================================
   ROUTER
   ====================================================================== */
const NAV = [["today", "Bugun", "edit_note"], ["calendar", "Kalendar", "calendar_month"], ["gallery", "Xotiralar", "photo_library"], ["insights", "Tahlil", "insights"]];
function parseRoute() {
  const h = location.hash.replace(/^#\/?/, ""), [p, qs] = h.split("?"), parts = p.split("/").filter(Boolean), q = new URLSearchParams(qs || "");
  if (parts[0] === "day" && /^\d{4}-\d{2}-\d{2}$/.test(parts[1] || "")) return { name: "today", day: parts[1], q };
  return { name: ["calendar", "gallery", "insights", "settings", "search"].includes(parts[0]) ? parts[0] : "today", q };
}
function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
window.addEventListener("hashchange", () => render(true));
async function render(anim) {
  if (!S.me) return;
  const r = parseRoute(); S.route = r;
  closeAllSheets();
  const top = r.name === "today" ? "today" : r.name;
  $$(".nav-i").forEach(b => b.classList.toggle("on", b.dataset.go === top));
  $(".fab-wrap").style.display = ["today", "calendar", "gallery"].includes(r.name) ? "" : "none";
  const fn = { today: viewDay, calendar: viewCalendar, gallery: viewGallery, insights: viewInsights, settings: viewSettings, search: viewSearch }[r.name];
  const doIt = () => fn(r);
  if (anim && document.startViewTransition && !reduced) document.startViewTransition(doIt); else doIt();
  window.scrollTo({ top: 0 });
}

/* ======================================================================
   KARKAS
   ====================================================================== */
function shell() {
  document.body.innerHTML = `
  <div id="app">
    <header class="topbar" id="topbar"></header>
    <main id="main"></main>
  </div>
  <nav class="navbar" aria-label="Asosiy bo'limlar"><div class="inner">
    ${NAV.map(([k, l, i]) => `<button class="nav-i" data-go="${k}"><span class="pill">${ic(i)}</span>${l}</button>`).join("")}
  </div></nav>
  <div class="fab-wrap"><button class="fab" id="fab" aria-label="Yozish">${ic("edit")}<span class="fab-l">Yozish</span></button></div>
  <div class="snack" id="snack" role="status" aria-live="polite"></div>`;
  $$(".nav-i").forEach(b => b.onclick = () => go(b.dataset.go === "today" ? "#/" : "#/" + b.dataset.go));
  $("#fab").onclick = () => openComposer({ day: S.route && S.route.name === "today" && S.day ? S.day : todayTz() });
  let lastY = 0;
  addEventListener("scroll", () => {
    const y = scrollY; $("#topbar").classList.toggle("scrolled", y > 4);
    $("#fab").classList.toggle("compact", y > 120 && y > lastY); lastY = y;
  }, { passive: true });
}
function topbar(title, { back, actions = "" } = {}) {
  const initial = esc(((S.me.user.name || S.me.user.email || "?").trim()[0] || "?").toUpperCase());
  $("#topbar").innerHTML = `${back ? `<button class="iconbtn" data-act="back" aria-label="Orqaga">${ic("arrow_back")}</button>` : `<span style="width:8px"></span>`}
    <div class="tb-title">${title}</div>${actions}
    <button class="iconbtn" data-act="search" aria-label="Qidirish">${ic("search")}</button>
    <button class="iconbtn" data-act="settings" aria-label="Sozlamalar"><span class="avatar">${initial}</span></button>`;
  $('[data-act="search"]', $("#topbar")).onclick = () => go("#/search");
  $('[data-act="settings"]', $("#topbar")).onclick = () => go("#/settings");
  const b = $('[data-act="back"]', $("#topbar")); if (b) b.onclick = () => (history.length > 1 ? history.back() : go("#/"));
}

/* ======================================================================
   BUGUN / KUN
   ====================================================================== */
async function viewDay(r) {
  const t = todayTz(), day = r.day && r.day <= t ? r.day : t;
  S.day = day;
  topbar(day === t ? "Moomin Diary" : esc(relDay(day)), { back: day !== t, actions: `<button class="iconbtn" id="dayPdf" aria-label="PDF">${ic("picture_as_pdf")}</button>` });
  $("#dayPdf").onclick = () => pdfSheet(day);
  const name = (S.me.user.name || "").split(" ")[0];
  const h = hourNow(), greet = h < 5 ? "Xayrli tun" : h < 11 ? "Xayrli tong" : h < 17 ? "Xayrli kun" : h < 22 ? "Xayrli kech" : "Xayrli tun";
  $("#main").innerHTML = `<div class="view" id="dayview">
    <section class="hero">
      <div class="daynav">
        <button class="iconbtn" id="prevDay" aria-label="Oldingi kun">${ic("chevron_left")}</button>
        <div class="lbl">
          <div class="greet">${day === t ? `${greet}${name ? ", " + esc(name) : ""}` : esc(wdName(day))}</div>
          <div class="display">${esc(dayLong(day))}</div>
        </div>
        <div id="heroMood" aria-hidden="true"></div>
        <button class="iconbtn" id="nextDay" aria-label="Keyingi kun" ${day >= t ? "disabled" : ""}>${ic("chevron_right")}</button>
      </div>
      <div class="chips" id="dayBadges" style="margin:4px 0 0 48px"></div>
    </section>
    <section class="section"><div class="moods" id="moods" role="radiogroup" aria-label="Kayfiyat">${[1, 2, 3, 4, 5].map(n => `<button class="mood" role="radio" aria-checked="false" data-m="${n}">${moodSvg(n)}<span>${MOOD[n]}</span></button>`).join("")}</div></section>
    <section class="section" id="qSec"><div class="sk" style="height:180px;border-radius:32px"></div></section>
    <section class="section"><div class="sec-h"><h2>Yozuvlar</h2><span class="badge" id="entCount"></span></div><div class="timeline" id="timeline"><div class="sk" style="height:140px"></div></div></section>
    <section class="section" id="appsSec" hidden></section>
    <section class="section"><div class="sec-h"><h2>Shukronalik</h2></div><div class="grat" id="grat"></div></section>
    <section class="section"><div class="sec-h"><h2>Kunning eng yorqin lahzasi</h2></div><div class="grat-row"><span class="n">${ic("auto_awesome")}</span><input class="plain-in" id="highlight" maxlength="1000" placeholder="Bugun nima yodda qolsin?"></div></section>
    <section class="section" id="memSec" hidden></section>
  </div>`;
  $("#prevDay").onclick = () => go("#/day/" + addDays(day, -1));
  $("#nextDay").onclick = () => { const n = addDays(day, 1); go(n >= t ? "#/" : "#/day/" + n); };
  swipeNav($("#dayview"), dir => { const n = addDays(day, dir); if (n <= t) go(n === t ? "#/" : "#/day/" + n); });
  $$(".mood").forEach(b => b.onclick = () => setMood(+b.dataset.m, b));

  let d;
  try { d = await api("/day/" + day); } catch (e) { $("#timeline").innerHTML = errorState(e, () => viewDay(r)); return; }
  if (S.day !== day) return;
  S.data = d;
  paintMood(d.mood, false);
  paintTimeline();
  paintQuestions();
  paintGratitude();
  loadAppStats(day);
  loadMemories(day);
  api("/stats?from=" + addDays(t, -6) + "&to=" + t).then(st => { if (S.day !== day) return; $("#dayBadges").innerHTML = st.streak ? `<span class="badge fire">${ic("local_fire_department")} ${st.streak} kun ketma-ket</span>` : ""; }).catch(() => {});
}
function swipeNav(el, fn) {
  let x0 = null, y0 = 0, t0 = 0;
  el.addEventListener("touchstart", e => { if (e.target.closest("input,textarea,.mem,.chips,.moods")) return; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; t0 = Date.now(); }, { passive: true });
  el.addEventListener("touchend", e => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null; if (Date.now() - t0 < 600 && Math.abs(dx) > 80 && Math.abs(dy) < 50) fn(dx < 0 ? 1 : -1); }, { passive: true });
}
function paintMood(m, pop) {
  $$(".mood").forEach(b => { const on = +b.dataset.m === m; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); if (on && pop) { b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop"); } });
  $("#moods").classList.toggle("has", !!m);
  const hero = $("#heroMood");
  if (!hero) return;
  if (!hero.firstChild) hero.innerHTML = moodSvg(m || 3, { face: true });
  const svg = $("svg", hero), sh = $(".shape", svg), mo = $(".mouth", svg);
  sh.setAttribute("d", shapePath(m || 3)); sh.style.fill = m ? `var(--m${m})` : "var(--sc-highest)";
  if (mo) mo.setAttribute("d", MOUTH[m || 3]);
  hero.style.opacity = m ? 1 : .55;
  if (pop && !reduced) svg.animate([{ transform: "scale(.7) rotate(-20deg)" }, { transform: "scale(1.12) rotate(8deg)" }, { transform: "none" }], { duration: 620, easing: "cubic-bezier(.34,1.56,.64,1)" });
}
async function setMood(m, btn) {
  const prev = S.data.mood, val = prev === m ? null : m;
  S.data.mood = val; paintMood(val, !!val);
  if (navigator.vibrate) navigator.vibrate(8);
  try { await api("/day/" + S.day, { method: "PATCH", body: { mood: val } }); }
  catch (e) { S.data.mood = prev; paintMood(prev); err(e); }
}

/* ---------- savollar ---------- */
function paintQuestions() {
  const q = S.data.questions, el = $("#qSec");
  const off = S.me.user.settings && S.me.user.settings.questions === false;
  if (off && !q) { el.hidden = true; return; }
  el.hidden = false;
  if (!q || !q.list) {
    el.innerHTML = `<div class="q-card"><h3>${ic("forum", "fill")} Bugungi savollar</h3>
      <div class="body-m" style="opacity:.85">${S.me.ai ? "AI kuningizga mos 3 ta savol beradi — javoblaringizdan tayyor kundalik yozuvi tuziladi." : "3 ta savolga javob bering — javoblar kundalikka yoziladi."}</div>
      <div class="q-actions"><button class="btn filled" id="qGen">${ic("auto_awesome")} Savollarni olish</button></div></div>`;
    $("#qGen").onclick = e => genQuestions(e.currentTarget);
    return;
  }
  const done = !!q.entryId;
  el.innerHTML = `<div class="q-card"><h3>${ic("forum", "fill")} Bugungi savollar ${q.ai ? `<span class="badge" style="background:color-mix(in srgb,var(--on-primary-container) 12%,transparent);color:inherit">AI</span>` : ""}</h3>
    ${q.list.map((x, i) => `<div class="q-item"><div class="q">${esc(x.q)}</div><textarea rows="1" data-qi="${i}" placeholder="Javobingiz…" aria-label="${esc(x.q)}">${esc(x.a || "")}</textarea></div>`).join("")}
    <div class="q-actions">
      <button class="btn filled" id="qCompose">${ic(done ? "sync" : "auto_stories")} ${done ? "Yozuvni yangilash" : "Yozuvga aylantirish"}</button>
      <button class="btn text" id="qNew">${ic("refresh")} Boshqa savollar</button>
      <span class="body-s" id="qSaved" style="margin-left:auto;opacity:.75"></span>
    </div></div>`;
  $$("#qSec textarea").forEach(ta => { autosize(ta); ta.oninput = () => { autosize(ta); qSaveSoon(); }; });
  $("#qCompose").onclick = e => composeQ(e.currentTarget);
  $("#qNew").onclick = e => genQuestions(e.currentTarget, true);
}
function autosize(ta) { ta.style.height = "auto"; ta.style.height = ta.scrollHeight + "px"; }
const qAnswers = () => $$("#qSec textarea").map(t => t.value);
function qSaveSoon() {
  clearTimeout(S.saveTimers.q); $("#qSaved").textContent = "…";
  S.saveTimers.q = setTimeout(async () => { try { await api(`/day/${S.day}/questions`, { method: "PUT", body: { answers: qAnswers() } }); $("#qSaved").textContent = "Saqlandi"; } catch (e) { $("#qSaved").textContent = "Saqlanmadi"; } }, 900);
}
async function genQuestions(btn, fresh) {
  if (fresh && S.data.questions && S.data.questions.list.some(x => x.a) && !confirm("Javoblaringiz yangi savollar bilan almashtiriladi. Davom etamizmi?")) return;
  btn.classList.add("busy");
  try { S.data.questions = await api(`/day/${S.day}/questions`, { method: "POST", body: { fresh: !!fresh } }); paintQuestions(); const f = $("#qSec textarea"); if (f) f.focus({ preventScroll: true }); }
  catch (e) { err(e); btn.classList.remove("busy"); }
}
async function composeQ(btn) {
  clearTimeout(S.saveTimers.q);
  if (!qAnswers().some(a => a.trim())) { snack("Avval kamida bitta savolga javob yozing"); return; }
  btn.classList.add("busy");
  try {
    const r = await api(`/day/${S.day}/questions`, { method: "PUT", body: { answers: qAnswers(), compose: true } });
    S.data.questions = r.questions;
    const i = S.data.entries.findIndex(e => e.id === r.entry.id);
    if (i >= 0) S.data.entries[i] = r.entry; else S.data.entries.push(r.entry);
    paintTimeline(r.entry.id); paintQuestions();
    snack("Yozuv tayyor — kundalikka qo'shildi");
    const card = document.querySelector(`[data-eid="${r.entry.id}"]`); if (card) card.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
  } catch (e) { err(e); btn.classList.remove("busy"); }
}

/* ---------- vaqt chizig'i ---------- */
const SRC = { tg: ["send", "Telegram"], mcp: ["smart_toy", "AI orqali"], questions: ["forum", "Savollar"], app: ["edit_note", ""] };
function entryHTML(e, i = 0, opt = {}) {
  const [si, sl] = e.kind === "voice" ? ["mic", "Ovozli"] : SRC[e.source] || SRC.app;
  const vis = e.media.filter(m => m.kind !== "voice"), voices = e.media.filter(m => m.kind === "voice");
  const long = (e.body || "").length > 700;
  return `<article class="entry ${e.pinned ? "pinned" : ""}" style="--i:${i}" data-eid="${e.id}">
    <div class="eh"><span class="num">${opt.showDay ? esc(dayLong(e.day)) + " · " : ""}${hm(e.at)}</span>${sl ? `<span class="src">${ic(si)}${sl}</span>` : ""}${e.pinned ? ic("keep", "fill") : ""}<span class="sp"></span>${miniMood(e.mood)}
      ${opt.readonly ? "" : `<button class="iconbtn" data-emenu="${e.id}" aria-label="Amallar" style="width:40px;height:40px;margin:-8px -8px -8px 0">${ic("more_vert")}</button>`}</div>
    ${e.title ? `<h3 class="et">${opt.q ? md(e.title, opt.q).replace(/<\/?p>/g, "") : esc(e.title)}</h3>` : ""}
    ${e.body ? `<div class="eb ${long && !opt.full ? "clamp" : ""}">${md(e.body, opt.q)}</div>${long && !opt.full ? `<button class="btn text sm more" data-more>Davomini o'qish</button>` : ""}` : ""}
    ${vis.length ? mediaGrid(vis) : ""}
    ${voices.map(v => `<div class="voice">${ic("graphic_eq")}<audio controls preload="none" src="${v.url || ""}"></audio></div>`).join("")}
  </article>`;
}
function mediaGrid(list) {
  const n = Math.min(list.length, 4), shown = list.slice(0, 4);
  return `<div class="mgrid n${n}">${shown.map((m, i) => `<div class="mt" data-media="${m.id}" role="button" tabindex="0" style="${n === 1 && m.w && m.h ? `--ar:${Math.max(.6, Math.min(2, m.w / m.h))}` : ""}" aria-label="${m.kind === "video" ? "Video" : "Rasm"}">
    ${m.thumb ? `<img loading="lazy" src="${m.thumb}" alt="">` : m.kind === "photo" && m.url ? `<img loading="lazy" src="${m.url}" alt="">` : `<div style="height:100%;display:grid;place-items:center">${ic(m.kind === "video" ? "movie" : "image")}</div>`}
    ${m.kind === "video" ? `<div class="play">${ic("play_circle", "fill")}</div>${m.duration ? `<span class="dur">${dur(m.duration)}</span>` : ""}` : ""}
    ${i === 3 && list.length > 4 ? `<div class="more-n">+${list.length - 4}</div>` : ""}</div>`).join("")}</div>`;
}
function bindEntries(root, getList) {
  root.onclick = e => {
    const mt = e.target.closest("[data-media]"); if (mt) { const all = getList().flatMap(x => x.media || [x]).filter(m => m.kind !== "voice"); openViewer(all, all.findIndex(m => m.id === mt.dataset.media)); return; }
    const mm = e.target.closest("[data-emenu]"); if (mm) { entryMenu(getList().find(x => x.id === mm.dataset.emenu)); return; }
    const more = e.target.closest("[data-more]"); if (more) { more.previousElementSibling.classList.remove("clamp"); more.remove(); }
  };
}
function paintTimeline(flashId) {
  const d = S.data, el = $("#timeline");
  const list = [...d.entries].sort((a, b) => (b.pinned - a.pinned) || (new Date(a.at) - new Date(b.at)));
  $("#entCount").textContent = list.length ? list.length + " ta" : "";
  if (!list.length && !d.media.length) {
    el.innerHTML = `<div class="empty"><div class="blob">${ic("stylus_note")}</div><h3>${d.isToday ? "Bugun hali yozilmadi" : "Bu kunda yozuv yo'q"}</h3><p>Bir-ikki jumla ham yetarli. Rasm, video yoki ovoz qo'shishingiz ham mumkin.</p><button class="btn filled" id="emptyWrite">${ic("edit")} Yozishni boshlash</button></div>`;
    $("#emptyWrite").onclick = () => openComposer({ day: S.day });
    return;
  }
  el.innerHTML = list.map((e, i) => entryHTML(e, S._painted ? 0 : i)).join("") + (d.media.length ? `<article class="entry"><div class="eh">${ic("photo_library")}<span>Biriktirilmagan media</span></div>${mediaGrid(d.media)}</article>` : "");
  S._painted = true;
  bindEntries(el, () => list.concat(d.media.length ? [{ id: "_loose", media: d.media }] : []));
  if (flashId && !reduced) { const c = el.querySelector(`[data-eid="${flashId}"]`); c && c.animate([{ boxShadow: "0 0 0 3px var(--primary)" }, { boxShadow: "0 0 0 0 transparent" }], { duration: 1200, easing: "ease-out" }); }
}
function entryMenu(e) {
  if (!e) return;
  const sh = sheet({ title: e.title || "Yozuv", body: `<div class="list">
    <button class="li" data-a="edit"><span class="lead">${ic("edit")}</span><span class="txt t1">Tahrirlash</span></button>
    <button class="li" data-a="pin"><span class="lead">${ic("keep")}</span><span class="txt t1">${e.pinned ? "Mahkamlashni olib tashlash" : "Tepaga mahkamlash"}</span></button>
    <button class="li" data-a="move"><span class="lead">${ic("event")}</span><span class="txt"><span class="t1">Boshqa kunga ko'chirish</span><span class="t2"><input type="date" id="mvDate" value="${e.day}" max="${todayTz()}" style="margin-top:6px;border:1px solid var(--outline-variant);border-radius:8px;padding:6px 8px;background:var(--sc)"></span></span></button>
    <button class="li" data-a="copy"><span class="lead">${ic("content_copy")}</span><span class="txt t1">Matnni nusxalash</span></button>
    <button class="li" data-a="del"><span class="lead" style="background:var(--error-container);color:var(--on-error-container)">${ic("delete")}</span><span class="txt t1">O'chirish</span></button></div>` });
  sh.body.onclick = async ev => {
    const a = ev.target.closest("[data-a]"); if (!a || ev.target.id === "mvDate") return;
    try {
      if (a.dataset.a === "edit") { closeSheet(sh); setTimeout(() => openComposer({ entry: e }), 160); }
      else if (a.dataset.a === "pin") { closeSheet(sh); await patchEntry(e.id, { pinned: !e.pinned }); }
      else if (a.dataset.a === "copy") { await navigator.clipboard.writeText((e.title ? e.title + "\n\n" : "") + e.body); closeSheet(sh); snack("Nusxalandi"); }
      else if (a.dataset.a === "move") { const v = $("#mvDate").value; if (!v || v === e.day) return; closeSheet(sh); await patchEntry(e.id, { day: v }); snack("Yozuv " + dayLong(v) + " kuniga ko'chirildi", "Ochish", () => go("#/day/" + v)); }
      else if (a.dataset.a === "del") { closeSheet(sh); await api("/entries/" + e.id, { method: "DELETE" }); removeLocal(e.id); snack("Yozuv o'chirildi", "Qaytarish", async () => { await api(`/entries/${e.id}/restore`, { method: "POST" }); refreshDay(); }, 6000); }
    } catch (x) { err(x); }
  };
  const mv = $("#mvDate"); if (mv) mv.onchange = () => sh.body.querySelector('[data-a="move"]').click();
}
async function patchEntry(id, body) { const e = await api("/entries/" + id, { method: "PATCH", body }); replaceLocal(e); return e; }
function replaceLocal(e) {
  if (!S.data || S.route.name !== "today") return;
  const i = S.data.entries.findIndex(x => x.id === e.id);
  if (e.day !== S.day) { if (i >= 0) S.data.entries.splice(i, 1); } else if (i >= 0) S.data.entries[i] = e; else S.data.entries.push(e);
  paintTimeline(e.day === S.day ? e.id : null);
}
function removeLocal(id) { if (!S.data) return; S.data.entries = S.data.entries.filter(x => x.id !== id); paintTimeline(); }
async function refreshDay() { if (S.route && S.route.name === "today") { try { const d = await api("/day/" + S.day); S.data = d; paintTimeline(); } catch (e) { /* */ } } }

/* ---------- shukronalik va lahza ---------- */
function paintGratitude() {
  const g = (S.data.gratitude || []).slice(0, 3); while (g.length < 3) g.push("");
  $("#grat").innerHTML = g.map((v, i) => `<label class="grat-row"><span class="n">${i + 1}</span><input class="plain-in" maxlength="300" data-g="${i}" value="${esc(v)}" placeholder="${["Alhamdulillah, bugun…", "Minnatdorman, chunki…", "Yana bir ne'mat…"][i]}"></label>`).join("");
  const hl = $("#highlight"); hl.value = S.data.highlight || "";
  const save = () => { clearTimeout(S.saveTimers.g); S.saveTimers.g = setTimeout(() => api("/day/" + S.day, { method: "PATCH", body: { gratitude: $$("[data-g]").map(x => x.value.trim()), highlight: hl.value.trim() } }).catch(err), 800); };
  $$("[data-g]").forEach(x => x.oninput = save); hl.oninput = save;
}

/* ---------- ulangan ilovalar ---------- */
const APP_IC = { hisob: "account_balance_wallet", link: "hub" };
async function loadAppStats(day, force) {
  const el = $("#appsSec");
  let r; try { r = await api(`/day/${day}/stats${force ? "?force=1" : ""}`); } catch (e) { return; }
  if (S.day !== day) return;
  const list = Object.values(r.stats || {});
  el.hidden = false;
  if (!list.length) {
    if (S.me.user.settings && S.me.user.settings.hideAppsHint) { el.hidden = true; return; }
    el.innerHTML = `<div class="sec-h"><h2>Kun raqamlarda</h2></div><div class="card outlined" style="display:flex;gap:16px;align-items:center"><span class="lead" style="width:48px;height:48px;border-radius:16px;display:grid;place-items:center;background:var(--secondary-container);color:var(--on-secondary-container)">${ic("hub")}</span><div style="flex:1"><div class="title-m">Hisob va Vaqt Banki'ni ulang</div><div class="body-m muted">Kunlik xarajat va vaqtingiz shu yerda avtomatik ko'rinadi.</div></div><button class="btn tonal sm" id="appsLink">Ulash</button></div>`;
    $("#appsLink").onclick = () => go("#/settings?s=links");
    return;
  }
  const pal = ["var(--tertiary)", "var(--primary)", "var(--m5)", "var(--m2)", "var(--m4)", "var(--outline)"];
  el.innerHTML = `<div class="sec-h"><h2>Kun raqamlarda</h2><button class="iconbtn" id="appsRef" aria-label="Yangilash">${ic("refresh")}</button></div><div class="apps">${list.map(s => {
    const cats = s.categories || [], tot = cats.reduce((a, c) => a + c.value, 0);
    return `<div class="app-card"><div class="ah"><span class="ico">${ic(APP_IC[s.app] || "hub")}</span><span class="nm">${esc(s.appName || s.name)}</span>${s.stale ? `<span class="badge">eski</span>` : ""}${!s.ok ? `<span class="badge" style="background:var(--error-container);color:var(--on-error-container)">ulanmadi</span>` : ""}</div>
      ${s.ok || s.cards.length ? `<div class="figs">${s.cards.map(c => `<div class="fig ${c.tone || ""}"><div class="v">${esc(c.value)}</div><div class="l">${esc(c.label)}</div></div>`).join("")}</div>` : `<div class="body-m muted">${esc(s.error || "")}</div>`}
      ${tot ? `<div class="catbar" aria-hidden="true">${cats.map((c, i) => `<i style="width:${c.value / tot * 100}%;background:${pal[i % pal.length]}"></i>`).join("")}</div><div class="legend">${cats.map((c, i) => `<span><i style="background:${pal[i % pal.length]}"></i>${esc(c.label)} · ${fmtSum(c.value)}</span>`).join("")}</div>` : ""}
      ${s.lines && s.lines.length ? `<div class="app-lines">${s.lines.map(l => `<div class="ln"><span>${l.time ? `<span class="muted num">${esc(l.time)}</span> ` : ""}${esc(l.label)}</span><b>${esc(l.value)}</b></div>`).join("")}</div>` : ""}
    </div>`; }).join("")}</div>`;
  $("#appsRef").onclick = e => { e.currentTarget.firstChild.animate([{ transform: "rotate(0)" }, { transform: "rotate(360deg)" }], { duration: 600 }); loadAppStats(day, true); };
}

/* ---------- xotiralar ---------- */
async function loadMemories(day) {
  let r; try { r = await api("/memories/" + day); } catch (e) { return; }
  if (S.day !== day || !r.items.length) return;
  const el = $("#memSec"); el.hidden = false;
  el.innerHTML = `<div class="sec-h"><h2>Shu kuni</h2></div><div class="mem">${r.items.map(m => { const e = m.entries[0]; return `<button class="mem-c" data-d="${m.day}"><div class="ml">${esc(m.label)}</div><div class="md">${esc(dayFull(m.day))}</div><div class="mt2">${esc(e.title ? e.title + " — " + e.body : e.body)}</div></button>`; }).join("")}</div>`;
  $$(".mem-c", el).forEach(b => b.onclick = () => go("#/day/" + b.dataset.d));
}

/* ======================================================================
   YOZISH OYNASI (matn + rasm/video + ovoz)
   ====================================================================== */
function openComposer({ day, entry } = {}) {
  const editing = !!entry;
  const draft = !editing ? LS.get("md_draft", null) : null;
  const C = { day: entry ? entry.day : day || todayTz(), mood: entry ? entry.mood : null, att: [], removed: [] };
  if (entry) C.att = entry.media.map(m => ({ media: m, status: "done", thumb: m.thumb || m.url }));
  const sh = sheet({ title: editing ? "Tahrirlash" : (C.day === todayTz() ? "Bugun" : dayLong(C.day)), full: true, cls: "composer", headExtra: `<button class="btn filled sm" id="cSave">Saqlash</button>`, body: `
    <input class="plain-in title-in" id="cTitle" maxlength="200" placeholder="Sarlavha (ixtiyoriy)" value="${esc(entry ? entry.title : (draft && draft.day === C.day ? draft.title || "" : ""))}">
    <textarea class="main" id="cBody" placeholder="Bugun nimalar bo'ldi? Nimani his qildingiz?">${esc(entry ? entry.body : (draft && draft.day === C.day ? draft.body || "" : ""))}</textarea>
    <div id="cRec"></div>
    <div class="att" id="cAtt"></div>
    <div class="moods" id="cMoods" style="margin:8px 0 12px">${[1, 2, 3, 4, 5].map(n => `<button class="mood" data-m="${n}" aria-label="${MOOD[n]}">${moodSvg(n)}</button>`).join("")}</div>
    <div class="tools">
      <label class="iconbtn" aria-label="Rasm yoki video qo'shish" title="Rasm / video">${ic("add_photo_alternate")}<input type="file" id="cFile" accept="image/*,video/*" multiple hidden></label>
      <label class="iconbtn" aria-label="Kamera" title="Kamera">${ic("photo_camera")}<input type="file" id="cCam" accept="image/*,video/*" capture="environment" hidden></label>
      <button class="iconbtn" id="cMic" aria-label="Ovoz yozish" title="Ovoz">${ic("mic")}</button>
      <span style="flex:1"></span>
      <input type="date" id="cDay" value="${C.day}" max="${todayTz()}" aria-label="Sana" style="border:0;background:var(--sc-high);border-radius:12px;padding:8px 10px;height:40px">
    </div>` });
  const body = $("#cBody"), title = $("#cTitle");
  setTimeout(() => (editing ? body : body).focus(), reduced ? 0 : 380);
  const paintMoods = () => $$("#cMoods .mood").forEach(b => b.classList.toggle("on", +b.dataset.m === C.mood)) || $("#cMoods").classList.toggle("has", !!C.mood);
  paintMoods();
  $$("#cMoods .mood").forEach(b => b.onclick = () => { C.mood = C.mood === +b.dataset.m ? null : +b.dataset.m; paintMoods(); if (C.mood) { b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop"); } });
  const saveDraft = () => !editing && LS.set("md_draft", { day: C.day, title: title.value, body: body.value });
  body.oninput = saveDraft; title.oninput = saveDraft;
  $("#cDay").onchange = e => { if (e.target.value) C.day = e.target.value; };
  const paintAtt = () => {
    $("#cAtt").innerHTML = C.att.map((a, i) => `<div class="a ${a.status === "error" ? "err" : ""}" data-i="${i}">
      ${a.thumb ? `<img src="${a.thumb}" alt="">` : `<div style="height:100%;display:grid;place-items:center">${ic(a.kind === "voice" || (a.media && a.media.kind === "voice") ? "mic" : "movie")}</div>`}
      ${(a.kind || (a.media && a.media.kind)) === "video" ? `<div class="play" style="position:absolute;inset:0;display:grid;place-items:center;color:#fff">${ic("play_circle", "fill")}</div>` : ""}
      ${a.status !== "done" ? `<div class="st">${esc(a.label || "")}</div><div class="prog"><i style="width:${Math.round((a.p || 0) * 100)}%"></i></div>` : ""}
      <button class="x" data-rm="${i}" aria-label="Olib tashlash">${ic("close")}</button></div>`).join("");
    const busy = C.att.some(a => a.status === "work");
    const sv = $("#cSave"); sv.disabled = busy; sv.textContent = busy ? "Yuklanmoqda…" : "Saqlash";
  };
  C.paint = paintAtt; paintAtt();
  $("#cAtt").onclick = e => { const b = e.target.closest("[data-rm]"); if (!b) return; const a = C.att.splice(+b.dataset.rm, 1)[0]; if (a.media) C.removed.push(a.media.id); if (a.abort) a.abort(); paintAtt(); };
  const onFiles = files => { for (const f of files) addAttachment(C, f); };
  $("#cFile").onchange = e => { onFiles([...e.target.files]); e.target.value = ""; };
  $("#cCam").onchange = e => { onFiles([...e.target.files]); e.target.value = ""; };
  sh.el.addEventListener("dragover", e => e.preventDefault());
  sh.el.addEventListener("drop", e => { e.preventDefault(); onFiles([...e.dataTransfer.files]); });
  body.addEventListener("paste", e => { const fs = [...(e.clipboardData || {}).files || []]; if (fs.length) { e.preventDefault(); onFiles(fs); } });
  $("#cMic").onclick = () => toggleRecord(C, body);

  sh.onBeforeClose = () => {
    if (C.rec) stopRecord(C);
    const pending = C.att.filter(a => a.status === "work");
    if (pending.length && !confirm("Fayllar hali yuklanmoqda. Yopsangiz, ular bekor qilinadi. Yopamizmi?")) return false;
    // saqlanmagan yangi media serverda qolmasin
    if (!sh.saved) C.att.filter(a => a.fresh && a.media).forEach(a => api("/media/" + a.media.id, { method: "DELETE" }).catch(() => {}));
    pending.forEach(a => a.abort && a.abort());
    return true;
  };
  $("#cSave").onclick = async () => {
    const btn = $("#cSave");
    const text = body.value.trim(), ttl = title.value.trim();
    const mediaIds = C.att.filter(a => a.media && a.status === "done").map(a => a.media.id);
    if (!text && !ttl && !mediaIds.length) { body.focus(); snack("Bir nima yozing yoki rasm qo'shing"); return; }
    btn.classList.add("busy");
    try {
      let e;
      if (editing) {
        for (const id of C.removed) await api("/media/" + id, { method: "DELETE" }).catch(() => {});
        e = await api("/entries/" + entry.id, { method: "PATCH", body: { title: ttl, body: text, mood: C.mood, day: C.day, mediaIds } });
      } else {
        const payload = { day: C.day, title: ttl, body: text, mood: C.mood, mediaIds, allowEmpty: true, at: new Date().toISOString() };
        try { e = await api("/entries", { method: "POST", body: payload }); }
        catch (x) { if (x.status === 0 && !mediaIds.length) { outboxAdd(payload); sh.saved = true; LS.del("md_draft"); closeSheet(sh); snack("Internet yo'q — yozuv telefonda saqlandi, ulanganda yuboriladi"); return; } throw x; }
        LS.del("md_draft");
        if (C.mood && S.data && S.day === C.day && !S.data.mood) { S.data.mood = C.mood; paintMood(C.mood, true); }
      }
      sh.saved = true; closeSheet(sh, true);
      if (S.route.name === "today" && S.day === e.day) replaceLocal(e);
      else if (S.route.name === "today" && editing) replaceLocal(e);
      else snack("Saqlandi · " + dayLong(e.day), "Ochish", () => go("#/day/" + e.day));
      if (navigator.vibrate) navigator.vibrate([6, 40, 10]);
    } catch (x) { btn.classList.remove("busy"); err(x); }
  };
}

/* ---------- media tayyorlash: siqish va eskiz ---------- */
const TG_LIMIT = 19.5 * 1048576;
function canvasBlob(cv, type, q) { return new Promise(r => cv.toBlob(r, type, q)); }
async function encodeImage(cv, q = 0.85) { let b = await canvasBlob(cv, "image/webp", q); if (!b || b.type !== "image/webp") b = await canvasBlob(cv, "image/jpeg", q); return b; }
function fit(w, h, max) { const k = Math.min(1, max / Math.max(w, h)); return [Math.round(w * k), Math.round(h * k)]; }
async function processImage(file) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error("Rasm ochilmadi (format qo'llanmaydi)")); im.src = URL.createObjectURL(file); }); }
  const W = bmp.width, H = bmp.height;
  const [w, h] = fit(W, H, 2048), cv = document.createElement("canvas"); cv.width = w; cv.height = h; cv.getContext("2d").drawImage(bmp, 0, 0, w, h);
  let out = await encodeImage(cv, 0.84);
  if (file.size < out.size && /jpe?g|webp/.test(file.type) && Math.max(W, H) <= 2048) out = file;     // asl fayl kichikroq bo'lsa — o'zini
  const [tw, th] = fit(W, H, 480), tc = document.createElement("canvas"); tc.width = tw; tc.height = th; tc.getContext("2d").drawImage(bmp, 0, 0, tw, th);
  const thumb = await canvasBlob(tc, "image/jpeg", 0.78);
  return { blob: out, thumb, width: w, height: h };
}
function loadVideo(url) {
  return new Promise((res, rej) => { const v = document.createElement("video"); v.preload = "auto"; v.muted = true; v.playsInline = true; v.src = url; v.onloadedmetadata = () => res(v); v.onerror = () => rej(new Error("Video ochilmadi")); });
}
async function videoThumb(v) {
  await new Promise(r => { v.currentTime = Math.min(1, (v.duration || 2) / 3); v.onseeked = r; setTimeout(r, 2500); });
  const [w, h] = fit(v.videoWidth || 480, v.videoHeight || 480, 480), c = document.createElement("canvas"); c.width = w; c.height = h;
  c.getContext("2d").drawImage(v, 0, 0, w, h);
  return canvasBlob(c, "image/jpeg", 0.78);
}
/** Videoni telefonning o'zida 720p ga siqish (canvas + MediaRecorder, real vaqtda) */
async function compressVideo(file, v, onProg, signal) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) throw new Error("Bu brauzer videoni siqa olmaydi");
  const types = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
  const mime = types.find(t => MediaRecorder.isTypeSupported(t)); if (!mime) throw new Error("Video siqish qo'llanmaydi");
  const d = v.duration || 60, [w, h] = fit(v.videoWidth, v.videoHeight, 1280);
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d");
  const vbr = Math.max(350e3, Math.min(2.6e6, (TG_LIMIT * 8 * 0.92) / d - 96e3));
  const src = document.createElement("video"); src.src = v.src; src.playsInline = true; src.muted = false; src.volume = 1; src.preload = "auto";
  await new Promise((r, j) => { src.onloadedmetadata = r; src.onerror = () => j(new Error("Video ochilmadi")); });
  const stream = cv.captureStream(30);
  let ac = null;
  try { ac = new (window.AudioContext || window.webkitAudioContext)(); const s = ac.createMediaElementSource(src), dst = ac.createMediaStreamDestination(); s.connect(dst); dst.stream.getAudioTracks().forEach(t => stream.addTrack(t)); }
  catch (e) { src.muted = true; }
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: vbr, audioBitsPerSecond: 96e3 });
  const chunks = []; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const done = new Promise(r => rec.onstop = r);
  let stop = false; const draw = () => { if (stop) return; g.drawImage(src, 0, 0, w, h); onProg && onProg(Math.min(1, src.currentTime / d)); src.requestVideoFrameCallback ? src.requestVideoFrameCallback(draw) : requestAnimationFrame(draw); };
  signal && signal.addEventListener("abort", () => { stop = true; try { rec.stop(); } catch (e) { /* */ } src.pause(); });
  rec.start(1000); await src.play(); draw();
  await new Promise(r => { src.onended = r; signal && signal.addEventListener("abort", r); });
  stop = true; rec.stop(); await done; src.pause(); if (ac) ac.close();
  if (signal && signal.aborted) throw new Error("Bekor qilindi");
  return new File(chunks, "video." + (mime.includes("mp4") ? "mp4" : "webm"), { type: mime.split(";")[0] });
}
async function addAttachment(C, file) {
  const kind = /^video\//.test(file.type) ? "video" : /^audio\//.test(file.type) ? "voice" : /^image\//.test(file.type) ? "photo" : null;
  if (!kind) { snack("Faqat rasm, video yoki audio"); return; }
  const a = { kind, status: "work", label: "Tayyorlanmoqda…", p: 0, fresh: true };
  const ctl = new AbortController(); a.abort = () => ctl.abort();
  C.att.push(a); C.paint();
  const st = S.me.storage, maxUp = (st.driver === "tg" ? 19.5 : st.driver === "db" ? st.dbMaxMB : st.uploadMaxMB) * 1048576;
  try {
    const fd = new FormData(); fd.append("kind", kind); fd.append("day", C.day);
    if (kind === "photo") {
      const r = await processImage(file); a.thumb = URL.createObjectURL(r.thumb); C.paint();
      fd.append("width", r.width); fd.append("height", r.height); fd.append("file", r.blob, "photo." + (r.blob.type === "image/webp" ? "webp" : "jpg")); fd.append("thumb", r.thumb, "t.jpg");
    } else if (kind === "video") {
      const url = URL.createObjectURL(file), v = await loadVideo(url);
      const th = await videoThumb(v).catch(() => null); if (th) { a.thumb = URL.createObjectURL(th); C.paint(); }
      let f = file;
      if (file.size > maxUp) {
        if (st.driver === "db") throw new Error("Video uchun omborxona kerak — Sozlamalar → Omborxona");
        if ((v.duration || 0) > 600) throw new Error("Video 10 daqiqadan uzun — qisqaroq qismini tanlang");
        a.label = "Siqilmoqda… (ekranni yopmang)"; C.paint();
        f = await compressVideo(file, v, p => { a.p = p * 0.6; a.label = `Siqilmoqda ${Math.round(p * 100)}%`; C.paint(); }, ctl.signal);
        if (f.size > maxUp) throw new Error(`Siqilgandan keyin ham ${Math.round(f.size / 1048576)} MB — qisqaroq video tanlang`);
      }
      fd.append("width", v.videoWidth); fd.append("height", v.videoHeight); fd.append("duration", v.duration || 0);
      fd.append("file", f, f.name || "video.mp4"); if (th) fd.append("thumb", th, "t.jpg");
    } else { fd.append("file", file, file.name || "voice.webm"); }
    a.label = "Yuklanmoqda…"; const base = a.p; C.paint();
    a.media = await upload("/media", fd, p => { a.p = base + (1 - base) * p; C.paint(); });
    a.status = "done"; C.paint();
  } catch (e) { a.status = "error"; a.label = e.message; C.paint(); if (e.message !== "Bekor qilindi") snack(e.message); }
}

/* ---------- ovoz yozish ---------- */
async function toggleRecord(C, ta) { if (C.rec) return stopRecord(C); startRecord(C, ta); }
async function startRecord(C, ta) {
  let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch (e) { snack("Mikrofonga ruxsat berilmadi"); return; }
  const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : {}); const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const ac = new AudioContext(), an = ac.createAnalyser(); an.fftSize = 64; ac.createMediaStreamSource(stream).connect(an); const buf = new Uint8Array(an.frequencyBinCount);
  const t0 = Date.now();
  $("#cRec").innerHTML = `<div class="rec">${ic("mic", "fill")}<div class="bars">${"<i></i>".repeat(24)}</div><span class="t num" id="recT">0:00</span><button class="btn filled sm" id="recStop" style="background:var(--on-tertiary-container);color:var(--tertiary-container)">${ic("stop")} Tugatish</button></div>`;
  $("#recStop").onclick = () => stopRecord(C);
  $("#cMic").classList.add("on");
  C.rec = { rec, stream, ac, timer: setInterval(() => { $("#recT") && ($("#recT").textContent = dur((Date.now() - t0) / 1000)); an.getByteFrequencyData(buf); $$("#cRec .bars i").forEach((b, i) => b.style.height = Math.max(12, buf[i % buf.length] / 255 * 100) + "%"); }, 90) };
  rec.onstop = async () => {
    const blob = new Blob(chunks, { type: (rec.mimeType || "audio/webm").split(";")[0] });
    $("#cRec").innerHTML = S.me.ai ? `<div class="rec">${ic("hourglass_top")}<span style="flex:1">Matnga aylantirilmoqda…</span></div>` : "";
    addAttachment(C, new File([blob], "ovoz." + (blob.type.includes("mp4") ? "m4a" : "webm"), { type: blob.type }));
    if (S.me.ai && blob.size > 2000) {
      const fd = new FormData(); fd.append("file", blob, "ovoz.webm");
      try { const r = await api("/transcribe", { method: "POST", form: fd }); ta.value = (ta.value.trim() ? ta.value.trimEnd() + "\n\n" : "") + r.text; ta.dispatchEvent(new Event("input")); }
      catch (e) { snack(e.message); }
    }
    $("#cRec").innerHTML = "";
  };
  rec.start();
}
function stopRecord(C) { const r = C.rec; if (!r) return; clearInterval(r.timer); try { r.rec.stop(); } catch (e) { /* */ } r.stream.getTracks().forEach(t => t.stop()); r.ac.close(); C.rec = null; $("#cMic") && $("#cMic").classList.remove("on"); }

/* ---------- oflayn navbat ---------- */
function outboxAdd(p) { const o = LS.get("md_outbox", []); o.push(p); LS.set("md_outbox", o); }
async function outboxFlush() {
  const o = LS.get("md_outbox", []); if (!o.length || !S.token) return;
  const left = [];
  for (const p of o) { try { await api("/entries", { method: "POST", body: p }); } catch (e) { left.push(p); } }
  LS.set("md_outbox", left);
  if (left.length < o.length) { snack(`${o.length - left.length} ta oflayn yozuv yuborildi`); refreshDay(); }
}
addEventListener("online", outboxFlush);

/* ======================================================================
   VARAQ (bottom sheet) — barmoq bilan tortib yopiladi
   ====================================================================== */
const SHEETS = [];
function sheet({ title, body, full, cls = "", headExtra = "" }) {
  const scrim = document.createElement("div"); scrim.className = "scrim";
  const el = document.createElement("div"); el.className = `sheet ${full ? "full" : ""} ${cls}`; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", title || "");
  el.innerHTML = `<div class="grab"><i></i></div><div class="sh-h"><h3>${esc(title || "")}</h3>${headExtra}<button class="iconbtn" data-close aria-label="Yopish">${ic("close")}</button></div><div class="sh-b"></div>`;
  $(".sh-b", el).innerHTML = body || "";
  document.body.append(scrim, el);
  const sh = { el, scrim, body: $(".sh-b", el), prevFocus: document.activeElement };
  SHEETS.push(sh);
  requestAnimationFrame(() => { scrim.classList.add("on"); el.classList.add("on"); });
  scrim.onclick = () => closeSheet(sh); $("[data-close]", el).onclick = () => closeSheet(sh);
  // tortib yopish
  const grab = $(".grab", el); let y0 = null, dy = 0, t0 = 0;
  const start = e => { y0 = (e.touches ? e.touches[0] : e).clientY; t0 = Date.now(); el.classList.add("dragging"); };
  const move = e => { if (y0 == null) return; dy = Math.max(0, (e.touches ? e.touches[0] : e).clientY - y0); el.style.transform = `translateY(${dy}px)`; scrim.style.opacity = String(1 - Math.min(1, dy / 400)); };
  const end = () => { if (y0 == null) return; el.classList.remove("dragging"); const v = dy / Math.max(1, Date.now() - t0); y0 = null; el.style.transform = ""; scrim.style.opacity = ""; if (dy > 140 || v > 0.6) closeSheet(sh); dy = 0; };
  grab.addEventListener("touchstart", start, { passive: true }); addEventListener("touchmove", move, { passive: true }); addEventListener("touchend", end);
  grab.addEventListener("pointerdown", e => { if (e.pointerType === "mouse") { start(e); const mm = ev => move(ev), mu = () => { end(); removeEventListener("pointermove", mm); removeEventListener("pointerup", mu); }; addEventListener("pointermove", mm); addEventListener("pointerup", mu); } });
  sh.cleanup = () => { removeEventListener("touchmove", move); removeEventListener("touchend", end); };
  history.pushState({ sheet: true }, ""); sh.pushed = true;
  return sh;
}
function closeSheet(sh, fromSave) {
  if (!sh || sh.closed) return;
  if (sh.onBeforeClose && !fromSave && sh.onBeforeClose() === false) return;
  if (fromSave && sh.onBeforeClose) { /* saqlandi — tekshiruv shart emas */ }
  sh.closed = true; sh.cleanup();
  sh.el.classList.add("closing"); sh.el.classList.remove("on"); sh.scrim.classList.remove("on");
  setTimeout(() => { sh.el.remove(); sh.scrim.remove(); }, 260);
  SHEETS.splice(SHEETS.indexOf(sh), 1);
  if (sh.pushed && !sh.poppedByBack) { S.ignorePop = (S.ignorePop || 0) + 1; history.back(); }
  if (sh.prevFocus && sh.prevFocus.focus) sh.prevFocus.focus({ preventScroll: true });
}
function closeAllSheets() { [...SHEETS].forEach(s => { s.poppedByBack = true; s.onBeforeClose = null; closeSheet(s); }); }
addEventListener("popstate", () => {
  if (S.ignorePop) { S.ignorePop--; return; }          // varaqni tugma bilan yopganimizdagi o'zimizning history.back()
  const top = SHEETS[SHEETS.length - 1];
  if (top) { top.poppedByBack = true; closeSheet(top); if (!top.closed) { top.poppedByBack = false; history.pushState({ sheet: true }, ""); } }
});
addEventListener("keydown", e => { if (e.key === "Escape" && SHEETS.length) closeSheet(SHEETS[SHEETS.length - 1]); });

/* ======================================================================
   KO'RUVCHI (rasm / video)
   ====================================================================== */
function openViewer(list, i) {
  if (!list.length || i < 0) return;
  const v = document.createElement("div"); v.className = "viewer"; v.setAttribute("role", "dialog");
  document.body.append(v); document.body.style.overflow = "hidden";
  const show = () => {
    const m = list[i];
    v.innerHTML = `<div class="vt"><button class="iconbtn" data-x aria-label="Yopish">${ic("close")}</button><span class="ttl">${esc(dayFull(m.day))}${m.caption ? " · " + esc(m.caption) : ""}</span>
      ${m.url ? `<a class="iconbtn" href="${m.url}" download aria-label="Yuklab olish">${ic("download")}</a>` : ""}
      <button class="iconbtn" data-day aria-label="Kunni ochish">${ic("event")}</button><button class="iconbtn" data-del aria-label="O'chirish">${ic("delete")}</button></div>
      <div class="stage">${m.big || !m.url ? `<div class="big">${m.thumb ? `<img src="${m.thumb}" alt="">` : ""}<p>Bu video 20 MB dan katta — u Telegram omborxonangizda saqlangan.</p>${m.tgLink ? `<a class="btn filled" href="${m.tgLink}" target="_blank" rel="noopener">${ic("send")} Telegramda ochish</a>` : ""}</div>`
        : m.kind === "video" ? `<video src="${m.url}" controls autoplay playsinline ${m.thumb ? `poster="${m.thumb}"` : ""}></video>` : `<img src="${m.url}" alt="">`}</div>
      ${list.length > 1 ? `<button class="iconbtn nav l" data-p aria-label="Oldingi">${ic("chevron_left")}</button><button class="iconbtn nav r" data-n aria-label="Keyingi">${ic("chevron_right")}</button>` : ""}`;
  };
  const close = () => { v.remove(); document.body.style.overflow = ""; removeEventListener("keydown", key); };
  const key = e => { if (e.key === "Escape") close(); if (e.key === "ArrowRight") { i = (i + 1) % list.length; show(); } if (e.key === "ArrowLeft") { i = (i - 1 + list.length) % list.length; show(); } };
  addEventListener("keydown", key);
  v.onclick = async e => {
    if (e.target.closest("[data-x]")) return close();
    if (e.target.closest("[data-n]")) { i = (i + 1) % list.length; return show(); }
    if (e.target.closest("[data-p]")) { i = (i - 1 + list.length) % list.length; return show(); }
    if (e.target.closest("[data-day]")) { const d = list[i].day; close(); return go("#/day/" + d); }
    if (e.target.closest("[data-del]")) {
      if (!confirm("Bu faylni butunlay o'chiramizmi?")) return;
      try { await api("/media/" + list[i].id, { method: "DELETE" }); const gone = list.splice(i, 1)[0]; snack("O'chirildi"); if (!list.length) close(); else { i = i % list.length; show(); } if (S.route.name === "today") refreshDay(); if (S.gallery) S.gallery = S.gallery.filter(x => x.id !== gone.id); }
      catch (x) { err(x); }
    }
  };
  let x0 = null; v.addEventListener("touchstart", e => x0 = e.touches[0].clientX, { passive: true });
  v.addEventListener("touchend", e => { if (x0 == null || list.length < 2) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 60) { i = (i + (dx < 0 ? 1 : -1) + list.length) % list.length; show(); } }, { passive: true });
  show();
}

/* ======================================================================
   KALENDAR
   ====================================================================== */
async function viewCalendar(r) {
  topbar("Kalendar");
  const t = todayTz(), y = +(r.q.get("y") || t.slice(0, 4));
  S.cal = S.cal || { m: t.slice(0, 7) };
  $("#main").innerHTML = `<div class="view">
    <div class="chips" style="margin:8px 0 16px">${[y - 1, y, y + 1].filter(v => v <= +t.slice(0, 4)).map(v => `<button class="chip ${v === y ? "on" : ""}" data-y="${v}">${v}</button>`).join("")}</div>
    <section class="card"><div class="sec-h" style="margin-bottom:12px"><h2>Yil piksellarda</h2></div><div id="yp" class="sk" style="height:300px"></div>
      <div class="legend">${[1, 2, 3, 4, 5].map(n => `<span><i style="background:var(--m${n})"></i>${MOOD[n]}</span>`).join("")}<span><i style="background:var(--outline-variant)"></i>Yozuv bor</span></div></section>
    <section class="section card"><div class="sec-h" style="margin-bottom:8px"><button class="iconbtn" id="mPrev" aria-label="Oldingi oy">${ic("chevron_left")}</button><h2 id="mTitle" style="text-align:center"></h2><button class="iconbtn" id="mNext" aria-label="Keyingi oy">${ic("chevron_right")}</button></div><div id="mcal"></div></section>
  </div>`;
  $$("[data-y]").forEach(b => b.onclick = () => go("#/calendar?y=" + b.dataset.y));
  let data;
  try { data = await api(`/calendar?from=${y}-01-01&to=${y}-12-31`); } catch (e) { $("#yp").outerHTML = errorState(e, () => viewCalendar(r)); return; }
  const map = Object.fromEntries(data.days.map(d => [d.day, d]));
  let h = "";
  for (let m = 0; m < 12; m++) {
    h += `<span class="ml">${OY3[m]}</span>`;
    const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    for (let d = 1; d <= 31; d++) {
      if (d > dim) { h += `<span class="c x"></span>`; continue; }
      const k = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`, x = map[k];
      h += `<button class="c ${x && x.mood ? "m" + x.mood : x ? "w" : ""} ${k === t ? "today" : ""} ${k > t ? "fut" : ""}" data-d="${k}" aria-label="${k}${x && x.mood ? ", " + MOOD[x.mood] : ""}" ${k > t ? "disabled" : ""}></button>`;
    }
  }
  const yp = $("#yp"); yp.className = "yp"; yp.style.height = ""; yp.innerHTML = h;
  yp.onclick = e => { const c = e.target.closest("[data-d]"); if (c) go("#/day/" + c.dataset.d); };
  if (!S.cal.m.startsWith(String(y))) S.cal.m = y === +t.slice(0, 4) ? t.slice(0, 7) : `${y}-12`;
  const paintMonth = async () => {
    const [yy, mm] = S.cal.m.split("-").map(Number);
    $("#mTitle").textContent = `${OY[mm - 1]} ${yy}`;
    $("#mNext").disabled = S.cal.m >= t.slice(0, 7);
    let mp = map;
    if (yy !== y) { try { const r2 = await api(`/calendar?from=${S.cal.m}-01&to=${S.cal.m}-31`); mp = Object.fromEntries(r2.days.map(d => [d.day, d])); } catch (e) { mp = {}; } }
    const first = (new Date(Date.UTC(yy, mm - 1, 1)).getUTCDay() + 6) % 7, dim = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    let g = HAF2.map(w => `<span class="wd">${w}</span>`).join("") + `<span class="d o"></span>`.repeat(first);
    for (let d = 1; d <= dim; d++) {
      const k = `${S.cal.m}-${String(d).padStart(2, "0")}`, x = mp[k];
      g += `<button class="d ${x && x.thumb ? "ph" : ""} ${k === t ? "today" : ""} ${k > t ? "fut" : ""}" data-d="${k}" ${k > t ? "disabled" : ""}>${x && x.thumb ? `<img loading="lazy" src="${x.thumb}" alt="">` : ""}<span>${d}</span>${x && x.mood ? `<i class="dot" style="background:var(--m${x.mood})"></i>` : x ? `<i class="dot" style="background:var(--outline)"></i>` : ""}</button>`;
    }
    $("#mcal").innerHTML = `<div class="mcal">${g}</div>`;
    $("#mcal").onclick = e => { const c = e.target.closest("[data-d]"); if (c) go("#/day/" + c.dataset.d); };
  };
  const shift = n => { const [yy, mm] = S.cal.m.split("-").map(Number), d = new Date(Date.UTC(yy, mm - 1 + n, 1)); S.cal.m = d.toISOString().slice(0, 7); paintMonth(); };
  $("#mPrev").onclick = () => shift(-1); $("#mNext").onclick = () => shift(1);
  paintMonth();
}

/* ======================================================================
   GALEREYA (xotiralar)
   ====================================================================== */
async function viewGallery() {
  topbar("Xotiralar");
  $("#main").innerHTML = `<div class="view"><div class="chips" id="gk" style="margin:8px 0 4px">${[["", "Hammasi", "apps"], ["photo", "Rasmlar", "image"], ["video", "Videolar", "movie"]].map(([k, l, i]) => `<button class="chip ${S.galKind === k ? "on" : ""}" data-k="${k}">${ic(i)}${l}</button>`).join("")}</div><div id="gl"><div class="gal">${'<div class="mt sk" style="border-radius:0"></div>'.repeat(9)}</div></div><div id="gmore"></div></div>`;
  $$("#gk .chip").forEach(b => b.onclick = () => { S.galKind = b.dataset.k; viewGallery(); });
  let items;
  try { items = (await api(`/gallery?limit=150${S.galKind ? "&kind=" + S.galKind : ""}`)).items; } catch (e) { $("#gl").innerHTML = errorState(e, viewGallery); return; }
  S.gallery = items;
  const paint = () => {
    if (!S.gallery.length) { $("#gl").innerHTML = `<div class="empty"><div class="blob">${ic("photo_library")}</div><h3>Hali rasm yoki video yo'q</h3><p>Yozuvga rasm qo'shing yoki Telegram botga yuboring — hammasi shu yerda yig'iladi.</p></div>`; return; }
    const groups = {}; S.gallery.forEach(m => (groups[m.day.slice(0, 7)] = groups[m.day.slice(0, 7)] || []).push(m));
    $("#gl").innerHTML = Object.entries(groups).map(([k, l]) => `<div class="gal-month">${OY[+k.slice(5) - 1]} ${k.slice(0, 4)}</div><div class="gal">${l.map(m => `<div class="mt" data-media="${m.id}" role="button" tabindex="0">${m.thumb ? `<img loading="lazy" src="${m.thumb}" alt="">` : m.url && m.kind === "photo" ? `<img loading="lazy" src="${m.url}" alt="">` : ""}${m.kind === "video" ? `<div class="play">${ic("play_circle", "fill")}</div>${m.duration ? `<span class="dur">${dur(m.duration)}</span>` : ""}` : ""}</div>`).join("")}</div>`).join("");
    $("#gl").onclick = e => { const t = e.target.closest("[data-media]"); if (t) openViewer(S.gallery, S.gallery.findIndex(m => m.id === t.dataset.media)); };
    $("#gmore").innerHTML = S.gallery.length >= 150 && !S.galEnd ? `<div style="text-align:center;margin:16px"><button class="btn tonal" id="gMoreBtn">Yana yuklash</button></div>` : "";
    const mb = $("#gMoreBtn"); if (mb) mb.onclick = async () => { mb.classList.add("busy"); const more = (await api(`/gallery?limit=150&before=${S.gallery[S.gallery.length - 1].day}${S.galKind ? "&kind=" + S.galKind : ""}`)).items; if (more.length < 150) S.galEnd = true; S.gallery = S.gallery.concat(more); paint(); };
  };
  S.galEnd = items.length < 150; paint();
}

/* ======================================================================
   TAHLIL
   ====================================================================== */
async function viewInsights() {
  topbar("Tahlil");
  const t = todayTz();
  $("#main").innerHTML = `<div class="view"><div class="chips" id="per" style="margin:8px 0 16px">${[[7, "7 kun"], [30, "30 kun"], [90, "3 oy"], [365, "1 yil"]].map(([n, l]) => `<button class="chip ${S.ins === n ? "on" : ""}" data-n="${n}">${l}</button>`).join("")}</div><div id="ins"><div class="tiles">${'<div class="tile sk" style="height:96px"></div>'.repeat(4)}</div></div></div>`;
  $$("#per .chip").forEach(b => b.onclick = () => { S.ins = +b.dataset.n; viewInsights(); });
  let s; try { s = await api(`/stats?from=${addDays(t, -(S.ins - 1))}&to=${t}`); } catch (e) { $("#ins").innerHTML = errorState(e, viewInsights); return; }
  const series = s.moodSeries.filter(x => x.mood);
  $("#ins").innerHTML = `
    <div class="tiles">
      <div class="tile hero">${moodSvg(s.avgMood ? Math.round(s.avgMood) : 3, { cls: "", face: !!s.avgMood }).replace("<svg", '<svg style="width:72px;height:72px;flex:none"')}<div><div class="v num">${s.streak}</div><div class="l">kun ketma-ket yozdingiz · eng uzuni ${s.bestStreak}</div></div></div>
      <div class="tile"><div class="v num" data-count="${s.entriesInRange}">${s.entriesInRange}</div><div class="l">yozuv (davrda)</div></div>
      <div class="tile"><div class="v num" data-count="${s.wordsInRange}">${s.wordsInRange.toLocaleString("ru-RU").replace(/ /g, " ")}</div><div class="l">so'z yozildi</div></div>
      <div class="tile"><div class="v num">${s.avgMood ?? "—"}</div><div class="l">o'rtacha kayfiyat</div></div>
      <div class="tile"><div class="v num">${s.daysWritten}</div><div class="l">jami yozilgan kun</div></div>
      <div class="tile"><div class="v num">${s.photos + s.videos}</div><div class="l">rasm va video${s.mediaBytes ? " · " + (s.mediaBytes / 1048576).toFixed(0) + " MB" : ""}</div></div>
      <div class="tile"><div class="v num">${s.entriesInRange ? Math.round(s.wordsInRange / s.entriesInRange) : "—"}</div><div class="l">so'z / yozuv (o'rtacha)</div></div>
    </div>
    <section class="section card"><div class="sec-h"><h2>Kayfiyat chizig'i</h2></div>${series.length >= 2 ? moodChart(s.moodSeries) : `<div class="body-m muted" style="padding:16px 4px">Grafik uchun kamida 2 kun kayfiyat belgilang.</div>`}</section>
    <section class="section card"><div class="sec-h"><h2>Hafta kunlari bo'yicha</h2></div><div class="wd-bars">${[1, 2, 3, 4, 5, 6, 0].map((w, i) => { const x = s.moodByWeekday.find(z => z.wd === w); const v = x && x.avg; return `<div class="b" title="${v ?? "—"}">${v ? `<span class="num">${v}</span>` : ""}<i style="--i:${i};height:${v ? (v / 5 * 100) : 4}%;background:${v ? `var(--m${Math.round(v)})` : "var(--sc-highest)"}"></i>${HAF2[i]}</div>`; }).join("")}</div></section>
    ${s.topTags.length ? `<section class="section card"><div class="sec-h"><h2>Teglar va kayfiyat</h2></div><div class="chips">${s.topTags.map(g => `<a class="chip" href="#/search?tag=${encodeURIComponent(g.tag)}" style="text-decoration:none">${g.mood ? `<i style="width:10px;height:10px;border-radius:50%;background:var(--m${Math.round(g.mood)})"></i>` : ""}#${esc(g.tag)} <span class="muted">${g.n}</span></a>`).join("")}</div></section>` : ""}
    <section class="section q-card"><h3>${ic("psychology", "fill")} AI tahlil</h3><div class="body-m" style="opacity:.85">${S.me.ai ? "Tanlangan davrdagi yozuvlaringiz bo'yicha naqshlar, kayfiyat sabablari va takliflar." : "AI tahlil uchun serverga GEMINI_API_KEY qo'shing."}</div>
      <div class="q-actions"><button class="btn filled" id="revBtn" ${S.me.ai ? "" : "disabled"}>${ic("auto_awesome")} Tahlil qilish</button></div><div id="rev" class="review" style="margin-top:12px"></div></section>`;
  $$("[data-count]").forEach(countUp);
  const rb = $("#revBtn"); if (rb) rb.onclick = async () => {
    rb.classList.add("busy");
    try { const r = await api("/review", { method: "POST", body: { from: addDays(t, -(Math.min(S.ins, 90) - 1)), to: t } }); $("#rev").innerHTML = mdBlock(r.text); }
    catch (e) { err(e); } rb.classList.remove("busy");
  };
}
function countUp(el) {
  const to = +el.dataset.count; if (reduced || !to || to < 5) return;
  const t0 = performance.now(), D0 = 700, f = n => n.toLocaleString("ru-RU").replace(/ /g, " ");
  const step = t => { const p = Math.min(1, (t - t0) / D0), e = 1 - Math.pow(1 - p, 3); el.textContent = f(Math.round(to * e)); if (p < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function mdBlock(t) {
  const lines = esc(t).split("\n"); let h = "", inList = false;
  for (let l of lines) {
    l = l.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    if (/^\s*#{1,4}\s+/.test(l)) { if (inList) { h += "</ul>"; inList = false; } h += `<h4>${l.replace(/^\s*#+\s+/, "")}</h4>`; }
    else if (/^\s*([-*]|\d+[.)])\s+/.test(l)) { if (!inList) { h += "<ul>"; inList = true; } h += `<li>${l.replace(/^\s*([-*]|\d+[.)])\s+/, "")}</li>`; }
    else if (l.trim()) { if (inList) { h += "</ul>"; inList = false; } h += `<p>${l}</p>`; }
  }
  return h + (inList ? "</ul>" : "");
}
function moodChart(series) {
  const W = 640, H = 200, P = 28, n = series.length, x = i => P + i * (W - P * 2) / Math.max(1, n - 1), y = m => H - P - (m - 1) / 4 * (H - P * 2);
  const pts = series.map((s, i) => s.mood ? [x(i), y(s.mood), s] : null).filter(Boolean);
  let d = ""; pts.forEach((p, i) => { if (!i) d = `M${p[0]} ${p[1]}`; else { const q = pts[i - 1], cx = (q[0] + p[0]) / 2; d += ` C${cx} ${q[1]} ${cx} ${p[1]} ${p[0]} ${p[1]}`; } });
  const area = d + ` L${pts[pts.length - 1][0]} ${H - P} L${pts[0][0]} ${H - P} Z`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Kayfiyat grafigi">
    <defs><linearGradient id="mg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--primary)" stop-opacity=".28"/><stop offset="1" stop-color="var(--primary)" stop-opacity="0"/></linearGradient></defs>
    ${[1, 3, 5].map(m => `<line x1="${P}" x2="${W - P}" y1="${y(m)}" y2="${y(m)}" stroke="var(--outline-variant)" stroke-dasharray="3 5"/>`).join("")}
    <path d="${area}" fill="url(#mg)"/><path d="${d}" fill="none" stroke="var(--primary)" stroke-width="3" stroke-linecap="round" style="stroke-dasharray:2000;stroke-dashoffset:2000;animation:draw 1.1s var(--e-dec) forwards"/>
    ${pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="5.5" fill="var(--m${p[2].mood})" stroke="var(--sc-low)" stroke-width="2"><title>${p[2].day}: ${MOOD[p[2].mood]}</title></circle>`).join("")}
    <text x="${P}" y="${H - 6}" font-size="12" fill="var(--on-surface-variant)">${dayLong(series[0].day)}</text><text x="${W - P}" y="${H - 6}" font-size="12" text-anchor="end" fill="var(--on-surface-variant)">${dayLong(series[n - 1].day)}</text></svg><style>@keyframes draw{to{stroke-dashoffset:0}}</style>`;
}

/* ======================================================================
   QIDIRUV
   ====================================================================== */
function viewSearch(r) {
  topbar("Qidiruv", { back: true });
  const tag = r.q.get("tag") || "", q0 = r.q.get("q") || "";
  $("#main").innerHTML = `<div class="view"><label class="searchbar">${ic("search")}<input id="sq" type="search" placeholder="Yozuvlardan qidirish…" value="${esc(q0)}" aria-label="Qidiruv" enterkeyhint="search"></label>
    ${tag ? `<div class="chips" style="margin-bottom:12px"><a class="chip on" href="#/search" style="text-decoration:none">#${esc(tag)} ${ic("close")}</a></div>` : ""}<div id="sr" class="timeline"></div></div>`;
  const inp = $("#sq"); if (!tag) inp.focus();
  let ctl = null, tm = null;
  const run = async () => {
    const q = inp.value.trim();
    if (!q && !tag) { $("#sr").innerHTML = `<div class="empty"><div class="blob">${ic("manage_search")}</div><h3>Xotiralarni toping</h3><p>So'z, ism yoki #teg yozing.</p></div>`; return; }
    ctl && ctl.abort(); ctl = new AbortController();
    try {
      const res = await api(`/entries?limit=100${q ? "&q=" + encodeURIComponent(q) : ""}${tag ? "&tag=" + encodeURIComponent(tag) : ""}`, { signal: ctl.signal });
      $("#sr").innerHTML = res.items.length ? res.items.map((e, i) => entryHTML(e, i, { showDay: true, q, readonly: true })).join("") : `<div class="empty"><h3>Topilmadi</h3><p>Boshqa so'z bilan urinib ko'ring.</p></div>`;
      $$("#sr .entry").forEach(c => c.addEventListener("click", ev => { if (ev.target.closest("[data-media],a,[data-more]")) return; const e = res.items.find(x => x.id === c.dataset.eid); go("#/day/" + e.day); }));
      bindEntriesMediaOnly($("#sr"), res.items);
    } catch (e) { if (e.name !== "AbortError") $("#sr").innerHTML = errorState(e, run); }
  };
  inp.oninput = () => { clearTimeout(tm); tm = setTimeout(run, 280); };
  run();
}
function bindEntriesMediaOnly(root, list) {
  root.addEventListener("click", e => { const mt = e.target.closest("[data-media]"); if (!mt) return; e.stopPropagation(); const all = list.flatMap(x => x.media).filter(m => m.kind !== "voice"); openViewer(all, all.findIndex(m => m.id === mt.dataset.media)); }, true);
  root.addEventListener("click", e => { const more = e.target.closest("[data-more]"); if (more) { e.stopPropagation(); more.previousElementSibling.classList.remove("clamp"); more.remove(); } }, true);
}

/* ======================================================================
   PDF KUNDALIK
   ====================================================================== */
function pdfSheet(day) {
  const t = todayTz(), d0 = day || t;
  const opts = [["day", "Shu kun", dayFull(d0), "today"], ["month", "Shu oy", `${OY[+d0.slice(5, 7) - 1]} ${d0.slice(0, 4)}`, "calendar_view_month"], ["year", "Butun yil kitobi", `1-yanvar — ${dayLong(d0 > t ? t : d0)} ${d0.slice(0, 4)}`, "menu_book"], ["custom", "Boshqa davr", "Sanalarni tanlang", "date_range"]];
  const sh = sheet({ title: "PDF kundalik", body: `<div class="list" id="pdfOpt">${opts.map(([k, l, s2, i], n) => `<label class="li"><span class="lead">${ic(i)}</span><span class="txt"><span class="t1">${l}</span><span class="t2">${esc(s2)}</span></span><input type="radio" name="pk" value="${k}" ${n === 0 ? "checked" : ""} style="width:22px;height:22px;accent-color:var(--primary)"></label>`).join("")}</div>
    <div id="pdfCustom" hidden class="btn-row" style="margin:12px 4px;align-items:center"><input type="date" id="pf" value="${d0.slice(0, 7)}-01" max="${t}"> — <input type="date" id="pt" value="${d0}" max="${t}"></div>
    <div class="body-s muted" style="margin:12px 4px">Kitobda muqova, «yil piksellarda», bosiladigan mundarija va har kun alohida sahifadan bo'ladi.</div>
    <div class="btn-row" style="margin-top:8px"><button class="btn filled" id="pdfGo">${ic("download")} Yuklab olish</button>${S.me.user.telegram && S.me.user.telegram.linked ? `<button class="btn tonal" id="pdfTg">${ic("send")} Telegramga</button>` : ""}</div>` });
  const range = () => {
    const k = $("input[name=pk]:checked").value;
    if (k === "day") return { from: d0, to: d0, mode: "day" };
    if (k === "month") { const [y, m] = d0.split("-").map(Number), last = iso(new Date(Date.UTC(y, m, 0, 12))); return { from: d0.slice(0, 7) + "-01", to: last > t ? t : last, mode: "book" }; }
    if (k === "year") return { from: d0.slice(0, 4) + "-01-01", to: d0.slice(0, 4) === t.slice(0, 4) ? t : d0.slice(0, 4) + "-12-31", mode: "book" };
    return { from: $("#pf").value, to: $("#pt").value, mode: "book" };
  };
  $$("input[name=pk]").forEach(r => r.onchange = () => { $("#pdfCustom").hidden = r.value !== "custom" || !r.checked; });
  $("#pdfGo").onclick = async e => {
    const b = e.currentTarget, q = range(); b.classList.add("busy");
    try {
      const res = await fetch(`/api/pdf?from=${q.from}&to=${q.to}&mode=${q.mode}`, { headers: { Authorization: "Bearer " + S.token } });
      if (!res.ok) { let m = "PDF tayyorlanmadi"; try { m = (await res.json()).error || m; } catch (x) { /* */ } throw new Error(m); }
      const blob = await res.blob(), cd = res.headers.get("content-disposition") || "", nm = decodeURIComponent((/filename\*=UTF-8''([^;]+)/.exec(cd) || [])[1] || "Moomin Diary.pdf");
      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nm; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      closeSheet(sh); snack(`PDF tayyor · ${res.headers.get("x-pdf-pages") || "?"} sahifa`);
    } catch (x) { err(x); b.classList.remove("busy"); }
  };
  const tgb = $("#pdfTg"); if (tgb) tgb.onclick = async () => { tgb.classList.add("busy"); try { await api("/pdf/telegram", { method: "POST", body: { day: d0 } }); closeSheet(sh); snack("Telegramga yuborildi: kun PDF'i va yil kitobi"); } catch (x) { err(x); tgb.classList.remove("busy"); } };
}

/* ======================================================================
   SOZLAMALAR
   ====================================================================== */
async function viewSettings(r) {
  topbar("Sozlamalar", { back: true });
  const u = S.me.user, s = u.settings || {}, st = S.me.storage;
  const theme = LS.get("md_theme", "auto");
  $("#main").innerHTML = `<div class="view">
    <section class="section"><div class="card" style="display:flex;gap:16px;align-items:center"><span class="avatar" style="width:56px;height:56px;font-size:24px">${esc((u.name || u.email || "?")[0].toUpperCase())}</span><div style="flex:1;min-width:0"><label class="field" style="margin:0"><input id="sName" value="${esc(u.name || "")}" maxlength="60"><span>Ism</span></label><div class="body-s muted" style="margin:6px 4px 0">${esc(u.email || "")}</div></div></div></section>

    <section class="section" id="s-links"><div class="sec-h"><h2>Ulangan ilovalar</h2></div><div id="links"><div class="sk" style="height:72px"></div></div></section>

    <section class="section" id="s-tg"><div class="sec-h"><h2>Telegram bot</h2></div><div id="tg"><div class="sk" style="height:72px"></div></div></section>

    <section class="section"><div class="sec-h"><h2>Eslatmalar (Telegram)</h2></div><div class="list">
      <div class="li"><span class="lead">${ic("bedtime")}</span><span class="txt"><span class="t1">Kechki savollar</span><span class="t2">Kayfiyat → 3 savol → tayyor yozuv</span></span><input type="time" id="sRem" value="${esc(s.reminder || "")}" style="border:0;background:var(--sc-high);border-radius:12px;padding:8px;height:44px"></div>
      <div class="li"><span class="lead">${ic("wb_sunny")}</span><span class="txt"><span class="t1">Tonggi niyat va xotira</span><span class="t2">«Bir yil oldin bugun»</span></span><input type="time" id="sMor" value="${esc(s.morning || "")}" style="border:0;background:var(--sc-high);border-radius:12px;padding:8px;height:44px"></div>
      <div class="li"><span class="lead">${ic("picture_as_pdf")}</span><span class="txt"><span class="t1">Har kungi PDF</span><span class="t2">Kun PDF'i + oldingi kunlar bilan butun kundalik kitobi</span></span><input type="time" id="sPdfT" value="${esc(s.pdf === undefined ? "23:50" : s.pdf || "")}" style="border:0;background:var(--sc-high);border-radius:12px;padding:8px;height:44px"></div>
      <label class="li"><span class="lead">${ic("calendar_view_week")}</span><span class="txt"><span class="t1">Haftalik AI tahlil</span><span class="t2">Yakshanba kechqurun</span></span><span class="switch"><input type="checkbox" id="sWeek" ${s.weekly ? "checked" : ""}><i></i></span></label>
      <label class="li"><span class="lead">${ic("forum")}</span><span class="txt"><span class="t1">Kun savollari</span><span class="t2">Bugun sahifasida va botda</span></span><span class="switch"><input type="checkbox" id="sQ" ${s.questions !== false ? "checked" : ""}><i></i></span></label>
    </div></section>

    <section class="section"><div class="sec-h"><h2>AI uchun: men haqimda</h2></div><label class="field"><textarea id="sAbout" maxlength="1500" placeholder="Masalan: kafeda ofitsantman, IELTS 7+ ga tayyorlanyapman, turizm bo'yicha magistraturani rejalashtiryapman…">${esc(s.about || "")}</textarea><span>Savollar va tahlillar shunga moslashadi</span></label></section>

    <section class="section" id="s-mcp"><div class="sec-h"><h2>AI ulanish (MCP)</h2></div><div id="mcp"><div class="sk" style="height:72px"></div></div></section>

    <section class="section"><div class="sec-h"><h2>Omborxona</h2></div><div class="card" id="store">${storageCard(st)}</div></section>

    <section class="section"><div class="sec-h"><h2>Ko'rinish</h2></div><div class="seg" id="theme" style="margin:0">${[["auto", "Avto"], ["light", "Yorug'"], ["dark", "Qorong'i"]].map(([k, l]) => `<button class="${theme === k ? "on" : ""}" data-t="${k}">${l}</button>`).join("")}</div></section>

    <section class="section"><div class="sec-h"><h2>Xavfsizlik</h2></div><div class="list">
      <button class="li" id="sPin"><span class="lead">${ic("pin")}</span><span class="txt"><span class="t1">${LS.get("md_pin") ? "PIN kodni o'zgartirish / o'chirish" : "PIN kod bilan qulflash"}</span><span class="t2">Ilova ochilganda va 1 daqiqa fonda turgach so'raladi</span></span></button>
      ${window.PublicKeyCredential ? `<button class="li" id="sBio" ${LS.get("md_pin") ? "" : "disabled style='opacity:.5'"}><span class="lead">${ic("fingerprint")}</span><span class="txt"><span class="t1">${LS.get("md_bio") ? "Barmoq izi yoqilgan — o'chirish" : "Barmoq izi / yuz bilan ochish"}</span><span class="t2">Avval PIN o'rnating</span></span></button>` : ""}
      <button class="li" id="sPass"><span class="lead">${ic("password")}</span><span class="txt t1">Parolni o'zgartirish</span></button>
      <button class="li" id="sOutAll"><span class="lead">${ic("devices")}</span><span class="txt"><span class="t1">Boshqa qurilmalardan chiqish</span><span class="t2">Faqat shu qurilma qoladi</span></span></button>
    </div>${S.me.encryption ? `<div class="body-s muted" style="margin:8px 8px 0">${ic("lock", "fill")} Yozuvlaringiz serverda shifrlangan holda saqlanadi.</div>` : `<div class="body-s" style="margin:8px;color:var(--error)">Serverda ENC_KEY yo'q — yozuvlar shifrlanmagan.</div>`}</section>

    <section class="section"><div class="sec-h"><h2>Ma'lumotlar</h2></div><div class="list">
      <button class="li" id="sPdf"><span class="lead">${ic("menu_book")}</span><span class="txt"><span class="t1">Kundalik kitobi (PDF)</span><span class="t2">Kun, oy, yil yoki istalgan davr — muqova va mundarija bilan</span></span></button>
      <button class="li" id="sExp"><span class="lead">${ic("download")}</span><span class="txt"><span class="t1">Zaxira nusxa (JSON)</span><span class="t2">Barcha yozuvlar va kunlar</span></span></button>
      <button class="li" id="sOut"><span class="lead" style="background:var(--error-container);color:var(--on-error-container)">${ic("logout")}</span><span class="txt t1">Chiqish</span></button>
    </div></section>
    <p class="body-s muted" style="text-align:center;margin:32px 0 8px">Moomin Diary v${VERSION}<br>© ${new Date().getFullYear()} Normo'min Boynazarov</p>
  </div>`;
  const patchMe = async body => { try { const r2 = await api("/me", { method: "PATCH", body }); S.me.user = r2.user; snack("Saqlandi"); } catch (e) { err(e); } };
  $("#sName").onchange = e => patchMe({ name: e.target.value });
  $("#sRem").onchange = e => patchMe({ settings: { reminder: e.target.value || null } });
  $("#sMor").onchange = e => patchMe({ settings: { morning: e.target.value || null } });
  $("#sPdfT").onchange = e => patchMe({ settings: { pdf: e.target.value || null } });
  $("#sWeek").onchange = e => patchMe({ settings: { weekly: e.target.checked } });
  $("#sQ").onchange = e => patchMe({ settings: { questions: e.target.checked } });
  $("#sAbout").onchange = e => patchMe({ settings: { about: e.target.value } });
  $$("#theme button").forEach(b => b.onclick = () => { LS.set("md_theme", b.dataset.t); applyTheme(); $$("#theme button").forEach(x => x.classList.toggle("on", x === b)); });
  $("#sPin").onclick = pinSetup;
  const bio = $("#sBio"); if (bio) bio.onclick = bioToggle;
  $("#sPass").onclick = passChange;
  $("#sOutAll").onclick = async () => { if (!confirm("Boshqa barcha qurilmalardan chiqilsinmi?")) return; try { const r2 = await api("/auth/logout-all", { method: "POST" }); S.token = r2.token; LS.set("md_token", r2.token); snack("Boshqa qurilmalardan chiqildi"); } catch (e) { err(e); } };
  $("#sPdf").onclick = () => pdfSheet();
  $("#sExp").onclick = async () => { try { const j = await api("/export"); const b = new Blob([JSON.stringify(j, null, 1)], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `moomin-diary-${todayTz()}.json`; a.click(); } catch (e) { err(e); } };
  $("#sOut").onclick = () => { if (confirm("Hisobdan chiqasizmi?")) logout(); };
  paintLinks(); paintTg(); paintMcp();
  const sec = r.q.get("s"); if (sec) setTimeout(() => { const el = $("#s-" + sec); el && el.scrollIntoView({ behavior: reduced ? "auto" : "smooth" }); }, 200);
}
function storageCard(st) {
  const L = { tg: ["send", "Telegram omborxona kanali", "Bepul va cheksiz. 20 MB gacha fayllar ilovada ochiladi, kattarog'i — Telegramda."], s3: ["cloud", "Object Storage (S3)", "Rasm va videolar bulutli omborda."], db: ["database", "Baza (vaqtinchalik)", `Faqat ${st.dbMaxMB} MB gacha rasmlar. Video uchun Telegram omborxonasini ulang.`] }[st.driver];
  return `<div style="display:flex;gap:16px;align-items:flex-start"><span class="lead" style="width:44px;height:44px;border-radius:14px;display:grid;place-items:center;background:var(--secondary-container);color:var(--on-secondary-container);flex:none">${ic(L[0])}</span><div><div class="title-m">${L[1]}${st.vault && st.vault.title ? " · " + esc(st.vault.title) : ""}</div><div class="body-m muted">${L[2]}</div><div id="vaultHelp"></div></div></div>`;
}
async function paintTg() {
  const el = $("#tg"); let t;
  try { t = await api("/telegram"); } catch (e) { el.innerHTML = errorState(e, paintTg); return; }
  if (!t.enabled) { el.innerHTML = `<div class="card body-m muted">Serverda TELEGRAM_BOT_TOKEN o'rnatilmagan.</div>`; return; }
  el.innerHTML = `<div class="list">${t.linked
    ? `<div class="li"><span class="lead" style="background:var(--success-container);color:var(--success)">${ic("check_circle", "fill")}</span><span class="txt"><span class="t1">Ulangan${t.username ? " · @" + esc(t.username) : ""}</span><span class="t2">@${esc(t.bot)} ga yozing — kundalikka tushadi</span></span><button class="btn text sm" id="tgUn">Uzish</button></div>`
    : `<a class="li" href="${t.link}" target="_blank" rel="noopener"><span class="lead">${ic("send")}</span><span class="txt"><span class="t1">Telegramni ulash</span><span class="t2">@${esc(t.bot)} ochiladi → «Start» bosing</span></span><span class="trail">${ic("open_in_new")}</span></a>`}</div>`;
  const un = $("#tgUn"); if (un) un.onclick = async () => { if (!confirm("Telegram uzilsinmi?")) return; await api("/telegram/unlink", { method: "POST" }); paintTg(); };
  if (t.admin && !t.vault && S.me.storage.driver !== "s3") $("#vaultHelp").innerHTML = `<ol class="body-m" style="padding-left:20px;margin:12px 0 0">
    <li>Telegramda <b>yopiq kanal</b> oching (masalan, «Moomin Diary Vault»).</li><li><b>@${esc(t.bot)}</b> ni kanalga <b>admin</b> qilib qo'shing.</li>
    <li>Kanalga shu buyruqni yozing:<div style="display:flex;gap:8px;align-items:center;margin-top:6px"><code style="background:var(--sc-high);padding:8px 12px;border-radius:10px;font-size:15px">${esc(t.vaultCmd)}</code><button class="iconbtn" id="vcCopy" aria-label="Nusxalash">${ic("content_copy")}</button></div></li></ol>`;
  const vc = $("#vcCopy"); if (vc) vc.onclick = () => { navigator.clipboard.writeText(t.vaultCmd); snack("Nusxalandi"); };
}
async function paintLinks() {
  const el = $("#links"); let r;
  try { r = await api("/links"); } catch (e) { el.innerHTML = errorState(e, paintLinks); return; }
  el.innerHTML = `<div class="list">${r.items.map(l => `<div class="li"><span class="lead">${ic(APP_IC[l.kind] || "hub")}</span><span class="txt"><span class="t1">${esc(l.name)}</span><span class="t2">${l.lastError ? `<span style="color:var(--error)">${esc(l.lastError)}</span>` : l.lastOk ? "Ishlayapti · " + esc(l.mode === "mcp" ? "to'liq (MCP)" : l.mode === "ext" ? "jamlar" : "LINK API") : "Tekshirilmagan"}</span></span><button class="iconbtn" data-rml="${l.id}" aria-label="O'chirish">${ic("delete")}</button></div>`).join("")}
    <button class="li" id="addLink"><span class="lead">${ic("add")}</span><span class="txt"><span class="t1">Ilova ulash</span><span class="t2">Hisob, Vaqt Banki, Mo'min…</span></span></button></div>`;
  $$("[data-rml]", el).forEach(b => b.onclick = async () => { if (!confirm("Ulanish o'chirilsinmi?")) return; await api("/links/" + b.dataset.rml, { method: "DELETE" }); paintLinks(); });
  $("#addLink").onclick = () => addLinkSheet(r.presets);
}
function addLinkSheet(P) {
  const sh = sheet({ title: "Ilova ulash", body: `
    <div class="chips" id="lp">${[["hisob", "Hisob"], ["vaqt", "Vaqt Banki"], ["momin", "Mo'min"], ["other", "Boshqa"]].map(([k, l], i) => `<button class="chip ${i ? "" : "on"}" data-p="${k}">${l}</button>`).join("")}</div>
    <div id="lHint" class="body-m muted" style="margin:12px 4px"></div>
    <label class="field"><input id="lUrl" type="url" inputmode="url" placeholder="https://…"><span>Ilova manzili</span></label>
    <label class="field"><input id="lKey" autocomplete="off" spellcheck="false"><span>Kalit</span></label>
    <div class="err-msg" id="lErr"></div><button class="btn filled wide" id="lSave">${ic("link")} Ulash va tekshirish</button>` });
  let p = "hisob";
  const hints = { hisob: `Hisob → Sozlamalar → <b>Bog'langan ilovalar → AI ulanish (MCP)</b> kalitini (<code>hsb_…</code>) qo'ying — kunlik xarajatlar ro'yxati bilan to'liq keladi. Ulash kaliti (<code>hb_…</code>) ham bo'ladi, lekin faqat jamlar ko'rinadi.`,
    vaqt: `Vaqt Banki → Sozlamalar → <b>Bog'langan ilovalar</b> dagi ulash kaliti (<code>VAQT-…</code>).`, momin: `Mo'min → Sozlamalar → Bog'langan ilovalar → ulash kaliti (<code>MOMIN-…</code>).`, other: `LINK API (<code>/api/link/summary</code>) qo'llaydigan istalgan ilova.` };
  const setP = k => { p = k; $$("#lp .chip").forEach(c => c.classList.toggle("on", c.dataset.p === k)); $("#lHint").innerHTML = hints[k]; $("#lUrl").value = (P[k] && P[k].url) || ""; };
  $$("#lp .chip").forEach(c => c.onclick = () => setP(c.dataset.p)); setP("hisob");
  $("#lSave").onclick = async e => {
    const b = e.currentTarget; b.classList.add("busy"); $("#lErr").textContent = "";
    try {
      const r = await api("/links", { method: "POST", body: { kind: p === "hisob" ? "hisob" : "link", preset: p, url: $("#lUrl").value, key: $("#lKey").value.trim(), name: p === "other" ? "" : (P[p] || {}).name } });
      closeSheet(sh); paintLinks();
      snack(r.test && r.test.ok ? "Ulandi — raqamlar «Bugun» sahifasida" : "Qo'shildi, lekin tekshiruv: " + ((r.test && r.test.error) || "javob yo'q"));
    } catch (x) { $("#lErr").textContent = x.message; b.classList.remove("busy"); }
  };
}
async function paintMcp(newKey) {
  const el = $("#mcp"); let r;
  try { r = await api("/mcp-key"); } catch (e) { el.innerHTML = errorState(e, () => paintMcp()); return; }
  const url = newKey ? `${location.origin}/mcp/${newKey}` : null;
  el.innerHTML = `<div class="card">
    <div class="body-m muted">Claude, ChatGPT yoki Gemini kundaligingizni o'qib-yozishi uchun. Claude'da: <b>Sozlamalar → Connectors → Add custom connector</b> → manzilni qo'ying.</div>
    ${url ? `<div style="display:flex;gap:8px;align-items:center;margin-top:12px"><code style="flex:1;min-width:0;overflow-wrap:anywhere;background:var(--sc-high);padding:10px 12px;border-radius:12px;font-size:13px">${esc(url)}</code><button class="iconbtn" id="mcCopy" aria-label="Nusxalash">${ic("content_copy")}</button></div><div class="body-s" style="color:var(--tertiary);margin-top:6px">Manzil faqat hozir ko'rinadi — nusxalab oling.</div>`
      : r.key ? `<div class="body-m" style="margin-top:12px">Kalit: <code>${esc(r.key.hint)}</code>${r.key.lastUsedAt ? ` · oxirgi marta ${esc(new Date(r.key.lastUsedAt).toLocaleString("uz-UZ"))}` : ""}</div>` : ""}
    <div class="btn-row" style="margin-top:12px"><button class="btn tonal sm" id="mcNew">${ic("key")} ${r.key ? "Yangi manzil olish" : "Manzil yaratish"}</button>${r.key ? `<button class="btn text sm" id="mcDel">O'chirish</button>` : ""}</div></div>`;
  const cp = $("#mcCopy"); if (cp) cp.onclick = () => { navigator.clipboard.writeText(url); snack("Nusxalandi"); };
  $("#mcNew").onclick = async () => { if (r.key && !confirm("Eski manzil ishlamay qoladi. Yangisini yaratamizmi?")) return; const k = await api("/mcp-key", { method: "POST" }); paintMcp(k.key); };
  const del = $("#mcDel"); if (del) del.onclick = async () => { if (!confirm("AI ulanishi o'chirilsinmi?")) return; await api("/mcp-key", { method: "DELETE" }); paintMcp(); };
}
function passChange() {
  const sh = sheet({ title: "Parolni o'zgartirish", body: `<label class="field"><input type="password" id="pOld" autocomplete="current-password"><span>Eski parol</span></label><label class="field"><input type="password" id="pNew" autocomplete="new-password" minlength="6"><span>Yangi parol (kamida 6 belgi)</span></label><div class="err-msg" id="pErr"></div><button class="btn filled wide" id="pGo">Saqlash</button>` });
  $("#pGo").onclick = async () => { try { await api("/auth/password", { method: "POST", body: { old: $("#pOld").value, password: $("#pNew").value } }); closeSheet(sh); snack("Parol o'zgartirildi"); } catch (e) { $("#pErr").textContent = e.message; } };
}

/* ======================================================================
   QULF (PIN + barmoq izi)
   ====================================================================== */
async function sha256(s) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }
function pinPad(title, onDone) {
  const el = document.createElement("div"); el.className = "lock";
  el.innerHTML = `<div class="logo" style="width:72px;height:72px;background:var(--primary);color:var(--on-primary);clip-path:var(--cookie);display:grid;place-items:center">${ic("lock", "fill")}</div><div class="title-l">${esc(title)}</div><div class="dots" id="pd">${"<i></i>".repeat(4)}</div>
    <div class="keypad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join("")}<button class="ghost" data-k="bio" aria-label="Barmoq izi">${LS.get("md_bio") ? ic("fingerprint") : ""}</button><button data-k="0">0</button><button class="ghost" data-k="del" aria-label="O'chirish">${ic("backspace")}</button></div>`;
  document.body.append(el);
  let v = "";
  const paint = () => $$("#pd i", el).forEach((d, i) => d.classList.toggle("f", i < v.length));
  const api2 = { el, fail: () => { const d = $("#pd", el); d.classList.remove("shake"); void d.offsetWidth; d.classList.add("shake"); if (navigator.vibrate) navigator.vibrate(120); v = ""; paint(); }, close: () => el.remove() };
  el.onclick = e => { const b = e.target.closest("[data-k]"); if (!b) return; const k = b.dataset.k; if (k === "del") v = v.slice(0, -1); else if (k === "bio") { api2.bio && api2.bio(); return; } else if (v.length < 4) v += k; paint(); if (v.length === 4) setTimeout(() => onDone(v, api2), 120); };
  addEventListener("keydown", function kd(e) { if (!el.isConnected) return removeEventListener("keydown", kd); if (/^\d$/.test(e.key) && v.length < 4) { v += e.key; paint(); if (v.length === 4) setTimeout(() => onDone(v, api2), 120); } if (e.key === "Backspace") { v = v.slice(0, -1); paint(); } });
  return api2;
}
function lockScreen() {
  return new Promise(res => {
    if (!LS.get("md_pin")) return res();
    if ($(".lock")) return;
    const p = pinPad("Kundalik qulflangan", async (v, a) => { if (await sha256("md:" + v) === LS.get("md_pin")) { a.close(); res(); } else a.fail(); });
    p.bio = async () => { if (await bioCheck()) { p.close(); res(); } };
    if (LS.get("md_bio")) setTimeout(p.bio, 300);
  });
}
function pinSetup() {
  if (LS.get("md_pin") && confirm("PIN o'chirilsinmi? (Bekor qilish = yangi PIN o'rnatish)")) { LS.del("md_pin"); LS.del("md_bio"); snack("PIN o'chirildi"); viewSettings(S.route); return; }
  let first = null;
  const p = pinPad("Yangi PIN (4 raqam)", (v, a) => {
    if (!first) { first = v; $(".title-l", a.el).textContent = "PIN ni takrorlang"; a.fail(); $("#pd", a.el).classList.remove("shake"); return; }
    if (v !== first) { first = null; $(".title-l", a.el).textContent = "Mos kelmadi — qaytadan"; a.fail(); return; }
    sha256("md:" + v).then(h => { LS.set("md_pin", h); a.close(); snack("PIN o'rnatildi"); viewSettings(S.route); });
  });
  const x = document.createElement("button"); x.className = "btn text"; x.textContent = "Bekor qilish"; x.onclick = () => p.close(); p.el.append(x);
}
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
async function bioToggle() {
  if (LS.get("md_bio")) { LS.del("md_bio"); snack("Barmoq izi o'chirildi"); viewSettings(S.route); return; }
  try {
    const c = await navigator.credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { name: "Moomin Diary", id: location.hostname }, user: { id: new TextEncoder().encode("md-" + S.me.user.id), name: S.me.user.email || "user", displayName: S.me.user.name || "Moomin" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required" }, timeout: 60000 } });
    LS.set("md_bio", b64(c.rawId)); snack("Barmoq izi yoqildi"); viewSettings(S.route);
  } catch (e) { snack("Barmoq izi yoqilmadi: " + (e.message || e.name)); }
}
async function bioCheck() {
  try { await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: "public-key", id: unb64(LS.get("md_bio")) }], userVerification: "required", timeout: 60000 } }); return true; }
  catch (e) { return false; }
}
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (LS.get("md_pin") && hiddenAt && Date.now() - hiddenAt > 60000 && S.me) lockScreen();
  if (!document.hidden && S.me) outboxFlush();
});

/* ======================================================================
   KIRISH
   ====================================================================== */
function viewAuth(msg) {
  document.body.innerHTML = `<div class="auth"><form class="box" id="af" novalidate>
    <div class="logo">${ic("auto_stories", "fill")}</div>
    <div class="display" style="font-size:40px">Moomin Diary</div>
    <div class="body-l muted" style="margin-top:8px">Har kuningiz — bir sahifa. Yozing, rasm qo'shing, savollarga javob bering.</div>
    <div class="seg" role="tablist"><button type="button" class="on" data-m="login">Kirish</button><button type="button" data-m="register">Ro'yxatdan o'tish</button></div>
    <label class="field" id="fName" hidden><input id="aName" autocomplete="name"><span>Ismingiz</span></label>
    <label class="field"><input id="aEmail" type="email" autocomplete="email" inputmode="email" required><span>Email</span></label>
    <label class="field"><input id="aPass" type="password" autocomplete="current-password" required minlength="6"><span>Parol</span></label>
    <div class="err-msg" id="aErr">${esc(msg || "")}</div>
    <button class="btn filled wide" id="aGo" type="submit">Kirish</button>
  </form></div><div class="snack" id="snack"></div>`;
  let mode = "login";
  $$(".seg button").forEach(b => b.onclick = () => { mode = b.dataset.m; $$(".seg button").forEach(x => x.classList.toggle("on", x === b)); $("#fName").hidden = mode !== "register"; $("#aGo").textContent = mode === "login" ? "Kirish" : "Hisob yaratish"; $("#aPass").autocomplete = mode === "login" ? "current-password" : "new-password"; });
  $("#af").onsubmit = async e => {
    e.preventDefault(); const b = $("#aGo"); b.classList.add("busy"); $("#aErr").textContent = "";
    try { const r = await api("/auth/" + mode, { method: "POST", body: { email: $("#aEmail").value, password: $("#aPass").value, name: $("#aName").value } }); S.token = r.token; LS.set("md_token", r.token); boot(); }
    catch (x) { $("#aErr").textContent = x.message; b.classList.remove("busy"); }
  };
}
function logout(expired) {
  S.token = null; S.me = null; LS.del("md_token");
  if (window.caches) caches.keys().then(ks => ks.filter(k => k.startsWith("md-api")).forEach(k => caches.delete(k)));
  viewAuth(expired ? "Sessiya tugadi — qayta kiring" : "");
}
function errorState(e, retry) {
  const id = "r" + Math.random().toString(36).slice(2, 7);
  setTimeout(() => { const b = document.getElementById(id); if (b) b.onclick = retry; });
  return `<div class="empty"><div class="blob" style="background:var(--error-container);color:var(--on-error-container)">${ic(e.status === 0 ? "wifi_off" : "error")}</div><h3>${e.status === 0 ? "Internet yo'q" : "Yuklab bo'lmadi"}</h3><p>${esc(e.message)}</p><button class="btn tonal" id="${id}">${ic("refresh")} Qayta urinish</button></div>`;
}

/* ======================================================================
   TEMA, TELEGRAM MINI APP, ISHGA TUSHIRISH
   ====================================================================== */
function applyTheme() {
  const t = LS.get("md_theme", "auto"), dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  const m = $('meta[name="theme-color"]'); if (m) m.content = dark ? "#15120F" : "#FCF8F3";
  if (window.Telegram && Telegram.WebApp && Telegram.WebApp.setHeaderColor) { try { Telegram.WebApp.setHeaderColor(dark ? "#15120F" : "#FCF8F3"); Telegram.WebApp.setBackgroundColor(dark ? "#15120F" : "#FCF8F3"); } catch (e) { /* eski versiya */ } }
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.append(s); }); }
async function telegramInit() {
  const inTg = /tgWebApp/.test(location.hash + location.search);
  if (!inTg) return;
  try { await loadScript("https://telegram.org/js/telegram-web-app.js"); } catch (e) { return; }
  const W = window.Telegram && Telegram.WebApp; if (!W) return;
  W.ready(); W.expand(); applyTheme();
  if (!S.token && W.initData) {
    try { const r = await api("/auth/telegram", { method: "POST", body: { initData: W.initData } }); S.token = r.token; LS.set("md_token", r.token); }
    catch (e) { /* ulanmagan — oddiy kirish oynasi ko'rinadi */ }
  }
  if (/tgWebApp/.test(location.hash)) history.replaceState(null, "", location.pathname + location.search.replace(/[?&]tgWebApp[^&]*/g, "") + "#/");
}
async function boot() {
  applyTheme();
  const qd = new URLSearchParams(location.search).get("d");
  await telegramInit();
  if (qd && /^\d{4}-\d{2}-\d{2}$/.test(qd)) history.replaceState(null, "", location.pathname + "#/day/" + qd);
  if (!S.token) return viewAuth();
  await lockScreen();
  try { S.me = await api("/me"); }
  catch (e) {
    if (e.status === 401) return;
    const cached = LS.get("md_me", null);
    if (!cached) { document.body.innerHTML = `<div class="auth">${errorState(e, boot)}</div>`; return; }
    S.me = cached; setTimeout(() => snack("Oflayn rejim — saqlangan ma'lumotlar ko'rsatilmoqda"), 500);
  }
  LS.set("md_me", S.me);
  shell(); render();
  outboxFlush();
}
if ("serviceWorker" in navigator && location.protocol === "https:") {
  addEventListener("load", () => navigator.serviceWorker.register("/sw.js").then(reg => {
    reg.addEventListener("updatefound", () => { const w = reg.installing; w && w.addEventListener("statechange", () => { if (w.state === "installed" && navigator.serviceWorker.controller) snack("Yangi versiya tayyor", "Yangilash", () => { w.postMessage("skip"); }, 15000); }); });
  }).catch(() => {}));
  let reloaded = false; navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
boot();
