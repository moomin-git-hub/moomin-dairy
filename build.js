// build.js — src/ dagi fayllarni bitta public/index.html ga yig'adi (ilova bitta fayl PWA bo'lib qoladi).
//   node build.js
const fs = require("fs"), path = require("path");
const src = f => fs.readFileSync(path.join(__dirname, "src", f), "utf8");
const version = require("./package.json").version;
const js = src("app.js").replace("__VERSION__", version);
// Material Symbols faqat kerakli belgilar bilan yuklanadi (icon_names) — ic(...) ichidagi va jadvallardagi nomlar
const EXTRA = ["apps", "image", "movie", "account_balance_wallet", "hub", "send", "smart_toy", "forum", "edit_note", "cloud", "database", "calendar_month", "photo_library", "insights", "mic", "timer", "spa", "today", "calendar_view_month", "menu_book", "date_range"];
const inIc = [...js.matchAll(/ic\(([^()]*(?:\([^()]*\))?[^()]*)\)/g)].flatMap(m => [...m[1].matchAll(/"([a-z_]{3,})"/g)].map(x => x[1])).filter(n => n !== "fill");
const icons = [...new Set([...inIc, ...EXTRA])].sort();
const html = src("index.html").replace("__ICONS__", icons.join(",")).replace("__CSS__", () => src("styles.css")).replace("__JS__", () => js);
fs.writeFileSync(path.join(__dirname, "public", "index.html"), html);
const sw = src("sw.js").replace("__VERSION__", version);
fs.writeFileSync(path.join(__dirname, "public", "sw.js"), sw);
console.log(`public/index.html ${(html.length / 1024).toFixed(1)} KB · ${icons.length} ta belgi · v${version}`);
