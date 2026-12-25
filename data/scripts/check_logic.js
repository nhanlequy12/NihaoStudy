// Kiểm phần logic của app: ngày học, lịch ôn, hai tab, nhập và gộp tiến độ, chấm bài, tìm kiếm. Không cần trình duyệt.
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

ok("TOTALS trong js/data/lessons.js khớp dữ liệu thật", () => {
  const by = (list, f) => list.reduce((o, x) => ({ ...o, [f(x)]: (o[f(x)] || 0) + 1 }), {});
  assert.equal(JSON.stringify(w.TOTALS), JSON.stringify({ lessons: by(w.LESSONS, (l) => l.level || w.levelOfId(l.id)), h3: by(w.H3.words, (x) => x.h3), readings: w.READINGS.length }));
});
ok("lộ trình không khóa: vào thẳng HSK 3 thì gợi ý đi tiếp ở HSK 3, không kéo về Nhập môn", () => {
  const { Path } = w, keep = JSON.stringify(Store.state);
  Path.reset(); w.App = { updateBadge() {} };
  assert.equal(Path.next().stage.id, 0);
  const st = w.STAGES.find((s) => s.id === 3), id = st.steps[4].id;
  Path.saveResult(id, 40, false); assert.equal(Path.next().href, "#/step/" + id);              // trượt: làm lại phần này
  Path.saveResult(id, 90, false); assert.equal(Path.next().href, "#/step/" + st.steps[5].id);  // đạt: phần kế tiếp
  Path.saveResult("s0-1", 90, false); assert.equal(Path.next().href, "#/step/s0-2");           // quay lại Nhập môn thì theo Nhập môn
  Object.assign(Store.state, JSON.parse(keep));
});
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
ok("tệp nhập: không chèn được HTML, số hỏng thành 0, thiếu practice vẫn mở được", () => {
  Store.importJSON(JSON.stringify({ cards: {}, xp: "<img src=x onerror=alert(1)>", streak: { count: "<b>" }, practice: {}, exams: [null], notebook: [{ hz: "好", note: "<i>x</i>" }] }));
  const s = Store.state;
  assert.equal(s.xp, 0); assert.equal(s.streak.count, 0); assert.equal(s.exams.length, 0); assert.equal(s.practice.history.length, 0);
  assert(!JSON.stringify(s).includes("<"));
});
ok("gộp hai máy: cặp thanh điệu giữ bên luyện nhiều hơn", () => {
  Store.importJSON(JSON.stringify({ cards: {}, practice: { tonePairs: { "2-3": [1, 2], "1-1": [5, 6] } } }));
  Store.mergeJSON(JSON.stringify({ cards: {}, practice: { tonePairs: { "2-3": [40, 50], "4-4": [1, 1] } } }));
  assert.equal(JSON.stringify(Store.state.practice.tonePairs), '{"2-3":[40,50],"1-1":[5,6],"4-4":[1,1]}');
});
ok("tìm kiếm không dấu, gõ v thay ü", () => {
  const { bare, pyQuery } = w.Views.util;
  assert(bare("Điện thoại").includes("dien thoai"));
  assert.equal(pyQuery("lvse"), pyQuery("lǜsè")); assert.equal(bare("vui"), "vui");
});
ok("pinyin: 嗯 và 熟 gõ được, thanh sai thì không khớp", () => {
  const { target, matches } = w.Practice.pinyin, m = (t, word) => matches(t, target(word), "normal");
  assert(m("ng4", { hz: "嗯", py: "ǹg" })); assert(m("shu2", { hz: "熟", py: "shú/shóu" }));
  assert(m("nv3er2", { hz: "女儿", py: "nǚ'ér" })); assert(!m("nv4er2", { hz: "女儿", py: "nǚ'ér" }));
});
ok("bộ câu Điền từ và Chọn vị trí từ dựng lại đủ, đáp án hợp lệ", () => {
  const bad = w.FillDrill.exportAll().flatMap((it) => w.FillDrill.check(it).map((e) => it.zh + ": " + e));
  assert.equal(bad.length, 0, bad.slice(0, 3).join("; "));
  const n = ["hsk2", "hsk3"].flatMap((std) => [1, 2, 3, 4, 5, 6].map((l) => [w.FillDrill.itemsOf(std, l).length, w.PositionDrill.itemsOf(std, l).length]));
  assert(n.every(([f, p]) => f >= 4 && p >= 4), JSON.stringify(n));
});
ok("lời tự thêm: đọc .lrc, tách pinyin theo chữ, chữ lạ được đánh dấu", () => {
  const L = w.MediaLocal;
  const p = L.parse("[ar:x]\n[00:01.50]我喜欢饺子\n[00:04.00][00:09.00]嗯，好\nla la", "Tôi thích sủi cảo\nỪ, được");
  assert(p.timed); assert.deepEqual(p.lines.map((l) => [l.zh, l.start]), [["我喜欢饺子", 1.5], ["嗯，好", 4], ["嗯，好", 9]]);
  assert.equal(p.lines[0].end, 3.95); assert.equal(p.lines[0].vi, "Tôi thích sủi cảo");
  const seg = L.buildSegments([{ zh: "我喜欢饺子。", start: 0, end: 3 }])[0];
  assert.equal(seg.words.map((x) => x.chars.map((c) => c.pinyin).join(" ")).join("|"), "wǒ|xǐ huan|jiǎo zi|");
  assert.equal(new Set(L.buildSegments([{ zh: "你好" }, { zh: "再见" }]).flatMap((s) => s.words.map((x) => x.index))).size, 2);
  assert(L.buildSegments([{ zh: "龘" }])[0].words[0].low_confidence);
});
ok("lời đã khớp mở ra sửa vẫn giữ mốc, kể cả đoạn nhạc dạo", () => {
  const L = w.MediaLocal;
  const lines = [{ zh: "长亭外", start: 59.996, end: 62 }, { zh: "古道边", start: 62.3, end: 66 }, { zh: "天之涯", start: 80, end: 83.5 }];
  const lrc = L.toLrc(lines), p = L.parse(lrc, "a\nb\nc");
  assert.equal(lrc, "[01:00.00]长亭外\n[01:02.30]古道边\n[01:06.00]\n[01:20.00]天之涯\n[01:23.50]");
  assert(p.timed); assert.equal(JSON.stringify(p.lines.map((l) => [l.zh, l.start, l.end, l.vi])), '[["长亭外",60,62.25,"a"],["古道边",62.3,66,"b"],["天之涯",80,83.5,"c"]]');
});
ok("thư viện: bài hát và thơ có mốc thật, câu nối tiếp nhau, không vượt quá video", () => {
  const items = JSON.parse(fs.readFileSync(path.join(ROOT, "data/media/catalog.json"), "utf8")).items.filter((it) => it.content_id.startsWith("pd_song_"));
  assert(items.length >= 20);
  for (const it of items) {
    const doc = JSON.parse(fs.readFileSync(path.join(ROOT, `data/media/items/${it.content_id}.json`), "utf8")), S = doc.segments;
    assert.equal(doc.asr_engine, "video-captions", doc.title);
    S.forEach((s, i) => assert(s.start < s.end && s.end <= doc.duration + 0.5 && (!i || S[i - 1].end <= s.start), `${doc.title} #${i + 1}`));
    const q = w.MediaPractice.build(doc, "listen", 99).map((x) => x.zh);
    assert.equal(new Set(q).size, q.length, doc.title);   // câu hát lặp chỉ hỏi một lần
  }
});
ok("luyện tập từ video: câu hỏi cố định, đáp án nằm trong phương án", () => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, "data/media/items/cc_19a4163107.json"), "utf8"));
  for (const m of ["listen", "fill", "order"]) {
    const a = w.MediaPractice.build(doc, m), b = w.MediaPractice.build(doc, m);
    assert(a.length >= 4, m); assert.equal(JSON.stringify(a), JSON.stringify(b));
  }
  assert(w.MediaPractice.build(doc, "fill").every((it) => it.opts.some((o) => o.hz === it.hz)));
});
ok("bảng tuần: tuần bắt đầu thứ Hai, tuần này luôn có mặt với đúng hạng", () => {
  const now = new Date(2026, 11, 27, 9), B = (log, n = now) => w.weekBoard(log, n);   // Chủ nhật
  assert.equal(B({}, now), null); assert.equal(B(undefined), null);
  const a = B({ "2026-12-21": { xp: 10 }, "2026-12-27": { xp: 5 }, "2026-12-20": { xp: 40 }, "2026-12-14": { xp: 1 } });
  assert.equal(JSON.stringify(a.weeks), '[{"ago":1,"xp":41,"rank":1,"name":"Tuần trước"},{"ago":0,"xp":15,"rank":2,"name":"Tuần này"}]');
  assert.equal(a.days.length, 7); assert(a.days[6].today && a.days[6].xp === 5 && a.days[6].short === "CN");
  const log = {}; for (let i = 1; i <= 6; i++) log[w.Store.today(new Date(2026, 11, 27 - 7 * i, 12))] = { xp: i * 10 };
  const b = B(log).weeks; assert.equal(b.length, 5); assert.equal(JSON.stringify(b[4]), '{"ago":0,"xp":0,"rank":7,"name":"Tuần này"}');
  assert.equal(B({ "2026-12-28": { xp: 3 } }, new Date(2026, 11, 28, 0, 5)).days.length, 1);   // vừa sang thứ Hai
});
ok("hướng chuyển trang: vào sâu thì tiến, ra thì lùi, cùng cấp thì mờ, đổi tab thì đứng yên", () => {
  const d = (a, b) => w.Motion.dir(a, b);
  assert.equal(d("#/lessons/1", "#/lesson/5"), "forward"); assert.equal(d("#/lesson/5/vocab", "#/lessons"), "back");
  assert.equal(d("#/lesson/5", "#/lesson/6"), "forward"); assert.equal(d("#/lesson/10", "#/lesson/9"), "back");
  assert.equal(d("#/", "#/review"), "fade"); assert.equal(d("#/practice", "#/practice/rain/hsk2"), "forward");
  assert.equal(d("#/lesson/5", "#/lesson/5/vocab"), null); assert.equal(d("#/lessons/1", "#/lessons/h3"), null); assert.equal(d("", "#/"), null);
});
console.log("Không có lỗi");
process.exit(0);
