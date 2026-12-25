// Bộ định tuyến hash và khởi tạo ứng dụng
(function () {
  const view = document.getElementById("view");

  // Nhóm của từng trang, để tô sáng đúng mục trên thanh tab điện thoại
  const TAB_OF = { "": "home", stats: "home", start: "learn", path: "learn", step: "learn", lessons: "learn", lesson: "learn", words: "learn", dialogues: "learn", read: "learn", media: "learn", pinyin: "learn", radicals: "learn", roadmap: "learn", review: "review", practice: "practice", write: "practice", speak: "practice", notebook: "practice" };
  const SIDE_OF = { home: "/", learn: "/lessons", practice: "/practice" }; // thanh bên: theo nhóm trong TAB_OF
  // Dải mục con ở đầu trang của hai nhóm Học và Luyện tập
  const SUB = {
    learn: ["Mục học", [["start", "Lộ trình", "map"], ["lessons", "Bài học", "book"], ["words", "Từ vựng", "words"], ["dialogues", "Hội thoại", "chat"], ["read", "Đọc hiểu", "read"], ["media", "Video", "video"], ["pinyin", "Pinyin", "pinyin"], ["radicals", "Bộ thủ", "radical"]]],
    practice: ["Mục luyện tập", [["practice", "Dạng bài", "target"], ["write", "Luyện viết", "pen"], ["speak", "Luyện nói", "mic"], ["notebook", "Sổ tay", "notebook"]]],
  };
  const subNav = ([label, items], cur) => `<nav class="learn-nav" aria-label="${label}">${items.map(([k, v, i]) => `<a href="#/${k}" class="${k === cur ? "active" : ""}"${k === cur ? ' aria-current="page"' : ""}>${ic(i)}<span>${v}</span></a>`).join("")}</nav>`;

  // Nạp hai đợt: phần lõi và HSK 1–2 vẽ trang ngay, dữ liệu các cấp còn lại tải nền (danh sách trong index.html).
  // Trang cần đủ dữ liệu thì hiện khung chờ rồi tự vẽ khi tải xong.
  const WAIT = view.innerHTML;
  let loaded = false, waiting = false;
  function early(name, a) {
    if (name === "") { const s = Store.state; return !Object.keys(s.cards).length && !s.completedLessons.length && !Path.started(); } // chưa có tiến độ ở cấp cao
    return name === "pinyin" || name === "radicals" || (name === "lesson" && a >= 1 && a <= 24) || (name === "start" && a === "test") || (name === "step" && /^s0-\d+$/.test(a));
  }
  // Tải trước một tệp, hỏng thì thử lại 2 lần: thiếu một tệp dữ liệu là thiếu cả chục bài học
  // (trả về địa chỉ tải được; lần sau thêm ?r= vì trình duyệt nhớ kết quả hỏng của địa chỉ cũ)
  const fetchAhead = (src, n = 0) => new Promise((done) => {
    const href = n ? `${src}?r=${n}` : src, l = Object.assign(document.createElement("link"), { rel: "preload", as: "script", href });
    if (!l.relList?.supports?.("preload")) return done(src); // trình duyệt cũ: nạp thẳng như thường
    l.onload = () => done(href);
    l.onerror = () => { n < 2 ? setTimeout(() => fetchAhead(src, n + 1).then(done), 1000) : done(href); };
    document.head.appendChild(l);
  });
  async function loadRest() {
    let failed = 0;
    const files = [...document.querySelectorAll('script[type="text/plain"][src]')].map((old) => fetchAhead(old.getAttribute("src")));
    const jobs = [];
    for (const file of files) { // tải song song, chạy đúng thứ tự
      const src = await file;
      jobs.push(new Promise((done) => {
        const s = document.createElement("script");
        s.async = false;
        s.onload = done; s.onerror = () => { failed++; done(); };
        s.src = src;
        document.body.appendChild(s);
      }));
    }
    return Promise.all(jobs).then(() => {
      Views.sortLessons(); Path.reset();
      App.loaded = loaded = true;
      if (failed) toast("Chưa tải đủ dữ liệu bài học. Kiểm tra mạng rồi tải lại trang.", { type: "error" });
      if (waiting) route();
    });
  }

  function route() {
    const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    const name = parts[0] || "";
    waiting = !loaded && !early(name, parts[1]);
    App.keyHandler = null;
    setFocus(false);
    UI.closeSheet();
    if (window.MediaPlayer && MediaPlayer.closePopover) MediaPlayer.closePopover();
    TTS.stop();
    let r;
    try {
      if (waiting) r = { html: WAIT }; else switch (name) {
        case "": r = Views.home(); break;
        case "roadmap": r = Views.roadmap(); break;
        case "start": r = Path.start(parts[1]); break;
        case "path": r = Path.stage(parts[1]); break;
        case "step": r = Path.step(parts[1], parts[2]); break;
        case "pinyin": r = Views.pinyin(parts[1]); break;
        case "radicals": r = Views.radicals(); break;
        case "lessons": r = Views.lessons(parts[1]); break;
        case "lesson": r = Views.lesson(parts[1], parts[2]); break;
        case "review": r = Views.review(); break;
        case "write": r = Views.write(parts[1], parts[2]); break;
        case "read": r = parts[1] ? Views.reading(parts[1]) : Views.readList(); break;
        case "media": r = parts[1] === "admin" ? MediaViews.admin() : parts[1] === "watch" ? MediaViews.watch(parts[2]) : parts[1] === "lyrics" ? MediaViews.lyrics(parts[2]) : parts[1] === "edit" ? MediaViews.edit(parts[2]) : MediaViews.list(); break;
        case "speak": r = Views.speak(); break;
        case "dictionary": r = Views.dictionary(); break;
        case "exam": r = parts[1] && parts[1].startsWith("h3-") ? H3V.exam(parts[1]) : Views.exam(parts[1]); break;
        case "words": r = parts[1] === "hsk2" || (!parts[1] && Store.state.settings.course === "hsk2") ? H3V.words(parts[2], "hsk2") : H3V.words(parts[1]); break;
        case "dialogues": r = Views.dialogues(parts[1]); break;
        case "about": r = H3V.about(); break;
        case "settings": r = Views.settings(); break;
        case "practice": r = parts[1] ? Practice.view(parts[1], parts[2]) : Practice.hub(); break;
        case "notebook": r = Practice.notebook(); break;
        case "stats": r = StatsView.page(); break;
        default: r = { html: `<div class="card center empty"><h2>Không tìm thấy trang</h2><p class="muted">Đường dẫn này không tồn tại.</p><a class="btn btn-primary" href="#/">Về trang chủ</a></div>` };
      }
    } catch (err) {
      console.error(err);
      r = { html: `<div class="card center empty"><h2>Trang gặp lỗi</h2><p class="muted">${Views.util.esc(err.message || err)}</p><a class="btn btn-primary" href="#/">Về trang chủ</a></div>` };
    }
    // Trang con (một bài đọc, một video, một dạng bài, bài kiểm tra đầu vào) thì không có dải mục
    const sub = SUB[TAB_OF[name]], hasSub = sub && sub[1].some(([k]) => k === name) && !(parts[1] && ["read", "media", "start", "practice"].includes(name));
    view.innerHTML = (hasSub ? subNav(sub, name) : "") + r.html;
    if (r.after) r.after(view);
    // trang không có h2: báo h3 là cấp 2 để trình đọc màn hình không bị nhảy cấp
    if (!view.querySelector("h2")) view.querySelectorAll("h3").forEach((h) => h.setAttribute("aria-level", "2"));
    // mục đang xem trong dải "Học" luôn nằm trong tầm nhìn
    const ln = view.querySelector(".learn-nav"), la = ln && ln.querySelector(".active");
    if (la && ln.scrollWidth > ln.clientWidth) ln.scrollLeft = la.offsetLeft - ln.offsetLeft - (ln.clientWidth - la.offsetWidth) / 2;
    fitTabs(view);
    shortenSubtitle(view);
    window.scrollTo(0, 0);
    const sideKey = SIDE_OF[TAB_OF[name]] || "/" + name;
    document.querySelectorAll("[data-route]").forEach((a) => {
      const on = a.dataset.route === (a.classList.contains("sheet-link") ? "/" + name : sideKey);
      a.classList.toggle("active", on);
      if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    });
    const tab = TAB_OF[name] || "more";
    document.querySelectorAll(".tabbar [data-tab]").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
    const h1 = view.querySelector("h1");
    document.title = (h1 && name ? h1.textContent.trim() + " · " : "") + "Nǐ hǎo: Học tiếng Trung từ con số 0";
    App.updateBadge();
  }

  // Đoạn giới thiệu dài: giữ câu đầu, phần còn lại gập vào "Xem thêm" để trang thoáng hơn
  function shortenSubtitle(root) {
    const p = root.querySelector(":scope > p.subtitle");
    if (!p || p.textContent.length < 170) return;
    const nodes = [...p.childNodes];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.nodeType !== 3) continue;
      const m = n.data.search(/\.\s/);
      if (m < 0) continue;
      const rest = n.data.slice(m + 2);
      if (p.textContent.length - (p.textContent.indexOf(n.data) + m) < 60) return;
      n.data = n.data.slice(0, m + 1);
      const d = document.createElement("details");
      d.className = "hint";
      d.innerHTML = `<summary>${ic("info")}Xem thêm</summary>`;
      d.append(rest, ...nodes.slice(i + 1));
      p.after(d);
      return;
    }
  }

  // Dải tab, dải số câu quá dài thì cuộn ngang: làm mờ mép phải và đưa mục đang chọn vào giữa
  function fitTabs(root) {
    root.querySelectorAll(".tabs, .qnav").forEach((t) => {
      const upd = () => {
        const sc = t.scrollWidth > t.clientWidth + 2;
        t.classList.toggle("scrollable", sc);
        t.classList.toggle("at-end", !sc || t.scrollLeft + t.clientWidth >= t.scrollWidth - 4);
      };
      if (!t._fit) {
        t._fit = true;
        t.addEventListener("scroll", upd, { passive: true });
        const a = t.querySelector(".active, .cur");
        if (a && t.scrollWidth > t.clientWidth) t.scrollLeft = a.offsetLeft - t.offsetLeft - (t.clientWidth - a.offsetWidth) / 2;
      }
      upd();
    });
  }
  addEventListener("resize", () => fitTabs(view));
  // các trang tự vẽ lại một phần (đổi tab trong trang) cũng cần kiểm tra lại; bỏ qua trình phát video (đổi chữ liên tục)
  // Màn kết quả và số liệu vừa hiện: đếm số, tung pháo giấy khi đạt (mỗi phần tử một lần)
  const fresh = (sel) => [...view.querySelectorAll(`${sel}:not([data-ran])`)].filter((el) => (el.dataset.ran = "1"));
  function enliven() {
    fresh("[data-count]").forEach(Motion.count);
    fresh(".result-art.ok").forEach((el) => setTimeout(() => { if (el.isConnected) Motion.confetti(el); }, 450));   // chờ vòng điểm chạy và trang cuộn tới
  }
  let fitRaf = 0;
  new MutationObserver((ms) => {
    if (ms.every((m) => m.target.closest && m.target.closest(".mp-layout, .ly-sync"))) return;
    cancelAnimationFrame(fitRaf);
    fitRaf = requestAnimationFrame(() => { fitTabs(view); enliven(); });
  }).observe(view, { childList: true, subtree: true });

  function updateBadge() {
    const n = SRS.dueIds().length;
    document.querySelectorAll("[data-due]").forEach((b) => { b.textContent = n > 99 ? "99+" : n; b.classList.toggle("zero", n === 0); });
  }

  // Chế độ tập trung: ẩn thanh điều hướng điện thoại khi ôn thẻ / làm đề
  function setFocus(on) { document.body.classList.toggle("focus-mode", !!on); }

  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    Store.state.settings.theme = t; Store.save();
    try { localStorage.setItem("nihaostudy.landing-theme", t); } catch (e) { /* trang giới thiệu giữ màu mặc định */ }
    const dark = t === "dark";
    document.querySelectorAll(".theme-toggle use").forEach((u) => u.setAttribute("href", dark ? "#i-sun" : "#i-moon"));
    const lbl = document.querySelector("#theme-toggle span");
    if (lbl) lbl.textContent = dark ? "Giao diện sáng" : "Giao diện tối";
    ["light", "dark"].forEach((x) => { const b = document.getElementById(x); if (b) b.setAttribute("aria-pressed", x === t); }); // hai nút ở Cài đặt
    // màu thanh trạng thái theo giao diện đang chọn (có thể khác giao diện của hệ điều hành)
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => (m.content = dark ? "#0d1420" : "#f6eedd"));
  }

  function setZh(size) {
    document.documentElement.dataset.zh = size || "normal";
    Store.state.settings.zhSize = size || "normal"; Store.save();
  }

  window.App = { WAIT, loaded: false, route, updateBadge, setTheme, setZh, setFocus, fitTabs: () => fitTabs(view), keyHandler: null };

  // init
  setTheme(document.documentElement.dataset.theme); // đã chọn ở đầu index.html, dùng chung với trang giới thiệu
  setZh(Store.state.settings.zhSize);
  document.querySelectorAll(".theme-toggle").forEach((b) => b.onclick = () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
  document.getElementById("more-btn").onclick = () => UI.openSheet();
  document.getElementById("sheet-backdrop").onclick = () => UI.closeSheet(true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.getElementById("sheet").classList.contains("open")) { UI.closeSheet(true); return; }
    if (App.keyHandler && !e.ctrlKey && !e.metaKey && !e.altKey) App.keyHandler(e); // Ctrl+C là chép, không phải chọn đáp án C
  });
  let shown = location.hash;
  window.addEventListener("hashchange", () => {
    const dir = Motion.dir(shown, location.hash);
    shown = location.hash;
    if (dir) Motion.go(dir, route); else route();
  });
  let start;
  App.ready = new Promise((r) => (start = r)).then(loadRest);
  if (!location.hash) location.hash = "#/";
  route();
  setTimeout(start, 50); // vẽ xong mới tranh băng thông; không dùng requestAnimationFrame vì thẻ nền không chạy
})();
