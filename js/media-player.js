// Trình phát phụ đề 3 dòng cho Nǐ hǎo (Bước 1 + Bước 2):
// Hỗ trợ: Video cục bộ (<video>), Nhúng chính thức YouTube (IFrame Player API), Nhúng chính thức Bilibili.
// Tính năng: Pinyin ruby có dấu trên từng chữ Hán + màu thanh điệu + biến điệu, karaoke từng từ,
// bấm từ dừng video + hiện nghĩa (Nǐ hǎo / CVDICT / CC-CEDICT) + Hán Việt + phát âm + lưu sổ từ,
// tốc độ 0.5x–1.5x, lặp 1 câu, lặp đoạn A–B, câu trước/sau, danh sách lời thoại đồng bộ, xuất .json/.vtt/.ass.
(function () {
  const { esc, pyHtml } = Views.util;

  const DEFAULT_PREFS = {
    showPinyin: true,
    showHanzi: true,
    showVi: true,
    toneColors: true,
    useSandhi: true,
    rate: 1.0,
  };

  function getPrefs() {
    const s = Store.state.settings;
    if (!s.mediaPrefs || typeof s.mediaPrefs !== "object") s.mediaPrefs = Object.assign({}, DEFAULT_PREFS);
    else Object.keys(DEFAULT_PREFS).forEach((k) => { if (s.mediaPrefs[k] === undefined) s.mediaPrefs[k] = DEFAULT_PREFS[k]; });
    return s.mediaPrefs;
  }
  function savePrefs(patch) {
    const p = getPrefs();
    Object.assign(p, patch);
    Store.save();
    return p;
  }

  function fmtTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = Math.floor(s % 60);
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }
  function fmtPrecise(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = (s % 60).toFixed(1).padStart(4, "0");
    return `${String(m).padStart(2, "0")}:${r}`;
  }

  // ---------- Nạp YouTube IFrame Player API chính thức (một lần duy nhất) ----------
  let ytApiPromise = null;
  function loadYouTubeAPI() {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prev === "function") prev();
        resolve(window.YT);
      };
      const sc = document.createElement("script");
      sc.src = "https://www.youtube.com/iframe_api";
      sc.async = true;
      sc.onerror = () => reject(new Error("Không tải được YouTube IFrame API"));
      document.head.appendChild(sc);
    });
    return ytApiPromise;
  }

  // ---------- 3 Adapter điều khiển trình phát dùng chung 1 giao diện ----------
  function createVideoController(videoEl, onStateChange) {
    videoEl.addEventListener("play", () => onStateChange && onStateChange(false));
    videoEl.addEventListener("pause", () => onStateChange && onStateChange(true));
    videoEl.addEventListener("ended", () => onStateChange && onStateChange(true));
    return {
      kind: "html5",
      getTime: () => videoEl.currentTime || 0,
      getDuration: () => videoEl.duration || 0,
      seek: (t) => { videoEl.currentTime = Math.max(0, t); },
      play: () => videoEl.play().catch(() => {}),
      pause: () => videoEl.pause(),
      isPaused: () => videoEl.paused,
      setRate: (r) => { videoEl.playbackRate = r; },
      destroy: () => { try { videoEl.pause(); } catch (e) {} },
    };
  }

  function createYouTubeController(hostEl, videoId, initialRate, onStateChange) {
    let player = null;
    let ready = false;
    let paused = true;
    let pendingSeek = null;
    let pendingPlay = false;
    let desiredRate = initialRate || 1.0;

    const uid = "yt_" + Math.random().toString(36).slice(2, 9);
    hostEl.innerHTML = `<div id="${uid}" class="mp-yt-host"></div>`;

    loadYouTubeAPI().then((YT) => {
      if (!hostEl.isConnected) return;
      player = new YT.Player(uid, {
        videoId,
        width: "100%",
        height: "100%",
        playerVars: { rel: 0, modestbranding: 1, playsinline: 1, cc_load_policy: 0 },
        events: {
          onReady: (ev) => {
            ready = true;
            try { ev.target.setPlaybackRate(desiredRate); } catch (e) {}
            if (pendingSeek != null) { ev.target.seekTo(pendingSeek, true); pendingSeek = null; }
            if (pendingPlay) { ev.target.playVideo(); pendingPlay = false; }
          },
          onStateChange: (ev) => {
            paused = ev.data !== YT.PlayerState.PLAYING && ev.data !== YT.PlayerState.BUFFERING;
            if (onStateChange) onStateChange(paused);
          },
        },
      });
    }).catch(() => {
      // Dự phòng iframe nhúng chuẩn nếu bị chặn script API
      hostEl.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?rel=0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    });

    return {
      kind: "youtube",
      getTime: () => (ready && player && player.getCurrentTime ? (player.getCurrentTime() || 0) : 0),
      getDuration: () => (ready && player && player.getDuration ? (player.getDuration() || 0) : 0),
      seek: (t) => {
        const s = Math.max(0, t);
        if (ready && player && player.seekTo) player.seekTo(s, true);
        else pendingSeek = s;
      },
      play: () => {
        if (ready && player && player.playVideo) player.playVideo();
        else pendingPlay = true;
      },
      pause: () => {
        pendingPlay = false;
        if (ready && player && player.pauseVideo) player.pauseVideo();
      },
      isPaused: () => paused,
      setRate: (r) => {
        desiredRate = r;
        if (ready && player && player.setPlaybackRate) {
          try { player.setPlaybackRate(r); } catch (e) {}
        }
      },
      destroy: () => { try { if (player && player.destroy) player.destroy(); } catch (e) {} },
    };
  }

  function createBilibiliController(hostEl, bvid, durationHint, onStateChange) {
    // Trình phát nhúng chính thức Bilibili + đồng hồ phụ đề đồng bộ (do iframe cross-origin không mở API lấy currentTime)
    hostEl.innerHTML = `<iframe src="https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}&high_quality=1&danmaku=0" allowfullscreen scrolling="no"></iframe>`;
    let curTime = 0;
    let paused = true;
    let rate = 1.0;
    let lastTs = performance.now();

    function advance() {
      const now = performance.now();
      if (!paused) curTime += ((now - lastTs) / 1000) * rate;
      lastTs = now;
    }

    return {
      kind: "bilibili",
      getTime: () => { advance(); return curTime; },
      getDuration: () => durationHint || 0,
      seek: (t) => { advance(); curTime = Math.max(0, t); },
      play: () => { advance(); paused = false; lastTs = performance.now(); if (onStateChange) onStateChange(false); },
      pause: () => { advance(); paused = true; if (onStateChange) onStateChange(true); },
      isPaused: () => paused,
      setRate: (r) => { advance(); rate = r; },
      destroy: () => { paused = true; },
    };
  }

  function mountMediaEngine(wrapEl, doc, initialRate, onStateChange) {
    const src = doc.source || {};
    if (src.source_type === "official_embed" && src.embed_platform === "youtube" && src.embed_id) {
      return createYouTubeController(wrapEl, src.embed_id, initialRate, onStateChange);
    }
    if (src.source_type === "official_embed" && src.embed_platform === "bilibili" && src.embed_id) {
      return createBilibiliController(wrapEl, src.embed_id, doc.duration || 0, onStateChange);
    }
    wrapEl.innerHTML = `<video id="mp-video" src="${esc(doc.media_url)}" controls playsinline preload="metadata"></video>`;
    const v = wrapEl.querySelector("#mp-video");
    if (doc.public_media_url && doc.media_url && doc.media_url.startsWith("/media-files/")) {
      v.addEventListener("error", () => {
        if (v.dataset.fbUsed) return;
        v.dataset.fbUsed = "1";
        v.src = doc.public_media_url;
      });
    }
    const ctrl = createVideoController(v, onStateChange);
    ctrl.setRate(initialRate || 1.0);
    return ctrl;
  }

  // ---------- Xuất tệp .vtt / .ass / .json ngay trên trình duyệt (chạy được cả khi không bật API) ----------
  const ASS_TONES = { 1: "{\\c&HE0A97A&}", 2: "{\\c&H8FC25C&}", 3: "{\\c&HE08EC5&}", 4: "{\\c&H7A8BFF&}", 5: "{\\c&HC3BEB4&}" };
  function fmtVttTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = (s % 60).toFixed(3).padStart(6, "0");
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${r}`;
  }
  function fmtAssTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = (s % 60).toFixed(2).padStart(5, "0");
    return `${h}:${String(m).padStart(2, "0")}:${r}`;
  }
  const escAss = (t) => String(t || "").replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\n/g, "\\N");
  function buildClientVtt(doc, useSandhi) {
    const src = doc.source || {};
    const out = [
      "WEBVTT",
      `NOTE Title: ${doc.title || ""}`,
      `NOTE Source: ${src.source_name || ""} | Author: ${src.author || ""} | License: ${src.license || ""}`,
      "",
    ];
    (doc.segments || []).forEach((seg, i) => {
      const py = useSandhi ? seg.pinyin : (seg.pinyin_base || seg.pinyin);
      out.push(String(i + 1), `${fmtVttTime(seg.start)} --> ${fmtVttTime(seg.end)}`, (py || "").trim(), (seg.zh || "").trim(), (seg.vi || "").trim(), "");
    });
    return out.join("\n");
  }
  function buildClientAss(doc, useSandhi, toneColors) {
    const src = doc.source || {};
    const head = `[Script Info]\nTitle: ${escAss(doc.title)}\nScriptType: v4.00+\nWrapStyle: 0\nScaledBorderAndShadow: yes\nPlayResX: 1920\nPlayResY: 1080\n; Source: ${escAss(src.source_name)} | Author: ${escAss(src.author)} | License: ${escAss(src.license)}\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Pinyin,Be Vietnam Pro,40,&H00FFFFFF,&H0080D4FF,&H00141210,&H80000000,-1,0,0,0,100,100,0,0,1,2.5,1,2,48,48,154,1\nStyle: Hanzi,Noto Sans SC,60,&H00FFFFFF,&H0064D0FF,&H00141210,&H80000000,-1,0,0,0,100,100,0,0,1,3,1.5,2,48,48,88,1\nStyle: Viet,Be Vietnam Pro,42,&H00E8E2DA,&H00FFFFFF,&H00141210,&H80000000,0,0,0,0,100,100,0,0,1,2.5,1,2,48,48,30,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
    const ev = [];
    (doc.segments || []).forEach((seg) => {
      const st = fmtAssTime(seg.start), en = fmtAssTime(seg.end);
      let pyText = escAss(useSandhi ? seg.pinyin : (seg.pinyin_base || seg.pinyin));
      if (toneColors && seg.words && seg.words.length) {
        const parts = [];
        seg.words.forEach((w) => {
          if (w.is_punct) return;
          if (w.chars && w.chars.length) {
            parts.push(w.chars.map((c) => `${ASS_TONES[useSandhi ? (c.tone || 5) : (c.tone_base || c.tone || 5)] || ASS_TONES[5]}${escAss(useSandhi ? c.pinyin : (c.pinyin_base || c.pinyin))}`).join(" "));
          } else parts.push(escAss(useSandhi ? w.pinyin : (w.pinyin_base || w.pinyin)));
        });
        if (parts.length) pyText = parts.join(" ");
      }
      let hzText = escAss(seg.zh);
      if (seg.words && seg.words.length) {
        let cur = seg.start;
        hzText = seg.words.map((w) => {
          const gap = Math.max(0, Math.round((w.start - cur) * 100));
          const dur = Math.max(5, Math.round(Math.max(0.05, w.end - w.start) * 100));
          cur = Math.max(cur, w.end);
          return `${gap > 0 ? `{\\k${gap}}` : ""}{\\kf${dur}}${escAss(w.hanzi)}`;
        }).join("");
      }
      ev.push(`Dialogue: 2,${st},${en},Pinyin,,0,0,0,,${pyText}`, `Dialogue: 1,${st},${en},Hanzi,,0,0,0,,${hzText}`, `Dialogue: 0,${st},${en},Viet,,0,0,0,,${escAss(seg.vi)}`);
    });
    return head + ev.join("\n") + "\n";
  }
  function downloadExport(doc, fmt, prefs) {
    let text, mime;
    if (fmt === "json") { text = JSON.stringify(doc, null, 2); mime = "application/json;charset=utf-8"; }
    else if (fmt === "vtt") { text = buildClientVtt(doc, prefs.useSandhi); mime = "text/vtt;charset=utf-8"; }
    else { text = buildClientAss(doc, prefs.useSandhi, prefs.toneColors); mime = "text/plain;charset=utf-8"; }
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${doc.content_id || "subtitle"}.${fmt}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- Tra từ hợp nhất ----------
  const dictCache = new Map();
  async function resolveWordInfo(wordObj) {
    const hz = wordObj.hanzi;
    const local = window.Lookup ? Lookup.find(hz) : null;
    let remote = dictCache.get(hz);
    if (!remote && (!wordObj.meaning_vi || !wordObj.meaning_en || !wordObj.han_viet)) {
      try {
        const res = await fetch(`/api/dict?q=${encodeURIComponent(hz)}`);
        if (res.ok) {
          remote = await res.json();
          dictCache.set(hz, remote);
        }
      } catch (e) { /* chế độ tĩnh không có API vẫn hoạt động với dữ liệu nhúng */ }
    }
    return {
      hanzi: hz,
      pinyin: wordObj.pinyin || (remote && remote.pinyin) || (local && local.py) || "",
      pinyinBase: wordObj.pinyin_base || "",
      hanViet: wordObj.han_viet || (local && local.hv) || (remote && remote.han_viet) || "",
      meaningVi: wordObj.meaning_vi || (local && local.vi) || (remote && remote.meaning_vi) || "",
      meaningEn: wordObj.meaning_en || (remote && remote.meaning_en) || "",
      hskLevel: wordObj.hsk_level || (local && (local.h3 || local.level)) || (remote && remote.hsk_level) || null,
      dictSource: wordObj.dict_source || (remote && remote.dict_source) || (local ? "Nǐ hǎo" : ""),
      localWord: local,
      chars: (remote && remote.chars) || [],
      confidence: wordObj.confidence,
      lowConfidence: wordObj.low_confidence,
      confidenceReasons: wordObj.confidence_reasons || [],
    };
  }

  function inNotebook(hz) {
    return ((Store.state && Store.state.notebook) || []).some((x) => x.hz === hz);
  }

  // ---------- Hộp tra từ ----------
  let popEl = null;
  let popCleanup = null;

  function closePopover() {
    if (!popEl || popEl.hidden) return;
    popEl.hidden = true;
    popEl.classList.remove("show");
    if (popCleanup) { popCleanup(); popCleanup = null; }
  }

  function ensurePop() {
    if (popEl) return popEl;
    popEl = document.createElement("div");
    popEl.id = "mp-pop";
    popEl.className = "mp-pop";
    popEl.setAttribute("role", "dialog");
    popEl.setAttribute("aria-modal", "false");
    popEl.tabIndex = -1;
    popEl.hidden = true;
    document.body.appendChild(popEl);
    document.addEventListener("pointerdown", (e) => {
      if (!popEl || popEl.hidden || !(e.target instanceof Element)) return;
      if (popEl.contains(e.target) || e.target.closest(".mp-word")) return;
      closePopover();
    }, true);
    return popEl;
  }

  function placePopover(anchor) {
    const p = ensurePop();
    const isPhone = window.matchMedia && matchMedia("(max-width: 600px)").matches;
    const sheet = isPhone || !anchor || !anchor.isConnected;
    p.classList.toggle("mp-sheet", sheet);
    if (sheet) { p.style.left = ""; p.style.top = ""; return; }
    const r = anchor.getBoundingClientRect();
    const pw = p.offsetWidth || 360;
    const ph = p.offsetHeight || 240;
    const m = 10;
    const left = Math.max(m, Math.min(r.left + r.width / 2 - pw / 2, window.innerWidth - pw - m));
    let top = r.bottom + 8;
    if (top + ph > window.innerHeight - m && r.top - 8 - ph >= m) top = r.top - 8 - ph;
    p.style.left = Math.round(left) + "px";
    p.style.top = Math.round(Math.max(m, top)) + "px";
  }

  function renderWordHtml(w, useSandhi) {
    if (w.is_punct) return `<span class="mp-punct">${esc(w.hanzi)}</span>`;
    const chars = (w.chars && w.chars.length) ? w.chars : [...w.hanzi].map((c) => ({ char: c, pinyin: w.pinyin, pinyin_base: w.pinyin_base, tone: 5, tone_base: 5 }));
    const inner = chars.map((c) => {
      const py = useSandhi ? c.pinyin : (c.pinyin_base || c.pinyin);
      const t = useSandhi ? (c.tone || 5) : (c.tone_base || c.tone || 5);
      return `<ruby><span class="mp-ch" lang="zh-CN">${esc(c.char)}</span><rt class="t${t}">${esc(py)}</rt></ruby>`;
    }).join("");
    const cls = `mp-word${w.low_confidence ? " mp-w-low" : ""}`;
    const title = w.low_confidence && w.confidence_reasons && w.confidence_reasons.length
      ? ` title="${esc(w.confidence_reasons.join(" · "))}"`
      : "";
    return `<button type="button" class="${cls}" data-wi="${w.index}"${title}>${inner}</button>`;
  }

  async function showWordPopover(btn, wordObj, opts = {}) {
    const onPause = opts.onPause;
    const onResume = opts.onResume;
    const sourceLabel = opts.sourceLabel || "Nội dung";
    const wasPlaying = onPause ? !!onPause() : false;

    const p = ensurePop();
    p.innerHTML = `<div class="muted small">Đang tra từ <b class="zh">${esc(wordObj.hanzi)}</b>…</div>`;
    p.hidden = false;
    placePopover(btn);
    requestAnimationFrame(() => p.classList.add("show"));

    const info = await resolveWordInfo(wordObj);
    const localId = info.localWord && info.localWord.id;

    const renderPop = () => {
      const savedNow = inNotebook(info.hanzi);
      const srsNow = localId && window.SRS && SRS.has(localId);
      const charParts = info.chars && info.chars.length > 1
        ? `<div class="lk-chars">${info.chars.map((c) => `<div class="lk-ch" title="${esc(c.meaning_vi || "")}"><span class="zh">${esc(c.char)}</span>${c.han_viet ? `<span class="small muted">${esc(c.han_viet)}</span>` : ""}${!info.meaningVi && c.meaning_vi ? `<span class="small muted" style="font-size:0.72rem;max-width:78px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(c.meaning_vi.split(/[,;]/)[0])}</span>` : ""}</div>`).join("")}</div>`
        : "";
      p.innerHTML = `
        <div class="lk-head">
          <div class="lk-hz zh" lang="zh-CN">${esc(info.hanzi)}</div>
          <div class="lk-meta">
            <div class="lk-py">${pyHtml(info.pinyin || "")}</div>
            ${info.pinyinBase && info.pinyinBase !== info.pinyin ? `<div class="small muted">Âm gốc: ${esc(info.pinyinBase)}</div>` : ""}
            ${info.hanViet ? `<div class="lk-hv hv">${esc(info.hanViet)}</div>` : ""}
          </div>
          <button type="button" class="btn btn-icon btn-sm lk-x" data-act="close" aria-label="Đóng">${ic("x")}</button>
        </div>
        <div class="lk-pills">
          ${info.hskLevel ? `<span class="pill blue">HSK ${info.hskLevel}</span>` : ""}
          ${info.lowConfidence ? `<span class="pill gold">Độ tin cậy thấp (${Math.round((info.confidence || 0) * 100)}%)</span>` : ""}
        </div>
        <p class="lk-vi">${info.meaningVi ? esc(info.meaningVi) : `<span class="muted">Chưa có nghĩa tiếng Việt trong từ điển.</span>`}</p>
        ${info.meaningEn ? `<p class="mp-pop-en"><b>Tiếng Anh:</b> ${esc(info.meaningEn)}</p>` : ""}
        ${charParts}
        ${info.dictSource ? `<p class="mp-pop-src">Nguồn: ${esc(info.dictSource)}</p>` : ""}
        <div class="lk-actions">
          <button type="button" class="btn btn-sm" data-act="say">${ic("volume")}<span>Phát âm</span></button>
          ${savedNow
            ? `<span class="pill green lk-state">${ic("check")} Đã lưu sổ từ</span>`
            : `<button type="button" class="btn btn-sm btn-primary" data-act="save">${ic("notebook")}<span>Lưu sổ từ</span></button>`}
          ${localId ? (srsNow
            ? `<span class="pill green lk-state">${ic("check")} Trong thẻ ôn</span>`
            : `<button type="button" class="btn btn-sm" data-act="srs">${ic("plus")}<span>Thẻ ôn</span></button>`) : ""}
          ${wasPlaying && onResume ? `<button type="button" class="btn btn-sm" data-act="resume">${ic("play")}<span>Phát tiếp</span></button>` : ""}
        </div>
      `;
      placePopover(btn);
    };

    renderPop();

    p.onclick = (e) => {
      const act = e.target.closest("[data-act]");
      if (!act) return;
      switch (act.dataset.act) {
        case "close": closePopover(); break;
        case "resume": closePopover(); if (onResume) onResume(); break;
        case "say": if (window.TTS) TTS.speak(info.hanzi); break;
        case "save": {
          const n = Practice.addToNotebook(
            [{ hz: info.hanzi, py: info.pinyin, vi: info.meaningVi || info.meaningEn || "", id: localId || null }],
            sourceLabel
          );
          toast(n ? `Đã lưu "${info.hanzi}" vào sổ từ` : `"${info.hanzi}" đã có trong sổ từ`);
          renderPop();
          break;
        }
        case "srs": {
          if (localId && window.SRS) {
            SRS.addWords([localId]);
            if (window.App) App.updateBadge();
            toast("Đã thêm vào bộ thẻ ôn tập");
            renderPop();
          }
          break;
        }
      }
    };
  }

  function mount(container, doc) {
    const prefs = getPrefs();
    const segs = doc.segments || [];
    const wordByIndex = new Map();
    segs.forEach((s) => (s.words || []).forEach((w) => wordByIndex.set(w.index, w)));

    let activeSegIdx = -1;
    let activeWordIdx = -1;
    let loopSentence = false;
    let abLoop = { a: null, b: null, active: false };
    let filterLowOnly = false;
    let rafId = 0;
    let gapNext = -1;           // đang ở đoạn không có lời: câu sắp tới
    let seekTo = null, seekAt = 0;
    let userScrolledTranscript = false;
    let scrollTimer = 0;

    const lowCount = segs.filter((s) => s.low_confidence).length;
    const src = doc.source || {};
    const isStarter = doc.subtitle_mode === "study_starter";
    // lời đúng nhưng mốc thời gian chưa khớp nhạc: không tự chạy theo video, bấm từng câu để xem
    const unsynced = !!doc._unsynced;
    const manual = isStarter || unsynced;
    const isBili = src.source_type === "official_embed" && src.embed_platform === "bilibili";

    container.innerHTML = `
      <div class="mp-layout">
        <div class="mp-stage-col">
          <div class="mp-video-wrap" id="mp-media-wrap"></div>

          ${manual ? `<div class="mp-starter-bar">
            <span>Lời chưa khớp thời gian với nhạc: bấm từng câu bên cạnh để xem. Khớp lời một lần là phụ đề tự chạy theo video.</span>
            <a class="btn btn-sm btn-primary" href="#/media/lyrics/${encodeURIComponent(doc.content_id)}">${ic("pen")}<span>Khớp lời theo nhạc</span></a>
          </div>` : ""}

          ${isBili ? `<div class="small muted">Với video Bilibili, hãy bấm Phát trên khung video đồng thời bấm nút Phát bên dưới để đồng bộ phụ đề.</div>` : ""}

          <div id="mp-sub" class="mp-sub-card ${prefs.toneColors ? "mp-tones-on" : ""} ${prefs.showPinyin ? "" : "mp-hide-py"} ${prefs.showHanzi ? "" : "mp-hide-hz"} ${prefs.showVi ? "" : "mp-hide-vi"}" aria-live="polite">
            <div class="mp-sub-empty">Bấm Phát hoặc chọn một câu bên cạnh để bắt đầu học.</div>
          </div>

          <div class="mp-controls">
            <div class="mp-ctrl-row">
              <div class="mp-ctrl-group">
                <button type="button" class="btn btn-sm" id="mp-prev" title="Câu trước (←)">${ic("back")}<span>Câu trước</span></button>
                <button type="button" class="btn btn-sm btn-primary" id="mp-play" title="Phát / Tạm dừng (Phím cách)">${ic("play")}<span>Phát</span></button>
                <button type="button" class="btn btn-sm" id="mp-next" title="Câu sau (→)"><span>Câu sau</span>${ic("next")}</button>
              </div>
              <div class="mp-ctrl-group">
                <button type="button" class="mp-chip" id="mp-loop-sent" aria-pressed="false" title="Lặp lại câu hiện tại (phím R)">${ic("repeat")}<span>Lặp câu</span></button>
                <button type="button" class="mp-chip" id="mp-set-a" title="Đặt điểm bắt đầu A (phím A)">Đặt A</button>
                <button type="button" class="mp-chip" id="mp-set-b" title="Đặt điểm kết thúc B để lặp đoạn (phím B)">Đặt B</button>
                <button type="button" class="mp-chip hidden" id="mp-clear-ab" title="Tắt lặp đoạn A–B">${ic("x")}<span>Xóa A–B</span></button>
                <span class="mp-ab-badge hidden" id="mp-ab-badge"></span>
              </div>
              <div class="mp-ctrl-group" style="margin-left:auto">
                <label class="small muted" for="mp-rate">Tốc độ</label>
                <select id="mp-rate" class="mp-rate-select" aria-label="Tốc độ phát">
                  ${[0.5, 0.75, 0.85, 1.0, 1.25, 1.5].map((r) => `<option value="${r}" ${Math.abs(prefs.rate - r) < 0.01 ? "selected" : ""}>${r}x</option>`).join("")}
                </select>
              </div>
            </div>

            <div class="mp-ctrl-row" style="justify-content:space-between">
              <div class="mp-ctrl-group" role="group" aria-label="Hiển thị các dòng phụ đề">
                <button type="button" class="mp-chip ${prefs.showPinyin ? "on" : ""}" data-toggle="showPinyin" aria-pressed="${prefs.showPinyin}">Pinyin</button>
                <button type="button" class="mp-chip ${prefs.showHanzi ? "on" : ""}" data-toggle="showHanzi" aria-pressed="${prefs.showHanzi}">Chữ Hán</button>
                <button type="button" class="mp-chip ${prefs.showVi ? "on" : ""}" data-toggle="showVi" aria-pressed="${prefs.showVi}">Tiếng Việt</button>
                <button type="button" class="mp-chip ${prefs.toneColors ? "on" : ""}" data-toggle="toneColors" aria-pressed="${prefs.toneColors}">Màu thanh</button>
                <button type="button" class="mp-chip ${prefs.useSandhi ? "on" : ""}" data-toggle="useSandhi" aria-pressed="${prefs.useSandhi}" title="Hiện biến điệu 一, 不 và thanh 3 liền nhau">Biến điệu</button>
              </div>
              <details class="mp-export-menu">
                <summary class="btn btn-sm">${ic("download")}<span>Xuất tệp</span></summary>
                <div class="mp-export-drop">
                  <button type="button" data-exp="vtt">Phụ đề .vtt</button>
                  <button type="button" data-exp="ass">Phụ đề 3 dòng .ass</button>
                  <button type="button" data-exp="json">Dữ liệu .json</button>
                </div>
              </details>
            </div>
          </div>

          <div class="mp-source-card">
            <div>
              <div><b>Nguồn:</b> ${esc(src.source_name || "Chưa rõ")}${src.author ? ` · <b>Tác giả:</b> ${esc(src.author)}` : ""}</div>
              <div class="muted"><b>Giấy phép:</b> ${esc(src.license || "Chưa rõ")}${src.source_url && /^https?:\/\//i.test(src.source_url) ? ` · <a href="${esc(src.source_url)}" target="_blank" rel="noopener">Xem trang gốc</a>` : ""}</div>
              <div class="muted" style="font-size:0.78rem;margin-top:2px">Từ điển: Nǐ hǎo · CVDICT (CC BY-SA 4.0) · CC-CEDICT (CC BY-SA 4.0) · Unihan</div>
            </div>
            <div class="row">
              ${doc.topic ? `<span class="pill">${esc(doc.topic)}</span>` : ""}
              ${doc.stats && doc.stats.hsk_estimate && doc.stats.hsk_estimate.estimated_level ? `<span class="pill blue">HSK ${doc.stats.hsk_estimate.estimated_level}</span>` : ""}
            </div>
          </div>
        </div>

        <aside class="mp-transcript" aria-label="Danh sách lời thoại">
          <div class="mp-tr-head">
            <h3>${isStarter ? `Từ vựng chính (${segs.length})` : `Lời thoại (${segs.length} câu)`}</h3>
            ${lowCount ? `<button type="button" class="mp-chip" id="mp-filter-low" aria-pressed="false" title="Chỉ hiện những câu cần kiểm tra lại">Cần kiểm tra (${lowCount})</button>` : ""}
          </div>
          <div class="mp-tr-list" id="mp-tr-list"></div>
        </aside>
      </div>
    `;

    const mediaWrap = container.querySelector("#mp-media-wrap");
    const subBox = container.querySelector("#mp-sub");
    const trList = container.querySelector("#mp-tr-list");
    const playBtn = container.querySelector("#mp-play");
    const loopBtn = container.querySelector("#mp-loop-sent");
    const setABtn = container.querySelector("#mp-set-a");
    const setBBtn = container.querySelector("#mp-set-b");
    const clearABBtn = container.querySelector("#mp-clear-ab");
    const abBadge = container.querySelector("#mp-ab-badge");
    const rateSel = container.querySelector("#mp-rate");
    const filterLowBtn = container.querySelector("#mp-filter-low");

    function updatePlayBtn(pausedState) {
      const paused = pausedState !== undefined ? pausedState : ctrl.isPaused();
      playBtn.innerHTML = paused ? `${ic("play")}<span>Phát</span>` : `${ic("pause")}<span>Tạm dừng</span>`;
    }

    const ctrl = mountMediaEngine(mediaWrap, doc, prefs.rate, (isP) => updatePlayBtn(isP));

    function renderTranscript() {
      const p = getPrefs();
      const list = filterLowOnly ? segs.filter((s) => s.low_confidence) : segs;
      if (!list.length) {
        trList.innerHTML = `<div class="muted small center" style="padding:20px">Chưa có phụ đề. Bấm "Sửa phụ đề" ở góc trên để thêm lời bài hát hoặc tệp phụ đề.</div>`;
        return;
      }
      trList.innerHTML = list.map((s) => {
        const py = p.useSandhi ? s.pinyin : (s.pinyin_base || s.pinyin);
        return `<button type="button" class="mp-cue${s.id === activeSegIdx ? " active" : ""}${s.low_confidence ? " low-conf" : ""}" data-seg="${s.id}">
          <div class="mp-cue-meta">
            <span>#${s.id + 1} · ${fmtTime(s.start)} – ${fmtTime(s.end)}</span>
            ${s.low_confidence ? `<span class="pill gold" style="padding:1px 7px;font-size:0.72rem">Cần kiểm tra</span>` : ""}
          </div>
          ${p.showPinyin ? `<div class="mp-cue-py">${p.toneColors ? pyHtml(py) : esc(py)}</div>` : ""}
          ${p.showHanzi ? `<div class="mp-cue-zh" lang="zh-CN">${esc(s.zh)}</div>` : ""}
          ${p.showVi ? `<div class="mp-cue-vi">${esc(s.vi || "")}</div>` : ""}
        </button>`;
      }).join("");
    }

    function renderActiveSubtitle(seg) {
      const p = getPrefs();
      if (!seg) {
        const nx = segs[gapNext];
        subBox.innerHTML = `<div class="mp-sub-empty">${nx ? `Câu tiếp theo: <span class="zh" lang="zh-CN">${esc(nx.zh)}</span>` : "Hết lời"}</div>`;
        return;
      }
      const wordsHtml = (seg.words || []).map((w) => renderWordHtml(w, p.useSandhi)).join("");
      const warnHtml = seg.low_confidence && seg.confidence_reasons && seg.confidence_reasons.length
        ? `<div class="mp-sub-warn">${ic("alert")}<span>${esc(seg.confidence_reasons.join(" · "))}</span></div>`
        : "";
      subBox.innerHTML = `
        <div class="mp-sub-words">${wordsHtml}</div>
        <div class="mp-sub-vi">${esc(seg.vi || "")}</div>
        ${warnHtml}
      `;
    }

    function updateKaraokeHighlight(t) {
      if (activeSegIdx < 0 || activeSegIdx >= segs.length) return;
      const seg = segs[activeSegIdx];
      let curWi = -1;
      for (const w of seg.words || []) {
        if (w.is_punct) continue;
        if (t >= w.start - 0.03 && t <= w.end + 0.04) { curWi = w.index; break; }
      }
      if (curWi === activeWordIdx) return;
      activeWordIdx = curWi;
      subBox.querySelectorAll(".mp-word").forEach((btn) => {
        const wi = +btn.dataset.wi;
        const w = wordByIndex.get(wi);
        const isAct = wi === curWi;
        const isSpoken = w && t > w.end + 0.04;
        const isFuture = w && t < w.start - 0.03;
        btn.classList.toggle("mp-w-active", isAct);
        btn.classList.toggle("mp-w-spoken", !!isSpoken && !isAct);
        btn.classList.toggle("mp-w-future", !!isFuture && !isAct);
      });
    }

    function findSegmentAt(t) {
      const i = nextSegAfter(t + 0.05) - 1, s = segs[i], nx = segs[i + 1];
      if (!s) return -1;
      const hold = nx && nx.start - s.end < 1.5 ? nx.start : s.end + 0.08;   // nghỉ lấy hơi: giữ câu vừa hát
      return t <= Math.max(hold, s.end + 0.08) ? i : -1;
    }
    // câu đầu tiên bắt đầu sau thời điểm t; segs.length nếu đã qua câu cuối
    function nextSegAfter(t) {
      const i = segs.findIndex((s) => s.start > t);
      return i < 0 ? segs.length : i;
    }

    function highlightTranscriptCue(segIdx) {
      trList.querySelectorAll(".mp-cue").forEach((el) => {
        const on = +el.dataset.seg === segIdx;
        el.classList.toggle("active", on);
        if (!on || userScrolledTranscript) return;
        const r = el.getBoundingClientRect(), l = trList.getBoundingClientRect();   // chỉ cuộn khung lời, không kéo cả trang
        if (r.top < l.top || r.bottom > l.bottom) trList.scrollBy({ top: r.top - l.top - l.height / 3, behavior: "smooth" });
      });
    }

    function updateABUI() {
      const hasA = abLoop.a != null;
      const hasB = abLoop.b != null;
      setABtn.classList.toggle("ab-on", hasA);
      setBBtn.classList.toggle("ab-on", hasB && abLoop.active);
      clearABBtn.classList.toggle("hidden", !hasA && !hasB);
      if (hasA || hasB) {
        abBadge.classList.remove("hidden");
        abBadge.textContent = `A ${hasA ? fmtPrecise(abLoop.a) : "–"} → B ${hasB ? fmtPrecise(abLoop.b) : "–"}`;
      } else {
        abBadge.classList.add("hidden");
      }
    }

    function jumpToSegment(idx, autoPlay = true) {
      if (!segs.length) return;
      const clamped = Math.max(0, Math.min(segs.length - 1, idx));
      const seg = segs[clamped];
      activeSegIdx = clamped;
      activeWordIdx = -1;
      renderActiveSubtitle(seg);
      highlightTranscriptCue(clamped);
      if (manual) return;   // mốc giả: không tua video
      seekHold(seg.start + 0.01);
      if (autoPlay) ctrl.play();
    }

    // tua rồi giữ câu đang hiện cho tới khi trình phát tới đúng chỗ
    function seekHold(t) {
      seekTo = t; seekAt = Date.now();
      ctrl.seek(t);
    }

    function tick() {
      if (!container.isConnected) { cancelAnimationFrame(rafId); ctrl.destroy(); return; }
      const t = ctrl.getTime();

      // YouTube còn trả thời điểm cũ cho tới khi tua xong: giữ câu vừa chọn, không nháy về câu trước
      if (seekTo != null) {
        if (ctrl.isPaused()) seekAt = Date.now();   // trình phát còn đang tải: chưa tính giờ chờ
        if (Math.abs(t - seekTo) > 0.6 && Date.now() - seekAt < 2500) { rafId = requestAnimationFrame(tick); return; }
        seekTo = null;
      }

      if (manual) { /* mốc thời gian không đúng: không lặp theo câu */ }
      else if (abLoop.active && abLoop.a != null && abLoop.b != null && !ctrl.isPaused()) {
        if (t >= abLoop.b || t < abLoop.a - 0.15) seekHold(abLoop.a);
      } else if (loopSentence && activeSegIdx >= 0 && !ctrl.isPaused()) {
        const curSeg = segs[activeSegIdx];
        if (curSeg && t >= curSeg.end + 0.04) seekHold(curSeg.start + 0.01);
      }
      if (seekTo != null) { rafId = requestAnimationFrame(tick); return; }

      let idx = manual ? activeSegIdx : findSegmentAt(t);
      if (idx < 0 && segs.length && (manual || (ctrl.isPaused() && t < 0.05))) idx = 0;

      const gap = idx < 0 ? nextSegAfter(t) : -1;
      if (idx !== activeSegIdx || gap !== gapNext) {
        activeSegIdx = idx;
        gapNext = gap;
        activeWordIdx = -1;
        renderActiveSubtitle(idx >= 0 ? segs[idx] : null);
        highlightTranscriptCue(idx);
      }
      if (idx >= 0 && !manual) updateKaraokeHighlight(t);

      rafId = requestAnimationFrame(tick);
    }

    function openWordPopup(btn, wordObj) {
      return showWordPopover(btn, wordObj, {
        sourceLabel: `Video: ${doc.title}`,
        onPause: () => {
          const wasPlaying = !ctrl.isPaused();
          ctrl.pause();
          updatePlayBtn(true);
          return wasPlaying;
        },
        onResume: () => ctrl.play(),
      });
    }

    subBox.addEventListener("click", (e) => {
      const btn = e.target.closest(".mp-word");
      if (!btn) return;
      const w = wordByIndex.get(+btn.dataset.wi);
      if (w) openWordPopup(btn, w);
    });

    trList.addEventListener("click", (e) => {
      const cue = e.target.closest(".mp-cue");
      if (!cue) return;
      closePopover();
      jumpToSegment(+cue.dataset.seg, !manual);
    });
    // chỉ tính lần cuộn của người dùng; nghe "scroll" thì lần tự cuộn theo lời cũng bị tính
    ["wheel", "touchmove", "pointerdown"].forEach((ev) => trList.addEventListener(ev, () => {
      userScrolledTranscript = true;
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => { userScrolledTranscript = false; }, 3500);
    }, { passive: true }));

    playBtn.onclick = () => { if (ctrl.isPaused()) ctrl.play(); else ctrl.pause(); };

    container.querySelector("#mp-prev").onclick = () => {
      const cur = activeSegIdx >= 0 ? activeSegIdx : gapNext;
      jumpToSegment(Math.max(0, cur - 1), !manual);
    };
    container.querySelector("#mp-next").onclick = () => {
      const cur = activeSegIdx >= 0 ? activeSegIdx : gapNext - 1;
      jumpToSegment(Math.min(segs.length - 1, cur + 1), !manual);
    };

    loopBtn.onclick = () => {
      loopSentence = !loopSentence;
      loopBtn.classList.toggle("on", loopSentence);
      loopBtn.setAttribute("aria-pressed", String(loopSentence));
      if (loopSentence) {
        abLoop.active = false;
        updateABUI();
        if (activeSegIdx < 0 && segs.length) jumpToSegment(0, true);
        toast("Đang lặp lại 1 câu");
      }
    };

    setABtn.onclick = () => {
      abLoop.a = ctrl.getTime();
      if (abLoop.b != null && abLoop.b <= abLoop.a) abLoop.b = null;
      abLoop.active = abLoop.a != null && abLoop.b != null;
      updateABUI();
      toast(`Đã đặt điểm A: ${fmtPrecise(abLoop.a)}`);
    };
    setBBtn.onclick = () => {
      const now = ctrl.getTime();
      if (abLoop.a == null) abLoop.a = Math.max(0, now - 3);
      if (now <= abLoop.a + 0.2) { toast("Điểm B phải đứng sau điểm A", { type: "info" }); return; }
      abLoop.b = now;
      abLoop.active = true;
      loopSentence = false;
      loopBtn.classList.remove("on");
      loopBtn.setAttribute("aria-pressed", "false");
      ctrl.seek(abLoop.a);
      ctrl.play();
      updateABUI();
      toast(`Đang lặp đoạn ${fmtPrecise(abLoop.a)} – ${fmtPrecise(abLoop.b)}`);
    };
    clearABBtn.onclick = () => { abLoop = { a: null, b: null, active: false }; updateABUI(); };

    rateSel.onchange = () => {
      const r = parseFloat(rateSel.value) || 1.0;
      ctrl.setRate(r);
      savePrefs({ rate: r });
    };

    container.querySelectorAll("[data-toggle]").forEach((btn) => {
      btn.onclick = () => {
        const key = btn.dataset.toggle;
        const p = getPrefs();
        const next = !p[key];
        savePrefs({ [key]: next });
        btn.classList.toggle("on", next);
        btn.setAttribute("aria-pressed", String(next));
        subBox.classList.toggle("mp-tones-on", p.toneColors);
        subBox.classList.toggle("mp-hide-py", !p.showPinyin);
        subBox.classList.toggle("mp-hide-hz", !p.showHanzi);
        subBox.classList.toggle("mp-hide-vi", !p.showVi);
        if (activeSegIdx >= 0) renderActiveSubtitle(segs[activeSegIdx]);
        renderTranscript();
      };
    });

    container.querySelectorAll("[data-exp]").forEach((btn) => {
      btn.onclick = () => {
        downloadExport(doc, btn.dataset.exp, getPrefs());
        const menu = btn.closest("details");
        if (menu) menu.open = false;
      };
    });

    if (filterLowBtn) {
      filterLowBtn.onclick = () => {
        filterLowOnly = !filterLowOnly;
        filterLowBtn.classList.toggle("on", filterLowOnly);
        filterLowBtn.setAttribute("aria-pressed", String(filterLowOnly));
        renderTranscript();
      };
    }

    App.keyHandler = (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === "Escape") { closePopover(); return; }
      if (e.key === " ") { e.preventDefault(); playBtn.click(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); container.querySelector("#mp-prev").click(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); container.querySelector("#mp-next").click(); }
      else if (e.key === "r" || e.key === "R") { loopBtn.click(); }
      else if (e.key === "a" || e.key === "A") { setABtn.click(); }
      else if (e.key === "b" || e.key === "B") { setBBtn.click(); }
    };

    renderTranscript();
    if (segs.length) {
      activeSegIdx = 0;
      renderActiveSubtitle(segs[0]);
      highlightTranscriptCue(0);
    }
    rafId = requestAnimationFrame(tick);

    return {
      controller: ctrl,
      destroy: () => { cancelAnimationFrame(rafId); ctrl.destroy(); closePopover(); },
    };
  }

  window.MediaPlayer = {
    mount,
    mountMediaEngine,
    closePopover,
    getPrefs,
    savePrefs,
    renderWordHtml,
    showWordPopover,
  };
})();
