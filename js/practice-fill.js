// Luyện tập: Điền từ – câu ví dụ tự soạn của web bị khuyết từ trọng tâm, người học chọn hoặc gõ từ còn thiếu.
// Dễ / Vừa: chọn 1 trong 4 từ; Khó: tự gõ chữ Hán hoặc pinyin. Phương án nhiễu đã rà soát
// và đóng băng trong js/data/practice-fill-data.js.
(function () {
  const { esc, pyHtml, speakBtn, bindSpeak, shuffle } = Views.util;
  const P = () => window.Practice;
  const L4 = "ABCD";
  // Câu đã rà soát: mã câu → [đáp án, nhiễu 1, nhiễu 2, nhiễu 3]. Chỉ những câu này được dùng.
  const OK = () => window.FILL_OK || {};

  // ---------- Tiện ích cố định theo hạt giống ----------
  function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  const idOf = (std, zh) => (std === "hsk3" ? "h3" : "h2") + hash(zh).toString(36);

  // ---------- Từ loại ----------
  const CAT = { "danh từ": "n", "động từ": "v", "tính từ": "a", "lượng từ": "m" };
  const CAT_VI = { n: "danh từ", v: "động từ", a: "tính từ", m: "lượng từ" };
  const pos1 = (w) => String((w && w.pos) || "").split(/\s*[,/(;]\s*/)[0].trim();
  const catOf = (w) => CAT[pos1(w)] || null;
  const gloss1 = (w) => String((w && w.vi) || "").split(/[;；]/)[0].trim();
  const nHz = (hz) => [...hz].length;

  // ---------- Kho từ để chọn phương án: cùng chuẩn, cùng cấp hoặc cấp dưới ----------
  const poolMemo = {};
  function poolOf(std, level) {
    const k = std + level;
    if (poolMemo[k]) return poolMemo[k];
    const seen = new Set(), out = [];
    [level, level - 1].forEach((l) => {
      if (!P().STD[std].levels.includes(l)) return;
      P().wordsOf(std, l).forEach((w) => { if (!seen.has(w.hz)) { seen.add(w.hz); out.push(Object.assign({ lv: l }, w)); } });
    });
    return (poolMemo[k] = out);
  }
  const wordIn = (std, level, hz) => poolOf(std, level).find((w) => w.hz === hz) || null;   // nhiễu phải thuộc cấp này hoặc cấp dưới

  // ---------- Dựng một câu hỏi từ bộ đã đóng băng ----------
  function make(std, level, s, entry) {
    const hz = s.word.hz;
    if (!entry || entry[0] !== hz || entry.length !== 4) return null;
    const parts = s.zh.split(hz);
    if (parts.length !== 2 || !P().tokens(s.zh).some((x) => x.t === hz)) return null;
    const ds = entry.slice(1).map((d) => wordIn(std, level, d));
    if (ds.some((d) => !d || s.zh.includes(d.hz))) return null;
    if (new Set(entry).size !== 4) return null;
    const ans = { hz, py: s.word.py, vi: s.word.vi, pos: s.word.pos };
    return {
      id: idOf(std, s.zh), std, level, zh: s.zh, py: s.py, vi: s.vi, word: s.word,
      hz, before: parts[0], after: parts[1],
      opts: [ans, ...ds.map((d) => ({ hz: d.hz, py: d.py, vi: d.vi, pos: d.pos }))],   // opts[0] là đáp án
    };
  }

  const memo = {};
  function itemsOf(std, level) {
    const mk = std + level;
    if (memo[mk]) return memo[mk];
    const okm = OK(), out = [];
    P().sentencesOf(std, level).forEach((s) => { const it = make(std, level, s, okm[idOf(std, s.zh)]); if (it) out.push(it); });
    return (memo[mk] = out);
  }

  // Mọi câu đã duyệt của mọi chuẩn / cấp (để xuất bảng rà soát)
  function exportAll() {
    const rows = [];
    ["hsk2", "hsk3"].forEach((std) => P().STD[std].levels.forEach((l) => itemsOf(std, l).forEach((it) => rows.push(it))));
    return rows;
  }
  // Kiểm tra tự động trên một câu
  function check(it) {
    const errs = [];
    const hzs = it.opts.map((o) => o.hz);
    if (new Set(hzs).size !== 4) errs.push("trùng phương án");
    if (hzs[0] !== it.word.hz) errs.push("đáp án không có trong phương án");
    if (it.before + hzs[0] + it.after !== it.zh) errs.push("câu điền đáp án khác câu gốc");
    hzs.slice(1).forEach((d) => { if ((it.before + it.after).includes(d)) errs.push("nhiễu xuất hiện trong câu: " + d); });
    if (it.zh.split(it.hz).length !== 2) errs.push("từ xuất hiện hơn một lần");
    if (!P().tokens(it.zh).some((x) => x.t === it.hz)) errs.push("từ không đứng thành token riêng");
    it.opts.forEach((o) => { if (!o.py || !o.vi) errs.push("thiếu pinyin/nghĩa: " + o.hz); });
    hzs.slice(1).forEach((d) => { if (!wordIn(it.std, it.level, d)) errs.push("nhiễu ngoài cấp: " + d); });
    if (it.id !== idOf(it.std, it.zh)) errs.push("mã câu không khớp");
    return errs;
  }

  // ---------- Pinyin: chấp nhận "ni3" và "nǐ" (cần đúng thanh; thanh nhẹ tùy ý; 一/不 nhận cả thanh gốc lẫn biến điệu) ----------
  const { analyze, target: pyTarget, matches } = Practice.pinyin;
  // → "ok" | "tone" (đúng âm, sai/thiếu thanh) | "no"
  function pyMatch(input, w) {
    const tgt = pyTarget(w), l = analyze(input).letters;
    if (!l || l !== tgt.letters) return "no";
    return matches(input, tgt, "normal") ? "ok" : "tone";
  }
  // Chấm câu trả lời gõ tay: chữ Hán phải đúng từ gốc; pinyin phải đúng âm và thanh
  function judgeTyped(input, it) {
    const raw = String(input || "").trim();
    const hzOnly = raw.replace(/[\s，。！？、,.!?]/g, "");
    if (/[\u3400-\u9fff]/.test(hzOnly)) return { ok: hzOnly === it.hz, kind: "hz", typed: hzOnly };
    const r = pyMatch(raw, it.word);
    return { ok: r === "ok", kind: "py", tone: r === "tone", typed: raw };
  }

  // ---------- Giải thích ----------
  const why = (o, it) => {
    const c = catOf(o);
    const g = gloss1(o);
    if (c === "m") return `lượng từ «${g}», không dùng cho danh từ trong câu này.`;
    return `nghĩa là «${g}», không hợp nghĩa câu này.`;
  };
  function filled(it, cls) { return `${esc(it.before)}<mark class="fl-hit ${cls || ""}">${esc(it.hz)}</mark>${esc(it.after)}`; }

  // ---------- Màn chọn ----------
  function run(std, box) {
    App.setFocus(false);
    P().setup(box, {
      std,
      counts: [10, 15, 20],
      intro: "Câu lấy từ ví dụ trong từ vựng của cấp đã chọn, mỗi câu khuyết một từ. Mỗi câu đúng được 10 điểm.",
      extra: `<details class="hint" style="margin:4px 0 0"><summary>${ic("info")}Độ khó</summary><b>Dễ:</b> chọn 1 trong 4 từ, có nghĩa của câu và pinyin của từng từ. <b>Vừa:</b> chọn 1 trong 4 từ chỉ có chữ Hán, nghĩa câu để trong gợi ý. <b>Khó:</b> tự gõ từ còn thiếu bằng chữ Hán hoặc pinyin, có nghĩa của câu.<br>Pinyin gõ số thanh (<span class="kbd">xue2xi2</span>) hay dấu (<span class="kbd">xuéxí</span>) đều được, <span class="kbd">v</span> thay cho ü. Phím <span class="kbd">A</span>–<span class="kbd">D</span> hoặc <span class="kbd">1</span>–<span class="kbd">4</span> để chọn, <span class="kbd">Enter</span> sang câu tiếp.</details>`,
      bestKeyOf: (v) => `fill:${std}:${v.level}:${v.diff}`,
      onStart: (v) => {
        const pool = itemsOf(std, v.level);
        if (!pool.length) { toast("Cấp này chưa có câu luyện"); return; }
        session(box, std, v, shuffle(pool).slice(0, v.count));
      },
    });
  }

  // ---------- Một lượt luyện ----------
  function session(box, std, cfg, items) {
    App.setFocus(true);
    const t0 = Date.now();
    let i = 0, score = 0, right = 0;
    const wrong = [];
    const easy = cfg.diff === "easy", hard = cfg.diff === "hard";

    function show() {
      if (i >= items.length) return finish();
      const it = items[i];
      const opts = shuffle(it.opts);
      const blank = `<span class="fl-blank" style="--n:${nHz(it.hz)}" aria-label="chỗ trống">${"＿".repeat(Math.max(2, nHz(it.hz)))}</span>`;
      box.innerHTML = `<div class="tr-progress"><div class="row between small muted"><span>Câu ${i + 1}/${items.length}</span><span>${score} điểm</span></div><div class="progress"><span style="width:${(i / items.length) * 100}%"></span></div></div>
        <div class="card tr-card fl-card">
          <div class="small muted fl-ask">Điền từ còn thiếu</div>
          <div class="zh fl-sent" id="flsent">${esc(it.before)}${blank}${esc(it.after)}</div>
          ${easy || hard ? `<div class="fl-vi">${esc(it.vi)}</div>` : `<details class="fl-hint"><summary>${ic("info")}Gợi ý: xem nghĩa câu</summary><div class="fl-vi">${esc(it.vi)}</div></details>`}
          ${hard
            ? `<div class="fl-type"><input id="flin" class="search" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Chữ Hán hoặc pinyin" aria-label="Từ còn thiếu"><button class="btn btn-primary" id="check">${ic("check")} Kiểm tra</button></div>
               <div class="small muted fl-len">Từ cần điền có ${nHz(it.hz)} chữ.</div>`
            : `<div class="options fl-opts" id="opts">${opts.map((o, k) => `<button class="option fl-opt" data-o="${esc(o.hz)}"><span class="opt-key">${L4[k]}</span><span class="fl-ot"><span class="zh">${esc(o.hz)}</span>${easy ? `<span class="fl-opy">${esc(o.py)}</span>` : ""}</span></button>`).join("")}</div>`}
          <div id="fb"></div>
        </div>`;
      if (hard) {
        const inp = box.querySelector("#flin");
        inp.focus();
        const check = () => {
          if (box.querySelector("#next")) return;
          const v = inp.value.trim();
          if (!v) { inp.focus(); toast("Chưa gõ từ còn thiếu", { type: "info" }); return; }
          inp.readOnly = true; box.querySelector("#check").disabled = true;
          const j = judgeTyped(v, it);
          verdict(it, j.ok, j);
        };
        box.querySelector("#check").onclick = check;
        inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); const n = box.querySelector("#next"); n ? n.click() : check(); } });
        App.keyHandler = (e) => { if (e.key === "Enter" && e.target !== inp) { const n = box.querySelector("#next"); if (n) n.click(); } };
      } else {
        const pick = (b) => {
          if (box.querySelector("#next")) return;
          const ok = b.dataset.o === it.hz;
          box.querySelectorAll("[data-o]").forEach((x) => { x.disabled = true; if (x.dataset.o === it.hz) x.classList.add("correct"); });
          if (!ok) b.classList.add("wrong");
          verdict(it, ok, { picked: b.dataset.o });
        };
        box.querySelectorAll("[data-o]").forEach((b) => b.onclick = () => pick(b));
        App.keyHandler = (e) => {
          const k = { a: 0, b: 1, c: 2, d: 3, 1: 0, 2: 1, 3: 2, 4: 3 }[e.key.toLowerCase()];
          const bs = box.querySelectorAll("[data-o]");
          if (k != null && bs[k] && !bs[k].disabled) pick(bs[k]);
          else if (e.key === "Enter") { const n = box.querySelector("#next"); if (n) { e.preventDefault(); n.click(); } }
        };
      }
    }

    function verdict(it, ok, info) {
      if (ok) { score += 10; right++; }
      const ans = it.opts[0];
      let note = "";
      if (!ok) {
        note = info.picked ? `Đã chọn ${info.picked}, đúng là ${it.hz}` : `Đã gõ «${info.typed}», đúng là ${it.hz}`;
        wrong.push({ hz: it.zh, py: it.py, vi: it.vi, say: it.zh, note });
      }
      const sent = box.querySelector("#flsent");
      sent.innerHTML = filled(it, ok ? "" : "bad");
      const hint = box.querySelector(".fl-hint"); if (hint) hint.open = true;
      let typedLine = "";
      if (hard && !ok) {
        if (info.kind === "py" && info.tone) typedLine = `Đúng âm nhưng sai hoặc thiếu thanh. Pinyin đúng: ${esc(ans.py)}.`;
        else if (info.kind === "hz") {
          const tw = info.typed && P().lookup(info.typed);
          typedLine = tw ? `Đã gõ ${esc(tw.hz)} (${esc(tw.py)}, ${esc(gloss1(tw))}), câu này cần từ ${esc(it.hz)}.` : `Đã gõ «${esc(info.typed)}», câu này cần từ ${esc(it.hz)}.`;
        } else typedLine = `Đã gõ «${esc(info.typed)}», câu này cần từ ${esc(it.hz)} (${esc(ans.py)}).`;
      } else if (hard && ok && info.kind === "py") typedLine = `Chữ Hán: ${esc(it.hz)}.`;
      const ds = it.opts.slice(1);
      const fb = box.querySelector("#fb");
      fb.innerHTML = `<div class="feedback tr-fb ${ok ? "good" : "bad"}">
          <div class="tr-verdict"><span class="pill ${ok ? "green" : "red"}">${ok ? "Đúng" : "Chưa đúng"}</span><span class="small muted">+${ok ? 10 : 0} điểm</span></div>
          <div class="tr-zh-row"><div class="zh fl-full">${filled(it)}</div>${speakBtn(it.zh)}</div>
          <div class="fl-py">${pyHtml(it.py)}</div><div class="muted">${esc(it.vi)}</div>
          ${typedLine ? `<p class="small fl-typed">${typedLine}</p>` : ""}
          <div class="small tr-key">Từ cần điền: <b class="zh">${esc(it.hz)}</b> ${pyHtml(ans.py)} – ${esc(ans.vi)}${catOf(ans) ? ` <span class="muted">(${CAT_VI[catOf(ans)]})</span>` : ""}</div>
          ${hard ? "" : `<div class="small fl-why-h">Vì sao các từ khác không hợp</div><ul class="small tr-why fl-why">${ds.map((o) => `<li class="${info.picked === o.hz ? "picked" : ""}"><b class="zh">${esc(o.hz)}</b> ${esc(o.py)}: ${esc(why(o, it))}</li>`).join("")}</ul>`}
          <div class="row mt"><button class="btn btn-primary" id="next">${i + 1 < items.length ? "Câu tiếp" : "Xem kết quả"} ${ic("next")}</button></div>
        </div>`;
      bindSpeak(fb);
      fb.querySelector("#next").onclick = () => { if (!fb.isConnected || !fb.contains(fb.querySelector("#next"))) return; i++; show(); };
      fb.querySelector("#next").focus({ preventScroll: true });
      fb.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }

    function finish() {
      App.setFocus(false); App.keyHandler = null;
      const seconds = Math.round((Date.now() - t0) / 1000);
      const from = P().nameIn(P().feature("fill"), std);
      const isBest = P().record({ type: "fill", std, level: cfg.level, title: `${from} · cấp ${cfg.level}`, score, correct: right, total: items.length, seconds, bestKey: `fill:${std}:${cfg.level}:${cfg.diff}` });
      const again = items.filter((x) => wrong.some((w) => w.hz === x.zh));
      P().results(box, {
        score, correct: right, total: items.length, seconds, isBest, wrong, from,
        onRetryWrong: () => session(box, std, cfg, shuffle(again)),
        onAgain: () => run(std, box),
      });
    }
    show();
  }

  P().register("fill", { run });
  window.FillDrill = { itemsOf, exportAll, check, judgeTyped, pyMatch };   // dùng cho kiểm thử
})();
