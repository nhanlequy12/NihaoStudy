// Trình xem hình ảnh & meme học tiếng Trung 3 dòng (Bước 3 · PaddleOCR):
// - Chế độ "Chú thích trên ảnh": bấm vào ảnh để bật/tắt lớp chú thích ngay trên vị trí chữ gốc
// - Chế độ "Hiện bên dưới ảnh": ảnh gốc sạch có số thứ tự vùng chữ, thẻ 3 dòng đồng bộ bên dưới
// - Tắt/mở từng dòng (Pinyin / Chữ Hán / Tiếng Việt / Màu thanh / Biến điệu), bấm từ tra nghĩa + Hán Việt + TTS + lưu sổ từ
(function () {
  const { esc } = Views.util;

  function downloadJson(doc) {
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${doc.content_id || "image_ocr"}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function mount(container, doc) {
    const prefs = MediaPlayer.getPrefs();
    const segs = doc.segments || [];
    const wordByIndex = new Map();
    segs.forEach((s) => (s.words || []).forEach((w) => wordByIndex.set(w.index, w)));

    const src = doc.source || {};
    const lowCount = segs.filter((s) => s.low_confidence).length;
    const hasBoxes = segs.some((s) => s.bbox);

    let viewMode = hasBoxes ? "overlay" : "below"; // "overlay" | "below"
    let overlayVisible = false; // bấm vào ảnh để bật/tắt lớp chú thích trên vị trí chữ gốc
    let activeIdx = segs.length ? 0 : -1;
    let filterLowOnly = false;

    const arStyle = doc.image_width && doc.image_height
      ? `aspect-ratio:${doc.image_width}/${doc.image_height}`
      : "";

    container.innerHTML = `
      <div class="mi-shell">
        <div class="mp-controls">
          <div class="mp-ctrl-row" style="justify-content:space-between">
            <div class="segmented" id="mi-mode" role="tablist" aria-label="Kiểu hiển thị chú thích">
              <button type="button" role="tab" aria-selected="${viewMode === "overlay"}" class="${viewMode === "overlay" ? "active" : ""}" data-m="overlay">Chú thích trên ảnh</button>
              <button type="button" role="tab" aria-selected="${viewMode === "below"}" class="${viewMode === "below" ? "active" : ""}" data-m="below">Hiện bên dưới ảnh</button>
            </div>
            <div class="mp-ctrl-group">
              <button type="button" class="btn btn-sm" id="mi-toggle-ov">${ic("image")}<span>Hiện chú thích trên ảnh</span></button>
              <button type="button" class="btn btn-sm" id="mi-exp-json">${ic("download")}<span>Xuất .json</span></button>
            </div>
          </div>

          <div class="mp-ctrl-row" style="justify-content:space-between">
            <div class="mp-ctrl-group" role="group" aria-label="Bật tắt dòng chú thích">
              <button type="button" class="mp-chip ${prefs.showPinyin ? "on" : ""}" data-toggle="showPinyin" aria-pressed="${prefs.showPinyin}">Pinyin</button>
              <button type="button" class="mp-chip ${prefs.showHanzi ? "on" : ""}" data-toggle="showHanzi" aria-pressed="${prefs.showHanzi}">Chữ Hán</button>
              <button type="button" class="mp-chip ${prefs.showVi ? "on" : ""}" data-toggle="showVi" aria-pressed="${prefs.showVi}">Tiếng Việt</button>
              <button type="button" class="mp-chip ${prefs.toneColors ? "on" : ""}" data-toggle="toneColors" aria-pressed="${prefs.toneColors}">Màu thanh</button>
              <button type="button" class="mp-chip ${prefs.useSandhi ? "on" : ""}" data-toggle="useSandhi" aria-pressed="${prefs.useSandhi}">Biến điệu</button>
            </div>
            ${lowCount ? `<button type="button" class="mp-chip" id="mi-filter-low" aria-pressed="false">Cần kiểm tra (${lowCount})</button>` : ""}
          </div>
        </div>

        <div class="mi-stage-card">
          <div class="mi-hint small muted" id="mi-hint"></div>
          <div class="mi-canvas ${prefs.toneColors ? "mp-tones-on" : ""} ${prefs.showPinyin ? "" : "mp-hide-py"} ${prefs.showHanzi ? "" : "mp-hide-hz"} ${prefs.showVi ? "" : "mp-hide-vi"}" id="mi-canvas" style="${arStyle}">
            <img id="mi-img" src="${esc(doc.media_url)}" alt="${esc(doc.title)}" decoding="async">
            <div class="mi-boxes" id="mi-boxes"></div>
          </div>
        </div>

        <div id="mi-active-card" class="mp-sub-card ${prefs.toneColors ? "mp-tones-on" : ""} ${prefs.showPinyin ? "" : "mp-hide-py"} ${prefs.showHanzi ? "" : "mp-hide-hz"} ${prefs.showVi ? "" : "mp-hide-vi"}"></div>

        <section class="mi-lines-sec" id="mi-lines-sec">
          <div class="row between mb">
            <h3 style="margin:0" id="mi-lines-title">Các dòng chữ nhận dạng (${segs.length})</h3>
            <span class="small muted">Bấm vào từng từ để tra nghĩa và lưu vào sổ từ</span>
          </div>
          <div class="mi-lines-list ${prefs.toneColors ? "mp-tones-on" : ""} ${prefs.showPinyin ? "" : "mp-hide-py"} ${prefs.showHanzi ? "" : "mp-hide-hz"} ${prefs.showVi ? "" : "mp-hide-vi"}" id="mi-lines-list"></div>
        </section>

        <div class="mp-source-card">
          <div>
            <div><b>Nguồn:</b> ${esc(src.source_name || "Chưa rõ")}${src.author ? ` · <b>Tác giả:</b> ${esc(src.author)}` : ""}</div>
            <div class="muted"><b>Giấy phép:</b> ${esc(src.license || "Chưa rõ")}${src.source_url && /^https?:\/\//i.test(src.source_url) ? ` · <a href="${esc(src.source_url)}" target="_blank" rel="noopener">Xem trang gốc</a>` : ""}</div>
            <div class="muted" style="font-size:0.78rem;margin-top:2px">Nhận dạng chữ: ${esc(doc.asr_engine || "PaddleOCR (Apache-2.0)")} · Từ điển: Nǐ hǎo · CVDICT · CC-CEDICT (CC BY-SA 4.0) · Unihan</div>
          </div>
          <div class="row">
            ${doc.topic ? `<span class="pill">${esc(doc.topic)}</span>` : ""}
            ${doc.stats && doc.stats.hsk_estimate && doc.stats.hsk_estimate.estimated_level ? `<span class="pill blue">HSK ${doc.stats.hsk_estimate.estimated_level}</span>` : ""}
          </div>
        </div>
      </div>
    `;

    const imgEl = container.querySelector("#mi-img");
    const canvasEl = container.querySelector("#mi-canvas");
    const boxesEl = container.querySelector("#mi-boxes");
    const hintEl = container.querySelector("#mi-hint");
    const toggleOvBtn = container.querySelector("#mi-toggle-ov");
    const activeCard = container.querySelector("#mi-active-card");
    const linesSec = container.querySelector("#mi-lines-sec");
    const linesList = container.querySelector("#mi-lines-list");
    const modeEl = container.querySelector("#mi-mode");
    const filterLowBtn = container.querySelector("#mi-filter-low");

    if (doc.public_media_url && doc.media_url && doc.media_url.startsWith("/media-files/")) {
      imgEl.addEventListener("error", () => {
        if (imgEl.dataset.fbUsed) return;
        imgEl.dataset.fbUsed = "1";
        imgEl.src = doc.public_media_url;
      });
    }

    function applyPrefClasses() {
      const p = MediaPlayer.getPrefs();
      [canvasEl, activeCard, linesList].forEach((el) => {
        el.classList.toggle("mp-tones-on", p.toneColors);
        el.classList.toggle("mp-hide-py", !p.showPinyin);
        el.classList.toggle("mp-hide-hz", !p.showHanzi);
        el.classList.toggle("mp-hide-vi", !p.showVi);
      });
    }

    function renderBoxes() {
      const p = MediaPlayer.getPrefs();
      const showOverlayText = viewMode === "overlay" && overlayVisible;
      canvasEl.classList.toggle("mi-ov-open", showOverlayText);
      toggleOvBtn.classList.toggle("hidden", viewMode !== "overlay");
      toggleOvBtn.innerHTML = overlayVisible
        ? `${ic("image")}<span>Ẩn chú thích trên ảnh</span>`
        : `${ic("image")}<span>Hiện chú thích trên ảnh</span>`;

      hintEl.textContent = viewMode === "overlay"
        ? (overlayVisible
          ? "Đang hiện lớp chú thích ngay trên chữ gốc — bấm vào ảnh để ẩn, hoặc bấm vào từng dòng để tra từ."
          : "Bấm trực tiếp vào ảnh để hiện lớp chú thích 3 dòng ngay trên vị trí chữ gốc.")
        : "Đang hiện ảnh gốc và toàn bộ chú thích 3 dòng bên dưới — bấm số trên ảnh để nhảy nhanh tới dòng tương ứng.";

      boxesEl.innerHTML = segs.map((s, idx) => {
        if (!s.bbox) return "";
        const b = s.bbox;
        const isAct = idx === activeIdx;
        const py = p.useSandhi ? s.pinyin : (s.pinyin_base || s.pinyin);
        const placeBelow = b.y < 0.22;
        const cx = b.x + b.w / 2;
        const alignCls = cx < 0.28 ? " align-left" : cx > 0.72 ? " align-right" : "";
        return `<button type="button" class="mi-box${isAct ? " active" : ""}${s.low_confidence ? " low-conf" : ""}" data-seg="${idx}" style="left:${(b.x * 100).toFixed(2)}%;top:${(b.y * 100).toFixed(2)}%;width:${(b.w * 100).toFixed(2)}%;height:${(b.h * 100).toFixed(2)}%" aria-label="Dòng ${idx + 1}: ${esc(s.zh)}">
          <span class="mi-pin">${idx + 1}</span>
          ${showOverlayText ? `<div class="mi-float ${placeBelow ? "below" : "above"}${alignCls}">
            ${p.showPinyin ? `<div class="mi-f-py">${esc(py)}</div>` : ""}
            ${p.showHanzi ? `<div class="mi-f-hz zh" lang="zh-CN">${esc(s.zh)}</div>` : ""}
            ${p.showVi ? `<div class="mi-f-vi">${esc(s.vi || "")}</div>` : ""}
          </div>` : ""}
        </button>`;
      }).join("");
    }

    function renderActiveCard() {
      const p = MediaPlayer.getPrefs();
      activeCard.classList.toggle("hidden", viewMode !== "overlay");
      if (viewMode !== "overlay") return;
      const seg = segs[activeIdx];
      if (!seg) {
        activeCard.innerHTML = `<div class="mp-sub-empty">Chưa có dòng chữ nào.</div>`;
        return;
      }
      const wordsHtml = (seg.words || []).map((w) => MediaPlayer.renderWordHtml(w, p.useSandhi)).join("");
      const warnHtml = seg.low_confidence && seg.confidence_reasons && seg.confidence_reasons.length
        ? `<div class="mp-sub-warn">${ic("alert")}<span>${esc(seg.confidence_reasons.join(" · "))}</span></div>`
        : "";
      activeCard.innerHTML = `
        <div class="row between" style="width:100%">
          <span class="small muted">Dòng #${activeIdx + 1} / ${segs.length}</span>
          <button type="button" class="btn btn-sm" data-say-seg="${activeIdx}">${ic("volume")}<span>Nghe câu</span></button>
        </div>
        <div class="mp-sub-words">${wordsHtml}</div>
        <div class="mp-sub-vi">${esc(seg.vi || "")}</div>
        ${warnHtml}
      `;
    }

    function renderLinesBelow() {
      const p = MediaPlayer.getPrefs();
      linesSec.classList.toggle("hidden", viewMode === "overlay" && segs.length <= 1);
      const list = filterLowOnly ? segs.filter((s) => s.low_confidence) : segs;
      if (!list.length) {
        linesList.innerHTML = `<div class="card center muted small">Không có dòng nào cần kiểm tra.</div>`;
        return;
      }
      linesList.innerHTML = list.map((s) => {
        const idx = segs.indexOf(s);
        const wordsHtml = (s.words || []).map((w) => MediaPlayer.renderWordHtml(w, p.useSandhi)).join("");
        return `<div class="card mi-line-card${idx === activeIdx ? " active" : ""}${s.low_confidence ? " low-conf" : ""}" data-line="${idx}">
          <div class="row between mb" style="margin-bottom:6px">
            <div class="row">
              <span class="mi-badge">${idx + 1}</span>
              ${s.low_confidence ? `<span class="pill gold">Cần kiểm tra</span>` : ""}
            </div>
            <button type="button" class="btn btn-sm" data-say-seg="${idx}">${ic("volume")}<span>Nghe</span></button>
          </div>
          <div class="mp-sub-words" style="justify-content:flex-start">${wordsHtml}</div>
          <div class="mp-sub-vi" style="text-align:left">${esc(s.vi || "")}</div>
        </div>`;
      }).join("");
    }

    function renderAll() {
      applyPrefClasses();
      renderBoxes();
      renderActiveCard();
      renderLinesBelow();
    }

    // Bấm vào nền ảnh trong chế độ overlay -> bật/tắt lớp chú thích ngay trên chữ gốc
    canvasEl.addEventListener("click", (e) => {
      const box = e.target.closest(".mi-box");
      if (box) {
        activeIdx = +box.dataset.seg;
        if (viewMode === "overlay") overlayVisible = true;
        renderAll();
        if (viewMode === "below") {
          const card = linesList.querySelector(`.mi-line-card[data-line="${activeIdx}"]`);
          if (card) card.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
        return;
      }
      if (viewMode === "overlay") {
        overlayVisible = !overlayVisible;
        renderBoxes();
      }
    });

    toggleOvBtn.onclick = () => {
      overlayVisible = !overlayVisible;
      renderBoxes();
    };

    modeEl.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-m]");
      if (!b) return;
      viewMode = b.dataset.m;
      modeEl.querySelectorAll("button").forEach((x) => {
        const on = x === b;
        x.classList.toggle("active", on);
        x.setAttribute("aria-selected", String(on));
      });
      renderAll();
    });

    container.querySelectorAll("[data-toggle]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.dataset.toggle;
        const p = MediaPlayer.getPrefs();
        const next = !p[key];
        MediaPlayer.savePrefs({ [key]: next });
        btn.classList.toggle("on", next);
        btn.setAttribute("aria-pressed", String(next));
        renderAll();
      };
    });

    if (filterLowBtn) {
      filterLowBtn.onclick = () => {
        filterLowOnly = !filterLowOnly;
        filterLowBtn.classList.toggle("on", filterLowOnly);
        filterLowBtn.setAttribute("aria-pressed", String(filterLowOnly));
        renderLinesBelow();
      };
    }

    container.querySelector("#mi-exp-json").onclick = () => downloadJson(doc);

    // Bấm vào bất kỳ từ nào trong khung 3 dòng -> tra nghĩa, Hán Việt, phát âm, lưu sổ từ
    container.addEventListener("click", (e) => {
      const sayBtn = e.target.closest("[data-say-seg]");
      if (sayBtn) {
        const s = segs[+sayBtn.dataset.saySeg];
        if (s && window.TTS) TTS.speak(s.zh);
        return;
      }
      const wBtn = e.target.closest(".mp-word");
      if (wBtn) {
        const w = wordByIndex.get(+wBtn.dataset.wi);
        if (w) {
          MediaPlayer.showWordPopover(wBtn, w, {
            sourceLabel: `${doc.content_type === "meme" ? "Meme" : "Ảnh"}: ${doc.title}`,
          });
        }
        return;
      }
      const lineCard = e.target.closest(".mi-line-card");
      if (lineCard) {
        activeIdx = +lineCard.dataset.line;
        renderBoxes();
        renderActiveCard();
        linesList.querySelectorAll(".mi-line-card").forEach((c) => c.classList.toggle("active", +c.dataset.line === activeIdx));
      }
    });

    App.keyHandler = (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === "Escape") MediaPlayer.closePopover();
    };

    renderAll();
  }

  window.MediaImageViewer = { mount };
})();
