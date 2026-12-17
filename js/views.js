// Tất cả màn hình của Nǐ hǎo. Mỗi view trả về { html, after(el) }.
(function () {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
  // Tìm không phân biệt dấu: "dien thoai" ra "điện thoại"; gõ pinyin nhận cả v thay ü (nv, lvse)
  const bare = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/đ/g, "d");
  const pyQuery = (s) => bare(s).replace(/[\s'’]/g, "").replace(/([ln])v/g, "$1u");
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const sample = (arr, n, exclude) => shuffle(arr.filter((x) => x !== exclude)).slice(0, n);
  const SYL = /[bpmfdtnlgkhjqxzcsryw]?h?[aeiouüāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]+(?:(?:ngr|nr|ng|n|r)(?![aeiouüāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]))?/gi; // n, g, r đứng trước nguyên âm là âm đầu của tiếng sau: niú|nǎi, kě|néng

  // Tô màu pinyin theo thanh điệu
  function pyHtml(py) {
    return esc(py).replace(SYL, (syl) => `<span class="t${toneOf(syl)}">${syl}</span>`);
  }
  const speakBtn = (text, cls = "btn btn-icon btn-sm", label = "") => `<button class="${cls} speak" data-say="${esc(text)}" title="${label ? "Nghe " + label.toLowerCase() : "Nghe"}" aria-label="${label ? "Nghe " + label.toLowerCase() : "Nghe"}">${ic("volume")}${label ? `<span>${label}</span>` : ""}</button>`;
  // Chấm bằng phím 1–4: nháy nút tương ứng ~100ms để thấy mình vừa chọn gì
  const flashGrade = (root, g, fn) => {
    const b = root.querySelector(`.grade-btns [data-grade="${g}"]`);
    if (!b || b.disabled) return fn();
    if (root.querySelector(".grade-btns .flash")) return;
    b.classList.add("flash");
    setTimeout(() => { if (b.isConnected) fn(); }, 100); // thẻ đã đổi (bấm/vuốt) hoặc đã rời trang thì bỏ
  };
  const bindSpeak = (el) => el.querySelectorAll("[data-say]").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); TTS.speak(b.dataset.say); }));

  // Cấp độ HSK: suy ra từ trường level hoặc id bài
  const LEVELS = { 1: { name: "HSK 1", from: 1, to: 12, color: "blue" }, 2: { name: "HSK 2", from: 13, to: 24, color: "gold" }, 3: { name: "HSK 3", from: 25, to: 44, color: "green" }, 4: { name: "HSK 4", from: 45, to: 84, color: "red" }, 5: { name: "HSK 5", from: 85, to: 149, color: "purple" }, 6: { name: "HSK 6", from: 150, to: 270, color: "teal" } };
  const levelOfLesson = (l) => l.level || levelOfId(l.id);
  const levelOfWord = (w) => w.level || levelOfId(w.l);
  // Bài 301–309: từ có trong danh sách HSK 2.0 bản 2012 nhưng bài cũ (bản 2010) chưa dạy; xếp vào cuối cấp tương ứng
  const isBS = (l) => typeof l.id === "number" && l.id > 300;
  const lessonName = (l) => (l.h3 ? l.label : isBS(l) ? `Bổ sung 2012 · Bài ${l.id - 300}` : `Bài ${l.id}`);
  LESSONS.sort((a, b) => levelOfLesson(a) - levelOfLesson(b) || isBS(a) - isBS(b) || a.id - b.id);
  const nextLessonOf = (L) => LESSONS[LESSONS.indexOf(L) + 1];
  function levelStats() {
    const s = Store.state;
    return Object.keys(LEVELS).map((k) => {
      const lv = +k, ls = LESSONS.filter((l) => levelOfLesson(l) === lv), ws = VOCAB.filter((w) => levelOfWord(w) === lv);
      return { level: lv, name: LEVELS[k].name, color: LEVELS[k].color, lessons: ls.length, done: ls.filter((l) => s.completedLessons.includes(l.id)).length, words: ws.length, learned: ws.filter((w) => s.cards[w.id]).length };
    }).filter((x) => x.lessons > 0);
  }
  const maxLevel = () => Math.max(...LESSONS.map(levelOfLesson));

  function sentenceHtml(zh, py, vi, who) {
    return `<div class="sentence">${who ? `<span class="who">${esc(who)}</span>` : ""}<div class="body"><div class="zh">${esc(zh)}</div><div class="py">${pyHtml(py)}</div><div class="vi">${esc(vi)}</div></div>${speakBtn(zh)}</div>`;
  }

  // Đường dẫn có id không tồn tại: cùng mẫu với trang 404 trong app.js
  const notFound = (title, text, href, label) => ({ html: `<div class="card center empty"><h2>${title}</h2><p class="muted">${text}</p><a class="btn btn-primary" href="${href}">${label}</a></div>` });

  // ---------- Trang chủ ----------
  function home() {
    const s = Store.state, st = SRS.stats();
    const learnedWords = Object.keys(s.cards).length;
    const done = s.completedLessons.filter((id) => typeof id === "number").length;
    const next = LESSONS.find((l) => !s.completedLessons.includes(l.id));
    const streak = Store.streakAlive();
    const routine = s.routine[Store.today()] || {};
    const fresh = learnedWords === 0 && done === 0 && s.toneDrill.total === 0;
    const course = s.settings.course || "hsk3";
    const wdue = WSRS.dueIds().length;
    const routineDone = DAILY_ROUTINE.filter((r) => routine[r.key]).length;
    const dateStr = new Date().toLocaleDateString("vi-VN", { weekday: "long", day: "numeric", month: "numeric" });

    // heatmap 8 tuần
    const days = [];
    for (let i = 55; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); const k = Store.today(d); const v = s.log[k]; const n = v ? (v.reviews || 0) + (v.newWords || 0) * 2 + (v.lessons || 0) * 10 : 0; days.push(`<span class="${n === 0 ? "" : n < 10 ? "l1" : n < 30 ? "l2" : "l3"}" title="${k}: ${n} điểm hoạt động"></span>`); }

    // Một việc chính cho hôm nay: ôn thẻ đến hạn trước, rồi học bài mới (bài tiếp theo của lộ trình nếu chưa xong Nhập môn)
    // người đã học bài HSK từ trước (chưa đụng tới lộ trình mới) vẫn giữ nút học tiếp như cũ
    const cont = window.Path && (done === 0 || Path.started()) ? Path.next() : null;
    const nextLink = cont ? cont.href : next ? `#/lesson/${next.id}` : "#/review";
    const nextLabel = cont ? `Tiếp tục học: ${esc(cont.label)}` : next ? `${done ? "Học tiếp" : "Bắt đầu"} ${lessonName(next)}: ${esc(next.title)}` : "Ôn tập";
    const primary = st.due > 0
      ? `<a class="btn btn-primary btn-lg" href="#/review">${ic("repeat")} Ôn ${st.due} thẻ đến hạn</a>${next || cont ? `<a class="btn btn-lg" href="${nextLink}">${ic(cont ? "play" : "book")} ${nextLabel}</a>` : ""}`
      : `<a class="btn btn-primary btn-lg" href="${nextLink}">${ic(cont ? "play" : "book")} ${nextLabel}</a>${wdue ? `<a class="btn btn-lg" href="#/write">${ic("pen")} ${wdue} thẻ viết đến hạn</a>` : ""}`;

    const hsk2Progress = `<div class="card"><div class="row between"><h3 style="margin:0">Bài học HSK 2.0 cấp 1–${maxLevel()}</h3><span class="small muted">${done}/${LESSONS.length} bài · ${learnedWords} từ trong thẻ</span></div>
      <div class="level-bars mt">${levelStats().map((x) => `<a class="level-bar" href="#/lessons/${x.level}"><span class="small"><b>${x.name}</b> <span class="muted">${x.done}/${x.lessons} bài</span></span><div class="progress ${x.color}"><span style="width:${x.lessons ? (x.done / x.lessons) * 100 : 0}%"></span></div></a>`).join("")}</div></div>`;

    const html = `
      ${fresh ? `<section class="hero">
        <h1>Học tiếng Trung từ con số 0</h1>
        <p>Học phát âm và thanh điệu trước, sau đó đến từ vựng, ngữ pháp, hội thoại theo cấp HSK. Giải thích bằng tiếng Việt, từ vựng kèm âm Hán Việt.</p>
        <div class="row"><a class="btn btn-primary btn-lg" href="#/start">Bắt đầu học ${ic("next")}</a><a class="btn btn-ghost btn-lg" href="#/start/test">Kiểm tra trình độ đầu vào</a></div>
      </section>` : `<section class="card today">
        <div class="today-head"><div><div class="eyebrow">${esc(dateStr)}</div><h1>Kế hoạch hôm nay</h1></div>
          <div class="streak-chip ${streak ? "on" : ""}" title="Số ngày học liên tiếp">${ic("flame")}<b>${streak}</b><span>ngày liên tiếp</span></div></div>
        <div class="today-actions">${primary}</div>
        <div class="today-foot"><span class="small muted">Thói quen hôm nay: <b>${routineDone}/${DAILY_ROUTINE.length}</b> hoạt động</span><div class="routine-dots">${DAILY_ROUTINE.map((r) => `<span class="${routine[r.key] ? "on" : ""}" title="${esc(r.what)}"></span>`).join("")}</div></div>
      </section>`}

      ${cont && !fresh ? `<div class="mt">${Path.homeCard()}</div>` : ""}
      <div class="row between mt course-row"><h2 style="margin:0">Tiến độ</h2>
        <div class="segmented" role="tablist" aria-label="Chương trình">${[["hsk3", "HSK 3.0"], ["hsk2", "HSK 2.0"]].map(([k, v]) => `<button role="tab" aria-selected="${course === k}" class="${course === k ? "active" : ""}" data-course="${k}">${v}</button>`).join("")}</div></div>
      <div class="mt">${course === "hsk3" && window.H3V ? H3V.homeCard() : hsk2Progress}</div>

      ${fresh ? "" : `<div class="grid grid-3 mt stat-row">
        <div class="card stat"><div class="stat-value">${learnedWords}</div><div class="stat-label">từ trong bộ thẻ</div></div>
        <div class="card stat"><div class="stat-value green">${st.mature}</div><div class="stat-label">từ đã thuộc (≥ 21 ngày)</div></div>
        <div class="card stat"><div class="stat-value gold">${s.xp}</div><div class="stat-label">điểm kinh nghiệm</div></div>
      </div>`}

      <div class="grid grid-2 mt">
        <div class="card">
          <h3>Thói quen 30 phút mỗi ngày</h3>
          <div class="checklist">
            ${DAILY_ROUTINE.map((r) => `<label class="${routine[r.key] ? "done" : ""}"><input type="checkbox" disabled ${routine[r.key] ? "checked" : ""}><span style="flex:1"><b>${r.min} phút</b> · ${esc(r.what)}</span><a class="btn btn-sm" href="${r.route}">Mở ${ic("next")}</a></label>`).join("")}
          </div>
          <p class="small muted" style="margin:10px 0 0">Tự động đánh dấu khi xong từng hoạt động.</p>
        </div>
        <div class="card">
          <h3>Bộ thẻ ôn tập <span class="muted" style="font-weight:600">· ${st.total} thẻ</span></h3>
          <div class="row small"><span class="pill gold">Mới học ${st.learning}</span><span class="pill blue">Đang ôn ${st.young}</span><span class="pill green">Đã thuộc ${st.mature}</span></div>
          ${fresh ? "" : `<div class="forecast mt" aria-label="Dự báo số thẻ 7 ngày tới">${st.forecast.map((n, i) => { const mx = Math.max(1, ...st.forecast); return `<div title="${n} thẻ"><span style="height:${Math.round((n / mx) * 100)}%"></span><small>${i === 0 ? "Nay" : "+" + i}</small></div>`; }).join("")}</div>`}
          <p class="small muted" style="margin:10px 0 0">Thẻ viết đến hạn: <a href="#/write">${wdue}</a> · Bài đọc đã làm: <a href="#/read">${Object.keys(s.readings || {}).length}/${READINGS.length}</a></p>
        </div>
      </div>

      ${fresh ? "" : `<div class="card mt">
        <div class="row between"><h3 style="margin:0">Hoạt động 8 tuần gần đây</h3><a class="small" href="#/stats">Xem thống kê đầy đủ</a></div>
        <div class="heat mt">${days.join("")}</div>
      </div>`}

      <div class="grid grid-3 mt">
        <a class="card lesson-card" href="#/pinyin"><div class="lesson-icon">拼</div><div class="lesson-body"><div class="lesson-title">Pinyin</div><div class="lesson-meta">Thanh mẫu, vận mẫu, luyện nghe thanh điệu</div></div></a>
        <a class="card lesson-card" href="#/write"><div class="lesson-icon">写</div><div class="lesson-body"><div class="lesson-title">Luyện viết</div><div class="lesson-meta">Xem thứ tự nét, viết và kiểm tra từng nét</div></div></a>
        <a class="card lesson-card" href="#/speak"><div class="lesson-icon">说</div><div class="lesson-body"><div class="lesson-title">Luyện nói</div><div class="lesson-meta">Nghe câu mẫu, đọc theo, xem phần trăm khớp</div></div></a>
      </div>`;
    return {
      html,
      after(el) {
        el.querySelectorAll("[data-course]").forEach((b) => b.onclick = () => { s.settings.course = b.dataset.course; Store.save(); App.route(); });
      },
    };
  }

  // ---------- Lộ trình ----------
  function roadmap() {
    const s = Store.state;
    const lessonsDone = (from, to) => LESSONS.filter((l) => l.id >= from && l.id <= to).every((l) => s.completedLessons.includes(l.id));
    const doneFlags = ROADMAP.map((p) => p.doneWhen === "tones" ? s.toneDrill.total >= 20 : p.doneWhen === "srs" ? Object.keys(s.cards).length > 0 && Store.streakAlive() >= 3 : p.lessons ? lessonsDone(p.lessons[0], p.lessons[1]) : false);
    const html = `
      <h1>Lộ trình</h1>
      <p class="subtitle">Các giai đoạn học từ con số 0 đến HSK ${maxLevel()}, kèm thời gian tham khảo khi học 30–45 phút mỗi ngày. Tính từ lúc bắt đầu: HSK 1 (150 từ) 2–3 tháng, HSK 2 (300 từ) 5–6 tháng, HSK 3 (600 từ) 9–12 tháng, HSK 4 (1.200 từ) 18–24 tháng, HSK 5 (2.500 từ) 30–40 tháng.</p>
      <div class="tip">${ic("play")} Học theo từng bước: bài nhỏ 15–30 phút, có kiểm tra cuối bài, mở khóa dần. <a href="#/start">Vào Bắt đầu học</a></div>
      <div class="warn"><b>Nguyên tắc:</b> học đều 30 phút mỗi ngày, không dồn 4 giờ vào cuối tuần. Luyện kỹ thanh điệu, học từ kèm câu ví dụ, thời gian đầu không quá 10 từ mới mỗi ngày.</div>
      <div class="stack mt">
      ${ROADMAP.map((p, i) => `
        <div class="card phase ${doneFlags[i] ? "done" : ""}">
          <div class="phase-num">${doneFlags[i] ? "✓" : p.phase}</div>
          <div>
            <div class="row between"><h3 style="margin:0">${esc(p.title)}</h3><span class="pill">${esc(p.time)}</span></div>
            <p class="muted small" style="margin:6px 0">${esc(p.why)}</p>
            <ul>${p.tasks.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
            <a class="btn btn-sm mt" href="${p.link}">${esc(p.linkText)} ${ic("next")}</a>
          </div>
        </div>`).join("")}
      </div>
      <h2>Phương pháp học</h2>
      <div class="grid grid-2">
        <div class="card"><h3>Tham khảo từ các app</h3>
          <ul class="small">
            <li><b>HelloChinese:</b> bài học theo chủ đề, ngữ pháp ngắn kèm ví dụ, nhận dạng giọng nói, viết chữ theo nét.</li>
            <li><b>Anki, Hack Chinese:</b> ôn tập ngắt quãng theo từng từ (SM-2), chấm 4 mức, dự báo số thẻ.</li>
            <li><b>Skritter:</b> xem thứ tự nét và kiểm tra từng nét khi viết.</li>
            <li><b>Pleco:</b> từ điển tra nhanh, thêm thẳng vào bộ thẻ.</li>
            <li><b>Du Chinese, Migaku:</b> học từ trong câu, nghe nhiều lượt.</li>
            <li><b>HSK Lord:</b> kế hoạch học 30 phút mỗi ngày.</li>
          </ul></div>
        <div class="card"><h3>Cách học tại Nǐ hǎo</h3>
          <ul class="small">
            <li>Bài học xếp theo cấp HSK, có trang Pinyin và bài luyện nghe thanh điệu riêng.</li>
            <li>Mỗi từ có lịch ôn SRS riêng, không ôn lại theo cả bài.</li>
            <li>Bộ thẻ có sẵn theo bài học, không cần cài đặt hay tự tạo thẻ.</li>
            <li>Từ vựng kèm âm Hán Việt để đoán và nhớ nghĩa nhanh hơn.</li>
          </ul></div>
      </div>
      <h2>Nguồn học nên dùng kèm</h2>
      <div class="grid grid-2">${RESOURCES.map((r) => `<div class="card"><b><a href="${r.url}" target="_blank" rel="noopener">${esc(r.name)} ↗</a></b><p class="small muted" style="margin:4px 0 0">${esc(r.vi)}</p></div>`).join("")}</div>`;
    return { html };
  }

  // ---------- Pinyin Lab ----------
  function pinyin(tab = "tones") {
    const tabs = [["tones", "Thanh điệu"], ["initials", "Thanh mẫu (21)"], ["finals", "Vận mẫu (36)"], ["table", "Bảng âm tiết"], ["drill", "Luyện nghe thanh điệu"], ["pairs", "Âm dễ nhầm"]];
    let body = "";
    if (tab === "tones") {
      body = `<div class="grid grid-3">${PINYIN.tones.map((t) => `
        <div class="card tone-card"><div class="mark t${t.n}">${t.mark}</div>
          <svg viewBox="0 0 100 70"><line x1="5" y1="10" x2="5" y2="65" stroke="var(--border)"/><line x1="5" y1="65" x2="95" y2="65" stroke="var(--border)"/><path d="${t.path}" stroke="var(--tone${t.n})" stroke-width="4" fill="none" stroke-linecap="round"/></svg>
          <b>${esc(t.name)}</b><p class="small" style="margin:6px 0">${esc(t.desc)}</p><p class="small muted" style="margin:0 0 8px"><b>Cách đọc:</b> ${esc(t.vi)}</p>
          <div class="row center">${t.ex.map((e) => `<button class="btn btn-sm" data-say="${esc(e.split(" ")[1])}">${esc(e)}</button>`).join("")}</div>
        </div>`).join("")}</div>
        <h2>Quy tắc biến điệu</h2>
        <div class="grid grid-2">${PINYIN.toneRules.map((r) => `<div class="grammar"><div class="pattern">${esc(r.title)}</div><div class="small">${esc(r.body)}</div></div>`).join("")}</div>
        <div class="tip mt"><b>Mẹo:</b> Luyện thanh điệu theo cặp đối lập: thanh 2 (lên) với thanh 4 (xuống), thanh 1 (cao, bằng) với thanh 3 (trầm). Vừa đọc vừa đưa tay theo đường thanh điệu.</div>`;
    } else if (tab === "initials" || tab === "finals") {
      const list = PINYIN[tab];
      body = `<p class="muted small">Bấm vào ô để nghe. Bảng bên dưới ghi cách đọc so với tiếng Việt.</p>
        <div class="py-grid">${list.map((x) => `<div class="py-cell" data-say="${esc(x.ex.split(" ")[1] || x.ex)}"><div class="py">${esc(x.py)}</div><div class="hint">${esc(x.ex)}</div></div>`).join("")}</div>
        <table class="vocab-table mt"><thead><tr><th>${tab === "initials" ? "Thanh mẫu" : "Vận mẫu"}</th><th>Ví dụ</th><th>Cách đọc so với tiếng Việt</th></tr></thead><tbody>
        ${list.map((x) => `<tr><td class="py">${esc(x.py)}</td><td class="zh">${esc(x.ex)} ${speakBtn(x.ex.split(" ")[1] || x.ex)}</td><td class="small">${esc(x.vi)}</td></tr>`).join("")}</tbody></table>`;
    } else if (tab === "table") {
      body = `<p class="muted small">Mọi âm tiết tiếng Trung xếp theo phụ âm đầu, mỗi âm tiết 4 thanh (và thanh nhẹ nếu có trợ từ đọc nhẹ). Chữ ví dụ lấy từ từ vựng HSK.</p><div class="card" id="syl-box"></div>`;
    } else if (tab === "drill") {
      body = `<div class="card" id="drill"></div>`;
    } else {
      body = `<p class="muted small">Nghe lần lượt hai âm, chú ý chỗ khác nhau về bật hơi và vị trí lưỡi.</p>
        <div class="grid grid-2">${PINYIN.minimalPairs.map((p) => `<div class="card row between"><div class="row"><button class="btn zh" data-say="${esc(p.a.split(" ")[1])}">${esc(p.a)}</button><span class="muted">vs</span><button class="btn zh" data-say="${esc(p.b.split(" ")[1])}">${esc(p.b)}</button></div><span class="small muted">${esc(p.note)}</span></div>`).join("")}</div>`;
    }
    const html = `<h1>Pinyin</h1><p class="subtitle">Bảng pinyin, thanh điệu và bài luyện nghe, dùng kèm <a href="#/path/0">Giai đoạn 0 · Nhập môn</a>. Nên học 1–2 tuần, mỗi ngày 20 phút, trước khi học từ vựng.</p>
      <div class="tabs">${tabs.map(([k, v]) => `<button class="${k === tab ? "active" : ""}" data-tab="${k}">${v}</button>`).join("")}</div>${body}`;
    return {
      html,
      after(el) {
        el.querySelectorAll("[data-tab]").forEach((b) => b.onclick = () => (location.hash = "#/pinyin/" + b.dataset.tab));
        bindSpeak(el);
        if (tab === "drill") toneDrill(el.querySelector("#drill"));
        if (tab === "table" && window.Path) Path.syllableTable(el.querySelector("#syl-box"), { full: true });
      },
    };
  }

  function toneDrill(box) {
    let cur, streak = 0;
    function next() {
      const st = Store.state.toneDrill;
      const set = PINYIN.drill[Math.floor(Math.random() * PINYIN.drill.length)];
      const idx = Math.floor(Math.random() * 4);
      cur = { set, idx, answer: set[idx] };
      box.innerHTML = `<div class="quiz-q"><div class="prompt">Nghe và chọn đúng thanh điệu · Đúng ${st.correct}/${st.total} · Chuỗi ${streak}</div>
        <button class="btn btn-lg" id="play">${ic("volume")} Nghe lại</button>
        <div class="options mt">${set.map((s, i) => `<button class="option" data-i="${i}"><span class="t${i + 1}">${esc(s)}</span><br><small class="muted">thanh ${i + 1}</small></button>`).join("")}</div>
        <div id="fb"></div></div>`;
      box.querySelector("#play").onclick = () => TTS.speak(cur.answer, { rate: 0.7 });
      TTS.speak(cur.answer, { rate: 0.7 });
      box.querySelectorAll(".option").forEach((o) => o.onclick = () => {
        const i = +o.dataset.i; const ok = i === cur.idx;
        const st = Store.state.toneDrill; st.total++; if (ok) { st.correct++; streak++; Store.addXp(1); } else streak = 0;
        Store.save();
        box.querySelectorAll(".option").forEach((x) => { x.disabled = true; if (+x.dataset.i === cur.idx) x.classList.add("correct"); });
        if (!ok) o.classList.add("wrong");
        box.querySelector("#fb").innerHTML = `<div class="feedback ${ok ? "ok" : "bad"}">${ok ? "Chính xác!" : "Chưa đúng. Đáp án: " + esc(cur.answer) + " (thanh " + (cur.idx + 1) + ")"}</div><button class="btn btn-primary mt" id="nx">Câu tiếp ${ic("next")}</button>`;
        box.querySelector("#nx").onclick = next;
        box.querySelector("#nx").focus();
      });
    }
    next();
  }

  // ---------- Bộ thủ ----------
  function radicals() {
    const html = `<h1>Bộ thủ</h1><p class="subtitle">${RADICALS.length} bộ thủ thường gặp, giúp đoán nghĩa và nhớ mặt chữ dễ hơn. Bấm nút loa để nghe, nút bút để luyện viết.</p>
      <div class="grid grid-2">${RADICALS.map((r) => `<div class="card radical-card"><div class="r">${esc(r.r.split(" ")[0])}</div><div style="flex:1"><div><b>${esc(r.r)}</b> · <span class="t${toneOf(r.py)}">${esc(r.py)}</span> · <span class="hv">${esc(r.hv)}</span></div><div>${esc(r.vi)}</div><div class="exs">${esc(r.ex)}</div>${r.note ? `<div class="small muted">${esc(r.note)}</div>` : ""}</div><div class="stack">${speakBtn(r.r.split(" ")[0])}<a class="btn btn-icon btn-sm" href="#/write/${encodeURIComponent(r.r.split(" ")[0])}" title="Luyện viết" aria-label="Luyện viết">${ic("pen")}</a></div></div>`).join("")}</div>`;
    return { html, after: bindSpeak };
  }

  // ---------- Danh sách bài học ----------
  function lessons(levelArg) {
    if (levelArg === "h3" && window.H3V) return H3V.lessons();
    const s = Store.state;
    const stats = levelStats();
    const nextLesson = LESSONS.find((l) => !s.completedLessons.includes(l.id));
    const level = LEVELS[levelArg] ? +levelArg : nextLesson ? levelOfLesson(nextLesson) : maxLevel();
    const cur = stats.find((x) => x.level === level);
    const card = (l) => { const done = s.completedLessons.includes(l.id); const n = vocabByLesson(l.id).length; return `
        <a class="card lesson-card ${done ? "done" : ""}" href="#/lesson/${l.id}"><div class="lesson-icon">${done ? "✓" : l.icon}</div><div class="lesson-body"><div class="lesson-title">${lessonName(l)}: ${esc(l.title)}</div><div class="lesson-meta">${esc(l.sub)} · ${n} từ · ${l.grammar.length} ngữ pháp</div></div>${done ? `<span class="pill green">Xong</span>` : ""}</a>`; };
    const ls = LESSONS.filter((l) => levelOfLesson(l) === level);
    const reg = ls.filter((l) => !isBS(l)).map((l) => l.id), nBS = ls.length - reg.length;
    const range = reg.length ? `bài ${Math.min(...reg)}–${Math.max(...reg)}${nBS ? ` + ${nBS} bài bổ sung bản 2012` : ""}` : `${nBS} bài bổ sung bản 2012`;
    const html = `<h1>Bài học</h1><p class="subtitle">${LESSONS.length} bài từ HSK 1 đến HSK ${maxLevel()}, mỗi bài có 6–22 từ, 3–4 điểm ngữ pháp, một hội thoại và bài luyện tập. Đạt 70% bài luyện tập là hoàn thành, từ vựng tự động vào bộ thẻ ôn tập. Nên học lần lượt theo cấp, mỗi ngày một bài. Bài «Bổ sung 2012» ở cuối cấp dạy các từ được thêm vào danh sách HSK 2.0 bản sửa năm 2012.</p>
      <div class="tabs">${stats.map((x) => `<button class="${x.level === level ? "active" : ""}" data-level="${x.level}">${x.name} <span class="muted small">${x.done}/${x.lessons}</span></button>`).join("")}${window.H3 && H3.lessons.length ? `<button data-level="h3">HSK 3.0 · bổ sung <span class="muted small">${H3.lessons.filter((l) => s.completedLessons.includes(l.id)).length}/${H3.lessons.length}</span></button>` : ""}</div>
      ${cur ? `<div class="row between mb"><span class="small muted">${cur.name} · ${cur.words} từ · ${range}</span><span class="small muted">${cur.done}/${cur.lessons} bài xong</span></div><div class="progress mb"><span style="width:${(cur.done / cur.lessons) * 100}%"></span></div>` : ""}
      <div class="grid grid-2">${ls.map(card).join("")}</div>`;
    return { html, after(el) { el.querySelectorAll("[data-level]").forEach((b) => b.onclick = () => (location.hash = "#/lessons/" + b.dataset.level)); } };
  }

  // ---------- Một bài học ----------
  function lesson(id, tab = "vocab") {
    const L = LESSONS.find((l) => l.id === +id) || (window.H3 && H3.findLesson(id));
    if (!L) return notFound("Không tìm thấy bài học", "Bài này không tồn tại.", "#/lessons", "Xem danh sách bài học");
    const back = L.h3 ? "#/lessons/h3" : `#/lessons/${levelOfLesson(L)}`;
    const words = vocabByLesson(L.id);
    const done = Store.state.completedLessons.includes(L.id);
    const tabs = [["vocab", "Từ vựng"], ["grammar", "Ngữ pháp"], ["dialogue", "Hội thoại"], ["quiz", "Luyện tập"]];
    if (!tabs.some(([k]) => k === tab)) tab = "vocab";
    let body = "";
    if (tab === "vocab") {
      body = `<div class="row between mb"><span class="muted small">Bấm “Từ” hoặc “Câu” để nghe. Âm Hán Việt giúp đoán và nhớ nghĩa.</span><button class="btn btn-sm" id="play-all">${ic("volume")} Nghe tất cả</button></div>
        <table class="vocab-table"><thead><tr><th>Chữ</th><th>Pinyin</th><th>Hán Việt</th><th>Nghĩa</th><th>Ví dụ</th><th><span class="sr-only">Thao tác</span></th></tr></thead><tbody>
        ${words.map((w) => `<tr><td class="hz">${esc(w.hz)}</td><td class="py">${pyHtml(w.py)}</td><td class="hv">${esc(w.hv)}</td><td>${esc(w.vi)}<br><span class="small muted">${esc(w.pos)}</span></td><td class="small"><span class="zh">${esc(w.ex[0])}</span><br><span class="muted">${pyHtml(w.ex[1])}</span><br>${esc(w.ex[2])}</td><td><div class="stack word-actions">${speakBtn(w.hz, "btn btn-sm", "Từ")}${speakBtn(w.ex[0], "btn btn-sm", "Câu")}<a class="btn btn-sm" href="#/write/${encodeURIComponent(w.hz[0])}" title="Luyện viết chữ này">${ic("pen")}<span>Viết</span></a></div></td></tr>`).join("")}</tbody></table>`;
    } else if (tab === "grammar") {
      body = L.grammar.map((g) => `<div class="grammar"><div class="pattern">${esc(g.pattern)}</div><div class="small">${esc(g.vi)}</div><div class="ex">${sentenceHtml(g.ex[0], g.ex[1], g.ex[2])}</div></div>`).join("") + `<div class="tip"><b>Mẹo cho người Việt:</b> ${esc(L.tips)}</div>`;
    } else if (tab === "dialogue") {
      body = `<div class="row between mb"><span class="muted small">Nghe cả đoạn rồi đọc theo từng câu (shadowing). Ẩn pinyin và bản dịch khi đã quen.</span><div class="row"><button class="btn btn-sm" id="play-dialog">${ic("volume")} Nghe cả đoạn</button><button class="btn btn-sm" id="toggle-vi">Ẩn/hiện pinyin, dịch</button></div></div>
        <div id="dialog">${L.dialogue.map((d) => sentenceHtml(d[1], d[2], d[3], d[0])).join("")}</div>
        <h3>Câu mẫu</h3>${L.sentences.map((s) => sentenceHtml(s[0].replace(/ /g, ""), s[1], s[2])).join("")}`;
    } else {
      body = `<div id="quiz"></div>`;
    }
    const ti = tabs.findIndex((t) => t[0] === tab), prevTab = tabs[ti - 1], nextTab = tabs[ti + 1];
    const html = `<a href="${back}" class="backlink">${ic("back")} Danh sách bài học</a>
      <div class="row between"><div><div class="eyebrow">${L.h3 ? `${esc(L.label)} · HSK 3.0 cấp ${L.level}` : isBS(L) ? `${lessonName(L)} · HSK ${levelOfLesson(L)} (danh sách 2012)` : `Bài ${L.id}`}${done ? " · Đã hoàn thành" : ""}</div><h1>${esc(L.title)} <span class="zh-serif muted" style="font-weight:500">${esc(L.icon)}</span></h1><p class="subtitle">${esc(L.sub)}</p></div></div>
      <div class="card mb"><b>Mục tiêu:</b> ${L.goals.map((g) => `<span class="pill blue">${esc(g)}</span>`).join(" ")}</div>
      <div class="tabs">${tabs.map(([k, v]) => `<button class="${k === tab ? "active" : ""}" data-tab="${k}">${v}</button>`).join("")}</div>${body}
      ${tab === "quiz" ? "" : `<div class="lesson-nav">${prevTab ? `<a class="btn" href="#/lesson/${L.id}/${prevTab[0]}">${ic("back")} ${prevTab[1]}</a>` : `<a class="btn" href="${back}">${ic("back")} Danh sách</a>`}<a class="btn btn-primary" href="#/lesson/${L.id}/${nextTab[0]}">${nextTab[0] === "quiz" ? "Làm bài tập" : "Tiếp: " + nextTab[1]} ${ic("next")}</a></div>`}`;
    return {
      html,
      after(el) {
        el.querySelectorAll("[data-tab]").forEach((b) => b.onclick = () => (location.hash = `#/lesson/${L.id}/${b.dataset.tab}`));
        bindSpeak(el);
        const pa = el.querySelector("#play-all");
        if (pa) pa.onclick = () => TTS.speakAll(words.map((w) => w.hz), 400);
        const pd = el.querySelector("#play-dialog");
        if (pd) pd.onclick = () => TTS.speakAll(L.dialogue.map((d) => d[1]), 500);
        const tv = el.querySelector("#toggle-vi");
        if (tv) tv.onclick = () => el.querySelectorAll("#dialog .vi, #dialog .py").forEach((x) => x.classList.toggle("hidden"));
        if (tab === "quiz") quiz(el.querySelector("#quiz"), L, words);
      },
    };
  }

  // ---------- Bài luyện tập cuối bài ----------
  function quiz(box, L, words) {
    const all = VOCAB;
    const qs = [];
    words.forEach((w) => {
      const type = ["meaning", "reverse", "listen"][Math.floor(Math.random() * 3)];
      const pool = sample(vocabByLesson(L.id).length >= 4 ? vocabByLesson(L.id) : all, 3, w);
      // đáp án nhiễu không trùng chữ, nghĩa; câu nghe thì không đồng âm (他 / 她)
      const snd = (d) => d.py.normalize("NFC").toLowerCase().replace(/[\s'’]/g, "");
      const ok = (d) => d.hz !== w.hz && d.vi !== w.vi && (type !== "listen" || snd(d) !== snd(w));
      const ds = pool.filter(ok);
      while (ds.length < 3) { const d = sample(all, 1, w)[0]; if (!ds.includes(d) && ok(d)) ds.push(d); }
      qs.push({ type, w, opts: shuffle([w, ...ds]) });
    });
    shuffle(L.sentences).slice(0, 4).forEach((s) => qs.push({ type: "order", s }));
    const list = shuffle(qs);
    let i = 0, correct = 0; const results = [];

    function header() {
      return `<div class="quiz-progress">${list.map((_, k) => `<span class="${k < i ? (results[k] ? "ok" : "bad") : k === i ? "cur" : ""}"></span>`).join("")}</div>`;
    }
    function render() {
      if (i >= list.length) return finish();
      const q = list[i];
      let html = header();
      if (q.type === "order") {
        const tokens = q.s[0].split(" ");
        html += `<div class="quiz-q"><div class="prompt">Sắp xếp thành câu: <b>${esc(q.s[2])}</b></div><div class="sub">${pyHtml(q.s[1])}</div></div>
          <div class="tiles" id="answer"></div><p class="small muted center" style="margin:6px">Bấm vào từ để đưa lên hoặc bỏ xuống</p><div class="tiles" id="bank">${shuffle(tokens).map((t, k) => `<button class="tile" data-k="${k}">${esc(t)}</button>`).join("")}</div>
          <div class="row mt center"><button class="btn btn-primary" id="check">Kiểm tra</button></div><div id="fb"></div>`;
        box.innerHTML = html;
        const ans = box.querySelector("#answer"), bank = box.querySelector("#bank");
        box.querySelectorAll(".tile").forEach((t) => t.onclick = () => (t.parentElement === bank ? ans : bank).appendChild(t));
        box.querySelector("#check").onclick = () => {
          const got = Array.from(ans.children).map((t) => t.textContent).join(" ");
          grade(got === q.s[0] || (q.s[3] || []).includes(got), `${esc(q.s[0].replace(/ /g, ""))} · ${esc(q.s[1])}`, q.s[0].replace(/ /g, ""));
        };
      } else {
        const w = q.w;
        const prompt = q.type === "meaning" ? `<div class="prompt">Từ này nghĩa là gì?</div><div class="main">${esc(w.hz)}</div><div class="sub">${pyHtml(w.py)}</div>`
          : q.type === "reverse" ? `<div class="prompt">Chọn chữ Hán đúng</div><div class="main vi-text">${esc(w.vi)}</div><div class="sub hv">${esc(w.hv)}</div>`
          : `<div class="prompt">Nghe và chọn từ đúng</div><button class="btn btn-lg" id="play">${ic("volume")} Nghe</button>`;
        html += `<div class="quiz-q">${prompt}</div><div class="options">${q.opts.map((o, k) => `<button class="option ${q.type === "meaning" ? "vi-text" : ""}" data-k="${k}">${q.type === "meaning" ? esc(o.vi) : esc(o.hz)}${q.type === "listen" ? "" : ""}</button>`).join("")}</div><div id="fb"></div>`;
        box.innerHTML = html;
        if (q.type === "listen") { box.querySelector("#play").onclick = () => TTS.speak(w.hz); TTS.speak(w.hz); }
        box.querySelectorAll(".option").forEach((o) => o.onclick = () => {
          const ok = q.opts[+o.dataset.k] === w;
          box.querySelectorAll(".option").forEach((x) => { x.disabled = true; if (q.opts[+x.dataset.k] === w) x.classList.add("correct"); });
          if (!ok) o.classList.add("wrong");
          grade(ok, `${esc(w.hz)} · ${esc(w.py)} · ${esc(w.vi)}`, w.hz);
        });
      }
    }
    function grade(ok, answerHtml, say) {
      results[i] = ok; if (ok) correct++;
      if (say) TTS.speak(say);
      const fb = box.querySelector("#fb");
      fb.innerHTML = `<div class="feedback ${ok ? "ok" : "bad"}">${ok ? "Chính xác!" : "Chưa đúng."} Đáp án: ${answerHtml}</div><div class="center mt"><button class="btn btn-primary" id="nx">${i + 1 < list.length ? `Câu tiếp ${ic("next")}` : "Xem kết quả"}</button></div>`;
      box.querySelector("#check") && (box.querySelector("#check").disabled = true);
      fb.querySelector("#nx").onclick = () => { i++; render(); };
      fb.querySelector("#nx").focus();
    }
    function finish() {
      const pct = Math.round((correct / list.length) * 100);
      const pass = pct >= 70;
      const s = Store.state;
      let added = 0;
      if (pass) {
        if (!s.completedLessons.includes(L.id)) { s.completedLessons.push(L.id); Store.logToday("lessons", 1); Store.addXp(20); }
        added = SRS.addWords(words.map((w) => w.id));
        WSRS.addWords(words.filter((w) => /^[一-鿿]+$/.test(w.hz)).map((w) => w.id));
        Store.addXp(correct);
        Store.markRoutine("lesson");
        Store.save();
        App.updateBadge();
      }
      box.innerHTML = `<div class="card center"><div class="result-ic ${pass ? "ok" : ""}">${ic(pass ? "trophy" : "repeat")}</div><h2 style="margin:6px 0">${pct}% · ${correct}/${list.length} câu đúng</h2>
        <p class="muted">${pass ? `Hoàn thành ${esc(lessonName(L))}.${added ? ` Đã thêm ${added} từ mới vào bộ thẻ ôn tập và bộ thẻ viết.` : ""}${READINGS.find((r) => r.after === L.id) ? ` Đã mở bài đọc mới: <a href="#/read/${READINGS.find((r) => r.after === L.id).id}">đọc ngay</a>.` : ""}` : "Cần đạt 70% để hoàn thành bài. Xem lại từ vựng rồi làm lại."}</p>
        <div class="row center"><button class="btn" id="again">Làm lại</button>${pass ? `<a class="btn btn-primary" href="#/review">Ôn tập ngay</a>${L.h3 ? (H3.lessons[L.no] ? `<a class="btn" href="#/lesson/${H3.lessons[L.no].id}">Bài bổ sung ${L.no + 1} ${ic("next")}</a>` : "") : nextLessonOf(L) ? `<a class="btn" href="#/lesson/${nextLessonOf(L).id}">${lessonName(nextLessonOf(L))} ${ic("next")}</a>` : ""}` : `<a class="btn btn-primary" href="#/lesson/${L.id}/vocab">Xem lại từ vựng</a>`}</div></div>`;
      box.querySelector("#again").onclick = () => quiz(box, L, words);
    }
    render();
  }

  // ---------- Ôn tập SRS ----------
  const stripTone = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/v/gi, "u").replace(/[\s'’\-\d]/g, "").toLowerCase(); // ü đã thành u; bàn phím gõ ü bằng v (nver = nǚ'ér)
  const sylsOf = (py) => py.match(SYL) || [py];
  const TONE_MARKS = ["ā", "á", "ǎ", "à", "a"];

  function review() {
    const html = `<h1>Ôn tập</h1><p class="subtitle">Ôn từ vựng theo lịch SRS, mỗi ngày chỉ hiện các thẻ đến hạn.</p><details class="hint"><summary>${ic("info")}Cách dùng và phím tắt</summary>Lịch ôn theo thuật toán SM-2 (như Anki). Đổi kiểu thẻ ở ô Mặt trước: <b>Câu</b> che từ trong câu ví dụ (nhớ bền hơn từ rời), <b>Gõ pinyin</b> và <b>Thanh điệu</b> phải trả lời trước, trả lời sai chỉ chấm được Quên hoặc Khó. Phím tắt: <span class="kbd">Space</span> lật, <span class="kbd">1</span>–<span class="kbd">4</span> chấm, <span class="kbd">Enter</span> kiểm tra.</details><div id="rv"></div>`;
    return {
      html,
      after(el) {
        const box = el.querySelector("#rv");
        let queue = shuffle(SRS.dueIds());
        let front = Store.state.settings.reviewFront || "hz", flipped = false, doneCount = 0, answer = null; // answer: { ok, text }
        let tones = [];
        const st = SRS.stats();
        if (st.total === 0) { box.innerHTML = `<div class="card center empty"><div class="big-ic">${ic("repeat")}</div><h2>Chưa có thẻ nào</h2><p class="muted">Hoàn thành bài học đầu tiên để có thẻ ôn.</p><a class="btn btn-primary" href="#/lesson/1">Học Bài 1</a></div>`; return; }
        const MODES = [["hz", "Chữ Hán"], ["vi", "Tiếng Việt"], ["audio", "Nghe"], ["cloze", "Câu"], ["type", "Gõ pinyin"], ["tone", "Thanh điệu"]];
        const canCloze = (w) => w.ex && w.ex[0] && w.ex[0].includes(w.hz) && w.ex[0].replace(w.hz, "").replace(/[，。！？、,.!?\s]/g, "").length >= 2;

        function render() {
          App.setFocus(queue.length > 0);
          if (!queue.length) {
            Store.markRoutine("review");
            const s2 = SRS.stats(), hard = SRS.hardest(8).map(vocabById).filter(Boolean);
            box.innerHTML = `<div class="card center"><div class="result-ic ok">${ic("check")}</div><h2 style="margin:6px 0">${doneCount ? `Đã ôn ${doneCount} thẻ` : "Hết thẻ đến hạn"}</h2><p class="muted">Bộ thẻ: ${s2.total} từ · Ngày mai: ${s2.forecast[1]} thẻ · 7 ngày tới: ${s2.forecast.reduce((a, b) => a + b, 0)} thẻ</p>
              <div class="row center"><a class="btn btn-primary" href="#/lessons">Học bài mới</a><button class="btn" id="extra">Ôn thêm 10 thẻ bất kỳ</button>${WSRS.dueIds().length ? `<a class="btn" href="#/write">${ic("pen")} ${WSRS.dueIds().length} thẻ viết đến hạn</a>` : ""}</div></div>
              ${hard.length ? `<div class="card mt"><h3>Từ hay quên nhất</h3><div class="row">${hard.map((w) => `<span class="pill red zh" title="${esc(w.vi)}">${esc(w.hz)} ${esc(w.py)} · quên ${Store.state.cards[w.id].lapses} lần</span>`).join("")}</div><button class="btn btn-sm mt" id="hardbtn">Ôn các từ này</button></div>` : ""}`;
            box.querySelector("#extra").onclick = () => { queue = shuffle(SRS.allIds()).slice(0, 10); render(); };
            const hb = box.querySelector("#hardbtn"); if (hb) hb.onclick = () => { queue = shuffle(SRS.hardest(8)); render(); };
            return;
          }
          const id = queue[0], w = vocabById(id);
          if (!w) { queue.shift(); return render(); }
          const mode = front === "cloze" && !canCloze(w) ? "hz" : front;
          box.innerHTML = `<div class="rv-bar"><span class="pill">Còn ${queue.length} thẻ</span><span class="rv-front"><label for="rv-front">Mặt trước</label><select id="rv-front">${MODES.map(([k, v]) => `<option value="${k}" ${front === k ? "selected" : ""}>${v}</option>`).join("")}</select></span></div>
            <div class="card flashcard" id="fc">${cardFace(w, mode)}</div>
            <div id="grades">${flipped ? gradeBtns(id) + `<p class="swipe-tip small muted">Vuốt phải: Tốt, vuốt trái: Quên</p>` : ["type", "tone"].includes(mode) ? "" : `<button class="btn btn-primary btn-block btn-lg mt" id="flip">Lật thẻ (Space)</button>`}</div>`;
          box.querySelector("#rv-front").onchange = (e) => { front = e.target.value; Store.state.settings.reviewFront = front; Store.save(); flipped = false; answer = null; tones = []; render(); };
          if (!["type", "tone"].includes(mode)) box.querySelector("#fc").onclick = (e) => { if (!flipped && !e.target.closest("button, a") && !swiped) { revealByTap = true; flip(w); } };
          const fcEl = box.querySelector("#fc");
          if (flipped) { if (revealByTap) fcEl.classList.add("reveal"); revealByTap = false; swipeCard(fcEl); }
          const fl = box.querySelector("#flip"); if (fl) fl.onclick = () => flip(w);
          bindSpeak(box);
          box.querySelectorAll("[data-grade]").forEach((b) => b.onclick = () => doGrade(+b.dataset.grade));
          if (mode === "audio" && !flipped) TTS.speak(w.hz);
          // gõ pinyin
          const inp = box.querySelector("#pyin");
          if (inp) { inp.focus(); inp.onkeydown = (e) => { if (e.key === "Enter") checkTyped(w, inp.value); }; box.querySelector("#pycheck").onclick = () => checkTyped(w, inp.value); }
          // chọn thanh điệu
          box.querySelectorAll("[data-tone]").forEach((b) => b.onclick = () => { tones.push(+b.dataset.tone); const n = sylsOf(w.py).length; if (tones.length >= n) checkTones(w); else render(); });
          const undo = box.querySelector("#toneundo"); if (undo) undo.onclick = () => { tones.pop(); render(); };
        }
        function flip(w) { flipped = true; render(); TTS.speak(w.hz); }

        // Vuốt thẻ đã lật: phải = Tốt, trái = Quên. Khi kéo, thẻ bám theo ngón tay 1:1;
        // thả ra thì chấm nếu kéo đủ xa (35% bề rộng) hoặc vuốt nhanh, không thì thẻ bật về chỗ cũ.
        let swiped = false, revealByTap = false;
        const calm = matchMedia("(prefers-reduced-motion: reduce)");
        function swipeCard(card) {
          const lockedRight = answer && !answer.ok;          // trả lời sai thì không được chấm Tốt
          const hint = document.createElement("div"); hint.className = "swipe-hint"; hint.setAttribute("aria-hidden", "true");
          card.appendChild(hint);
          let g = null;
          card.addEventListener("pointerdown", (e) => {
            if (g || e.button > 0 || e.target.closest("button, a, input")) return;
            g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, on: false, w: card.offsetWidth, lastX: e.clientX, lastT: performance.now(), v: 0 };
          });
          card.addEventListener("pointermove", (e) => {
            if (!g || e.pointerId !== g.id) return;
            const dx = e.clientX - g.x, dy = e.clientY - g.y;
            if (!g.on) {
              if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { g = null; return; }   // đang cuộn dọc: nhường cho trình duyệt
              if (Math.abs(dx) < 8) return;
              g.on = true; swiped = true; try { card.setPointerCapture(g.id); } catch (err) {}
              card.classList.add("dragging");
            }
            const now = performance.now();
            g.v = (e.clientX - g.lastX) / Math.max(1, now - g.lastT); g.lastX = e.clientX; g.lastT = now;
            // bên không được phép: kéo có lực cản
            g.dx = dx > 0 && lockedRight ? dx * 0.25 : dx;
            card.style.transform = `translate3d(${g.dx}px,0,0) rotate(${g.dx / 24}deg)`;
            const p = Math.min(1, Math.abs(g.dx) / (g.w * 0.35));
            hint.textContent = g.dx > 0 ? (lockedRight ? "" : "Tốt") : "Quên";
            hint.className = `swipe-hint ${g.dx > 0 ? "good" : "bad"}`;
            hint.style.opacity = p;
          });
          const end = (e) => {
            if (!g || e.pointerId !== g.id) return;
            const st = g; g = null;
            if (!st.on) return;
            card.classList.remove("dragging");
            const dir = Math.sign(st.dx), far = Math.abs(st.dx) > st.w * 0.35, fast = Math.abs(st.v) > 0.5 && Math.sign(st.v) === dir;
            const ok = (far || fast) && !(dir > 0 && lockedRight) && e.type !== "pointercancel";
            setTimeout(() => (swiped = false), 0);
            if (!ok) { // bật về nhanh
              card.style.transition = "transform 220ms cubic-bezier(0.23, 1, 0.32, 1)"; card.style.transform = ""; hint.style.transition = "opacity 160ms"; hint.style.opacity = 0;
              setTimeout(() => { card.style.transition = ""; hint.style.transition = ""; }, 240);
              return;
            }
            const grade = dir > 0 ? 3 : 1;
            if (calm.matches) return doGrade(grade);
            card.style.transition = "transform 200ms cubic-bezier(0.23, 1, 0.32, 1), opacity 200ms";
            card.style.transform = `translate3d(${dir * (st.w + 80)}px,0,0) rotate(${dir * 12}deg)`; card.style.opacity = 0;
            setTimeout(() => doGrade(grade), 180);
          };
          card.addEventListener("pointerup", end);
          card.addEventListener("pointercancel", end);
        }
        function checkTyped(w, val) {
          const ok = stripTone(val) === stripTone(w.py);
          answer = { ok, text: val };
          flip(w);
        }
        function checkTones(w) {
          const want = sylsOf(w.py).map(toneOf);
          const ok = want.every((t, i) => t === tones[i]);
          answer = { ok, text: tones.map((t) => t === 5 ? "nhẹ" : t).join("-"), want: want.map((t) => t === 5 ? "nhẹ" : t).join("-") };
          flip(w);
        }
        function clozeHtml(w) {
          const parts = w.ex[0].split(w.hz);
          return parts.map(esc).join(`<span style="color:var(--primary);letter-spacing:2px">＿＿</span>`);
        }
        function cardFace(w, mode) {
          if (!flipped) {
            if (mode === "hz") return `<div class="hz">${esc(w.hz)}</div><p class="muted small">Nhớ cách đọc và nghĩa, rồi lật thẻ</p>`;
            if (mode === "vi") return `<div class="vi" style="font-size:1.8rem;font-weight:700">${esc(w.vi)}</div><div class="hv">${esc(w.hv)}</div><p class="muted small">Nhớ chữ Hán và cách đọc, rồi lật thẻ</p>`;
            if (mode === "audio") return `<div class="big-ic">${ic("volume")}</div>${speakBtn(w.hz, "btn", "Nghe lại")}<p class="muted small">Nghe và nhớ chữ, nghĩa, rồi lật thẻ</p>`;
            if (mode === "cloze") return `<div class="zh" style="font-size:2rem;font-weight:500;line-height:1.5">${clozeHtml(w)}</div><div class="muted" style="margin-top:8px">${esc(w.ex[2])}</div><p class="muted small">Từ nào điền vào chỗ trống? Nhớ chữ và cách đọc, rồi lật thẻ</p>`;
            if (mode === "type") return `<div class="hz">${esc(w.hz)}</div><p class="muted small" style="margin:6px 0">Gõ pinyin không dấu (có thể thêm số thanh: ni3hao3)</p><div class="row center"><input class="search" id="pyin" style="max-width:260px;text-align:center;font-size:1.2rem" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="nihao"><button class="btn btn-primary" id="pycheck">Kiểm tra</button></div>`;
            if (mode === "tone") {
              const syls = sylsOf(w.py), n = syls.length;
              return `<div class="hz">${esc(w.hz)}</div><div class="row center" style="margin:8px 0;font-size:1.4rem;font-weight:600">${syls.map((s, i) => `<span class="pill ${i === tones.length ? "red" : tones[i] ? "green" : ""}" style="font-size:1.1rem">${esc(stripTone(s))}${tones[i] ? " · " + (tones[i] === 5 ? "nhẹ" : tones[i]) : ""}</span>`).join("")}</div><p class="muted small">Chọn thanh điệu cho âm tiết ${tones.length + 1}/${n}</p><div class="row center">${TONE_MARKS.map((m, i) => `<button class="btn btn-lg t${i + 1}" data-tone="${i + 1}" style="font-size:1.4rem;min-width:60px">${m}<br><small>${i === 4 ? "nhẹ" : i + 1}</small></button>`).join("")}</div>${tones.length ? `<button class="btn btn-sm btn-ghost mt" id="toneundo">Chọn lại</button>` : ""}`;
            }
          }
          const fb = answer ? `<div class="feedback ${answer.ok ? "ok" : "bad"}" style="margin-bottom:10px">${answer.ok ? "Chính xác!" : "Chưa đúng."} Đã trả lời: <b>${esc(answer.text || "(trống)")}</b>${answer.want && !answer.ok ? ` · Đáp án: <b>${esc(answer.want)}</b>` : ""}</div>` : "";
          return `${fb}<div class="hz">${esc(w.hz)}</div><div class="py">${pyHtml(w.py)}</div><div class="vi">${esc(w.vi)}</div>${w.hv ? `<div class="hv">${esc(w.hv)}</div>` : ""}<div class="ex"><span class="zh">${esc(w.ex[0])}</span> · ${pyHtml(w.ex[1])}<br>${esc(w.ex[2])}</div><div class="mt">${speakBtn(w.hz, "btn btn-sm", "Từ")} ${speakBtn(w.ex[0], "btn btn-sm", "Câu")} <a class="btn btn-sm" href="#/write/${encodeURIComponent(w.hz[0])}">${ic("pen")}<span>Viết</span></a></div>`;
        }
        function gradeBtns(id) {
          // Trả lời sai thì chỉ được chấm Quên/Khó; đúng thì gợi ý Tốt
          const lock = answer && !answer.ok;
          const sug = answer ? (answer.ok ? 3 : 1) : 0;
          return `<div class="grade-btns"><button class="btn g1 ${sug === 1 ? "btn-primary" : ""}" data-grade="1">Quên<small>${SRS.preview(id, 1)} · 1</small></button><button class="btn g2" data-grade="2">Khó<small>${SRS.preview(id, 2)} · 2</small></button><button class="btn g3 ${sug === 3 ? "btn-primary" : ""}" data-grade="3" ${lock ? "disabled" : ""}>Tốt<small>${SRS.preview(id, 3)} · 3</small></button><button class="btn g4" data-grade="4" ${lock ? "disabled" : ""}>Dễ<small>${SRS.preview(id, 4)} · 4</small></button></div>${lock ? `<p class="small muted center" style="margin:6px 0 0">Trả lời sai, chỉ chấm được Quên hoặc Khó.</p>` : ""}`;
        }
        function doGrade(g) {
          if (answer && !answer.ok && g > 2) return;
          const id = queue.shift();
          SRS.review(id, g);
          if (g === 1) queue.push(id); // học lại trong phiên
          doneCount++; flipped = false; answer = null; tones = []; App.updateBadge(); render();
        }
        App.keyHandler = (e) => {
          if (e.target.tagName === "INPUT") return;
          if (e.code === "Space") { e.preventDefault(); if (!flipped && queue.length && !["type", "tone"].includes(front)) flip(vocabById(queue[0])); }
          else if (flipped && ["1", "2", "3", "4"].includes(e.key)) flashGrade(box, +e.key, () => doGrade(+e.key));
          else if (!flipped && front === "tone" && ["1", "2", "3", "4", "5"].includes(e.key)) { const w = vocabById(queue[0]); tones.push(+e.key); if (tones.length >= sylsOf(w.py).length) checkTones(w); else render(); }
        };
        render();
      },
    };
  }

  // ---------- Luyện viết ----------
  const WRITER_OPTS = () => { const dark = document.documentElement.dataset.theme === "dark"; return { strokeColor: dark ? "#f1ebe3" : "#1f1a17", outlineColor: dark ? "#3a322a" : "#e6ddd1", drawingColor: "#c0392b", highlightColor: "#d4a017", drawingWidth: 6 }; };
  const STROKE_RULES = `<h3>Quy tắc thứ tự nét</h3><ul class="small"><li>Ngang trước, sổ sau (十)</li><li>Phẩy trước, mác sau (人)</li><li>Trên trước, dưới sau (三)</li><li>Trái trước, phải sau (你)</li><li>Ngoài trước, trong sau (月)</li><li>Vào nhà rồi mới đóng cửa (国): nét bao ngoài trước, nét trong, rồi đóng đáy</li><li>Giữa trước, hai bên sau (小)</li></ul>`;

  // #/write → ôn viết SRS; #/write/free[/chữ] hoặc #/write/<chữ> → luyện tự do
  function write(a, b) {
    const tab = !a || a === "srs" ? "srs" : "free";
    const ch = a === "free" ? b : a === "srs" ? undefined : a;
    const wst = WSRS.stats();
    const tabs = `<div class="tabs"><button class="${tab === "srs" ? "active" : ""}" data-wtab="srs">Ôn viết theo lịch <span class="badge ${wst.due ? "" : "zero"}">${wst.due}</span></button><button class="${tab === "free" ? "active" : ""}" data-wtab="free">Luyện từng chữ</button></div>`;
    const r = tab === "srs" ? writeSRS() : writeFree(ch);
    return {
      html: `<h1>Luyện viết</h1><p class="subtitle">Viết chữ Hán từ trí nhớ theo lịch ôn riêng, chấm theo số lần viết sai nét. Từ đã học tự động vào bộ thẻ viết, nên viết 5–10 từ mỗi ngày.</p>${tabs}${r.html}`,
      after(el) {
        el.querySelectorAll("[data-wtab]").forEach((x) => x.onclick = () => (location.hash = x.dataset.wtab === "srs" ? "#/write" : "#/write/free"));
        if (!window.HanziWriter) { toast("Không tải được dữ liệu nét chữ, cần có mạng", { type: "error" }); return; }
        r.after(el);
      },
    };
  }

  function writeSRS() {
    const st = WSRS.stats();
    if (st.total === 0) {
      const learned = SRS.allIds().filter((id) => { const w = vocabById(id); return w && /^[一-鿿]+$/.test(w.hz); });
      return { html: `<div class="card center empty"><div class="big-ic">${ic("pen")}</div><h2>Chưa có thẻ viết</h2><p class="muted">Từ vựng tự động vào bộ thẻ viết khi hoàn thành bài học.</p>${learned.length ? `<button class="btn btn-primary" id="seed">Thêm ${learned.length} từ đã học vào bộ thẻ viết</button>` : `<a class="btn btn-primary" href="#/lesson/1">Học Bài 1</a>`}</div>`, after(el) { const s = el.querySelector("#seed"); if (s) s.onclick = () => { WSRS.addWords(learned); toast(`Đã thêm ${learned.length} từ vào bộ thẻ viết`); App.route(); }; } };
    }
    return {
      html: `<div id="wsrs"></div>`,
      after(el) {
        const box = el.querySelector("#wsrs");
        let queue = shuffle(WSRS.dueIds()), done = 0;
        let writers = [], idx = 0, mistakes = 0, hinted = false, finished = false;
        function render() {
          App.setFocus(queue.length > 0);
          if (!queue.length) {
            Store.markRoutine("write");
            const s2 = WSRS.stats();
            box.innerHTML = `<div class="card center"><div class="big-ic">${ic("pen")}</div><h2 style="margin:6px 0">${done ? `Đã viết ${done} từ` : "Hết thẻ viết đến hạn"}</h2><p class="muted">Bộ thẻ viết: ${s2.total} từ · Ngày mai: ${s2.forecast[1]} thẻ · 7 ngày tới: ${s2.forecast.reduce((x, y) => x + y, 0)} thẻ</p><div class="row center"><button class="btn" id="extra">Viết thêm 5 từ bất kỳ</button><a class="btn" href="#/write/free">Luyện từng chữ</a></div></div>`;
            box.querySelector("#extra").onclick = () => { queue = shuffle(WSRS.allIds()).slice(0, 5); render(); };
            return;
          }
          const id = queue[0], w = vocabById(id);
          if (!w) { queue.shift(); return render(); }
          const chars = w.hz.split(""), size = chars.length === 1 ? 240 : chars.length === 2 ? 190 : 150;
          idx = 0; mistakes = 0; hinted = false; finished = false; writers = [];
          box.innerHTML = `<div class="row between mb"><span class="pill">Còn ${queue.length} thẻ viết</span><span class="small muted">Từ ${chars.length} chữ · viết lần lượt từng chữ</span></div>
            <div class="card center"><div style="font-size:1.6rem;font-weight:700">${pyHtml(w.py)}</div><div class="muted">${esc(w.vi)} ${w.hv ? `<span class="hv">${esc(w.hv)}</span>` : ""}</div>
              <div class="row mt center" style="gap:12px">${chars.map((c, i) => `<div class="writer-target" id="wt${i}" style="width:${size}px;height:${size}px;${i === 0 ? "border-color:var(--text)" : ""}"></div>`).join("")}</div>
              <p class="small muted" id="wmsg" style="min-height:1.4em;margin:10px 0 4px">Viết chữ 1/${chars.length} từ trí nhớ, đúng thứ tự nét</p>
              <div class="row center"><button class="btn btn-sm" id="hint">${ic("info")} Gợi ý nét (tính là Khó)</button><button class="btn btn-sm" id="reveal">${ic("read")} Xem đáp án (tính là Quên)</button>${speakBtn(w.hz, "btn btn-sm")}</div>
              <div id="wgrades"></div></div>`;
          bindSpeak(box);
          writers = chars.map((c, i) => HanziWriter.create("wt" + i, c, Object.assign({ width: size, height: size, padding: 10, showCharacter: false, showOutline: false, showHintAfterMisses: 3, strokeAnimationSpeed: 1 }, WRITER_OPTS())));
          box.querySelector("#hint").onclick = () => { hinted = true; writers[idx].showOutline(); box.querySelector("#wmsg").innerHTML = `Đã hiện khung chữ ${idx + 1}, viết theo khung.`; };
          box.querySelector("#reveal").onclick = () => { hinted = true; mistakes += 10; writers.forEach((wr) => { wr.cancelQuiz(); wr.showCharacter(); }); finish(w, true); };
          startQuiz(w, chars);
        }
        function startQuiz(w, chars) {
          const msg = box.querySelector("#wmsg");
          chars.forEach((c, i) => box.querySelector("#wt" + i).style.borderColor = i === idx ? "var(--text)" : "var(--border)");
          writers[idx].quiz({
            onMistake: (d) => { mistakes++; msg.innerHTML = `Chữ ${idx + 1}: nét ${d.strokeNum + 1} chưa đúng (${d.mistakesOnStroke} lần)`; },
            onCorrectStroke: (d) => { msg.innerHTML = `Chữ ${idx + 1}: đúng nét ${d.strokeNum + 1}, còn ${d.strokesRemaining} nét`; },
            onComplete: () => { idx++; if (idx < chars.length) { msg.innerHTML = `Đúng. Viết tiếp chữ ${idx + 1}/${chars.length}`; startQuiz(w, chars); } else finish(w, false); },
          });
        }
        function finish(w, revealed) {
          if (finished) return; finished = true;
          const id = queue[0];
          const sug = revealed ? 1 : mistakes === 0 ? 4 : mistakes <= 2 ? 3 : mistakes <= 5 ? 2 : 1;
          const maxAllowed = revealed ? 1 : hinted ? 2 : 4;
          box.querySelector("#wmsg").innerHTML = `${revealed ? "Đã xem đáp án." : `Viết xong <b class="zh">${esc(w.hz)}</b>, sai ${mistakes} lần${hinted ? " (có gợi ý)" : ""}.`} Nên chấm: <b>${["", "Quên", "Khó", "Tốt", "Dễ"][sug]}</b>`;
          box.querySelector("#wgrades").innerHTML = `<div class="grade-btns"><button class="btn g1 ${sug === 1 ? "btn-primary" : ""}" data-grade="1">Quên<small>${WSRS.preview(id, 1)} · 1</small></button><button class="btn g2 ${sug === 2 ? "btn-primary" : ""}" data-grade="2" ${maxAllowed < 2 ? "disabled" : ""}>Khó<small>${WSRS.preview(id, 2)} · 2</small></button><button class="btn g3 ${sug === 3 ? "btn-primary" : ""}" data-grade="3" ${maxAllowed < 3 ? "disabled" : ""}>Tốt<small>${WSRS.preview(id, 3)} · 3</small></button><button class="btn g4 ${sug === 4 ? "btn-primary" : ""}" data-grade="4" ${maxAllowed < 4 ? "disabled" : ""}>Dễ<small>${WSRS.preview(id, 4)} · 4</small></button></div>`;
          box.querySelectorAll("[data-grade]").forEach((b) => b.onclick = () => grade(+b.dataset.grade, maxAllowed));
          App.keyHandler = (e) => { if (["1", "2", "3", "4"].includes(e.key)) flashGrade(box, +e.key, () => grade(+e.key, maxAllowed)); };
          TTS.speak(w.hz);
        }
        function grade(g, maxAllowed) {
          if (g > maxAllowed) return;
          const id = queue.shift();
          WSRS.review(id, g);
          if (g === 1) queue.push(id);
          done++; App.keyHandler = null; render();
        }
        render();
      },
    };
  }

  function writeFree(ch) {
    const learned = SRS.allIds().map(vocabById).filter(Boolean);
    const pool = (learned.length ? learned : vocabByLesson(1)).flatMap((w) => w.hz.split("")).filter((c, i, a) => a.indexOf(c) === i && /[一-鿿]/.test(c));
    const target = ch ? decodeURIComponent(ch) : pool[0];
    const info = VOCAB.find((w) => w.hz === target) || VOCAB.find((w) => w.hz.includes(target));
    const rad = RADICALS.find((r) => r.r.split(" ")[0] === target);
    const html = `<div class="writer-wrap">
        <div class="card writer-box"><div class="big-zh" style="font-size:2rem;margin-bottom:6px">${esc(target)} ${info ? `<span class="muted" style="font-size:1rem">${pyHtml(info.py)} · ${esc(info.vi)}</span>` : rad ? `<span class="muted" style="font-size:1rem">${esc(rad.py)} · ${esc(rad.hv)} · ${esc(rad.vi)}</span>` : ""}</div>
          <div class="writer-target" id="writer"></div>
          <div class="row mt center"><button class="btn" id="anim">${ic("play")} Xem nét</button><button class="btn btn-primary" id="quiz">${ic("pen")} Tự viết</button>${speakBtn(target, "btn")}${info && !WSRS.has(info.id) ? `<button class="btn" id="addw" title="Thêm từ ${esc(info.hz)} vào bộ thẻ viết">+ Thẻ viết</button>` : ""}</div>
          <p class="small muted center" id="wmsg" style="min-height:1.4em;margin:8px 0 0">Nét: <span id="stroke-count">–</span></p></div>
        <div class="card"><h3>${learned.length ? "Chữ đã học" : "Chữ trong Bài 1"}</h3><div class="char-picker">${pool.map((c) => `<button class="${c === target ? "active" : ""}" data-ch="${esc(c)}">${esc(c)}</button>`).join("")}</div>${STROKE_RULES}</div>
      </div>`;
    return {
      html,
      after(el) {
        bindSpeak(el);
        el.querySelectorAll("[data-ch]").forEach((b) => b.onclick = () => (location.hash = "#/write/free/" + encodeURIComponent(b.dataset.ch)));
        const addw = el.querySelector("#addw"); if (addw) addw.onclick = () => { WSRS.addWords([info.id]); toast("Đã thêm vào bộ thẻ viết"); addw.remove(); };
        let writer;
        try {
          writer = HanziWriter.create("writer", target, Object.assign({ width: 258, height: 258, padding: 14, showOutline: true, strokeAnimationSpeed: 1, delayBetweenStrokes: 250,
            onLoadCharDataSuccess: (d) => { el.querySelector("#stroke-count").textContent = d.strokes.length; },
            onLoadCharDataError: () => { el.querySelector("#wmsg").textContent = "Chưa có dữ liệu nét cho chữ này."; } }, WRITER_OPTS()));
        } catch (e) { el.querySelector("#wmsg").textContent = "Lỗi tải dữ liệu nét."; return; }
        el.querySelector("#anim").onclick = () => writer.animateCharacter();
        el.querySelector("#quiz").onclick = () => {
          const msg = el.querySelector("#wmsg");
          msg.textContent = "Viết từng nét theo đúng thứ tự";
          writer.quiz({
            onMistake: (d) => { msg.textContent = `Nét ${d.strokeNum + 1} chưa đúng (${d.mistakesOnStroke} lần), thử lại`; },
            onCorrectStroke: (d) => { msg.textContent = `Đúng nét ${d.strokeNum + 1}/${d.strokeNum + 1 + d.strokesRemaining}`; },
            onComplete: (d) => { msg.textContent = `Viết xong, sai ${d.totalMistakes} lần.`; Store.addXp(d.totalMistakes === 0 ? 5 : 3); Store.markRoutine("write"); },
          });
        };
        writer.animateCharacter();
      },
    };
  }

  // ---------- Luyện nói ----------
  function speak() {
    const s = Store.state;
    const unlocked = LESSONS.filter((l) => s.completedLessons.includes(l.id));
    const srcLessons = unlocked.length ? unlocked : [LESSONS[0]];
    const sents = srcLessons.flatMap((l) => [...l.sentences.map((x) => ({ zh: x[0].replace(/ /g, ""), py: x[1], vi: x[2], l: l.id })), ...l.dialogue.map((d) => ({ zh: d[1], py: d[2], vi: d[3], l: l.id }))]);
    const html = `<h1>Luyện nói</h1><p class="subtitle">Nghe câu mẫu, đọc theo cả thanh điệu và nhịp, bấm micro để xem phần trăm khớp. Câu lấy từ ${unlocked.length ? "các bài đã học" : "Bài 1, học xong bài sẽ có thêm câu"}.</p>
      <div class="card" id="sp"></div>`;
    return {
      html,
      after(el) {
        const box = el.querySelector("#sp");
        let i = 0, rec = null;
        const order = shuffle(sents);
        function render() {
          const c = order[i % order.length];
          box.innerHTML = `<div class="row between"><span class="pill gold">Bài ${c.l}</span><span class="small muted">${(i % order.length) + 1}/${order.length}</span></div>
            <div class="quiz-q"><div class="main" style="font-size:2.4rem">${esc(c.zh)}</div><div class="sub">${pyHtml(c.py)}</div><div class="muted">${esc(c.vi)}</div></div>
            <div class="row center"><button class="btn" data-say="${esc(c.zh)}">${ic("volume")} Nghe câu mẫu</button><button class="btn" id="slow">${ic("volume")} Nghe chậm</button></div>
            <button class="mic" id="mic" title="Bấm micro để nói" aria-label="Bấm micro để nói">${ic("mic")}</button>
            <div class="center small muted" id="smsg">Bấm micro, đợi 1 giây rồi đọc câu trên</div><div id="sfb"></div>
            <div class="row mt" style="justify-content:space-between"><button class="btn" id="prev">${ic("back")} Câu trước</button><button class="btn btn-primary" id="next">Câu tiếp ${ic("next")}</button></div>`;
          bindSpeak(box);
          box.querySelector("#slow").onclick = () => TTS.speak(c.zh, { rate: 0.6 });
          box.querySelector("#next").onclick = () => { i++; render(); };
          box.querySelector("#prev").onclick = () => { i = (i - 1 + order.length) % order.length; render(); };
          const mic = box.querySelector("#mic"), msg = box.querySelector("#smsg"), fb = box.querySelector("#sfb");
          mic.onclick = () => {
            if (rec) { try { rec.stop(); } catch (e) {} rec = null; mic.classList.remove("rec"); return; }
            speechSynthesis && speechSynthesis.cancel();
            mic.classList.add("rec"); msg.textContent = "Đang nghe, đọc câu trên";
            rec = TTS.recognize((alts) => {
              mic.classList.remove("rec"); rec = null;
              const norm = (t) => t.replace(/[\s，。！？、,.!?'"“”]/g, "");
              const target = norm(c.zh);
              let best = alts[0], bestScore = 0;
              alts.forEach((a) => { const sc = similarity(norm(a), target); if (sc > bestScore) { bestScore = sc; best = a; } });
              const pct = Math.round(bestScore * 100);
              msg.textContent = "Máy nghe được:";
              fb.innerHTML = `<div class="feedback ${pct >= 80 ? "ok" : pct >= 50 ? "" : "bad"}" style="${pct >= 50 && pct < 80 ? "background:var(--gold-soft);color:var(--gold-text)" : ""}"><span class="zh" style="font-size:1.3rem">${esc(best)}</span><br>Khớp ${pct}% ${pct >= 80 ? "· Rất tốt!" : pct >= 50 ? "· Khá, thử lại chú ý thanh điệu" : "· Nghe lại mẫu rồi thử lại"}</div>`;
              if (pct >= 50) { Store.addXp(pct >= 80 ? 3 : 1); Store.markRoutine("speak"); }
            }, (err) => { mic.classList.remove("rec"); rec = null; msg.textContent = err; });
          };
        }
        render();
      },
    };
  }
  // Độ giống nhau theo khoảng cách Levenshtein
  function similarity(a, b) {
    if (!a.length && !b.length) return 1;
    const m = a.length, n = b.length; const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]);
    for (let j = 1; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return 1 - d[m][n] / Math.max(m, n);
  }

  // ---------- Từ điển ----------
  function dictionary() {
    const ALL = window.H3 ? VOCAB.concat(H3.extraList()) : VOCAB;
    const h3opts = window.H3 ? [1, 2, 3, 4, 5, 6].map((n) => `<option value="h${n}">HSK 3.0 cấp ${n} (${H3.byLevel(n).length})</option>`).join("") : "";
    const html = `<h1>Từ điển</h1><p class="subtitle">Tra ${ALL.length} từ HSK 2.0 cấp 1–${maxLevel()} và HSK 3.0 cấp 1–6 bằng chữ Hán, pinyin (có hoặc không dấu), Hán Việt hoặc tiếng Việt.</p>
      <div class="row filter-bar"><input class="search" id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="Ví dụ: 你好, nihao, hảo, tốt…" style="flex:1" autofocus><select id="lv" aria-label="Cấp HSK"><option value="0">Mọi cấp</option><optgroup label="HSK 2.0">${levelStats().map((x) => `<option value="${x.level}">${x.name} (${x.words})</option>`).join("")}</optgroup>${h3opts ? `<optgroup label="HSK 3.0 (2025)">${h3opts}</optgroup>` : ""}</select></div><div id="res" class="mt"></div>`;
    return {
      html,
      after(el) {
        const q = el.querySelector("#q"), res = el.querySelector("#res"), lv = el.querySelector("#lv");
        function run() {
          const t = bare(q.value.trim()), py = pyQuery(t), lvv = lv.value, L = +lvv;
          let list = lvv[0] === "h" ? H3.byLevel(+lvv.slice(1)) : L ? VOCAB.filter((w) => levelOfWord(w) === L) : ALL;
          if (t) list = list.filter((w) => w.hz.includes(q.value.trim()) || (py && pyQuery(w.py).includes(py)) || bare(w.hv).includes(t) || bare(w.vi).includes(t));
          if (!list.length && t) {
            res.innerHTML = `<div class="card center empty"><div class="big-ic">${ic("search")}</div><h3 style="margin:4px 0 6px">Không tìm thấy “${esc(q.value.trim())}”</h3>
              <p class="muted small" style="max-width:46ch;margin:0 auto 14px">Thử gõ ngắn hơn (một ý của nghĩa), gõ pinyin không dấu như <b>nihao</b>, hoặc âm Hán Việt như <b>hảo</b>.${lvv !== "0" ? " Đang lọc theo một cấp, thử tìm ở mọi cấp." : ""}</p>
              <div class="row center">${lvv !== "0" ? `<button class="btn btn-primary" id="all-lv">Tìm ở mọi cấp</button>` : ""}<button class="btn" id="clear-q">Xóa ô tìm</button></div></div>`;
            const al = res.querySelector("#all-lv"); if (al) al.onclick = () => { lv.value = "0"; run(); };
            res.querySelector("#clear-q").onclick = () => { q.value = ""; run(); q.focus(); };
            return;
          }
          const shown = list.slice(0, 300);
          res.innerHTML = `<p class="small muted">${list.length} kết quả${list.length > 300 ? " (hiện 300 từ đầu, gõ thêm để lọc)" : ""}</p><table class="vocab-table"><thead><tr><th>Chữ</th><th>Pinyin</th><th>Hán Việt</th><th>Nghĩa</th><th>Bài</th><th><span class="sr-only">Thao tác</span></th></tr></thead><tbody>${shown.map((w) => { const c = Store.state.cards[w.id]; const L2 = w.l ? LEVELS[levelOfWord(w)] : null; const lessonCell = L2 ? `<a href="#/lesson/${w.l}" class="pill ${L2.color}" title="${L2.name}">Bài ${w.l}</a>` : w.h3l ? `<a href="#/lesson/${w.h3l}" class="pill blue" title="Bài bổ sung HSK 3.0">3.0 · ${H3.findLesson(w.h3l).no}</a>` : w.h3 ? `<a href="#/words/${w.h3}" class="pill" title="HSK 3.0 cấp ${w.h3}">3.0 · cấp ${w.h3}</a>` : ""; return `<tr><td class="hz">${esc(w.hz)}</td><td class="py">${pyHtml(w.py)}</td><td class="hv">${esc(w.hv)}</td><td>${esc(w.vi)}<br><span class="small muted zh">${esc(w.ex[0])}</span></td><td>${lessonCell}</td><td><div class="row">${speakBtn(w.hz)}<a class="btn btn-icon btn-sm" href="#/write/${encodeURIComponent(w.hz[0])}" title="Luyện viết" aria-label="Luyện viết">${ic("pen")}</a>${c ? `<span class="pill green" title="Đã có trong bộ thẻ">${ic("check")} Trong thẻ</span>` : `<button class="btn btn-sm" data-add="${w.id}">${ic("plus")} Thẻ</button>`}</div></td></tr>`; }).join("")}</tbody></table>`;
          bindSpeak(res);
          res.querySelectorAll("[data-add]").forEach((b) => b.onclick = () => { const id = b.dataset.add; SRS.addWords([id]); toast("Đã thêm vào bộ thẻ ôn tập", { undo: () => { SRS.remove(id); App.updateBadge(); run(); } }); App.updateBadge(); run(); });
        }
        q.oninput = run; lv.onchange = run; run();
      },
    };
  }

  // ---------- Cài đặt ----------
  // Đồng bộ tiến độ giữa các máy: tệp JSON, mã đồng bộ, chia sẻ tệp. Không dùng URL, không gửi lên máy chủ.
  const syncSummary = () => {
    const m = Store.summary(), t = m.updatedAt ? new Date(m.updatedAt) : null;
    return `Cập nhật lần cuối: <b>${t ? t.toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "chưa có"}</b> · ${m.cards} thẻ ôn tập${m.writeCards ? ` · ${m.writeCards} thẻ viết` : ""} · ${m.lessons} bài học xong${m.steps ? ` · ${m.steps} bước lộ trình` : ""}`;
  };
  const syncFileName = () => `nihaostudy-${Store.today()}.json`;
  const syncDownload = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([Store.exportJSON()], { type: "application/json" })); a.download = syncFileName(); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
  const syncKB = (n) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`);
  // Nhập theo chế độ đang chọn; trả về true nếu đã ghi
  async function syncApply(text, el) {
    const replace = el.querySelector('input[name="sync-mode"]:checked').value === "replace";
    if (replace && !(await uiConfirm("Toàn bộ tiến độ trên máy này sẽ bị thay bằng dữ liệu vừa nhập (kể cả cài đặt). Không thể hoàn tác.", { title: "Thay toàn bộ tiến độ?", okText: "Thay toàn bộ", danger: true }))) return false;
    try {
      if (replace) { Store.importJSON(text); toast("Đã thay toàn bộ tiến độ"); App.setTheme(Store.state.settings.theme || "light"); App.setZh(Store.state.settings.zhSize); }
      else {
        const r = Store.mergeJSON(text), parts = [];
        if (r.added) parts.push(`${r.added} thẻ mới`);
        if (r.updated) parts.push(`${r.updated} thẻ cập nhật`);
        if (r.lessons) parts.push(`${r.lessons} bài học`);
        if (r.steps) parts.push(`${r.steps} bước lộ trình`);
        toast(parts.length ? `Đã gộp: ${parts.join(", ")}` : "Đã gộp, không có gì mới");
      }
    } catch (err) { toast(/không giải nén/.test(err.message) ? err.message : "Dữ liệu không hợp lệ, tiến độ giữ nguyên", { type: "error" }); return false; }
    App.updateBadge(); App.route();
    return true;
  }

  function settings() {
    const s = Store.state.settings;
    const voices = TTS.voices;
    const html = `<h1>Cài đặt</h1>
      <div class="card"><h3>Giọng đọc</h3>
        <p class="small muted">Dùng giọng tiếng Trung có sẵn trong trình duyệt hoặc hệ điều hành. ${voices.length ? `Tìm thấy ${voices.length} giọng tiếng Trung.` : "<b>Chưa tìm thấy giọng tiếng Trung.</b> Trên Windows: vào Settings &gt; Time &amp; Language &gt; Language &gt; Add a language, chọn 中文(简体) và tích Text-to-speech. Hoặc mở bằng Microsoft Edge, có sẵn giọng Xiaoxiao (cần mạng)."}</p>
        <div class="row"><label>Giọng: <select id="voice"><option value="">Tự động</option>${voices.map((v) => `<option value="${esc(v.name)}" ${s.voice === v.name ? "selected" : ""}>${esc(v.name)} (${esc(v.lang)})</option>`).join("")}</select></label>
        <label>Tốc độ: <input type="number" id="rate" min="0.5" max="1.2" step="0.05" value="${s.rate}"></label><button class="btn btn-sm" data-say="你好，我是你的汉语老师。">${ic("volume")} Thử</button></div></div>
      <div class="card mt"><h3>Giao diện</h3><div class="row"><button class="btn" id="light" aria-pressed="${document.documentElement.dataset.theme !== "dark"}">${ic("sun")} Sáng</button><button class="btn" id="dark" aria-pressed="${document.documentElement.dataset.theme === "dark"}">${ic("moon")} Tối</button></div>
        <h3>Cỡ chữ Hán</h3><p class="small muted">Phóng to chữ Hán trong bảng từ vựng, thẻ ôn tập, bài đọc và đề thi. Chữ tiếng Việt giữ nguyên.</p>
        <div class="row">${[["normal", "Bình thường"], ["large", "Lớn"], ["xlarge", "Rất lớn"]].map(([k, v]) => `<button class="btn ${(s.zhSize || "normal") === k ? "btn-primary" : ""}" data-zh="${k}" aria-pressed="${(s.zhSize || "normal") === k}">${v}</button>`).join("")}<span class="zh" style="font-size:calc(1.6rem * var(--zh-scale))">你好，谢谢</span></div></div>
      <div class="card mt"><h3>Dữ liệu học</h3><p class="small muted">Tiến độ lưu trong trình duyệt này (localStorage), không gửi lên máy chủ nào. Xuất tệp hoặc mã đồng bộ để sao lưu hoặc chuyển sang máy khác.</p>
        <p class="small sync-sum" id="sync-sum">${syncSummary()}</p>
        <div class="row"><button class="btn" id="export">Xuất tiến độ (JSON)</button><label class="btn">Nhập tiến độ <input type="file" id="import" accept=".json,application/json" class="hidden"></label><button class="btn" id="share">Gửi sang máy khác</button></div>
        <fieldset class="sync-mode"><legend class="small muted">Khi nhập tệp hoặc mã:</legend>
          <label><input type="radio" name="sync-mode" value="merge" checked> Gộp với tiến độ hiện có</label>
          <label><input type="radio" name="sync-mode" value="replace"> Thay toàn bộ</label></fieldset>
        <h3>Mã đồng bộ</h3><p class="small muted">Sao chép mã ở máy này rồi dán vào ô bên dưới ở máy kia (qua Zalo, ghi chú, email…). Mã chứa toàn bộ tiến độ, đừng chia sẻ công khai.</p>
        <div class="row"><button class="btn" id="sync-copy">Sao chép mã</button><span class="small muted" id="sync-size">Đang tạo mã…</span></div>
        <textarea id="sync-out" class="sync-text hidden" readonly rows="3" aria-label="Mã đồng bộ của máy này"></textarea>
        <textarea id="sync-in" class="sync-text" rows="3" placeholder="Dán mã đồng bộ từ máy khác vào đây" aria-label="Dán mã đồng bộ" spellcheck="false" autocomplete="off"></textarea>
        <div class="row"><button class="btn btn-primary" id="sync-apply">Nhập mã</button></div>
        <div class="row mt"><button class="btn" id="reset" style="color:var(--danger)">Xóa toàn bộ tiến độ</button></div></div>
      <div class="card mt"><h3>Về Nǐ hǎo</h3><p class="small muted">Từ vựng HSK 2.0 cấp 1–6 theo danh sách chính thức 2012 (${VOCAB.length} từ, ${LESSONS.length} bài) và HSK 3.0 theo đề cương 2025 cấp 1–6 (${window.H3 ? H3.words.length : 0} từ, ${window.H3 ? H3.lessons.length : 0} bài bổ sung, 6 đề luyện). Nghĩa tiếng Việt, âm Hán Việt, câu ví dụ, bài học và đề luyện do Nǐ hǎo tự biên soạn. Phát âm và nhận dạng giọng nói dùng Web Speech API của trình duyệt.</p><a class="btn btn-sm" href="#/about">Nguồn dữ liệu và giấy phép</a></div>`;
    return {
      html,
      after(el) {
        bindSpeak(el);
        el.querySelector("#voice").onchange = (e) => { Store.state.settings.voice = e.target.value; Store.save(); };
        el.querySelector("#rate").onchange = (e) => { Store.state.settings.rate = +e.target.value; Store.save(); };
        el.querySelector("#light").onclick = () => App.setTheme("light");
        el.querySelector("#dark").onclick = () => App.setTheme("dark");
        el.querySelectorAll("[data-zh]").forEach((b) => b.onclick = () => { App.setZh(b.dataset.zh); el.querySelectorAll("[data-zh]").forEach((x) => (x.classList.toggle("btn-primary", x === b), x.setAttribute("aria-pressed", x === b))); });
        el.querySelector("#export").onclick = syncDownload;
        el.querySelector("#import").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; f.text().then((t) => syncApply(t, el), () => toast("Tệp không hợp lệ")); };
        // Điện thoại: mở bảng chia sẻ với tệp JSON; không hỗ trợ thì tải tệp về
        el.querySelector("#share").onclick = async () => {
          const file = typeof File === "function" ? new File([Store.exportJSON()], syncFileName(), { type: "application/json" }) : null;
          if (file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] })) {
            try { await navigator.share({ files: [file], title: "Tiến độ Nǐ hǎo" }); } catch (err) { if (err.name !== "AbortError") { syncDownload(); toast("Không chia sẻ được, đã tải tệp về"); } }
          } else { syncDownload(); toast("Đã tải tệp tiến độ, gửi tệp này sang máy kia"); }
        };
        // Mã đồng bộ: tạo sẵn khi mở trang để bấm sao chép được ngay (Safari cần gọi clipboard trong cú bấm)
        let code = null;
        const size = el.querySelector("#sync-size"), out = el.querySelector("#sync-out"), inp = el.querySelector("#sync-in");
        const prep = () => Store.toCode().then((c) => { code = c; size.textContent = `Mã dài ${c.length.toLocaleString("vi-VN")} ký tự (${syncKB(c.length)})${c.startsWith("NH1j.") ? " · chưa nén" : ""}`; return c; });
        prep().catch(() => { size.textContent = "Không tạo được mã"; });
        el.querySelector("#sync-copy").onclick = async () => {
          const c = code || (await prep().catch(() => null));
          if (!c) { toast("Không tạo được mã", { type: "error" }); return; }
          try { await navigator.clipboard.writeText(c); toast("Đã sao chép mã đồng bộ"); out.classList.add("hidden"); }
          catch (err) { out.value = c; out.classList.remove("hidden"); out.focus(); out.select(); toast("Không sao chép tự động được, chọn và sao chép mã trong ô", { type: "info" }); }
        };
        el.querySelector("#sync-apply").onclick = async () => {
          const raw = inp.value.trim();
          if (!raw) { toast("Dán mã đồng bộ vào ô trước", { type: "info" }); inp.focus(); return; }
          let text;
          try { text = await Store.fromCode(raw); } catch (err) { toast(/không giải nén/.test(err.message) ? err.message : "Mã không hợp lệ, tiến độ giữ nguyên", { type: "error" }); return; }
          await syncApply(text, el);
        };
        el.querySelector("#reset").onclick = async () => { if (await uiConfirm("Toàn bộ bộ thẻ, bài đã học, lịch sử thi và chuỗi ngày sẽ bị xóa khỏi trình duyệt này. Nên xuất tệp sao lưu trước. Không thể hoàn tác.", { title: "Xóa toàn bộ tiến độ?", okText: "Xóa hết", danger: true })) { Store.reset(); toast("Đã xóa toàn bộ tiến độ"); location.hash = "#/"; } };
      },
    };
  }

  // toast() nằm ở js/ui.js
  // ---------- Hội thoại: gom hội thoại của mọi bài học theo cấp ----------
  function dialogues(levelArg) {
    const s = Store.state;
    const stats = levelStats();
    const hasH3 = !!(window.H3 && H3.lessons.length);
    const nextLesson = LESSONS.find((l) => !s.completedLessons.includes(l.id));
    const level = levelArg === "h3" && hasH3 ? "h3" : LEVELS[levelArg] ? +levelArg : nextLesson ? levelOfLesson(nextLesson) : 1;
    const list = level === "h3" ? H3.lessons : LESSONS.filter((l) => levelOfLesson(l) === level);
    const name = (L) => (L.h3 ? `Bổ sung ${L.no}` : lessonName(L));
    const total = list.reduce((a, L) => a + (L.dialogue || []).length, 0);
    const html = `<h1>Hội thoại</h1><p class="subtitle">Hội thoại của từng bài học, xếp theo cấp. Mở một đoạn để nghe và đọc theo, bấm «Mở bài học» để học cả bài.</p>
      <div class="tabs">${stats.map((x) => `<button class="${x.level === level ? "active" : ""}" data-level="${x.level}">${x.name}</button>`).join("")}${hasH3 ? `<button class="${level === "h3" ? "active" : ""}" data-level="h3">HSK 3.0 · bổ sung</button>` : ""}</div>
      <div class="row between mb dlg-tools"><span class="small muted">${list.length} đoạn · ${total} câu</span><div class="row"><button class="btn btn-sm" id="t-py" aria-pressed="false">Ẩn pinyin</button><button class="btn btn-sm" id="t-vi" aria-pressed="false">Ẩn bản dịch</button></div></div>
      <div class="dlg-list" id="dl">${list.map((L, i) => { const d = L.dialogue || []; const done = s.completedLessons.includes(L.id); return `
        <details class="dlg" data-i="${i}"><summary><span class="lesson-icon ${done ? "done" : ""}">${esc(L.icon || "话")}</span><span class="dlg-text"><span class="dlg-title">${esc(name(L))}: ${esc(L.title)}</span><span class="dlg-first zh">${esc(d[0] ? d[0][1] : "")}</span></span><span class="dlg-n">${d.length} câu</span>${ic("down", "dlg-chev")}</summary><div class="dlg-body"></div></details>`; }).join("")}</div>`;
    return {
      html,
      after(el) {
        el.querySelectorAll("[data-level]").forEach((b) => b.onclick = () => (location.hash = "#/dialogues/" + b.dataset.level));
        const dl = el.querySelector("#dl");
        const tog = (btn, cls, on, off) => { btn.onclick = () => { const v = dl.classList.toggle(cls); btn.setAttribute("aria-pressed", v); btn.textContent = v ? on : off; }; };
        tog(el.querySelector("#t-py"), "no-py", "Hiện pinyin", "Ẩn pinyin");
        tog(el.querySelector("#t-vi"), "no-vi", "Hiện bản dịch", "Ẩn bản dịch");
        // chỉ dựng nội dung khi mở, trang ~120 đoạn vẫn nhẹ
        let speaking = null; // đoạn đang đọc; gập lại thì dừng
        dl.querySelectorAll("details").forEach((d) => d.addEventListener("toggle", () => {
          const body = d.querySelector(".dlg-body");
          if (!d.open && speaking === d) { speaking = null; TTS.stop(); }
          if (!d.open || body.childElementCount) return;
          const L = list[+d.dataset.i];
          body.innerHTML = L.dialogue.map((x) => sentenceHtml(x[1], x[2], x[3], x[0])).join("") +
            `<div class="row dlg-actions"><button class="btn btn-sm" data-play>${ic("play")} Nghe cả đoạn</button><a class="btn btn-sm" href="#/lesson/${L.id}/dialogue">Mở bài học ${ic("next")}</a></div>`;
          bindSpeak(body);
          body.querySelector("[data-play]").onclick = () => { speaking = d; TTS.speakAll(L.dialogue.map((x) => x[1]), 500); };
        }));
        const first = dl.querySelector("details"); if (first) first.open = true;
      },
    };
  }

  // ---------- Bài đọc ----------
  // Tách đoạn văn thành từ theo từ điển (ghép dài nhất trước)
  let DICT = null;
  function buildDict(extra) {
    if (!DICT) { DICT = new Map(); VOCAB.forEach((w) => { if (!DICT.has(w.hz)) DICT.set(w.hz, w); }); }
    const d = new Map(DICT);
    (extra || []).forEach((e) => d.set(e.hz, Object.assign({ hv: "", extra: true }, e)));
    return d;
  }
  function segment(text, extra) {
    const d = buildDict(extra), out = [];
    let i = 0;
    while (i < text.length) {
      let hit = null;
      for (let len = Math.min(6, text.length - i); len >= 1; len--) { const s = text.slice(i, i + len); if (d.has(s)) { hit = d.get(s); break; } }
      if (hit) { out.push({ t: hit.hz, w: hit }); i += hit.hz.length; }
      else if (/[一-鿿]/.test(text[i])) {
        // chữ đứng riêng chỉ có trong từ ghép đã học: chỉ ra từ chứa nó
        const c = text[i], host = VOCAB.filter((w) => w.hz.includes(c)).sort((a, b) => a.hz.length - b.hz.length)[0];
        out.push({ t: c, w: host ? { hz: c, py: sylsOf(host.py)[host.hz.indexOf(c)] || "", hv: "", vi: `chữ trong từ ${host.hz} (${host.py}: ${host.vi})`, l: host.l, host } : null }); i++;
      } else { out.push({ t: text[i], w: null }); i++; }
    }
    return out;
  }

  function readList() {
    const s = Store.state;
    const groups = levelStats().map((x) => ({ x, rs: READINGS.filter((r) => r.level === x.level) })).filter((g) => g.rs.length);
    const html = `<h1>Đọc hiểu</h1><p class="subtitle">${READINGS.length} bài đọc dùng từ trong các bài đã học, mỗi bài 100–385 chữ và 3 câu hỏi. Bấm vào từ bất kỳ để xem pinyin và nghĩa.</p>
      ${groups.map((g) => `<h2>${g.x.name}</h2><div class="grid grid-2">${g.rs.map((r) => { const done = s.readings[r.id]; const open = s.completedLessons.includes(r.after); return `<a class="card lesson-card ${done ? "done" : ""}" href="#/read/${r.id}"><div class="lesson-icon">${done ? "✓" : "读"}</div><div class="lesson-body"><div class="lesson-title">${esc(r.title)}</div><div class="lesson-meta">Sau bài ${r.after} · ${[...r.zh].filter((c) => /[一-鿿]/.test(c)).length} chữ${done ? ` · ${done.score}/3 câu đúng` : ""}</div></div>${open ? `<span class="pill green">Mở</span>` : ""}</a>`; }).join("")}</div>`).join("")}`;
    return { html };
  }

  function reading(id) {
    const r = READINGS.find((x) => x.id === id);
    if (!r) return notFound("Không tìm thấy bài đọc", "Bài này không tồn tại.", "#/read", "Xem danh sách bài đọc");
    const toks = segment(r.zh, r.extra);
    const html = `<a href="#/read" class="backlink">${ic("back")} Đọc hiểu</a>
      <div class="row between"><div><div class="eyebrow">Bài đọc · sau bài ${r.after} · ${LEVELS[r.level].name}</div><h1>${esc(r.title)}</h1></div></div>
      <div class="row mb">${speakBtn(r.zh, "btn")}<button class="btn" id="slow">${ic("volume")} Đọc chậm</button><button class="btn" id="tpy">Hiện pinyin</button><button class="btn" id="tvi">Hiện bản dịch</button></div>
      <div class="card"><div class="zh rtext" id="rtext">${toks.map((k, i) => k.w ? `<span class="rtok" data-i="${i}">${esc(k.t)}</span>` : esc(k.t)).join("")}</div>
        <div id="rpy" class="muted hidden" style="margin-top:10px">${pyHtml(r.py)}</div><div id="rvi" class="hidden" style="margin-top:10px">${esc(r.vi)}</div></div>
      <div class="card mt" id="rpop"><p class="muted small" style="margin:0">Bấm vào một từ trong bài để xem nghĩa.</p></div>
      <h2>Câu hỏi đọc hiểu</h2><div id="rq"></div>`;
    return {
      html,
      after(el) {
        bindSpeak(el);
        el.querySelector("#slow").onclick = () => TTS.speak(r.zh, { rate: 0.65 });
        el.querySelector("#tpy").onclick = () => el.querySelector("#rpy").classList.toggle("hidden");
        el.querySelector("#tvi").onclick = () => el.querySelector("#rvi").classList.toggle("hidden");
        const pop = el.querySelector("#rpop");
        el.querySelectorAll(".rtok").forEach((t) => t.onclick = () => {
          el.querySelectorAll(".rtok").forEach((x) => x.classList.remove("hl")); t.classList.add("hl");
          const w = toks[+t.dataset.i].w;
          pop.innerHTML = `<div class="row between"><div><span class="zh" style="font-size:1.6rem;font-weight:500">${esc(w.hz)}</span> <b>${pyHtml(w.py)}</b> ${w.hv ? `<span class="hv">${esc(w.hv)}</span>` : ""}<div>${esc(w.vi)}${w.l ? ` · <a href="#/lesson/${w.l}" class="small">Bài ${w.l}</a>` : ""}</div></div><div class="row">${speakBtn(w.hz)}${w.id ? (SRS.has(w.id) ? `<span class="pill green">✓ trong bộ thẻ</span>` : `<button class="btn btn-sm" id="addc">+ Thẻ</button>`) : ""}</div></div>`;
          bindSpeak(pop);
          const ac = pop.querySelector("#addc"); if (ac) ac.onclick = () => { SRS.addWords([w.id]); toast("Đã thêm vào bộ thẻ"); ac.replaceWith(Object.assign(document.createElement("span"), { className: "pill green", textContent: "✓ trong bộ thẻ" })); App.updateBadge(); };
          TTS.speak(w.hz);
        });
        // câu hỏi
        const qbox = el.querySelector("#rq");
        let qi = 0, score = 0;
        function renderQ() {
          if (qi >= r.questions.length) {
            const prev = Store.state.readings[r.id];
            if (!prev || prev.score < score) { Store.state.readings[r.id] = { done: true, score, at: Date.now() }; Store.addXp(5 + score * 3); Store.save(); }
            const next = READINGS.find((x) => x.after > r.after);
            qbox.innerHTML = `<div class="card center"><div class="result-ic ${score === 3 ? "ok" : ""}">${ic(score === 3 ? "trophy" : "repeat")}</div><h3 style="margin:4px 0">${score}/3 câu đúng</h3><div class="row center"><button class="btn" id="rq-again">Làm lại</button>${next ? `<a class="btn btn-primary" href="#/read/${next.id}">Bài đọc tiếp ${ic("next")}</a>` : `<a class="btn btn-primary" href="#/read">Danh sách bài đọc</a>`}</div></div>`;
            qbox.querySelector("#rq-again").onclick = () => { qi = 0; score = 0; renderQ(); };
            return;
          }
          const q = r.questions[qi];
          qbox.innerHTML = `<div class="card"><div class="quiz-q" style="padding:10px"><div class="prompt">Câu ${qi + 1}/${r.questions.length}</div><div class="main vi-text" style="font-size:1.25rem">${esc(q.q)}</div></div><div class="options">${q.opts.map((o, k) => `<button class="option vi-text" data-k="${k}">${esc(o)}</button>`).join("")}</div><div id="rfb"></div></div>`;
          qbox.querySelectorAll(".option").forEach((o) => o.onclick = () => {
            const ok = +o.dataset.k === q.a; if (ok) score++;
            qbox.querySelectorAll(".option").forEach((x) => { x.disabled = true; if (+x.dataset.k === q.a) x.classList.add("correct"); });
            if (!ok) o.classList.add("wrong");
            qbox.querySelector("#rfb").innerHTML = `<div class="feedback ${ok ? "ok" : "bad"}">${ok ? "Chính xác!" : "Chưa đúng. Đọc lại đoạn văn."}</div><div class="center mt"><button class="btn btn-primary" id="rnx">${qi + 1 < r.questions.length ? `Câu tiếp ${ic("next")}` : "Xem kết quả"}</button></div>`;
            qbox.querySelector("#rnx").onclick = () => { qi++; renderQ(); };
          });
        }
        renderQ();
      },
    };
  }

  window.Views = { home, roadmap, pinyin, radicals, lessons, lesson, dialogues, review, write, speak, dictionary, settings, readList, reading, util: { esc, pyHtml, speakBtn, bindSpeak, sentenceHtml, shuffle, mmss, bare, pyQuery } };
})();
