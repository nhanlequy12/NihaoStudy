// Bước 7 – Luyện tập từ chính video / ảnh: Nghe chép, Điền từ, Sắp xếp câu.
// MediaPractice.build(doc, mode, n) dựng câu hỏi (thuần dữ liệu, cố định theo doc + dạng bài);
// MediaPractice.mount(container, doc, ctrl) vẽ khung chọn dạng bài và chạy một lượt ngắn. ctrl = controller của MediaPlayer (hoặc null).
(function () {
  const { esc, pyHtml } = Views.util;
  const HAN = /[㐀-鿿]/;
  const HAN_ONLY = /^[㐀-鿿]+$/;
  // hư từ / từ quá chung: không đục lỗ, không làm phương án nhiễu
  const PARTICLES = new Set("的 了 吗 呢 吧 啊 呀 着 过 得 地 么 嘛 哦 啦 哈 嗯 和 与 也 都 就 才 很 是 在 不 没 把 被 给 对 从 向 往 这 那 个 一 你 我 他 她 它 们".split(" "));
  const MODES = {
    listen: { name: "Nghe chép", intro: "Nghe câu rồi gõ lại bằng chữ Hán hoặc pinyin" },
    fill: { name: "Điền từ", intro: "Chọn từ còn thiếu" },
    order: { name: "Sắp xếp câu", intro: "Bấm lần lượt các từ để xếp lại câu" },
  };

  function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { let a = seed; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function shuffled(arr, r) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  const hanCount = (s) => [...String(s || "")].filter((c) => HAN.test(c)).length;
  const realWords = (seg) => (seg.words || []).filter((w) => !w.is_punct && HAN.test(w.hanzi || ""));
  const isImage = (doc) => doc.content_type === "image" || doc.content_type === "meme";
  // phụ đề giữ chỗ (study_starter) không khớp tiếng trong video; Bilibili chỉ có đồng hồ ước lượng, không tua được thật
  const canListen = (doc, ctrl) => !!ctrl && !isImage(doc) && doc.subtitle_mode !== "study_starter" && ctrl.kind !== "bilibili";
  const base = (seg) => ({ id: seg.id, zh: seg.zh, py: seg.pinyin_base || seg.pinyin || "", vi: seg.vi || "" });

  function listenItem(seg) {
    const n = hanCount(seg.zh);
    if (n < 2 || n > 14 || !realWords(seg).length || !(seg.end > seg.start)) return null;
    // DictationDrill (đã nạp sẵn trong app) cần khớp số âm tiết với số chữ để chấm pinyin
    const D = window.DictationDrill, it = Object.assign(base(seg), { mode: "listen", pyHeard: seg.pinyin || "", start: seg.start, end: seg.end, n });
    if (D && !D.target(it)) return null;
    return it;
  }

  function fillItem(seg, doc, r) {
    const words = seg.words || [];
    const ok = (w) => !w.is_punct && HAN_ONLY.test(w.hanzi || "") && !PARTICLES.has(w.hanzi);
    const cands = words.map((w, k) => ({ w, k })).filter((x) => ok(x.w));
    const long = cands.filter((x) => x.w.hanzi.length >= 2);
    const pick = (long.length ? long : cands);
    if (!pick.length || realWords(seg).length < 2) return null;
    const { w, k } = pick[Math.floor(r() * pick.length)];
    const seen = new Set([w.hanzi]), pool = [];
    (doc.segments || []).forEach((s) => (s.words || []).forEach((x) => {
      if (!ok(x) || seen.has(x.hanzi) || seg.zh.includes(x.hanzi)) return;
      seen.add(x.hanzi); pool.push({ hz: x.hanzi, py: x.pinyin_base || x.pinyin || "", d: Math.abs(x.hanzi.length - w.hanzi.length), r: r() });
    }));
    if (pool.length < 3) return null;
    pool.sort((a, b) => a.d - b.d || a.r - b.r);
    const ans = { hz: w.hanzi, py: w.pinyin_base || w.pinyin || "" };
    const opts = shuffled([ans].concat(pool.slice(0, 3).map(({ hz, py }) => ({ hz, py }))), r);
    const text = (list) => list.map((x) => x.hanzi).join("");
    return Object.assign(base(seg), { mode: "fill", before: text(words.slice(0, k)), after: text(words.slice(k + 1)), hz: ans.hz, wpy: ans.py, wvi: w.meaning_vi || "", opts });
  }

  function orderItem(seg, r) {
    const chunks = realWords(seg).map((w) => w.hanzi);
    if (chunks.length < 3 || chunks.length > 8) return null;
    const want = chunks.join("");
    let order = chunks.map((_, k) => k);
    for (let t = 0; t < 10 && order.map((k) => chunks[k]).join("") === want; t++) order = shuffled(order, r);
    if (order.map((k) => chunks[k]).join("") === want) return null;   // mọi cụm giống nhau: không xáo được
    return Object.assign(base(seg), { mode: "order", chunks, order });
  }

  function build(doc, mode, n = 8) {
    if (!doc || !MODES[mode]) return [];
    const r = rng(hash(`${doc.content_id || doc.title || ""}:${mode}`));
    const out = [], seen = new Set();   // bài hát lặp lại câu: mỗi câu chỉ hỏi một lần
    (doc.segments || []).forEach((seg) => {
      if (!seg || !seg.zh || seen.has(seg.zh)) return;
      seen.add(seg.zh);
      const it = mode === "listen" ? listenItem(seg) : mode === "fill" ? fillItem(seg, doc, r) : orderItem(seg, r);
      if (it) out.push(it);
    });
    return shuffled(out, r).slice(0, n);
  }

  // ---------- Giao diện ----------
  function mount(container, doc, ctrl) {
    const listenOk = canListen(doc, ctrl);
    const sets = {};
    Object.keys(MODES).forEach((m) => { if (m !== "listen" || listenOk) sets[m] = build(doc, m); });
    const avail = Object.keys(sets).filter((m) => sets[m].length);
    const what = isImage(doc) ? "ảnh" : "video";
    let poll = 0, alive = true, onEnter = null;

    // vùng chứa phụ đề của trình phát: làm mờ khi đang nghe chép để không lộ đáp án
    let subHost = container.parentElement;
    while (subHost && !subHost.querySelector(".mp-sub-card, .mp-tr-list")) subHost = subHost.parentElement;
    const hideSubs = (on) => { if (subHost) subHost.classList.toggle("mpx-listening", on); };

    container.innerHTML = `<section class="card mpx" aria-label="Luyện tập từ ${what}">
        <h3 class="mpx-title">Luyện tập từ ${what} này</h3>
        ${avail.length
          ? `<div class="chips mpx-modes">${avail.map((m) => `<button type="button" data-mode="${m}">${MODES[m].name}<small>${sets[m].length} câu</small></button>`).join("")}</div>
             <div class="mpx-body" aria-live="polite"><p class="muted small mpx-intro">Chọn một dạng bài. Câu hỏi lấy từ chính phụ đề của ${what}.</p></div>`
          : `<p class="muted small">Phụ đề của ${what} này còn quá ít câu để luyện.</p>`}
      </section>`;
    const body = container.querySelector(".mpx-body");
    const modeBtns = container.querySelectorAll("[data-mode]");
    modeBtns.forEach((b) => b.onclick = () => {
      modeBtns.forEach((x) => x.classList.toggle("on", x === b));
      session(b.dataset.mode);
    });

    function stopPoll() { if (poll) { clearInterval(poll); poll = 0; } }
    function halt() { if (poll) { stopPoll(); try { ctrl.pause(); } catch (e) {} } }
    function playSeg(it) {
      stopPoll();
      if (!ctrl) return;
      ctrl.seek(it.start); ctrl.play();
      let seen = false;
      const guard = Date.now() + ((it.end - it.start) * 2.5 + 5) * 1000;   // chậm 0.5x + thời gian tải YouTube
      poll = setInterval(() => {
        if (!container.isConnected) return destroy();
        const t = ctrl.getTime();
        if (t >= it.start - 0.3 && t < it.end) seen = true;                // YouTube trả thời điểm cũ cho tới khi tua xong
        if ((seen && t >= it.end) || Date.now() > guard) { try { ctrl.pause(); } catch (e) {} stopPoll(); }
      }, 80);
    }

    const keyHandler = (e) => {
      if (e.key === " " && e.target.tagName === "BUTTON") e.stopPropagation();   // Space bấm nút, không bật/tắt video
      if (e.ctrlKey || e.metaKey || e.altKey || e.key !== "Enter" || e.isComposing || !onEnter || !body.contains(e.target)) return;
      e.preventDefault(); e.stopPropagation();
      onEnter();
    };
    container.addEventListener("keydown", keyHandler);

    function session(mode) {
      halt();
      const items = sets[mode], t0 = Date.now(), wrong = [];
      let i = 0, right = 0;

      function next() { i++; show(); }
      function show() {
        if (!alive) return;
        hideSubs(false);
        if (i >= items.length) return finish();
        const it = items[i];
        body.innerHTML = `<div class="tr-progress"><div class="row between small muted"><span>Câu ${i + 1}/${items.length}</span><span>${right} đúng</span></div><div class="progress"><span style="width:${(i / items.length) * 100}%"></span></div></div>
          <p class="small muted mpx-intro">${MODES[mode].intro}</p>
          <div class="mpx-q"></div><div class="mpx-fb"></div>`;
        const q = body.querySelector(".mpx-q");
        if (mode === "listen") showListen(it, q);
        else if (mode === "fill") showFill(it, q);
        else showOrder(it, q);
      }

      function verdict(it, ok, opts = {}) {
        onEnter = next;
        if (ok) right++;
        else wrong.push({ hz: it.zh, py: it.py, vi: it.vi, say: it.zh, note: opts.note || "" });
        const fb = body.querySelector(".mpx-fb");
        fb.innerHTML = `<div class="feedback tr-fb ${ok ? "good" : opts.mid ? "mid" : "bad"}">
            <div class="tr-verdict"><span class="pill ${ok ? "green" : opts.mid ? "gold" : "red"}">${ok ? "Đúng" : opts.label || "Chưa đúng"}</span></div>
            ${opts.extra || ""}
            <div class="zh mpx-zh">${esc(it.zh)}</div><div class="mpx-py">${pyHtml(it.py)}</div><div class="muted">${esc(it.vi)}</div>
            <div class="row mt"><button type="button" class="btn btn-primary" id="next">${i + 1 < items.length ? "Câu tiếp" : "Xem kết quả"} ${ic("next")}</button></div>
          </div>`;
        fb.querySelector("#next").onclick = next;
        fb.querySelector("#next").focus({ preventScroll: true });
        fb.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }

      function showListen(it, q) {
        hideSubs(true);
        q.innerHTML = `<div class="row"><button type="button" class="btn" id="mpx-replay">${ic("headphones")} Nghe lại</button><span class="small muted">${it.n} chữ</span></div>
          <input id="mpx-in" class="search mpx-input" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-label="Câu nghe được" placeholder="Chữ Hán hoặc pinyin, vd: ni3 hao3">
          <div class="row mt between"><span class="small muted kbd-hint"><span class="kbd">Enter</span> kiểm tra</span><button type="button" class="btn btn-primary" id="check">${ic("check")} Kiểm tra</button></div>`;
        const inp = q.querySelector("#mpx-in");
        q.querySelector("#mpx-replay").onclick = () => { playSeg(it); inp.focus({ preventScroll: true }); };
        const check = () => {
          const ans = inp.value.trim();
          if (!ans) { inp.focus(); toast("Chưa gõ nội dung nghe được", { type: "info" }); return; }
          inp.readOnly = true; q.querySelector("#check").remove();
          stopPoll();
          const D = DictationDrill;
          let g;
          if (HAN.test(ans)) g = D.gradeHanzi(it, ans);
          else {
            // chấp nhận cả thanh gốc lẫn thanh đã biến điệu (yī → yì) như khi nghe
            g = D.gradePinyin({ syl: D.target(it) }, ans);
            const heard = it.pyHeard && it.pyHeard !== it.py && D.target({ zh: it.zh, py: it.pyHeard });
            if (!g.right && heard) { const h = D.gradePinyin({ syl: heard }, ans); if (h.acc > g.acc) g = h; }
          }
          const mid = !g.right && g.acc >= 0.5;
          verdict(it, g.right, { mid, label: mid ? `Đúng ${Math.round(g.acc * 100)}%` : "", note: `Đã gõ: ${ans}`,
            extra: g.right ? "" : `<div class="small muted">Đã gõ: <span class="${g.mode === "hanzi" ? "zh" : ""}">${esc(ans)}</span></div>` });
        };
        q.querySelector("#check").onclick = check;
        onEnter = check;
        inp.focus({ preventScroll: true });
        playSeg(it);   // gọi ngay sau lần bấm chọn dạng bài / "Câu tiếp" nên trình duyệt cho phát
      }

      function showFill(it, q) {
        q.innerHTML = `<div class="zh mpx-sent">${esc(it.before)}<span class="mpx-blank" aria-label="chỗ trống">${"＿".repeat(Math.max(2, it.hz.length))}</span>${esc(it.after)}</div>
          <div class="options mpx-opts">${it.opts.map((o) => `<button type="button" class="option zh" data-o="${esc(o.hz)}">${esc(o.hz)}</button>`).join("")}</div>`;
        onEnter = null;
        q.querySelectorAll("[data-o]").forEach((b) => b.onclick = () => {
          const ok = b.dataset.o === it.hz;
          q.querySelectorAll("[data-o]").forEach((x) => { x.disabled = true; if (x.dataset.o === it.hz) x.classList.add("correct"); });
          if (!ok) b.classList.add("wrong");
          q.querySelector(".mpx-blank").outerHTML = `<mark class="mpx-hit ${ok ? "" : "bad"}">${esc(it.hz)}</mark>`;
          verdict(it, ok, { note: ok ? "" : `Đã chọn ${b.dataset.o}, đúng là ${it.hz}`,
            extra: `<div class="small mpx-key">Từ cần điền: <b class="zh">${esc(it.hz)}</b> ${pyHtml(it.wpy)}${it.wvi ? ` – ${esc(it.wvi)}` : ""}</div>` });
        });
      }

      function showOrder(it, q) {
        let answer = [], done = false;
        q.innerHTML = `<div class="mpx-ans" aria-label="Dòng trả lời"></div><div class="mpx-bank" aria-label="Các từ"></div>
          <div class="row mt between"><span class="small muted kbd-hint"><span class="kbd">Enter</span> kiểm tra</span>
            <span class="row"><button type="button" class="btn" id="mpx-reset">${ic("repeat")} Xếp lại</button><button type="button" class="btn btn-primary" id="check">${ic("check")} Kiểm tra</button></span></div>`;
        const ans = q.querySelector(".mpx-ans"), bank = q.querySelector(".mpx-bank");
        const chip = (k) => `<button type="button" class="mpx-chip zh" data-k="${k}">${esc(it.chunks[k])}</button>`;
        function render() {
          ans.innerHTML = answer.length ? answer.map(chip).join("") : `<span class="muted small">Bấm các từ bên dưới theo đúng thứ tự</span>`;
          const rest = it.order.filter((k) => !answer.includes(k));
          bank.innerHTML = rest.map(chip).join("") || `<span class="muted small">Đã dùng hết các từ</span>`;
        }
        q.addEventListener("click", (e) => {
          const c = e.target.closest(".mpx-chip"); if (!c || done) return;
          const k = +c.dataset.k;
          answer = answer.includes(k) ? answer.filter((x) => x !== k) : answer.concat(k);
          render();
        });
        q.querySelector("#mpx-reset").onclick = () => { answer = []; render(); };
        const check = () => {
          if (answer.length < it.chunks.length) { toast("Chưa xếp hết các từ", { type: "info" }); return; }
          done = true;
          const got = answer.map((k) => it.chunks[k]), ok = got.join("") === it.chunks.join("");
          ans.querySelectorAll(".mpx-chip").forEach((c, n) => { c.classList.add(got[n] === it.chunks[n] ? "good" : "bad"); c.disabled = true; });
          q.querySelector("#check").remove(); q.querySelector("#mpx-reset").remove();
          verdict(it, ok, { note: ok ? "" : `Đã xếp: ${got.join(" ")}`,
            extra: ok ? "" : `<div class="small muted">Thứ tự đúng</div><div class="zh mpx-model">${it.chunks.map((c) => `<span>${esc(c)}</span>`).join("")}</div>` });
        };
        q.querySelector("#check").onclick = check;
        onEnter = check;
        render();
      }

      function finish() {
        onEnter = null;
        hideSubs(false);
        const seconds = Math.round((Date.now() - t0) / 1000), total = items.length;
        const from = `${MODES[mode].name} · ${doc.title || what}`;
        Practice.record({ type: "media", title: `Luyện từ ${what} · ${from}`, score: right * 10, correct: right, total, seconds });
        body.innerHTML = `<div class="center mpx-done">
            ${UI.resultArt(right >= total * 0.7, right / total)}
            <h3>Xong lượt luyện</h3>
            <div class="result-stats"><div><b>${right}/${total}</b><span>đúng</span></div><div><b data-count>${right * 10}</b><span>điểm</span></div></div>
            ${wrong.length ? `<ul class="mpx-wrong">${wrong.map((w) => `<li><span class="zh">${esc(w.hz)}</span><span class="muted small">${esc(w.vi)}</span></li>`).join("")}</ul>` : `<p class="muted small">Không có câu sai.</p>`}
            <div class="row center mt">
              <button type="button" class="btn btn-primary" id="mpx-again">${ic("repeat")} Làm lại</button>
              ${wrong.length ? `<button type="button" class="btn" id="mpx-nb">${ic("notebook")} Thêm câu sai vào sổ tay</button>` : ""}
            </div></div>`;
        body.querySelector("#mpx-again").onclick = () => session(mode);
        const nb = body.querySelector("#mpx-nb");
        if (nb) nb.onclick = () => { const k = Practice.addToNotebook(wrong, from); toast(k ? `Đã thêm ${k} câu vào sổ tay` : "Các câu này đã có trong sổ tay"); nb.disabled = true; };
      }
      show();
    }

    function destroy() {
      if (!alive) return;
      alive = false;
      halt();
      hideSubs(false);
      onEnter = null;
      container.removeEventListener("keydown", keyHandler);
      window.removeEventListener("hashchange", destroy);
    }
    window.addEventListener("hashchange", destroy);
    return { destroy };
  }

  window.MediaPractice = { build, mount, canListen };
})();
