// Trình sửa phụ đề song song (Bước 2):
// - Xem video (cục bộ / nhúng YouTube / Bilibili) và sửa trực tiếp từng câu: chữ Hán, pinyin, tiếng Việt
// - Kéo chỉnh mốc thời gian từng câu trên thanh timeline + gán mốc theo thời điểm đang phát + tinh chỉnh ±0.1s
// - Sửa chữ Hán thì Pinyin tự tạo lại tự động qua API (jieba + pypinyin + g2pW + biến điệu)
// - Nhập nhanh lời .LRC / .SRT / .VTT / văn bản tiếng Trung để sinh 3 dòng tự động
// - Chuyển trạng thái: Bản nháp tự động -> Đã duyệt -> Đã xuất bản (chặn xuất bản nếu thiếu nguồn/giấy phép)
(function () {
  const { esc, pyHtml } = Views.util;

  const STATUS_META = {
    draft_auto: { label: "Bản nháp", cls: "gold" },
    reviewed: { label: "Đã duyệt", cls: "blue" },
    published: { label: "Đã xuất bản", cls: "green" },
  };

  function fmtSec(s) {
    return (Math.max(0, Number(s) || 0)).toFixed(2);
  }

  function mount(container, doc) {
    const isImage = doc.content_type === "image" || doc.content_type === "meme";
    let rows = (doc.segments || []).map((s, idx) => ({
      id: s.id != null ? s.id : idx,
      start: Number(s.start) || 0,
      end: Number(s.end) || (isImage ? 0 : 2),
      zh: s.zh || "",
      pinyin: s.pinyin || "",
      pinyin_base: s.pinyin_base || s.pinyin || "",
      vi: s.vi || "",
      bbox: s.bbox || null,
      low_confidence: !!s.low_confidence,
      confidence_reasons: s.confidence_reasons || [],
      rebuild_pinyin: false,
    }));

    let selectedIdx = rows.length ? 0 : -1;
    let totalDur = Math.max(
      Number(doc.duration) || 0,
      rows.length ? rows[rows.length - 1].end + 5 : 30,
      20
    );
    let ctrl = null;
    let rafId = 0;
    const pyTimers = new Map();

    const stMeta = STATUS_META[doc.status] || STATUS_META.draft_auto;

    container.innerHTML = `
      <div class="row between mb">
        <div class="row">
          <a class="backlink" style="margin:0" href="#/media/watch/${encodeURIComponent(doc.content_id)}">${ic("back")} ${isImage ? "Quay lại ảnh" : "Quay lại video"}</a>
          <span class="pill ${stMeta.cls}" id="ed-status-pill">${stMeta.label}</span>
        </div>
        <div class="row">
          <button type="button" class="btn btn-sm" id="ed-save">${ic("check")}<span>Lưu</span></button>
          <button type="button" class="btn btn-sm" id="ed-mark-rev">${ic("check")}<span>Duyệt</span></button>
          <button type="button" class="btn btn-sm btn-primary" id="ed-publish">${ic("check")}<span>Xuất bản</span></button>
        </div>
      </div>

      <h1 style="margin:0 0 6px">${esc(doc.title)}</h1>
      <p class="subtitle" style="margin:0 0 16px">${isImage
        ? "Sửa chữ Hán sẽ tự cập nhật Pinyin và biến điệu. Bấm vào vùng khung trên ảnh để chọn nhanh dòng chữ tương ứng."
        : 'Sửa chữ Hán sẽ tự cập nhật Pinyin và biến điệu. Kéo thanh thời gian hoặc bấm "Gán mốc" để căn khớp từng câu.'}</p>

      <div class="ed-layout">
        <div class="ed-sticky">
          ${isImage
            ? `<div class="mi-canvas" id="ed-img-canvas" style="${doc.image_width && doc.image_height ? `aspect-ratio:${doc.image_width}/${doc.image_height}` : ""}">
                <img id="ed-img" src="${esc(doc.media_url)}" alt="${esc(doc.title)}">
                <div class="mi-boxes" id="ed-img-boxes"></div>
              </div>`
            : `<div class="mp-video-wrap" id="ed-media-wrap"></div>`}

          <div class="card" style="padding:14px 16px">
            <div class="row between">
              <div class="row">
                ${isImage
                  ? `<button type="button" class="btn btn-sm btn-primary" id="ed-speak-cur">${ic("volume")}<span>Nghe dòng đang chọn</span></button>`
                  : `<button type="button" class="btn btn-sm btn-primary" id="ed-play">${ic("play")}<span>Phát</span></button>
                     <button type="button" class="btn btn-sm" id="ed-play-cur">${ic("repeat")}<span>Nghe câu này</span></button>`}
                <button type="button" class="btn btn-sm" id="ed-next-low">${ic("alert")}<span>Câu cần xem lại</span></button>
              </div>
              ${isImage ? `<span class="pill" id="ed-clock">${rows.length} dòng</span>` : `<span class="pill" id="ed-clock">0.00s</span>`}
            </div>
            <div id="ed-preview" class="mt" style="text-align:center;min-height:74px;padding:10px;border-radius:var(--radius-sm);background:var(--surface-2)"></div>
          </div>

          ${isImage ? "" : `<details class="card" style="padding:14px 16px">
            <summary style="cursor:pointer;font-weight:700">Nhập lời / phụ đề từ tệp hoặc văn bản (.lrc, .srt, .vtt)</summary>
            <div class="adm-form mt">
              <div class="adm-grid">
                <div class="adm-field">
                  <label for="ed-imp-fmt">Định dạng</label>
                  <select id="ed-imp-fmt">
                    <option value="lrc">Lời nhạc đồng bộ LRC ([00:12.30] 中文)</option>
                    <option value="srt">Phụ đề SRT (.srt)</option>
                    <option value="vtt">Phụ đề WebVTT (.vtt)</option>
                    <option value="text">Văn bản từng dòng (Chữ Hán | Tiếng Việt)</option>
                  </select>
                </div>
                <div class="adm-field">
                  <label for="ed-imp-file">Chọn tệp từ máy</label>
                  <input id="ed-imp-file" type="file" accept=".lrc,.srt,.vtt,.txt">
                </div>
              </div>
              <div class="adm-field">
                <label for="ed-imp-txt">Dán nội dung (tự tách từ, tạo Pinyin, biến điệu và dịch tiếng Việt)</label>
                <textarea id="ed-imp-txt" placeholder="[00:12.50] 你好，今天天气很好。&#10;[00:16.20] 我们一起去喝咖啡吧。"></textarea>
              </div>
              <div class="row">
                <button type="button" class="btn btn-primary btn-sm" id="ed-imp-run">${ic("upload")}<span>Nạp và tạo phụ đề 3 dòng</span></button>
              </div>
            </div>
          </details>`}
        </div>

        <div>
          <div class="row between mb">
            <h3 style="margin:0" id="ed-count">${isImage ? `Danh sách dòng chữ (${rows.length})` : `Danh sách câu (${rows.length})`}</h3>
            <div class="row">
              <button type="button" class="btn btn-sm" id="ed-add">${ic("plus")}<span>${isImage ? "Thêm dòng" : "Thêm câu"}</span></button>
            </div>
          </div>
          <div id="ed-list" class="ed-list"></div>
        </div>
      </div>
    `;

    const mediaWrap = container.querySelector("#ed-media-wrap");
    const imgBoxesEl = container.querySelector("#ed-img-boxes");
    const clockEl = container.querySelector("#ed-clock");
    const previewEl = container.querySelector("#ed-preview");
    const listEl = container.querySelector("#ed-list");
    const countEl = container.querySelector("#ed-count");
    const statusPill = container.querySelector("#ed-status-pill");
    const playBtn = container.querySelector("#ed-play");

    if (!isImage && mediaWrap) {
      ctrl = MediaPlayer.mountMediaEngine(mediaWrap, doc, 1.0, (isP) => {
        if (playBtn) playBtn.innerHTML = isP ? `${ic("play")}<span>Phát</span>` : `${ic("pause")}<span>Tạm dừng</span>`;
      });
    } else if (isImage && imgBoxesEl) {
      imgBoxesEl.addEventListener("click", (e) => {
        const box = e.target.closest(".mi-box");
        if (!box) return;
        selectedIdx = +box.dataset.seg;
        listEl.querySelectorAll(".ed-row").forEach((el) => el.classList.toggle("active", +el.dataset.idx === selectedIdx));
        renderImageBoxes();
        renderPreview();
        const rowEl = listEl.querySelector(`.ed-row[data-idx="${selectedIdx}"]`);
        if (rowEl) rowEl.scrollIntoView({ block: "center", behavior: "smooth" });
      });
    }

    function renderImageBoxes() {
      if (!isImage || !imgBoxesEl) return;
      imgBoxesEl.innerHTML = rows.map((r, i) => {
        if (!r.bbox) return "";
        const b = r.bbox;
        return `<button type="button" class="mi-box${i === selectedIdx ? " active" : ""}${r.low_confidence ? " low-conf" : ""}" data-seg="${i}" style="left:${(b.x * 100).toFixed(2)}%;top:${(b.y * 100).toFixed(2)}%;width:${(b.w * 100).toFixed(2)}%;height:${(b.h * 100).toFixed(2)}%" aria-label="Chọn dòng ${i + 1}"><span class="mi-pin">${i + 1}</span></button>`;
      }).join("");
    }

    function renderPreview() {
      const r = rows[selectedIdx];
      if (!r) {
        previewEl.innerHTML = `<div class="muted small">Chọn một câu bên phải để xem trước 3 dòng.</div>`;
        return;
      }
      previewEl.innerHTML = `
        <div class="small" style="font-weight:600">${pyHtml(r.pinyin || "")}</div>
        <div class="zh" style="font-size:1.35rem;margin:2px 0" lang="zh-CN">${esc(r.zh)}</div>
        <div class="small muted">${esc(r.vi || "")}</div>
      `;
    }

    // Dải thời gian kéo chỉnh trực quan cho từng câu (cửa sổ 24s xung quanh câu để kéo chính xác từng 0.1s)
    function windowForRow(r) {
      const dur = Math.max(totalDur, (ctrl && ctrl.getDuration()) || 0, r.end + 4);
      const span = Math.min(Math.max(16, (r.end - r.start) * 3.5), Math.max(16, dur));
      const mid = (r.start + r.end) / 2;
      let winStart = Math.max(0, mid - span / 2);
      let winEnd = winStart + span;
      if (winEnd > dur) {
        winEnd = dur;
        winStart = Math.max(0, winEnd - span);
      }
      return { winStart, winEnd, span: Math.max(1, winEnd - winStart) };
    }

    function updateRowBarUI(rowEl, r) {
      const { winStart, span } = windowForRow(r);
      const bar = rowEl.querySelector(".ed-bar");
      if (bar) {
        const leftPct = Math.max(0, Math.min(98, ((r.start - winStart) / span) * 100));
        const widthPct = Math.max(3, Math.min(100 - leftPct, ((r.end - r.start) / span) * 100));
        bar.style.left = leftPct.toFixed(2) + "%";
        bar.style.width = widthPct.toFixed(2) + "%";
      }
      const inS = rowEl.querySelector('[data-field="start"]');
      const inE = rowEl.querySelector('[data-field="end"]');
      if (inS && document.activeElement !== inS) inS.value = fmtSec(r.start);
      if (inE && document.activeElement !== inE) inE.value = fmtSec(r.end);
    }

    function renderRows() {
      countEl.textContent = isImage ? `Danh sách dòng chữ (${rows.length})` : `Danh sách câu (${rows.length})`;
      if (isImage) clockEl.textContent = `${rows.length} dòng`;
      if (!rows.length) {
        listEl.innerHTML = `<div class="card center muted">${isImage ? 'Chưa có dòng chữ nào. Bấm "Thêm dòng" để nhập thủ công.' : 'Chưa có câu phụ đề nào. Bấm "Thêm câu" hoặc mở khung "Nhập lời / phụ đề" bên trái.'}</div>`;
        renderImageBoxes();
        renderPreview();
        return;
      }

      listEl.innerHTML = rows.map((r, i) => {
        const { winStart, span } = windowForRow(r);
        const leftPct = Math.max(0, Math.min(98, ((r.start - winStart) / span) * 100));
        const widthPct = Math.max(3, Math.min(100 - leftPct, ((r.end - r.start) / span) * 100));
        return `<div class="ed-row${i === selectedIdx ? " active" : ""}${r.low_confidence ? " low-conf" : ""}" data-idx="${i}">
          <div class="ed-time-bar">
            <b>#${i + 1}</b>
            ${r.low_confidence ? `<span class="pill gold" style="padding:1px 7px;font-size:0.72rem" title="${esc((r.confidence_reasons || []).join(" · "))}">Cần kiểm tra</span>` : ""}
            ${isImage ? `
              <button type="button" class="btn btn-sm" data-act="speak" title="Nghe phát âm dòng này" style="margin-left:auto">${ic("volume")}</button>
              <button type="button" class="btn btn-sm" data-act="del" title="Xóa dòng">${ic("x")}</button>
            ` : `
              <label class="small muted">Từ</label>
              <input type="number" step="0.1" min="0" class="ed-time-in" data-field="start" value="${fmtSec(r.start)}">
              <button type="button" class="btn btn-sm" data-act="set-start" title="Đặt theo thời điểm đang phát">Gán mốc</button>
              <label class="small muted">Đến</label>
              <input type="number" step="0.1" min="0" class="ed-time-in" data-field="end" value="${fmtSec(r.end)}">
              <button type="button" class="btn btn-sm" data-act="set-end" title="Đặt theo thời điểm đang phát">Gán mốc</button>
              <button type="button" class="btn btn-sm" data-act="jump" title="Phát từ câu này" style="margin-left:auto">${ic("play")}</button>
              <button type="button" class="btn btn-sm" data-act="del" title="Xóa câu">${ic("x")}</button>
            `}
          </div>

          ${isImage ? "" : `<div class="ed-track" data-track="${i}" title="Kéo hai đầu để chỉnh mốc giờ, kéo phần giữa để dịch chuyển cả câu">
            <div class="ed-bar" style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%">
              <span class="ed-handle ed-handle-l" data-drag="left"></span>
              <span class="ed-handle ed-handle-r" data-drag="right"></span>
            </div>
            <div class="ed-playhead" style="left:0%"></div>
          </div>`}

          <input type="text" class="ed-input zh" data-field="zh" value="${esc(r.zh)}" placeholder="Nhập chữ Hán (Pinyin sẽ tự cập nhật)" lang="zh-CN">

          <div class="row" style="gap:6px;flex-wrap:nowrap">
            <input type="text" class="ed-input" data-field="pinyin" value="${esc(r.pinyin)}" placeholder="Pinyin có dấu thanh">
            <button type="button" class="btn btn-sm" data-act="regen-py" title="Tạo lại Pinyin kèm biến điệu" style="white-space:nowrap">Tạo Pinyin</button>
          </div>

          <div class="row" style="gap:6px;flex-wrap:nowrap">
            <input type="text" class="ed-input" data-field="vi" value="${esc(r.vi)}" placeholder="Bản dịch tiếng Việt">
            <button type="button" class="btn btn-sm" data-act="retrans" title="Dịch lại câu này sang tiếng Việt" style="white-space:nowrap">Dịch lại</button>
          </div>
        </div>`;
      }).join("");

      renderImageBoxes();
      renderPreview();
    }

    async function regenPinyinFor(rowObj, silent = false) {
      if (!rowObj || !rowObj.zh.trim() || !rows.includes(rowObj)) return;
      const reqZh = rowObj.zh;
      try {
        const res = await fetch("/api/media/pinyin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: reqZh }),
        });
        if (!res.ok) return;
        const d = await res.json();
        const curIdx = rows.indexOf(rowObj);
        if (curIdx < 0 || rowObj.zh !== reqZh) return;
        rowObj.pinyin = d.pinyin || "";
        rowObj.pinyin_base = d.pinyin_base || rowObj.pinyin;
        rowObj.rebuild_pinyin = true;
        const rowEl = listEl.querySelector(`.ed-row[data-idx="${curIdx}"]`);
        if (rowEl) {
          const pyIn = rowEl.querySelector('[data-field="pinyin"]');
          if (pyIn) pyIn.value = rowObj.pinyin;
        }
        if (curIdx === selectedIdx) renderPreview();
        if (!silent) toast(`Đã tạo lại Pinyin (${d.pinyin_engine || "g2pW"})`);
      } catch (e) {
        if (!silent) toast("Cần chạy server cục bộ (server/run.ps1) để tự tạo lại Pinyin", { type: "error" });
      }
    }

    async function retranslateRow(idx) {
      const r = rows[idx];
      if (!r || !r.zh.trim()) return;
      try {
        const res = await fetch("/api/media/translate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sentences: [r.zh] }),
        });
        if (!res.ok) throw new Error();
        const d = await res.json();
        r.vi = (d.translations && d.translations[0]) || r.vi;
        const rowEl = listEl.querySelector(`.ed-row[data-idx="${idx}"]`);
        if (rowEl) {
          const viIn = rowEl.querySelector('[data-field="vi"]');
          if (viIn) viIn.value = r.vi;
        }
        if (idx === selectedIdx) renderPreview();
        toast("Đã dịch lại câu");
      } catch (e) {
        toast("Không dịch được (kiểm tra máy chủ cục bộ)", { type: "error" });
      }
    }

    // Kéo thanh timeline bằng Pointer Events (kéo trái = chỉnh start, kéo phải = chỉnh end, kéo thân = dịch cả đoạn)
    let dragState = null;
    listEl.addEventListener("pointerdown", (e) => {
      const bar = e.target.closest(".ed-bar");
      if (!bar) return;
      const track = bar.closest(".ed-track");
      const idx = +track.dataset.track;
      const r = rows[idx];
      if (!r) return;
      e.preventDefault();
      const handle = e.target.closest(".ed-handle");
      const mode = handle ? handle.dataset.drag : "move";
      const rect = track.getBoundingClientRect();
      const win = windowForRow(r);
      dragState = {
        id: e.pointerId,
        idx,
        mode,
        startX: e.clientX,
        origStart: r.start,
        origEnd: r.end,
        pxPerSec: rect.width / win.span,
        rowEl: track.closest(".ed-row"),
      };
      try { track.setPointerCapture(e.pointerId); } catch (err) {}
    });
    listEl.addEventListener("pointermove", (e) => {
      if (!dragState || e.pointerId !== dragState.id) return;
      const r = rows[dragState.idx];
      const dt = (e.clientX - dragState.startX) / Math.max(1, dragState.pxPerSec);
      if (dragState.mode === "left") {
        r.start = Math.max(0, Math.min(r.end - 0.15, +(dragState.origStart + dt).toFixed(2)));
      } else if (dragState.mode === "right") {
        r.end = Math.max(r.start + 0.15, +(dragState.origEnd + dt).toFixed(2));
      } else {
        const len = dragState.origEnd - dragState.origStart;
        const ns = Math.max(0, +(dragState.origStart + dt).toFixed(2));
        r.start = ns;
        r.end = +(ns + len).toFixed(2);
      }
      updateRowBarUI(dragState.rowEl, r);
    });
    const stopDrag = (e) => {
      if (!dragState || e.pointerId !== dragState.id) return;
      dragState = null;
    };
    listEl.addEventListener("pointerup", stopDrag);
    listEl.addEventListener("pointercancel", stopDrag);

    // Sự kiện nhập liệu trong danh sách câu
    listEl.addEventListener("focusin", (e) => {
      const rowEl = e.target.closest(".ed-row");
      if (!rowEl) return;
      const idx = +rowEl.dataset.idx;
      if (idx !== selectedIdx) {
        selectedIdx = idx;
        listEl.querySelectorAll(".ed-row").forEach((el) => el.classList.toggle("active", +el.dataset.idx === idx));
        renderImageBoxes();
        renderPreview();
      }
    });

    listEl.addEventListener("input", (e) => {
      const rowEl = e.target.closest(".ed-row");
      if (!rowEl) return;
      const idx = +rowEl.dataset.idx;
      const f = e.target.dataset.field;
      const r = rows[idx];
      if (!r || !f) return;
      if (f === "start") {
        r.start = Math.max(0, parseFloat(e.target.value) || 0);
        if (r.end <= r.start + 0.1) r.end = +(r.start + 0.5).toFixed(2);
        updateRowBarUI(rowEl, r);
      } else if (f === "end") {
        r.end = Math.max(r.start + 0.1, parseFloat(e.target.value) || r.start + 0.5);
        updateRowBarUI(rowEl, r);
      } else if (f === "zh") {
        r.zh = e.target.value;
        r.rebuild_pinyin = true;
        renderPreview();
        clearTimeout(pyTimers.get(r));
        pyTimers.set(r, setTimeout(() => { pyTimers.delete(r); regenPinyinFor(r, true); }, 450));
      } else if (f === "pinyin") {
        r.pinyin = e.target.value;
        r.rebuild_pinyin = false;
        renderPreview();
      } else if (f === "vi") {
        r.vi = e.target.value;
        renderPreview();
      }
    });

    listEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (!btn) return;
      const rowEl = btn.closest(".ed-row");
      const idx = +rowEl.dataset.idx;
      const r = rows[idx];
      if (!r) return;
      selectedIdx = idx;
      listEl.querySelectorAll(".ed-row").forEach((el) => el.classList.toggle("active", +el.dataset.idx === idx));
      switch (btn.dataset.act) {
        case "speak":
          if (window.TTS && r.zh) TTS.speak(r.zh);
          renderImageBoxes();
          renderPreview();
          break;
        case "jump":
          if (ctrl) { ctrl.seek(r.start); ctrl.play(); }
          renderPreview();
          break;
        case "set-start":
          if (!ctrl) break;
          r.start = +ctrl.getTime().toFixed(2);
          if (r.end <= r.start + 0.15) r.end = +(r.start + 2.0).toFixed(2);
          updateRowBarUI(rowEl, r);
          break;
        case "set-end": {
          if (!ctrl) break;
          const now = +ctrl.getTime().toFixed(2);
          r.end = Math.max(r.start + 0.15, now);
          updateRowBarUI(rowEl, r);
          break;
        }
        case "regen-py":
          regenPinyinFor(r, false);
          break;
        case "retrans":
          retranslateRow(idx);
          break;
        case "del":
          clearTimeout(pyTimers.get(r));
          pyTimers.delete(r);
          rows.splice(idx, 1);
          selectedIdx = Math.min(selectedIdx, rows.length - 1);
          renderRows();
          break;
      }
    });

    async function saveAll(nextStatus) {
      try {
        const body = {
          segments: rows.map((r) => ({
            id: r.id != null ? r.id : null,
            start: r.start,
            end: r.end,
            zh: r.zh,
            pinyin: r.pinyin,
            pinyin_base: r.pinyin_base,
            vi: r.vi,
            bbox: r.bbox || null,
            rebuild_pinyin: !!r.rebuild_pinyin,
          })),
        };
        if (nextStatus) body.status = nextStatus;
        const res = await fetch(`/api/media/${encodeURIComponent(doc.content_id)}/segments`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) {
          toast(data.detail || "Không lưu được phụ đề", { type: "error" });
          return;
        }
        doc.status = data.status;
        const m = STATUS_META[doc.status] || STATUS_META.draft_auto;
        statusPill.className = `pill ${m.cls}`;
        statusPill.textContent = m.label;
        pyTimers.forEach((t) => clearTimeout(t));
        pyTimers.clear();
        if (Array.isArray(data.segments)) {
          rows = data.segments.map((s, idx) => ({
            id: s.id != null ? s.id : idx,
            start: Number(s.start) || 0,
            end: Number(s.end) || (isImage ? 0 : 2),
            zh: s.zh || "",
            pinyin: s.pinyin || "",
            pinyin_base: s.pinyin_base || s.pinyin || "",
            vi: s.vi || "",
            bbox: s.bbox || null,
            low_confidence: !!s.low_confidence,
            confidence_reasons: s.confidence_reasons || [],
            rebuild_pinyin: false,
          }));
          selectedIdx = rows.length ? Math.min(Math.max(0, selectedIdx), rows.length - 1) : -1;
          renderRows();
        } else {
          rows.forEach((r) => { r.rebuild_pinyin = false; r.low_confidence = false; });
        }
        const savedMsg = isImage ? "Đã lưu chú thích (.json)" : "Đã lưu phụ đề (.json, .vtt, .ass)";
        toast(nextStatus === "published" ? "Đã lưu và xuất bản!" : nextStatus === "reviewed" ? "Đã lưu và đánh dấu Đã duyệt" : savedMsg);
      } catch (e) {
        toast("Không kết nối được máy chủ cục bộ để lưu (hãy chạy server\\run.ps1)", { type: "error" });
      }
    }

    container.querySelector("#ed-save").onclick = () => saveAll(null);
    container.querySelector("#ed-mark-rev").onclick = () => saveAll("reviewed");
    container.querySelector("#ed-publish").onclick = () => saveAll("published");
    if (playBtn && ctrl) playBtn.onclick = () => { if (ctrl.isPaused()) ctrl.play(); else ctrl.pause(); };

    const speakCurBtn = container.querySelector("#ed-speak-cur");
    if (speakCurBtn) {
      speakCurBtn.onclick = () => {
        const r = rows[selectedIdx];
        if (r && r.zh && window.TTS) TTS.speak(r.zh);
      };
    }

    const playCurBtn = container.querySelector("#ed-play-cur");
    if (playCurBtn && ctrl) {
      playCurBtn.onclick = () => {
        const r = rows[selectedIdx];
        if (!r) return;
        ctrl.seek(r.start);
        ctrl.play();
      };
    }

    container.querySelector("#ed-next-low").onclick = () => {
      const start = selectedIdx + 1;
      let found = rows.findIndex((r, i) => i >= start && r.low_confidence);
      if (found < 0) found = rows.findIndex((r) => r.low_confidence);
      if (found < 0) { toast("Không còn câu nào độ tin cậy thấp"); return; }
      selectedIdx = found;
      renderRows();
      const rowEl = listEl.querySelector(`.ed-row[data-idx="${found}"]`);
      if (rowEl) rowEl.scrollIntoView({ block: "center", behavior: "smooth" });
      if (ctrl) ctrl.seek(rows[found].start);
    };

    container.querySelector("#ed-add").onclick = () => {
      const last = rows[rows.length - 1];
      const st = isImage ? 0 : (last ? +(last.end + 0.2).toFixed(2) : +(ctrl ? ctrl.getTime() : 0).toFixed(2));
      rows.push({
        id: null,
        start: st,
        end: isImage ? 0 : +(st + 3.0).toFixed(2),
        zh: "",
        pinyin: "",
        pinyin_base: "",
        vi: "",
        bbox: null,
        low_confidence: false,
        rebuild_pinyin: true,
      });
      selectedIdx = rows.length - 1;
      renderRows();
      const rowEl = listEl.querySelector(`.ed-row[data-idx="${selectedIdx}"]`);
      if (rowEl) {
        rowEl.scrollIntoView({ block: "center", behavior: "smooth" });
        const zhIn = rowEl.querySelector('[data-field="zh"]');
        if (zhIn) zhIn.focus();
      }
    };

    // Nhập nhanh LRC / SRT / VTT / văn bản (chỉ cho video/nhạc)
    const impFmt = container.querySelector("#ed-imp-fmt");
    const impFile = container.querySelector("#ed-imp-file");
    const impTxt = container.querySelector("#ed-imp-txt");
    const impRun = container.querySelector("#ed-imp-run");
    if (impFile && impFmt && impTxt) {
      impFile.onchange = () => {
        const f = impFile.files && impFile.files[0];
        if (!f) return;
        const ext = f.name.split(".").pop().toLowerCase();
        if (["lrc", "srt", "vtt"].includes(ext)) impFmt.value = ext;
        else impFmt.value = "text";
        const rd = new FileReader();
        rd.onload = () => { impTxt.value = String(rd.result || ""); };
        rd.readAsText(f, "utf-8");
      };
    }
    if (impRun && impFmt && impTxt) {
      impRun.onclick = async () => {
        if (!impTxt.value.trim()) { toast("Hãy dán nội dung LRC / SRT / chữ Hán trước", { type: "info" }); return; }
        impRun.disabled = true;
        try {
          const res = await fetch(`/api/media/${encodeURIComponent(doc.content_id)}/import-subtitles`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ subtitle_format: impFmt.value, subtitle_text: impTxt.value }),
          });
          const data = await res.json();
          if (!res.ok) { toast(data.detail || "Lỗi nạp phụ đề", { type: "error" }); impRun.disabled = false; return; }
          rows = (data.segments || []).map((s, idx) => ({
            id: idx,
            start: s.start,
            end: s.end,
            zh: s.zh,
            pinyin: s.pinyin,
            pinyin_base: s.pinyin_base || s.pinyin,
            vi: s.vi,
            bbox: s.bbox || null,
            low_confidence: !!s.low_confidence,
            confidence_reasons: s.confidence_reasons || [],
            rebuild_pinyin: false,
          }));
          selectedIdx = rows.length ? 0 : -1;
          totalDur = Math.max(totalDur, rows.length ? rows[rows.length - 1].end + 5 : 30);
          renderRows();
          toast(`Đã tạo xong ${rows.length} câu phụ đề 3 dòng!`);
        } catch (e) {
          toast("Không kết nối được máy chủ cục bộ", { type: "error" });
        }
        impRun.disabled = false;
      };
    }

    function tick() {
      if (!container.isConnected) { cancelAnimationFrame(rafId); if (ctrl) ctrl.destroy(); return; }
      if (!ctrl) return;
      const t = ctrl.getTime();
      clockEl.textContent = fmtSec(t) + "s";
      if (selectedIdx >= 0 && rows[selectedIdx]) {
        const rowEl = listEl.querySelector(`.ed-row[data-idx="${selectedIdx}"]`);
        if (rowEl) {
          const ph = rowEl.querySelector(".ed-playhead");
          const win = windowForRow(rows[selectedIdx]);
          if (ph) {
            const pct = Math.max(0, Math.min(100, ((t - win.winStart) / win.span) * 100));
            ph.style.left = pct.toFixed(2) + "%";
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    }

    renderRows();
    if (ctrl) rafId = requestAnimationFrame(tick);
  }

  window.MediaEditor = { mount };
})();
