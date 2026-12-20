// Màn hình học tiếng Trung qua video, nhạc Hoa và phim ngắn:
//   #/media             Thư viện nội dung (4 nhóm rõ ràng, bộ lọc gọn, hỗ trợ cả chế độ tĩnh)
//   #/media/watch/:id   Trình phát phụ đề 3 dòng (Video tải sẵn + Nhúng chính thức YouTube/Bilibili)
//   #/media/edit/:id    Trình sửa phụ đề song song (kéo mốc thời gian, tự tạo lại Pinyin, nhập LRC/SRT)
//   #/media/admin       Quản lý nội dung chia 3 tab: Thêm video · Danh sách · Đo độ chính xác
(function () {
  const { esc, bare } = Views.util;

  const STATUS_META = {
    draft_auto: { label: "Bản nháp", cls: "gold" },
    reviewed: { label: "Đã duyệt", cls: "blue" },
    published: { label: "Đã xuất bản", cls: "green" },
  };

  const DEFAULT_LICENSES = {
    self_created: "Tự sáng tác (chủ sở hữu toàn quyền)",
    cc0: "CC0 1.0 (Miễn bản quyền)",
    "cc-by": "CC BY 4.0",
    "cc-by-sa": "CC BY-SA 4.0",
    public_domain: "Phạm vi công cộng (Public Domain)",
    written_permission: "Được tác giả đồng ý bằng văn bản",
  };

  const FORBIDDEN_ND_RE = /(?:\b(?:cc[\s_-]*by(?:[\s_-]*nc)?[\s_-]*nd|nd\s*\d|no[\s_-]*deriv|noderivs?)\b|all\s+rights?\s+reserved)/i;

  // Thêm, sửa, xuất bản cần máy chủ cục bộ (server/run.ps1); trên GitHub Pages thì không có
  let serverP = null;
  const hasServer = () => serverP || (serverP = fetch("/api/health")
    .then((r) => r.ok && (r.headers.get("content-type") || "").includes("json"))
    .catch(() => false));
  // Mục học được: có phụ đề thật, hoặc đã tự thêm lời trên máy này. Mục giữ chỗ (study_starter) chỉ nằm ở nhóm "Tự thêm lời"
  const learnable = (it) => it.subtitle_mode === "full" || !!(window.MediaLocal && MediaLocal.get(it.content_id));

  function fmtDur(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    if (!s) return "";
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  function itemRank(it) {
    if (it.content_type === "image" || it.content_type === "meme") return 1;
    if (it.subtitle_mode === "full" && (it.source || {}).source_type !== "official_embed") return 2;
    if (it.subtitle_mode === "full") return 3;
    if (it.content_type === "song") return 4;
    return 5;
  }

  function serverHintHtml() {
    return `<div class="card mt">
      <h3>Cần bật máy chủ cục bộ để thêm hoặc sửa phụ đề</h3>
      <p class="small muted">Mở cửa sổ dòng lệnh trong thư mục dự án, chạy lệnh dưới đây rồi tải lại trang:</p>
      <pre class="media-cmd">powershell -ExecutionPolicy Bypass -File server\\run.ps1</pre>
    </div>`;
  }

  // Nạp danh sách video: ưu tiên API cục bộ (/api/media), dự phòng bản tĩnh (data/media/catalog.json)
  async function fetchPublishedCatalog() {
    try {
      const r = await fetch("/api/media?status=published");
      if (r.ok) {
        const d = await r.json();
        if (Array.isArray(d.items)) return d.items;
      }
    } catch (e) { /* dùng bản tĩnh */ }
    const r2 = await fetch("data/media/catalog.json");
    if (!r2.ok) throw new Error("offline");
    const d2 = await r2.json();
    return d2.items || [];
  }

  async function fetchItemDoc(id) {
    try {
      const r = await fetch(`/api/media/${encodeURIComponent(id)}`);
      if (r.ok) return await r.json();
      if (r.status === 404) {
        const rStatic = await fetch(`data/media/items/${encodeURIComponent(id)}.json`);
        if (rStatic.ok) return await rStatic.json();
        throw new Error("NOT_FOUND");
      }
    } catch (e) {
      if (e.message === "NOT_FOUND") throw e;
      const rStatic = await fetch(`data/media/items/${encodeURIComponent(id)}.json`);
      if (rStatic.ok) return await rStatic.json();
      throw new Error("OFFLINE");
    }
    throw new Error("NOT_FOUND");
  }

  // ---------- #/media : Thư viện Video & Nhạc Hoa ----------
  function list() {
    const html = `
      <div class="row between page-head">
        <div>
          <h1 style="margin:0">Video, Nhạc Hoa &amp; Ảnh</h1>
          <p class="subtitle" style="margin:6px 0 0">Học nghe và đọc qua bài hát, phim ngắn, ảnh thực tế và meme với chú thích 3 dòng Pinyin, chữ Hán và tiếng Việt.</p>
        </div>
        <a class="btn btn-primary hidden" id="media-add" href="#/media/admin">${ic("plus")}<span>Thêm nội dung</span></a>
      </div>

      <div class="tabs mt" id="media-tabs" role="tablist" aria-label="Danh mục nội dung">
        <button type="button" role="tab" aria-selected="true" class="active" data-cat="all">Tất cả</button>
        <button type="button" role="tab" aria-selected="false" data-cat="song">Bài hát &amp; thơ</button>
        <button type="button" role="tab" aria-selected="false" data-cat="video">Video</button>
        <button type="button" role="tab" aria-selected="false" data-cat="visual">Ảnh &amp; Meme</button>
        <button type="button" role="tab" aria-selected="false" data-cat="mine">Tự thêm lời</button>
      </div>

      <div class="media-toolbar">
        <input id="media-q" class="media-search" type="search" placeholder="Tìm bài hát, video, ảnh, meme…">
        <span class="small muted media-count" id="media-count"></span>
      </div>

      <p class="small muted hidden" id="media-mine-note">Những bài hát và video dưới đây chưa có phụ đề trên trang (lời nhạc có bản quyền nên không đăng). Dán lời vào rồi bấm theo nhạc là có phụ đề 3 dòng, chỉ lưu trên trình duyệt này.</p>
      <div id="media-list" class="mt"><div class="skeleton-list" aria-busy="true">${"<div class='skeleton'></div>".repeat(4)}</div></div>
      <div id="media-more-wrap" class="center mt hidden"><button type="button" class="btn" id="media-more">Xem thêm</button></div>
    `;
    return {
      html,
      after(el) {
        const box = el.querySelector("#media-list");
        const countEl = el.querySelector("#media-count");
        const qIn = el.querySelector("#media-q");
        const moreWrap = el.querySelector("#media-more-wrap");
        const moreBtn = el.querySelector("#media-more");
        const tabs = el.querySelector("#media-tabs");

        let allItems = [];
        let cat = "all";
        let pageSize = 24;

        const isVisual = (it) => it.content_type === "image" || it.content_type === "meme";
        function matchesCat(it) {
          if (cat === "mine") return !learnable(it);
          if (!learnable(it)) return false;
          if (cat === "song") return it.content_type === "song";
          if (cat === "visual") return isVisual(it);
          if (cat === "video") return !isVisual(it) && it.content_type !== "song";
          return true;
        }

        function render() {
          const rawQ = qIn.value.trim();
          const bareQ = bare(rawQ);
          const filtered = allItems.filter((it) => {
            if (!matchesCat(it)) return false;
            if (bareQ) {
              const src = it.source || {};
              const hay = `${it.title || ""} ${it.artist || ""} ${it.topic || ""} ${src.author || ""} ${src.source_name || ""}`;
              if (!hay.toLowerCase().includes(rawQ.toLowerCase()) && !bare(hay).includes(bareQ)) return false;
            }
            return true;
          });

          countEl.textContent = `${filtered.length} mục`;
          if (!filtered.length) {
            box.innerHTML = `<div class="card center empty">
              <div class="big-ic">${ic("video")}</div>
              <h2>Không tìm thấy nội dung phù hợp</h2>
              <p class="muted">Thử đổi từ khóa hoặc chọn nhóm khác.</p>
            </div>`;
            moreWrap.classList.add("hidden");
            return;
          }

          const shown = filtered.slice(0, pageSize);
          box.innerHTML = `<div class="media-grid">${shown.map((it) => {
            const src = it.source || {};
            const local = !!(window.MediaLocal && MediaLocal.get(it.content_id));
            const isFull = it.subtitle_mode === "full";
            const vis = isVisual(it);
            const thumb = src.thumbnail_url || (vis ? it.media_url : "") || "";
            const hsk = it.stats && it.stats.hsk_estimate && it.stats.hsk_estimate.estimated_level;
            const catLabel = vis
              ? (it.content_type === "meme" ? "Meme" : "Ảnh OCR")
              : it.content_type === "song"
                ? (it.topic === "Thơ & Dân ca" ? "Thơ & Dân ca" : "Nhạc Hoa")
                : (it.topic === "Phim ngắn" ? "Phim ngắn" : "Hội thoại");
            const durText = vis
              ? (it.stats && it.stats.total_segments ? `${it.stats.total_segments} dòng` : "")
              : fmtDur(it.duration);
            const subLine = [it.artist, learnable(it) && hsk ? `HSK ${hsk > 6 ? "7–9" : hsk}` : ""].filter(Boolean).join(" · ");
            return `<a class="card media-card" href="#/media/watch/${encodeURIComponent(it.content_id)}">
              <div class="media-thumb">
                ${thumb
                  ? `<img src="${esc(thumb)}" alt="" loading="lazy" decoding="async">`
                  : `<div class="media-thumb-fallback">${ic(vis ? "image" : "video")}<span>${esc(catLabel)}</span></div>`}
                ${cat === "all" ? `<span class="media-thumb-badge">${esc(catLabel)}</span>` : ""}
                ${durText ? `<span class="media-thumb-dur">${esc(durText)}</span>` : ""}
              </div>
              <div class="media-card-body">
                <div class="media-card-title">${esc(it.title)}</div>
                ${subLine ? `<div class="small muted media-card-sub">${esc(subLine)}</div>` : ""}
                <div class="media-card-foot">
                  ${learnable(it) && window.MediaLevel ? MediaLevel.badgeHtml(it.content_id) : ""}
                  ${local ? `<span class="pill blue">Lời tự thêm</span>`
                    : !isFull ? `<span class="small muted">Chưa có lời · tự thêm trên máy</span>`
                    : it.asr_engine === "public_domain_lyrics" ? `<span class="pill gold">Lời 3 dòng · chưa khớp nhạc</span>`
                    : `<span class="pill green">${vis ? "Chú thích 3 dòng" : "Đủ phụ đề 3 dòng"}</span>`}
                </div>
              </div>
            </a>`;
          }).join("")}</div>`;

          if (filtered.length > pageSize) {
            moreWrap.classList.remove("hidden");
            moreBtn.textContent = `Xem thêm (${filtered.length - pageSize} video)`;
          } else {
            moreWrap.classList.add("hidden");
          }
        }

        tabs.addEventListener("click", (e) => {
          const b = e.target.closest("button[data-cat]");
          if (!b) return;
          cat = b.dataset.cat;
          pageSize = 24;
          tabs.querySelectorAll("button").forEach((x) => {
            const on = x === b;
            x.classList.toggle("active", on);
            x.setAttribute("aria-selected", String(on));
          });
          el.querySelector("#media-mine-note").classList.toggle("hidden", cat !== "mine");
          render();
        });
        qIn.oninput = () => { pageSize = 24; render(); };
        moreBtn.onclick = () => { pageSize += 24; render(); };

        Promise.all([fetchPublishedCatalog(), window.MediaLevel ? MediaLevel.load() : null])
          .then(([items]) => {
            allItems = items.slice().sort((a, b) => itemRank(a) - itemRank(b));
            const ok = allItems.filter(learnable);
            const cSong = ok.filter((i) => i.content_type === "song").length;
            const cVis = ok.filter(isVisual).length;
            const cVid = ok.length - cSong - cVis;

            const setTab = (k, lbl, n) => {
              const b = tabs.querySelector(`[data-cat="${k}"]`);
              if (b) b.innerHTML = `${lbl} <span class="muted small">${n}</span>`;
            };
            setTab("all", "Tất cả", ok.length);
            setTab("song", "Bài hát & thơ", cSong);
            setTab("video", "Video", cVid);
            setTab("visual", "Ảnh & Meme", cVis);
            setTab("mine", "Tự thêm lời", allItems.length - ok.length);

            render();
            if (window.App && App.fitTabs) App.fitTabs();
          })
          .catch(() => { box.innerHTML = `<div class="card center empty"><h2>Chưa tải được thư viện</h2><p class="muted">Kiểm tra kết nối mạng rồi mở lại trang.</p></div>`; });
        hasServer().then((on) => { if (on) el.querySelector("#media-add").classList.remove("hidden"); });
      },
    };
  }

  // ---------- #/media/watch/:id : Trình phát 3 dòng ----------
  function watch(id) {
    if (!id) return list();
    const html = `
      <div class="row between mb">
        <a class="backlink" style="margin:0" href="#/media">${ic("back")} Thư viện video</a>
        <div class="row" id="mp-actions"></div>
      </div>
      <div id="mp-head"></div>
      <div id="mp-mount" class="mt"><div class="skeleton-list" aria-busy="true">${"<div class='skeleton'></div>".repeat(3)}</div></div>
      <div id="mp-words" class="mt"></div>
      <div id="mp-practice" class="mt"></div>
    `;
    return {
      html,
      after(el) {
        const head = el.querySelector("#mp-head");
        const mountEl = el.querySelector("#mp-mount");
        fetchItemDoc(id)
          .then((raw) => {
            const doc = window.MediaLocal ? MediaLocal.apply(raw) : raw;
            const isImg = doc.content_type === "image" || doc.content_type === "meme";
            const starter = doc.subtitle_mode === "study_starter";
            const actions = el.querySelector("#mp-actions");
            const lyricsLabel = starter ? (doc.content_type === "song" ? "Thêm lời" : "Thêm phụ đề") : doc._local ? "Sửa lời" : doc._unsynced ? "Khớp lời theo nhạc" : "";
            if (!isImg && lyricsLabel) actions.insertAdjacentHTML("beforeend", `<a class="btn btn-sm" href="#/media/lyrics/${encodeURIComponent(id)}">${ic("pen")}<span>${lyricsLabel}</span></a>`);
            hasServer().then((on) => {
              if (on && el.isConnected) actions.insertAdjacentHTML("beforeend", `<a class="btn btn-sm" href="#/media/edit/${encodeURIComponent(id)}">${ic("pen")}<span>${isImg ? "Sửa chú thích" : "Sửa phụ đề"}</span></a><a class="btn btn-sm" href="#/media/admin">${ic("settings")}<span>Quản lý</span></a>`);
            });
            const st = STATUS_META[doc.status] || STATUS_META.draft_auto;
            const metaParts = [
              doc.artist,
              isImg ? (doc.segments ? `${doc.segments.length} dòng chữ` : "") : (doc.duration ? fmtDur(doc.duration) : ""),
            ].filter(Boolean);
            head.innerHTML = `
              <div class="row between" style="align-items:flex-start">
                <div>
                  <h1 style="margin:0">${esc(doc.title)}</h1>
                  <div class="media-meta-row" style="margin-top:6px">
                    ${doc.status !== "published" ? `<span class="pill ${st.cls}">${st.label}</span>` : ""}
                    ${isImg ? `<span class="pill">${doc.content_type === "meme" ? "Meme" : "Ảnh OCR"}</span>` : ""}
                    ${metaParts.length ? `<span>${esc(metaParts.join(" · "))}</span>` : ""}
                    ${doc.stats && doc.stats.low_confidence_words ? `<span class="pill gold">${doc.stats.low_confidence_words} từ cần kiểm tra</span>` : ""}
                  </div>
                </div>
                ${doc.status !== "published" ? `<div class="row">
                  ${doc.status === "draft_auto" ? `<button type="button" class="btn btn-sm" id="q-review">${ic("check")} Duyệt</button>` : ""}
                  <button type="button" class="btn btn-sm btn-primary" id="q-pub">${ic("check")} Xuất bản</button>
                </div>` : ""}
              </div>
            `;
            const setStatus = async (nextStatus) => {
              let res, d = {};
              try {
                res = await fetch(`/api/media/${encodeURIComponent(doc.content_id)}/status`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ status: nextStatus }),
                });
                d = await res.json().catch(() => ({}));
              } catch (e) { toast("Cần bật máy chủ cục bộ để đổi trạng thái", { type: "error" }); return; }
              if (!res.ok) { toast(d.detail || "Không cập nhật được trạng thái", { type: "error" }); return; }
              toast(nextStatus === "published" ? "Đã xuất bản" : "Đã chuyển sang Đã duyệt");
              App.route();
            };
            const revBtn = head.querySelector("#q-review");
            if (revBtn) revBtn.onclick = () => setStatus("reviewed");
            const pubBtn = head.querySelector("#q-pub");
            if (pubBtn) pubBtn.onclick = () => setStatus("published");

            let player = null;
            if (isImg && window.MediaImageViewer) MediaImageViewer.mount(mountEl, doc);
            else if (starter) {
              // phụ đề giữ chỗ không khớp với video: chỉ phát video, mời tự thêm lời
              mountEl.innerHTML = `<div class="mp-video-wrap" id="st-video"></div>
                <div class="card mt">
                  <h3 style="margin-top:0">Chưa có ${doc.content_type === "song" ? "lời" : "phụ đề"} cho mục này</h3>
                  <p class="small muted">Dán lời tiếng Trung (hoặc tệp .lrc), thêm lời dịch nếu có, rồi bấm theo nhạc để khớp thời gian. Lời chỉ lưu trên trình duyệt này.</p>
                  <a class="btn btn-primary" href="#/media/lyrics/${encodeURIComponent(id)}">${ic("pen")}<span>${lyricsLabel}</span></a>
                </div>`;
              const c = MediaPlayer.mountMediaEngine(mountEl.querySelector("#st-video"), doc, 1, () => {});
              const stop = () => { if (!mountEl.isConnected) { c.destroy(); return; } requestAnimationFrame(stop); };
              stop();
            } else player = MediaPlayer.mount(mountEl, doc);
            if (!starter) {
              // từ mới trong video và bài luyện từ chính các câu của video (Nghe chép cần mốc thời gian thật)
              const wordsEl = el.querySelector("#mp-words");
              if (window.MediaLevel && !doc._local) MediaLevel.load().then(() => { if (!el.isConnected) return; wordsEl.innerHTML = MediaLevel.newWordsHtml(id); MediaLevel.bind(wordsEl); });
              if (window.MediaPractice) MediaPractice.mount(el.querySelector("#mp-practice"), doc, player && !doc._unsynced ? player.controller : null);
            }
          })
          .catch((err) => {
            mountEl.innerHTML = err.message === "NOT_FOUND"
              ? `<div class="card center empty"><h2>Không tìm thấy video</h2><a class="btn btn-primary" href="#/media">Về thư viện</a></div>`
              : serverHintHtml();
          });
      },
    };
  }

  // ---------- #/media/edit/:id : Trình sửa phụ đề song song ----------
  function edit(id) {
    if (!id) return admin();
    const html = `<div id="ed-root"><div class="skeleton-list" aria-busy="true">${"<div class='skeleton'></div>".repeat(3)}</div></div>`;
    return {
      html,
      after(el) {
        const root = el.querySelector("#ed-root");
        fetchItemDoc(id)
          .then((doc) => MediaEditor.mount(root, doc))
          .catch((err) => {
            root.innerHTML = err.message === "NOT_FOUND"
              ? `<div class="card center empty"><h2>Không tìm thấy nội dung</h2><a class="btn btn-primary" href="#/media/admin">Về trang quản lý</a></div>`
              : serverHintHtml();
          });
      },
    };
  }

  // ---------- #/media/admin : Quản lý video chia 3 tab rõ ràng ----------
  // Trang chỉ chạy với máy chủ cục bộ: trên GitHub Pages thì báo cách bật
  function needServer(view) {
    return {
      html: `<div class="skeleton-list" aria-busy="true">${"<div class='skeleton'></div>".repeat(3)}</div>`,
      after(el) {
        hasServer().then((on) => {
          if (!el.isConnected) return;
          if (!on) { el.innerHTML = `<a class="backlink" href="#/media">${ic("back")} Thư viện video</a>${serverHintHtml()}`; return; }
          const v = view();
          el.innerHTML = v.html;
          if (v.after) v.after(el);
          if (window.App && App.fitTabs) App.fitTabs();
        });
      },
    };
  }

  // ---------- #/media/lyrics/:id : tự thêm lời, lưu trên máy ----------
  function lyrics(id) {
    if (!id) return list();
    return {
      html: `<a class="backlink" href="#/media/watch/${encodeURIComponent(id)}">${ic("back")} Quay lại video</a><h1 id="ly-title">Thêm lời</h1><div id="ly-root"><div class="skeleton-list" aria-busy="true"><div class='skeleton'></div></div></div>`,
      after(el) {
        const root = el.querySelector("#ly-root");
        fetchItemDoc(id)
          .then((doc) => { el.querySelector("#ly-title").textContent = doc.title; MediaLyrics.mount(root, doc); })
          .catch(() => { root.innerHTML = `<div class="card center empty"><h2>Không tìm thấy mục này</h2><a class="btn btn-primary" href="#/media">Về thư viện</a></div>`; });
      },
    };
  }

  function admin() {
    const html = `
      <a class="backlink" href="#/media">${ic("back")} Thư viện nội dung</a>
      <h1>Quản lý video, ảnh &amp; phụ đề</h1>
      <p class="subtitle">Thêm link YouTube, Bilibili, tải video hoặc tải ảnh/meme lên để nhận dạng chữ Hán (PaddleOCR), tạo 3 dòng và xuất bản.</p>

      <div class="tabs mt" id="adm-section-tabs" role="tablist" aria-label="Chức năng quản lý">
        <button type="button" role="tab" aria-selected="true" class="active" data-sec="add">Thêm nội dung</button>
        <button type="button" role="tab" aria-selected="false" data-sec="list" id="adm-tab-list">Danh sách</button>
        <button type="button" role="tab" aria-selected="false" data-sec="acc">Đo độ chính xác</button>
      </div>

      <!-- Tab 1: Thêm nội dung -->
      <section class="card" id="adm-panel-add">
        <div class="row between mb" style="gap:10px">
          <div class="segmented" id="adm-mode-tabs" role="tablist" aria-label="Cách thêm nội dung">
            <button type="button" role="tab" aria-selected="true" class="active" data-mode="embed">Nhúng YouTube / Bilibili</button>
            <button type="button" role="tab" aria-selected="false" data-mode="upload">Tải video</button>
            <button type="button" role="tab" aria-selected="false" data-mode="image">Tải ảnh / meme</button>
          </div>
          <details class="adm-rule-toggle">
            <summary class="small muted">Quy định nguồn &amp; giấy phép</summary>
            <div class="adm-notice mt">
              Chỉ nhận: (1) nội dung tự quay/thu/vẽ, (2) <b>CC0 / CC BY / CC BY-SA</b> (không nhận loại có <b>ND</b>), (3) Phạm vi công cộng (Public Domain), (4) có văn bản đồng ý của tác giả, hoặc (5) nhúng trình phát chính thức YouTube / Bilibili (không tải video về máy chủ). Thiếu nguồn hoặc giấy phép sẽ không xuất bản được.
            </div>
          </details>
        </div>

        <!-- Cách 1: Nhúng chính thức YouTube / Bilibili -->
        <form id="adm-embed-form" class="adm-form">
          <div class="adm-grid">
            <div class="adm-field">
              <label for="e-url">Link YouTube hoặc Bilibili <span class="adm-req">*</span></label>
              <input id="e-url" type="url" placeholder="https://www.youtube.com/watch?v=... hoặc https://www.bilibili.com/video/BV..." required>
            </div>
            <div class="adm-field">
              <label for="e-title">Tiêu đề hiển thị <span class="adm-req">*</span></label>
              <input id="e-title" type="text" placeholder="Ví dụ: 绿色 (Màu Xanh)" required>
            </div>
          </div>

          <div class="adm-grid">
            <div class="adm-field">
              <label for="e-type">Loại nội dung</label>
              <select id="e-type">
                <option value="song">Bài hát (Nhạc Hoa)</option>
                <option value="video">Video / Phim ngắn</option>
              </select>
            </div>
            <div class="adm-field">
              <label for="e-topic">Chủ đề</label>
              <select id="e-topic">
                <option value="Nhạc Hoa">Nhạc Hoa</option>
                <option value="Phim ngắn">Phim ngắn</option>
                <option value="Hội thoại thực tế">Hội thoại thực tế</option>
                <option value="Thơ & Dân ca">Thơ &amp; Dân ca</option>
              </select>
            </div>
            <div class="adm-field">
              <label for="e-artist">Ca sĩ / Kênh / Tác giả</label>
              <input id="e-artist" type="text" placeholder="Để trống nếu muốn tự lấy từ link">
            </div>
          </div>

          <div class="adm-grid">
            <div class="adm-field">
              <label for="e-sub-fmt">Lời hoặc phụ đề kèm theo (không bắt buộc)</label>
              <select id="e-sub-fmt">
                <option value="none">Chưa có — sẽ nhập sau trong Trình sửa phụ đề</option>
                <option value="lrc">Tệp lời nhạc LRC ([00:15.20] 中文)</option>
                <option value="srt">Phụ đề SRT (.srt)</option>
                <option value="vtt">Phụ đề WebVTT (.vtt)</option>
                <option value="text">Văn bản từng dòng (Chữ Hán | Tiếng Việt)</option>
              </select>
            </div>
            <div class="adm-field">
              <label for="e-sub-file">Hoặc chọn tệp từ máy (.lrc, .srt, .vtt)</label>
              <input id="e-sub-file" type="file" accept=".lrc,.srt,.vtt,.txt">
            </div>
          </div>

          <div class="adm-field hidden" id="e-sub-wrap">
            <label for="e-sub-txt">Nội dung lời / phụ đề (tự tạo Pinyin, biến điệu và dịch tiếng Việt)</label>
            <textarea id="e-sub-txt" placeholder="[00:12.00] 你好，欢迎来到我的频道。"></textarea>
          </div>

          <div id="e-err" class="adm-warn-box hidden"></div>

          <div class="row">
            <button type="submit" class="btn btn-primary btn-lg" id="e-submit">${ic("plus")}<span>Thêm video nhúng</span></button>
          </div>
        </form>

        <!-- Cách 2: Tải video từ máy (tự tạo phụ đề 3 dòng) -->
        <form id="adm-upload" class="adm-form hidden">
          <div class="adm-grid">
            <div class="adm-field">
              <label for="f-file">Tệp video (.mp4, .webm, .mov, .mkv) <span class="adm-req">*</span></label>
              <input id="f-file" name="file" type="file" accept=".mp4,.webm,.mov,.mkv,.m4v,.avi" required>
            </div>
            <div class="adm-field">
              <label for="f-title">Tiêu đề <span class="adm-req">*</span></label>
              <input id="f-title" name="title" type="text" placeholder="Ví dụ: Đi ngân hàng mở thẻ" required>
            </div>
            <div class="adm-field">
              <label for="f-topic">Chủ đề</label>
              <select id="f-topic" name="topic">
                <option value="Hội thoại thực tế">Hội thoại thực tế</option>
                <option value="Phim ngắn">Phim ngắn</option>
                <option value="Nhạc Hoa">Nhạc Hoa</option>
                <option value="Thơ & Dân ca">Thơ &amp; Dân ca</option>
              </select>
            </div>
          </div>

          <div class="adm-grid">
            <div class="adm-field">
              <label for="f-srctype">Nhóm nguồn hợp lệ <span class="adm-req">*</span></label>
              <select id="f-srctype" name="source_type" required>
                <option value="self_created">1. Tự quay / tự thu / tự vẽ</option>
                <option value="cc0">2a. Creative Commons CC0</option>
                <option value="cc-by">2b. Creative Commons CC BY (ghi công tác giả)</option>
                <option value="cc-by-sa">2c. Creative Commons CC BY-SA</option>
                <option value="public_domain">3. Phạm vi công cộng (Public Domain)</option>
                <option value="written_permission">4. Tác giả đồng ý bằng văn bản</option>
              </select>
            </div>
            <div class="adm-field">
              <label for="f-lic">Giấy phép <span class="adm-req">*</span></label>
              <input id="f-lic" name="license" type="text" value="${esc(DEFAULT_LICENSES.self_created)}" required>
            </div>
          </div>

          <div class="adm-grid">
            <div class="adm-field">
              <label for="f-srcname">Nguồn gốc <span class="adm-req">*</span></label>
              <input id="f-srcname" name="source_name" type="text" placeholder="Tự quay / Wikimedia Commons / Thơ Đường" required>
            </div>
            <div class="adm-field">
              <label for="f-author">Tác giả (bắt buộc với CC BY / CC BY-SA)</label>
              <input id="f-author" name="author" type="text" placeholder="Tên tác giả để ghi công">
            </div>
            <div class="adm-field">
              <label for="f-url">Liên kết nguồn (nếu có)</label>
              <input id="f-url" name="source_url" type="url" placeholder="https://...">
            </div>
          </div>

          <div class="adm-field hidden" id="proof-wrap">
            <label for="f-proof">Bằng chứng đồng ý bằng văn bản <span class="adm-req">*</span></label>
            <input id="f-proof" name="permission_proof" type="text" placeholder="Nội dung hoặc đường dẫn thư đồng ý của tác giả">
          </div>

          <details id="llm-details">
            <summary class="small muted" style="cursor:pointer">Tùy chọn nâng cao (mô hình nhận dạng giọng nói &amp; dịch thuật)</summary>
            <div class="adm-grid mt">
              <div class="adm-field">
                <label for="f-asr">Bộ nhận dạng giọng nói</label>
                <select id="f-asr" name="asr_engine">
                  <option value="auto">Mặc định — FunASR Paraformer-zh + fa-zh (khuyên dùng)</option>
                  <option value="funasr-paraformer">FunASR Paraformer-zh + fa-zh</option>
                  <option value="funasr-sensevoice">FunASR SenseVoiceSmall</option>
                  <option value="faster-whisper-large-v3">faster-whisper large-v3</option>
                  <option value="faster-whisper-small">faster-whisper small</option>
                </select>
              </div>
              <div class="adm-field">
                <label for="f-trans">Cách dịch tiếng Việt</label>
                <select id="f-trans" name="translation_mode">
                  <option value="auto">Tự động (ưu tiên LLM nếu có khóa, còn lại dịch ngoại tuyến)</option>
                  <option value="opus">Dịch ngoại tuyến — Helsinki-NLP/opus-mt-zh-vi</option>
                  <option value="llm">Dịch qua API mô hình ngôn ngữ (LLM)</option>
                </select>
              </div>
            </div>
            <div class="adm-grid mt">
              <div class="adm-field">
                <label for="f-llm-url">Địa chỉ API (OpenAI-compatible / Ollama)</label>
                <input id="f-llm-url" name="llm_base_url" type="url" placeholder="https://api.openai.com/v1 hoặc http://localhost:11434/v1">
              </div>
              <div class="adm-field">
                <label for="f-llm-model">Tên mô hình</label>
                <input id="f-llm-model" name="llm_model" type="text" placeholder="gpt-4o-mini / qwen2.5:7b">
              </div>
              <div class="adm-field">
                <label for="f-llm-key">Khóa API (không lưu lên đĩa)</label>
                <input id="f-llm-key" name="llm_api_key" type="password" placeholder="sk-...">
              </div>
            </div>
          </details>

          <div id="adm-err" class="adm-warn-box hidden"></div>

          <div class="row">
            <button type="submit" class="btn btn-primary btn-lg" id="adm-submit">${ic("upload")}<span>Tải lên &amp; Tạo phụ đề</span></button>
          </div>
        </form>

        <!-- Cách 3: Tải ảnh / meme (PaddleOCR tự động giữ vị trí từng dòng) -->
        <form id="adm-image-form" class="adm-form hidden">
          <div class="adm-grid">
            <div class="adm-field">
              <label for="i-file">Tệp ảnh (.png, .jpg, .webp) <span class="adm-req">*</span></label>
              <input id="i-file" name="file" type="file" accept=".png,.jpg,.jpeg,.webp" required>
            </div>
            <div class="adm-field">
              <label for="i-title">Tiêu đề <span class="adm-req">*</span></label>
              <input id="i-title" name="title" type="text" placeholder="Ví dụ: Biển hiệu quán trà sữa / Meme học tiếng Trung" required>
            </div>
            <div class="adm-field">
              <label for="i-type">Phân loại</label>
              <select id="i-type" name="content_type">
                <option value="image">Ảnh thực tế (biển hiệu, thực đơn, áp phích)</option>
                <option value="meme">Meme tiếng Trung</option>
              </select>
            </div>
          </div>

          <div class="adm-grid">
            <div class="adm-field">
              <label for="i-srctype">Nhóm nguồn hợp lệ <span class="adm-req">*</span></label>
              <select id="i-srctype" name="source_type" required>
                <option value="self_created">1. Tự chụp / tự vẽ / tự tạo</option>
                <option value="cc0">2a. Creative Commons CC0</option>
                <option value="cc-by">2b. Creative Commons CC BY (ghi công tác giả)</option>
                <option value="cc-by-sa">2c. Creative Commons CC BY-SA</option>
                <option value="public_domain">3. Phạm vi công cộng (Public Domain)</option>
                <option value="written_permission">4. Tác giả đồng ý bằng văn bản</option>
              </select>
            </div>
            <div class="adm-field">
              <label for="i-lic">Giấy phép <span class="adm-req">*</span></label>
              <input id="i-lic" name="license" type="text" value="${esc(DEFAULT_LICENSES.self_created)}" required>
            </div>
            <div class="adm-field">
              <label for="i-topic">Chủ đề</label>
              <input id="i-topic" name="topic" type="text" value="Ảnh thực tế" placeholder="Ảnh thực tế / Meme / Đời sống">
            </div>
          </div>

          <div class="adm-grid">
            <div class="adm-field">
              <label for="i-srcname">Nguồn gốc <span class="adm-req">*</span></label>
              <input id="i-srcname" name="source_name" type="text" placeholder="Tự chụp / Wikimedia Commons / Tự thiết kế" required>
            </div>
            <div class="adm-field">
              <label for="i-author">Tác giả (bắt buộc với CC BY / CC BY-SA)</label>
              <input id="i-author" name="author" type="text" placeholder="Tên tác giả để ghi công">
            </div>
            <div class="adm-field">
              <label for="i-url">Liên kết nguồn (nếu có)</label>
              <input id="i-url" name="source_url" type="url" placeholder="https://...">
            </div>
          </div>

          <div class="adm-field hidden" id="i-proof-wrap">
            <label for="i-proof">Bằng chứng đồng ý bằng văn bản <span class="adm-req">*</span></label>
            <input id="i-proof" name="permission_proof" type="text" placeholder="Nội dung hoặc đường dẫn thư đồng ý của tác giả">
          </div>

          <details>
            <summary class="small muted" style="cursor:pointer">Tùy chọn dịch tiếng Việt (mặc định dịch ngoại tuyến, có thể nối LLM)</summary>
            <div class="adm-grid mt">
              <div class="adm-field">
                <label for="i-trans">Cách dịch</label>
                <select id="i-trans" name="translation_mode">
                  <option value="auto">Tự động (LLM nếu có khóa, còn lại dịch ngoại tuyến)</option>
                  <option value="opus">Dịch ngoại tuyến — Helsinki-NLP/opus-mt-zh-vi</option>
                  <option value="llm">Dịch qua API mô hình ngôn ngữ (LLM)</option>
                </select>
              </div>
              <div class="adm-field">
                <label for="i-llm-url">Địa chỉ API</label>
                <input id="i-llm-url" name="llm_base_url" type="url" placeholder="https://api.openai.com/v1 hoặc http://localhost:11434/v1">
              </div>
              <div class="adm-field">
                <label for="i-llm-model">Tên mô hình</label>
                <input id="i-llm-model" name="llm_model" type="text" placeholder="gpt-4o-mini / qwen2.5:7b">
              </div>
              <div class="adm-field">
                <label for="i-llm-key">Khóa API</label>
                <input id="i-llm-key" name="llm_api_key" type="password" placeholder="sk-...">
              </div>
            </div>
          </details>

          <div id="i-err" class="adm-warn-box hidden"></div>

          <div class="row">
            <button type="submit" class="btn btn-primary btn-lg" id="i-submit">${ic("image")}<span>Tải ảnh &amp; Nhận dạng chữ Hán</span></button>
          </div>
        </form>

        <div id="adm-job-box" class="adm-job mt hidden"></div>
      </section>

      <!-- Tab 2: Danh sách & trạng thái duyệt -->
      <section class="card hidden" id="adm-panel-list">
        <div class="media-toolbar" style="margin-top:0">
          <input id="adm-q" class="media-search" type="search" placeholder="Tìm theo tiêu đề, ca sĩ, nguồn…">
          <select id="adm-status-f" class="media-select" aria-label="Lọc theo trạng thái">
            <option value="all">Mọi trạng thái</option>
            <option value="draft_auto">Bản nháp</option>
            <option value="reviewed">Đã duyệt</option>
            <option value="published">Đã xuất bản</option>
          </select>
          <button type="button" class="btn btn-sm" id="adm-refresh">${ic("repeat")}<span>Làm mới</span></button>
        </div>
        <div id="adm-items" class="mt"><div class="muted small">Đang tải…</div></div>
      </section>

      <!-- Tab 3: Đo độ chính xác phụ đề -->
      <section class="card hidden" id="adm-panel-acc">
        <p class="small muted" style="margin-top:0">Đối chiếu bản phụ đề máy tạo với bản đã sửa tay để xem tỉ lệ chính xác của chữ Hán, Pinyin, chữ đa âm và độ lệch thời gian.</p>
        <div class="adm-form">
          <div class="adm-grid">
            <div class="adm-field">
              <label for="acc-id">Chọn video</label>
              <select id="acc-id"></select>
            </div>
            <div class="adm-field">
              <label for="acc-fmt">Định dạng bản sửa tay</label>
              <select id="acc-fmt">
                <option value="text">Văn bản từng dòng (Chữ Hán | Pinyin | Tiếng Việt)</option>
                <option value="vtt">WebVTT (.vtt)</option>
                <option value="srt">SubRip (.srt)</option>
                <option value="json">JSON phụ đề (.json)</option>
              </select>
            </div>
            <div class="adm-field">
              <label for="acc-file">Hoặc nạp từ tệp</label>
              <input id="acc-file" type="file" accept=".txt,.srt,.vtt,.json">
            </div>
          </div>
          <div class="adm-field">
            <label for="acc-ref">Nội dung bản sửa tay</label>
            <textarea id="acc-ref" placeholder="你好，今天我们一起去银行。 | ní hǎo jīn tiān wǒ men yì qǐ qù yín háng | Xin chào, hôm nay chúng ta cùng đi ngân hàng."></textarea>
          </div>
          <div class="row">
            <button type="button" class="btn btn-primary" id="acc-run">${ic("chart")}<span>So sánh độ chính xác</span></button>
          </div>
        </div>
        <div id="acc-out" class="mt"></div>
      </section>
    `;

    return {
      html,
      after(el) {
        const secTabs = el.querySelector("#adm-section-tabs");
        const tabListBtn = el.querySelector("#adm-tab-list");
        const panels = {
          add: el.querySelector("#adm-panel-add"),
          list: el.querySelector("#adm-panel-list"),
          acc: el.querySelector("#adm-panel-acc"),
        };

        const modeTabs = el.querySelector("#adm-mode-tabs");
        const embedForm = el.querySelector("#adm-embed-form");
        const uploadForm = el.querySelector("#adm-upload");
        const imageForm = el.querySelector("#adm-image-form");
        const iType = el.querySelector("#i-type");
        const iTopic = el.querySelector("#i-topic");
        const iSrcType = el.querySelector("#i-srctype");
        const iLic = el.querySelector("#i-lic");
        const iProofWrap = el.querySelector("#i-proof-wrap");
        const iProof = el.querySelector("#i-proof");
        const iErr = el.querySelector("#i-err");
        const iSubmit = el.querySelector("#i-submit");
        const eSubFmt = el.querySelector("#e-sub-fmt");
        const eSubFile = el.querySelector("#e-sub-file");
        const eSubWrap = el.querySelector("#e-sub-wrap");
        const eSubTxt = el.querySelector("#e-sub-txt");
        const eErr = el.querySelector("#e-err");
        const eSubmit = el.querySelector("#e-submit");

        const srcType = el.querySelector("#f-srctype");
        const licInput = el.querySelector("#f-lic");
        const proofWrap = el.querySelector("#proof-wrap");
        const proofInput = el.querySelector("#f-proof");
        const transSel = el.querySelector("#f-trans");
        const llmDetails = el.querySelector("#llm-details");
        const errBox = el.querySelector("#adm-err");
        const jobBox = el.querySelector("#adm-job-box");
        const submitBtn = el.querySelector("#adm-submit");
        const itemsBox = el.querySelector("#adm-items");
        const admQ = el.querySelector("#adm-q");
        const admStatusF = el.querySelector("#adm-status-f");
        const accIdSel = el.querySelector("#acc-id");
        const accFmt = el.querySelector("#acc-fmt");
        const accFile = el.querySelector("#acc-file");
        const accRef = el.querySelector("#acc-ref");
        const accOut = el.querySelector("#acc-out");

        let cachedItems = [];

        function switchSection(sec) {
          secTabs.querySelectorAll("button[data-sec]").forEach((b) => {
            const on = b.dataset.sec === sec;
            b.classList.toggle("active", on);
            b.setAttribute("aria-selected", String(on));
          });
          Object.entries(panels).forEach(([k, p]) => p.classList.toggle("hidden", k !== sec));
        }

        secTabs.addEventListener("click", (e) => {
          const b = e.target.closest("button[data-sec]");
          if (b) switchSection(b.dataset.sec);
        });

        modeTabs.addEventListener("click", (e) => {
          const b = e.target.closest("button[data-mode]");
          if (!b) return;
          modeTabs.querySelectorAll("button").forEach((x) => {
            const on = x === b;
            x.classList.toggle("active", on);
            x.setAttribute("aria-selected", String(on));
          });
          embedForm.classList.toggle("hidden", b.dataset.mode !== "embed");
          uploadForm.classList.toggle("hidden", b.dataset.mode !== "upload");
          imageForm.classList.toggle("hidden", b.dataset.mode !== "image");
        });

        function bindSourceTypeSync(selEl, licEl, proofWrapEl, proofEl) {
          const sync = () => {
            const v = selEl.value;
            licEl.value = DEFAULT_LICENSES[v] || "";
            const needProof = v === "written_permission";
            proofWrapEl.classList.toggle("hidden", !needProof);
            proofEl.required = needProof;
          };
          selEl.onchange = sync;
          return sync;
        }

        function validateUploadCompliance(stVal, licVal, authorVal, proofVal, noun) {
          if (FORBIDDEN_ND_RE.test(licVal)) {
            return `Không chấp nhận giấy phép có điều khoản ND (không cho tạo bản dịch/${noun}).`;
          }
          if ((stVal === "cc-by" || stVal === "cc-by-sa") && !authorVal) {
            return "Giấy phép CC BY / CC BY-SA bắt buộc ghi rõ tên tác giả.";
          }
          if (stVal === "written_permission" && !proofVal) {
            return "Cần nhập bằng chứng đồng ý bằng văn bản của tác giả.";
          }
          return "";
        }

        iType.onchange = () => { iTopic.value = iType.value === "meme" ? "Meme" : "Ảnh thực tế"; };
        const syncImageSrc = bindSourceTypeSync(iSrcType, iLic, iProofWrap, iProof);

        eSubFmt.onchange = () => { eSubWrap.classList.toggle("hidden", eSubFmt.value === "none"); };
        eSubFile.onchange = () => {
          const f = eSubFile.files && eSubFile.files[0];
          if (!f) return;
          const ext = f.name.split(".").pop().toLowerCase();
          eSubFmt.value = ["lrc", "srt", "vtt"].includes(ext) ? ext : "text";
          eSubWrap.classList.remove("hidden");
          const rd = new FileReader();
          rd.onload = () => { eSubTxt.value = String(rd.result || ""); };
          rd.readAsText(f, "utf-8");
        };

        embedForm.onsubmit = async (e) => {
          e.preventDefault();
          eErr.classList.add("hidden");
          eSubmit.disabled = true;
          try {
            const res = await fetch("/api/media/embed", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                embed_url: el.querySelector("#e-url").value.trim(),
                title: el.querySelector("#e-title").value.trim(),
                content_type: el.querySelector("#e-type").value,
                topic: el.querySelector("#e-topic").value,
                artist: el.querySelector("#e-artist").value.trim(),
                subtitle_format: eSubFmt.value,
                subtitle_text: eSubTxt.value,
                publish_immediately: false,
              }),
            });
            const d = await res.json();
            if (!res.ok) {
              eErr.textContent = d.detail || "Không thêm được link nhúng.";
              eErr.classList.remove("hidden");
              eSubmit.disabled = false;
              return;
            }
            toast("Đã thêm video mới. Mở Trình sửa phụ đề để duyệt và xuất bản.");
            embedForm.reset();
            eSubWrap.classList.add("hidden");
            await loadItems();
            switchSection("list");
          } catch (err) {
            eErr.textContent = "Không kết nối được máy chủ cục bộ (http://127.0.0.1:8787).";
            eErr.classList.remove("hidden");
          }
          eSubmit.disabled = false;
        };

        bindSourceTypeSync(srcType, licInput, proofWrap, proofInput);
        transSel.onchange = () => { if (transSel.value === "llm") llmDetails.open = true; };

        function renderAdminItems() {
          const rawQ = (admQ.value || "").trim();
          const bq = bare(rawQ);
          const sf = admStatusF.value;
          const list = cachedItems.filter((it) => {
            if (sf !== "all" && it.status !== sf) return false;
            if (!bq) return true;
            const src = it.source || {};
            const h = `${it.title || ""} ${it.artist || ""} ${it.topic || ""} ${src.source_name || ""} ${src.license || ""}`;
            return h.toLowerCase().includes(rawQ.toLowerCase()) || bare(h).includes(bq);
          });
          const shown = list.slice(0, 40);
          if (!shown.length) {
            itemsBox.innerHTML = `<p class="muted small">Không có mục nào khớp.</p>`;
            return;
          }
          itemsBox.innerHTML = `<p class="small muted mb">Hiển thị ${shown.length} / ${list.length} video</p><div class="stack">${shown.map((it) => {
            const st = STATUS_META[it.status] || STATUS_META.draft_auto;
            const src = it.source || {};
            const lowW = (it.stats && it.stats.low_confidence_words) || 0;
            return `<div class="card adm-item-row">
              <div class="row between">
                <div style="min-width:0;flex:1">
                  <div class="media-card-title">${esc(it.title)}</div>
                  <div class="media-meta-row" style="margin-top:4px">
                    <span class="pill ${st.cls}">${st.label}</span>
                    ${it.topic ? `<span>${esc(it.topic)}</span>` : ""}
                    ${it.subtitle_mode === "full" ? `<span class="pill green">Đủ phụ đề</span>` : ""}
                    ${lowW ? `<span class="pill gold">${lowW} từ cần kiểm tra</span>` : ""}
                  </div>
                  <div class="small muted" style="margin-top:4px">
                    Nguồn: ${esc(src.source_name || "Chưa có")} · Giấy phép: ${esc(src.license || "Chưa có")}
                  </div>
                </div>
                <div class="row">
                  <a class="btn btn-sm" href="#/media/watch/${encodeURIComponent(it.content_id)}">${ic("play")}<span>Xem</span></a>
                  <a class="btn btn-sm" href="#/media/edit/${encodeURIComponent(it.content_id)}">${ic("pen")}<span>Sửa</span></a>
                  ${it.status === "draft_auto" ? `<button type="button" class="btn btn-sm" data-st="reviewed" data-id="${esc(it.content_id)}">Duyệt</button>` : ""}
                  ${it.status !== "published" ? `<button type="button" class="btn btn-sm btn-primary" data-st="published" data-id="${esc(it.content_id)}">Xuất bản</button>` : ""}
                  <button type="button" class="btn btn-sm" data-del="${esc(it.content_id)}" aria-label="Xóa" title="Xóa">${ic("x")}</button>
                </div>
              </div>
            </div>`;
          }).join("")}</div>`;

          itemsBox.querySelectorAll("[data-st]").forEach((b) => {
            b.onclick = async () => {
              const r2 = await fetch(`/api/media/${encodeURIComponent(b.dataset.id)}/status`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: b.dataset.st }),
              });
              const d2 = await r2.json();
              if (!r2.ok) { toast(d2.detail || "Không đổi được trạng thái", { type: "error" }); return; }
              toast(b.dataset.st === "published" ? "Đã xuất bản video" : "Đã đánh dấu Đã duyệt");
              loadItems();
            };
          });
          itemsBox.querySelectorAll("[data-del]").forEach((b) => {
            b.onclick = async () => {
              const ok = await uiConfirm("Xóa video này và toàn bộ phụ đề đi kèm?", { danger: true, okText: "Xóa" });
              if (!ok) return;
              await fetch(`/api/media/${encodeURIComponent(b.dataset.del)}`, { method: "DELETE" });
              toast("Đã xóa video");
              loadItems();
            };
          });
        }

        async function loadItems() {
          try {
            const res = await fetch("/api/media");
            if (!res.ok) throw new Error("server");
            const data = await res.json();
            cachedItems = (data.items || []).slice().sort((a, b) => itemRank(a) - itemRank(b));
            tabListBtn.innerHTML = `Danh sách <span class="muted small">${cachedItems.length}</span>`;
            const localAsrItems = cachedItems.filter((it) => (it.source || {}).source_type !== "official_embed");
            const accSource = localAsrItems.length ? localAsrItems : cachedItems;
            accIdSel.innerHTML = accSource.length
              ? accSource.map((it) => `<option value="${esc(it.content_id)}">${esc(it.title)}</option>`).join("")
              : `<option value="">Chưa có video nào</option>`;
            renderAdminItems();
          } catch (e) {
            itemsBox.innerHTML = serverHintHtml();
          }
        }

        admQ.oninput = renderAdminItems;
        admStatusF.onchange = renderAdminItems;
        el.querySelector("#adm-refresh").onclick = loadItems;

        async function pollJob(jobId, contentId, btnToEnable, isImageJob = false) {
          jobBox.classList.remove("hidden");
          const editLabel = isImageJob ? "Mở trình sửa chú thích" : "Mở trình sửa phụ đề";
          const runTitle = isImageJob ? "Đang nhận dạng ảnh (PaddleOCR)…" : "Đang tạo phụ đề 3 dòng…";
          while (el.isConnected) {
            try {
              const r = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
              const j = await r.json();
              jobBox.innerHTML = `
                <div class="row between">
                  <b>${j.status === "failed" ? "Xử lý thất bại" : j.status === "completed" ? "Hoàn tất" : runTitle}</b>
                  <span class="small muted">${j.progress || 0}%</span>
                </div>
                <div class="progress"><span style="width:${j.progress || 0}%;${j.status === "failed" ? "background:var(--danger)" : ""}"></span></div>
                <div class="small ${j.status === "failed" ? "" : "muted"}">${esc(j.message || "")}</div>
                ${j.status === "completed" ? `<div class="row">
                  <a class="btn btn-primary btn-sm" href="#/media/edit/${encodeURIComponent(contentId)}">${ic("pen")} ${editLabel}</a>
                  <a class="btn btn-sm" href="#/media/watch/${encodeURIComponent(contentId)}">${ic("play")} Xem ngay</a>
                </div>` : ""}
              `;
              if (j.status === "completed") {
                if (btnToEnable) btnToEnable.disabled = false;
                toast(isImageJob ? "Đã nhận dạng xong chú thích 3 dòng" : "Đã tạo xong phụ đề 3 dòng");
                loadItems();
                return true;
              }
              if (j.status === "failed") {
                if (btnToEnable) btnToEnable.disabled = false;
                toast("Xử lý gặp lỗi", { type: "error" });
                return false;
              }
            } catch (e) {
              if (btnToEnable) btnToEnable.disabled = false;
              return false;
            }
            await new Promise((res) => setTimeout(res, 1200));
          }
          if (btnToEnable) btnToEnable.disabled = false;
          return false;
        }

        uploadForm.onsubmit = async (e) => {
          e.preventDefault();
          errBox.classList.add("hidden");
          const complianceErr = validateUploadCompliance(
            srcType.value,
            licInput.value.trim(),
            el.querySelector("#f-author").value.trim(),
            proofInput.value.trim(),
            "phụ đề"
          );
          if (complianceErr) {
            errBox.textContent = complianceErr;
            errBox.classList.remove("hidden");
            return;
          }
          const fd = new FormData(uploadForm);
          submitBtn.disabled = true;
          try {
            const res = await fetch("/api/media/upload", { method: "POST", body: fd });
            const data = await res.json();
            if (!res.ok) {
              errBox.textContent = data.detail || "Không tải lên được video.";
              errBox.classList.remove("hidden");
              submitBtn.disabled = false;
              return;
            }
            pollJob(data.job_id, data.content_id, submitBtn, false);
          } catch (err) {
            errBox.textContent = "Không kết nối được máy chủ cục bộ (http://127.0.0.1:8787).";
            errBox.classList.remove("hidden");
            submitBtn.disabled = false;
          }
        };

        imageForm.onsubmit = async (e) => {
          e.preventDefault();
          iErr.classList.add("hidden");
          const complianceErr = validateUploadCompliance(
            iSrcType.value,
            iLic.value.trim(),
            el.querySelector("#i-author").value.trim(),
            iProof.value.trim(),
            "chú thích"
          );
          if (complianceErr) {
            iErr.textContent = complianceErr;
            iErr.classList.remove("hidden");
            return;
          }
          const fd = new FormData(imageForm);
          iSubmit.disabled = true;
          try {
            const res = await fetch("/api/media/upload-image", { method: "POST", body: fd });
            const data = await res.json();
            if (!res.ok) {
              iErr.textContent = data.detail || "Không tải lên được ảnh.";
              iErr.classList.remove("hidden");
              iSubmit.disabled = false;
              return;
            }
            const ok = await pollJob(data.job_id, data.content_id, iSubmit, true);
            if (ok) {
              imageForm.reset();
              iType.onchange();
              syncImageSrc();
            }
          } catch (err) {
            iErr.textContent = "Không kết nối được máy chủ cục bộ (http://127.0.0.1:8787).";
            iErr.classList.remove("hidden");
            iSubmit.disabled = false;
          }
        };

        accFile.onchange = () => {
          const f = accFile.files && accFile.files[0];
          if (!f) return;
          const ext = f.name.split(".").pop().toLowerCase();
          accFmt.value = ["json", "vtt", "srt"].includes(ext) ? ext : "text";
          const reader = new FileReader();
          reader.onload = () => { accRef.value = String(reader.result || ""); };
          reader.readAsText(f, "utf-8");
        };

        el.querySelector("#acc-run").onclick = async () => {
          const cid = accIdSel.value;
          if (!cid || !accRef.value.trim()) { toast("Hãy chọn video và nhập bản sửa tay trước", { type: "info" }); return; }
          accOut.innerHTML = `<div class="muted small">Đang đối chiếu…</div>`;
          try {
            const res = await fetch(`/api/media/${encodeURIComponent(cid)}/accuracy`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ reference_format: accFmt.value, reference_data: accRef.value }),
            });
            const rep = await res.json();
            if (!res.ok) { accOut.innerHTML = `<div class="adm-warn-box">${esc(rep.detail || "Lỗi đánh giá")}</div>`; return; }
            const pct = (v) => v == null ? "–" : `${(v * 100).toFixed(1)}%`;
            accOut.innerHTML = `
              <div class="grid grid-3">
                <div class="card stat"><div class="stat-value green">${pct(rep.char_accuracy)}</div><div class="stat-label">Đúng chữ Hán (sai ${pct(rep.cer)})</div></div>
                <div class="card stat"><div class="stat-value">${pct(rep.pinyin_accuracy)}</div><div class="stat-label">Đúng Pinyin (${rep.pinyin_total_checked} âm tiết)</div></div>
                <div class="card stat"><div class="stat-value">${pct(rep.polyphone_accuracy)}</div><div class="stat-label">Đúng chữ đa âm (${rep.polyphone_total_checked} lượt)</div></div>
              </div>
              <div class="row mt small muted">
                <span>Lỗi chữ Hán: sai <b>${rep.substitutions}</b> · thiếu <b>${rep.deletions}</b> · thừa <b>${rep.insertions}</b></span>
                <span>· Tỉ lệ sai theo từ: <b>${pct(rep.word_wer)}</b></span>
                ${rep.timestamp_start_mae_ms != null ? `<span>· Lệch giờ đầu / cuối: <b>${rep.timestamp_start_mae_ms} / ${rep.timestamp_end_mae_ms} ms</b></span>` : ""}
              </div>
              ${rep.segment_diffs && rep.segment_diffs.length ? `
                <div class="table-wrap mt"><table class="acc-diff-table">
                  <thead><tr><th>#</th><th>Bản máy tạo</th><th>Bản sửa tay</th><th>Tỉ lệ sai</th><th>Lệch giờ</th><th>Đánh dấu</th></tr></thead>
                  <tbody>${rep.segment_diffs.map((d) => `<tr class="${d.has_error ? "acc-row-err" : ""}">
                    <td>${d.segment_id + 1}</td>
                    <td><div class="zh">${esc(d.auto_zh)}</div><div class="small muted">${esc(d.auto_pinyin)}</div></td>
                    <td><div class="zh">${esc(d.ref_zh)}</div><div class="small muted">${esc(d.ref_pinyin)}</div></td>
                    <td>${pct(d.cer)}</td>
                    <td class="small">${d.start_err_ms != null ? `${d.start_err_ms}/${d.end_err_ms} ms` : "–"}</td>
                    <td>${d.auto_flagged_low_conf ? `<span class="pill gold">Cần kiểm tra</span>` : "–"}</td>
                  </tr>`).join("")}</tbody>
                </table></div>` : ""}
            `;
          } catch (e) { accOut.innerHTML = serverHintHtml(); }
        };

        loadItems();
      },
    };
  }

  window.MediaViews = { list, watch, lyrics, edit: (id) => needServer(() => edit(id)), admin: () => needServer(admin), hasServer };
})();
