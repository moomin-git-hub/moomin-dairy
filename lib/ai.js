// lib/ai.js — Gemini bilan ishlar: kun savollari, javoblardan yozuv tuzish, ovozni matnga aylantirish, haftalik tahlil.
// GEMINI_API_KEY bo'lmasa ham ilova ishlaydi: savollar tayyor to'plamdan olinadi, yozuv javoblardan yig'iladi.
const { generate } = require("./gemini");
const KEY = () => String(process.env.GEMINI_API_KEY || "").trim() || null;
const MODEL = () => String(process.env.GEMINI_MODEL || "").trim();
const enabled = () => !!KEY();

const SYSTEM = "Sen Moomin Diary — foydalanuvchining shaxsiy kundaligidagi samimiy, dono hamrohsan. O'zbek tilida (lotin), qisqa va iliq gapir. " +
  "Hech qachon hukm qilma, nasihatni ko'paytirma.";
const sys = about => SYSTEM + (about ? `\nFoydalanuvchi o'zi haqida (faqat kerak bo'lsa foydalan): ${String(about).slice(0, 1500)}` : "");

async function ask(prompt, { json = false, about = "", system = sys(about), parts = null, temperature = 0.8, max = 1200 } = {}) {
  if (!KEY()) return null;
  const body = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: parts || [{ text: prompt }] }],
    generationConfig: { temperature, maxOutputTokens: max, ...(json ? { responseMimeType: "application/json" } : {}) } };
  const r = await generate(KEY(), MODEL(), body, { timeout: 45000 });
  if (!r.ok) { console.warn("[ai]", r.status, r.j && r.j.error && r.j.error.message); return null; }
  const text = ((r.j.candidates || [])[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
  if (!json) return text;
  try { return JSON.parse(text.replace(/^```json|```$/g, "")); } catch (e) { return null; }
}

const BANK = [
  "Bugun sizni nima eng ko'p xursand qildi?", "Bugun kim bilan suhbat esingizda qoldi va nega?", "Bugun o'zingizdan nimani o'rgandingiz?",
  "Bugun qaysi lahzada o'zingizni eng tinch his qildingiz?", "Bugun nima uchun Allohga shukr qilasiz?", "Ishda bugun qanday voqea bo'ldi?",
  "Bugun nimani boshqacha qilgan bo'lardingiz?", "Ertangi kun uchun eng muhim bitta ish nima?", "Bugun maqsadingiz sari qanday qadam qo'ydingiz?",
  "Bugun sizni nima charchatdi yoki asabiylashtirdi?", "Bugun qaysi yangi so'z yoki fikr o'rgandingiz?", "Bugun kimga yaxshilik qildingiz — yoki kim sizga?",
  "Bugungi kuningizni bitta so'z bilan ta'riflasangiz, qaysi so'z va nega?", "Bugun telefon va vaqtingizni qanday boshqardingiz?", "Bugun o'zingiz bilan faxrlanadigan narsa bormi?"
];
function bankQuestions(day, n = 3) {
  let h = 0; for (const c of day) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const out = []; for (let i = 0; out.length < n; i++) { const q = BANK[(h + i * 7) % BANK.length]; if (!out.includes(q)) out.push(q); }
  return out;
}

/** Kunga mos 3 ta savol. ctx: {day, label, mood, entries:[text], stats:{...}, recent:[{day,mood,text}]} */
async function dailyQuestions(ctx) {
  const prompt = `Bugun: ${ctx.label}. Kayfiyat: ${ctx.mood || "belgilanmagan"}.
Bugungi yozuvlar: ${ctx.entries.length ? ctx.entries.map(t => "• " + t.slice(0, 400)).join("\n") : "hali yo'q"}
Ulangan ilovalardan bugungi raqamlar: ${JSON.stringify(ctx.stats || {}).slice(0, 1200)}
Oxirgi kunlar: ${(ctx.recent || []).map(r => `${r.day} (kayfiyat ${r.mood || "?"}): ${String(r.text || "").slice(0, 160)}`).join("\n") || "—"}

Foydalanuvchiga bugungi kuni haqida o'ylab, kundalik yozishga yordam beradigan aynan 3 ta qisqa, aniq, samimiy savol tuz. Savollar bugungi yozuv va raqamlarga bog'langan bo'lsin (masalan, xarajat ko'p bo'lsa — nimaga ketgani; kayfiyat past bo'lsa — ehtiyotkorona sababi). Bir xil savollarni takrorlama. Faqat JSON: {"questions":["...","...","..."]}`;
  const j = await ask(prompt, { json: true, about: ctx.about, temperature: 0.9, max: 400 }).catch(() => null);
  const q = j && Array.isArray(j.questions) ? j.questions.map(String).filter(Boolean).slice(0, 3) : null;
  return q && q.length === 3 ? { questions: q, ai: true } : { questions: bankQuestions(ctx.day), ai: false };
}

/** Savol-javoblardan birinchi shaxsdagi kundalik yozuvi */
async function composeEntry({ label, mood, qa, about }) {
  const answered = qa.filter(x => String(x.a || "").trim());
  if (!answered.length) return null;
  const plain = answered.map(x => `${x.q}\n${x.a}`).join("\n\n");
  const prompt = `Quyida foydalanuvchining ${label} kuni haqidagi savollarga bergan javoblari. Ulardan birinchi shaxsda ("men") yozilgan, tabiiy, iliq kundalik yozuvini tuz.
Qoidalar: foydalanuvchining o'z so'zlari va faktlarini saqla, hech narsa to'qib chiqarma, imloni tuzat, 1-3 xatboshi. Sarlavha ham ber (3-6 so'z).
Kayfiyat: ${mood || "?"}/5.
${plain}
Faqat JSON: {"title":"...","body":"..."}`;
  const j = await ask(prompt, { json: true, about, temperature: 0.6, max: 1200 }).catch(() => null);
  if (j && j.body) return { title: String(j.title || "").slice(0, 120), body: String(j.body), ai: true };
  return { title: "Kun savollari", body: answered.map(x => `**${x.q}**\n${x.a}`).join("\n\n"), ai: false };
}

/** Ovozli xabar → matn */
async function transcribe(buf, mime) {
  if (!KEY() || !buf || buf.length > 18 * 1048576) return null;
  const t = await ask("", { system: "Audio yozuvni so'zma-so'z matnga aylantir. Asosan o'zbek tili (lotin yozuvida yoz), ba'zan rus yoki ingliz so'zlari aralashishi mumkin — ularni o'z tilida qoldir. Faqat matnni qaytar, izohsiz.",
    parts: [{ inlineData: { mimeType: (mime || "audio/ogg").split(";")[0], data: buf.toString("base64") } }, { text: "Matnga aylantir." }], temperature: 0.1, max: 4000 }).catch(() => null);
  return t && t.trim() ? t.trim() : null;
}

/** Bir necha kunlik yozuvlar bo'yicha tahlil (haftalik/oylik) */
async function review({ label, days, about }) {
  const text = days.map(d => `## ${d.day} · kayfiyat ${d.mood || "?"}${d.stats ? " · " + d.stats : ""}\n${d.text.slice(0, 1500)}`).join("\n\n").slice(0, 60000);
  if (!text.trim()) return null;
  return ask(`${label} davridagi kundalik yozuvlarim:\n\n${text}\n\nShu davr bo'yicha qisqa, samimiy tahlil yoz (o'zbekcha, markdown):\n1) **Asosiy voqealar** (3-5 band)\n2) **Kayfiyat va energiya** — qaysi kunlar yaxshi/yomon va nega (yozuvlardagi dalil bilan)\n3) **Takrorlanayotgan naqshlar** (uyqu, ish, pul, vaqt, odatlar)\n4) **Keyingi davr uchun 2-3 aniq taklif**\n5) Bitta iliq yakuniy jumla.\nYozuvlarda yo'q narsani o'ylab topma.`, { about, temperature: 0.6, max: 1800 }).catch(() => null);
}

/** Bitta kun xulosasi (1-2 jumla) — kalendar va «bir yil oldin» uchun */
async function daySummary({ label, text }) {
  if (!text.trim()) return null;
  return ask(`${label} kungi yozuvlarim:\n${text.slice(0, 8000)}\n\nShu kunni 1-2 qisqa jumlada, birinchi shaxsda xulosala. Faqat matn.`, { temperature: 0.4, max: 200 }).catch(() => null);
}

module.exports = { enabled, ask, dailyQuestions, composeEntry, transcribe, review, daySummary, bankQuestions };
