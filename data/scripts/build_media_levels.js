// Dựng data/media/levels.json cho js/media-level.js: mỗi mục có phụ đề thật (subtitle_mode "full")
// → { level, words: [[chữ Hán, số lần], ...] } xếp theo số lần giảm dần. Chạy lại được bất cứ lúc nào.
// Chạy:  node data/scripts/build_media_levels.js
const fs = require("fs"), path = require("path");
const DIR = path.join(__dirname, "..", "media");
const HAN = /^[㐀-鿿豈-﫿]+$/;

// Cấp ước lượng khi mục chưa có stats.hsk_estimate: cấp nhỏ nhất phủ ≥ 80% số từ (7 = cấp 7–9)
function levelOf(dist) {
  const total = Object.values(dist).reduce((a, b) => a + b, 0);
  let acc = 0;
  for (let lv = 1; lv <= 7; lv++) { acc += dist[lv] || 0; if (total && acc / total >= 0.8) return lv; }
  return 7;
}

const catalog = JSON.parse(fs.readFileSync(path.join(DIR, "catalog.json"), "utf8")).items || [];
const out = {};
let skipped = 0;
for (const it of catalog) {
  if (it.subtitle_mode !== "full") continue;
  const file = path.join(DIR, "items", `${it.content_id}.json`);
  if (!fs.existsSync(file)) { skipped++; continue; }
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  const count = new Map();
  for (const seg of doc.segments || []) for (const w of seg.words || []) {
    const hz = String(w.hanzi || "").trim();
    if (HAN.test(hz)) count.set(hz, (count.get(hz) || 0) + 1);
  }
  const est = (doc.stats || it.stats || {}).hsk_estimate || {};
  out[it.content_id] = {
    level: Number.isInteger(est.estimated_level) ? est.estimated_level : levelOf(est.distribution || {}),
    words: [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
  };
}

console.assert(levelOf({ 1: 8, 2: 1, 5: 1 }) === 1 && levelOf({ 1: 5, 3: 5 }) === 3 && levelOf({}) === 7, "levelOf sai");
fs.writeFileSync(path.join(DIR, "levels.json"), JSON.stringify(out));
const ids = Object.keys(out), byLv = {};
ids.forEach((id) => { byLv[out[id].level] = (byLv[out[id].level] || 0) + 1; });
console.log(`levels.json: ${ids.length} mục có phụ đề thật, ${ids.reduce((a, id) => a + out[id].words.length, 0)} từ khác nhau (tính riêng từng mục)` +
  `${skipped ? `, bỏ qua ${skipped} mục thiếu tệp` : ""}; theo cấp: ${Object.keys(byLv).map((k) => `HSK ${k === "7" ? "7–9" : k}: ${byLv[k]}`).join(", ")}`);
