// Gemini for the server (/api/ai and the Telegram bot). Model order: GEMINI_MODEL (unless retired) → the model that answered
// last → current models (Nov 2026: 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite…) → whatever ListModels says this key can use.
// A model-level failure (404 unknown, 403 «2.5 is limited to earlier users», a 400 not about the key) moves to the next
// model; 503 / 429 / 5xx wait and retry; only a key problem stops at once. One call never runs longer than ~70 s.
const BASE = () => String(process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com").replace(/\/+$/, "");
const FALLBACK = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-flash-latest", "gemini-3-flash-preview", "gemini-3.1-flash-lite", "gemini-2.5-flash"];
const DEAD = /^gemini-(1\.|2\.0|3-pro-preview|3\.1-flash-lite-preview)/;
const wait = ms => new Promise(r => setTimeout(r, ms));
const ver = n => { const m = String(n).match(/gemini-(\d+)(?:\.(\d+))?/); return m ? +m[1] * 100 + (+m[2] || 0) : 0; };
const keyErr = (st, j) => { const m = String((j && j.error && (j.error.message + " " + j.error.status + " " + JSON.stringify(j.error.details || ""))) || ""); return st === 401 || /API[ _]?key (not valid|expired|invalid)|API_KEY_INVALID|API_KEY_EXPIRED|UNAUTHENTICATED|SERVICE_DISABLED|has not been used in project|API has not been enabled/i.test(m); };
let good = "", listed = null;
async function discover(key) {
  try {
    const r = await fetch(`${BASE()}/v1beta/models?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(15000) }); if (!r.ok) return [];
    const j = await r.json();
    return ((j && j.models) || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent")).map(m => String(m.name || "").replace(/^models\//, ""))
      .filter(n => /^gemini-/.test(n) && !/image|tts|audio|live|embed|vision|exp|robotics|computer|native|thinking|nano|-\d{3,}$/.test(n) && !DEAD.test(n))
      .sort((x, y) => (/flash/.test(y) - /flash/.test(x)) || (/lite/.test(x) - /lite/.test(y)) || (/preview/.test(x) - /preview/.test(y)) || ver(y) - ver(x)).slice(0, 5);
  } catch (e) { return []; }
}
async function generate(key, model, body, { timeout = 40000 } = {}) {
  const end = Date.now() + 70000, tried = new Set(); let last = { status: 0, j: null }, busy = false, didList = false, noThink = false;
  let queue = [...new Set([String(model || "").trim(), good, ...FALLBACK].filter(m => m && !DEAD.test(m)))];
  while (Date.now() < end) {
    const m = queue.shift();
    if (!m) { if (didList) break; didList = true; if (!listed || !listed.length) listed = await discover(key); queue = listed.filter(x => !tried.has(x)); if (!queue.length) break; continue; }
    tried.add(m);
    for (let i = 0; i < 2 && Date.now() < end; i++) {
      let r, j;
      const b2 = noThink || !body.generationConfig || body.generationConfig.thinkingConfig ? body : { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: /gemini-2\./.test(m) ? { thinkingBudget: 0 } : { thinkingLevel: "low" } } };
      try { r = await fetch(`${BASE()}/v1beta/models/${encodeURIComponent(m)}:generateContent`, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify(b2), signal: AbortSignal.timeout(Math.max(5000, Math.min(timeout, end - Date.now()))) }); j = await r.json().catch(() => null); }
      catch (e) { last = { status: 0, j: null }; await wait(700); continue; }
      if (r.ok) { good = m; return { ok: true, status: 200, j, model: m }; }
      last = { status: r.status, j };
      if (r.status === 400 && !noThink && /thinking/i.test(String((j && j.error && j.error.message) || ""))) { noThink = true; i--; continue; }
      if (keyErr(r.status, j)) return { ok: false, ...last, key: true };
      if (r.status === 503 || r.status === 429 || r.status >= 500) { busy = true; await wait(1200 * (i + 1)); continue; }
      break;
    }
  }
  return { ok: false, ...last, busy };
}
module.exports = { generate };
