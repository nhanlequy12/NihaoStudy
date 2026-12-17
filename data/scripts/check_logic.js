// Kiểm phần logic của app: ngày học, lịch ôn, hai tab, chấm bài. Không cần trình duyệt.
// Chạy:  node data/scripts/check_logic.js
process.env.TZ = "Asia/Ho_Chi_Minh"; // lỗi ngày chỉ lộ ở múi giờ khác UTC
const fs = require("fs"), path = require("path"), vm = require("vm"), assert = require("assert");
const ROOT = path.join(__dirname, "..", "..");

// DOM giả: phần được kiểm không đụng tới giao diện, chỉ cần tệp nạp được
const el = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : el()), apply: () => el(), set: () => true });
const disk = {}, heard = {};
let clock = null;
class FakeDate extends Date {
  constructor(...a) { if (a.length || clock == null) super(...a); else super(clock); }
  static now() { return clock ?? Date.now(); }
}
const w = {
  console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {}, Date: FakeDate, document: el(), navigator: {}, location: { hash: "" },
  localStorage: { getItem: (k) => disk[k] ?? null, setItem: (k, v) => { disk[k] = v; } },
  MutationObserver: class { observe() {} disconnect() {} }, matchMedia: () => el(),
  addEventListener: (n, f) => (heard[n] = heard[n] || []).push(f),
};
w.window = w; vm.createContext(w);
const run = (f) => vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), w, { filename: f });
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
for (const [, f] of html.matchAll(/<script src="(js\/[^"]+)"/g)) {
  if (!/hanzi-writer|js\/(app|pwa)\.js/.test(f)) run(f);
  if (f === "js/data/stage0.js") w.READINGS = []; // dòng script nằm thẳng trong index.html
}
w.toast = () => {};
const { Store, SRS, TranslateDrill, DictationDrill } = w;
const at = (s) => { clock = new Date(s + "+07:00").getTime(); };
const ok = (name, fn) => { fn(); console.log("✓", name); };

ok("học 20h, 6h sáng hôm sau, 20h hôm sau nữa là chuỗi 3 ngày", () => {
  for (const t of ["2026-12-14T20:00", "2026-12-15T06:00", "2026-12-16T20:00"]) { at(t); Store.logToday("reviews", 1); }
  assert.equal(Store.state.streak.count, 3);
  assert.equal(Store.today(), "2026-12-16");
});
ok("ôn thêm trong ngày không kéo dài lịch, bấm Quên thì học lại", () => {
  const id = w.VOCAB[0].id, card = () => Store.state.cards[id];
  for (let i = 0; i < 6; i++) SRS.review(id, 3);
  assert.equal(card().interval, 1);
  at("2026-12-17T20:01"); SRS.review(id, 3); // đến hạn thì mới dài ra
  assert.equal(card().interval, 3);
  SRS.review(id, 1);
  assert.equal(card().interval, 0);
});
ok("tab khác lưu thì nạp lại, không ghi đè", () => {
  const other = JSON.parse(disk["nihaostudy.v1"]); other.xp = 999; disk["nihaostudy.v1"] = JSON.stringify(other);
  heard.storage.forEach((f) => f({ key: "nihaostudy.v1" }));
  Store.save();
  assert.equal(JSON.parse(disk["nihaostudy.v1"]).xp, 999);
});
ok("không lưu được thì không làm hỏng trang", () => {
  const set = w.localStorage.setItem; w.localStorage.setItem = () => { throw new Error("QuotaExceeded"); };
  try { Store.save(); } finally { w.localStorage.setItem = set; }
});
ok("chép chính tả: 他 / 她 / 它 nghe như nhau, chữ khác vẫn sai", () => {
  assert(DictationDrill.gradeHanzi({ zh: "她是老师。" }, "他是老师").right);
  assert(!DictationDrill.gradeHanzi({ zh: "她是老师。" }, "你是老师").right);
});
ok("luyện dịch: chỉ bắt lỗi phủ định khi câu gốc có phủ định", () => {
  const word = { hz: "好", vi: "khỏe" };
  const g = (zh, vi, ans) => TranslateDrill.grade({ zh, vi, word }, ans);
  assert.notEqual(g("你好吗？", "Bạn có khỏe không?", "Bạn khỏe chứ?").verdict, "wrong");
  assert.equal(g("我不喝茶。", "Tôi không uống trà.", "Tôi uống trà").verdict, "wrong");
  assert.equal(g("我喝茶。", "Tôi uống trà.", "Tôi không uống trà").verdict, "wrong");
});
console.log("Không có lỗi");
process.exit(0);
