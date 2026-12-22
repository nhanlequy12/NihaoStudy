// Lời bài hát / phụ đề tự thêm (Bước 5): chỉ lưu trong trình duyệt của máy này, không gửi đi đâu.
// Lời nhạc thương mại có bản quyền nên không đăng lên trang; người học tự dán lời để học riêng.
// Pinyin lấy từ từ điển của app (Lookup); chữ chưa có trong từ điển đọc theo từ chứa nó và được đánh dấu cần kiểm tra.
(function () {
  const KEY = "nihaostudy.media.v1";
  const HAN = /[㐀-鿿]/;
  const LRC_LINE = /^\s*((?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+)(.*)$/;
  const LRC_TIME = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

  const readAll = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  function writeAll(all) { try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch (e) { return false; } }
  function get(id) { const e = readAll()[id]; return e && Array.isArray(e.lines) && e.lines.length ? e : null; }
  function set(id, lines, synced) { const all = readAll(); all[id] = { lines, synced: !!synced, at: Date.now() }; return writeAll(all); }
  function remove(id) { const all = readAll(); delete all[id]; return writeAll(all); }

  // "nǐ hǎo" → [{ py: "nǐ", t: 3 }, { py: "hǎo", t: 3 }]
  function syllables(py) {
    const P = Practice.pinyin, out = [];
    String(py || "").split("/")[0].normalize("NFC").split(/[\s'’\-]+/).filter(Boolean).forEach((chunk) => {
      const low = [...chunk.toLowerCase()], a = P.analyze(chunk);
      if (low.length !== a.letters.length) { out.push({ py: chunk, t: 5 }); return; }   // có ký tự lạ: giữ nguyên cả cụm
      P.spans(a.letters).forEach(([s, e]) => {
        let t = 5;
        for (let k = s; k < e; k++) if (a.tone[k]) t = a.tone[k];
        out.push({ py: low.slice(s, e).join(""), t });
      });
    });
    return out;
  }

  // Âm của từng chữ trong một từ; null nếu không ghép được
  function charsOf(hz, py) {
    const cs = [...hz], sy = syllables(py);
    if (sy.length === cs.length) return cs.map((c, i) => ({ c, py: sy[i].py, t: sy[i].t }));
    if (cs[cs.length - 1] === "儿" && sy.length === cs.length - 1) return cs.map((c, i) => (i < sy.length ? { c, py: sy[i].py, t: sy[i].t } : { c, py: "r", t: 5 }));
    return null;
  }

  function wordOf(tok, index, start, end) {
    const base = { index, hanzi: tok.t, start, end, han_viet: "", low_confidence: false };
    if (!HAN.test(tok.t)) return Object.assign(base, { is_punct: true, pinyin: "", chars: [] });
    let cs = tok.w ? charsOf(tok.t, tok.w.py) || charsOf(tok.w.hz, tok.w.py) : null, reasons = [];
    if (tok.w) base.han_viet = tok.w.hv || "";
    if (!cs) {
      // chữ lẻ chưa có mục riêng: đọc theo từ ngắn nhất chứa nó (có thể sai với chữ đa âm)
      cs = [...tok.t].map((c) => {
        const host = Lookup.hostOf(c), hc = host && charsOf(host.hz, host.py), hit = hc && hc.find((x) => x.c === c);
        if (hit) reasons.push(`Đọc theo từ ${host.hz}`);
        return hit ? { c, py: hit.py, t: hit.t } : { c, py: "", t: 5 };
      });
      base.low_confidence = true;
      if (!reasons.length) reasons.push("Chưa có trong từ điển của app");
    }
    const chars = cs.map((x) => ({ char: x.c, pinyin: x.py, pinyin_base: x.py, tone: x.t, tone_base: x.t }));
    return Object.assign(base, { pinyin: cs.map((x) => x.py).join(""), pinyin_base: cs.map((x) => x.py).join(""), chars, confidence_reasons: reasons });
  }

  // Dòng đã lưu → segments đúng dạng của trình phát
  function buildSegments(lines) {
    let wi = 0;
    return lines.map((ln, i) => {
      const start = +ln.start || i * 4, end = Math.max(start + 0.3, +ln.end || start + 4);
      const toks = Lookup.segment(ln.zh);
      const hanCount = toks.reduce((n, k) => n + (HAN.test(k.t) ? [...k.t].length : 0), 0) || 1;
      let at = start;
      const words = toks.map((k) => {
        const len = HAN.test(k.t) ? ((end - start) * [...k.t].length) / hanCount : 0;
        const w = wordOf(k, wi++, at, at + len);
        at += len;
        return w;
      });
      const py = words.filter((w) => !w.is_punct).map((w) => w.pinyin).join(" ");
      return { id: i, start, end, zh: ln.zh, pinyin: py, pinyin_base: py, vi: ln.vi || "", words, confidence: 1, low_confidence: words.some((w) => w.low_confidence) };
    });
  }

  // Lời đã lưu trên máy thay cho phụ đề của mục; _unsynced: lời tự thêm chưa khớp thời gian với nhạc
  function apply(doc) {
    const e = doc && get(doc.content_id);
    if (!e) return doc;
    return Object.assign({}, doc, { segments: buildSegments(e.lines), subtitle_mode: "full", _local: true, _unsynced: !e.synced });
  }

  // Dòng có mốc → .lrc; dòng chỉ có mốc, không có chữ = câu trước hát hết (trước đoạn nhạc dạo)
  function toLrc(lines) {
    const ts = (t) => { const cs = Math.round(t * 100), p = (n) => String(n).padStart(2, "0"); return `[${p(Math.floor(cs / 6000))}:${p(Math.floor(cs / 100) % 60)}.${p(cs % 100)}]`; };
    return lines.flatMap((l, i) => {
      const nx = lines[i + 1];
      return nx && nx.start - l.end <= 1 ? [ts(l.start) + l.zh] : [ts(l.start) + l.zh, ts(l.end)];
    }).join("\n");
  }

  // Văn bản dán vào → [{ zh, vi, start?, end? }]; nhận cả tệp .lrc
  function parse(zhText, viText) {
    let rows = [], timed = false;
    String(zhText || "").split(/\r?\n/).forEach((raw) => {
      const m = raw.match(LRC_LINE);
      const text = (m ? m[2] : raw).trim();
      if (!HAN.test(text) && !(m && !text)) return;   // bỏ dòng trống, dòng [ar:…], dòng không có chữ Hán
      if (m) {
        timed = timed || !!text;
        for (const t of m[1].matchAll(LRC_TIME)) rows.push({ zh: text, start: +t[1] * 60 + +t[2] + (t[3] ? +("0." + t[3]) : 0) });
      } else rows.push({ zh: text });
    });
    if (timed) {
      rows.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
      rows.forEach((r, i) => { const nx = rows[i + 1]; r.end = nx ? Math.max(r.start + 0.3, nx.start - (nx.zh ? 0.05 : 0)) : r.start + 5; });
    }
    rows = rows.filter((r) => r.zh);
    const vis = String(viText || "").split(/\r?\n/).map((s) => s.replace(LRC_LINE, "$2").trim()).filter(Boolean);
    rows.forEach((r, i) => { r.vi = vis[i] || ""; });
    return { lines: rows, timed: timed && rows.every((r) => r.start != null) };
  }

  // ---------- #/media/lyrics/:id ----------
  function mount(root, doc) {
    const { esc } = Views.util;
    const id = doc.content_id, saved = get(id);
    let start = saved ? saved.lines : (doc.subtitle_mode === "full" ? (doc.segments || []).map(({ zh, vi, start, end }) => ({ zh, vi, start, end })) : []);
    let timed = saved ? saved.synced : start.length > 0;
    const isSong = doc.content_type === "song";
    let ctrl = null;

    function step1() {
      if (ctrl) { ctrl.destroy(); ctrl = null; }
      App.keyHandler = null;
      root.innerHTML = `
        <div class="card">
          <h2 style="margin-top:0">${isSong ? "Lời bài hát" : "Phụ đề"}</h2>
          <p class="small muted">Chỉ lưu trên trình duyệt này, không gửi lên mạng. Pinyin lấy từ từ điển của app; chữ chưa có trong từ điển được tô vàng để kiểm tra.</p>
          <div class="ly-grid">
            <label class="ly-field"><span>Tiếng Trung, mỗi dòng một câu (dán tệp .lrc thì giữ luôn mốc thời gian)</span>
              <textarea id="ly-zh" rows="12" lang="zh-CN" spellcheck="false">${esc(timed ? toLrc(start) : start.map((l) => l.zh).join("\n"))}</textarea></label>
            <label class="ly-field"><span>Tiếng Việt, không bắt buộc, dòng thứ mấy ứng với câu thứ mấy</span>
              <textarea id="ly-vi" rows="12" spellcheck="false">${esc(start.map((l) => l.vi || "").join("\n"))}</textarea></label>
          </div>
          <div class="ly-auto" id="ly-auto" hidden>
            <label class="btn">Nghe tệp nhạc trên máy<input type="file" id="ly-file" accept="audio/*,video/*,.mp3,.m4a,.flac,.wav,.ogg"></label>
            <select id="ly-engine" aria-label="Model nghe lời">
              <option value="faster-whisper-large-v3">Whisper large-v3: nghe lời hát tốt hơn, 5–10 phút một bài</option>
              <option value="funasr-sensevoice">SenseVoice: dưới 1 phút, hay sai khi nhạc to</option>
            </select>
            <span class="small muted">Đã dán lời: giữ nguyên lời, model chỉ gắn mốc thời gian. Ô lời để trống: model tự chép lời và dịch máy. Tệp không được lưu lại.</span>
          </div>
          <p class="small muted" id="ly-info" aria-live="polite"></p>
          <label class="ly-shift small" id="ly-shift-row" hidden>Dời mọi mốc thời gian
            <input type="number" id="ly-shift" value="0" step="0.5" inputmode="decimal"> giây <span class="muted">(số âm là sớm hơn, dùng khi tệp nhạc và video lệch nhau). Dòng chỉ có mốc là lúc câu trước hát hết.</span></label>
          <div class="row" style="flex-wrap:wrap">
            <button type="button" class="btn btn-primary" id="ly-sync">Khớp theo nhạc</button>
            <button type="button" class="btn" id="ly-save">Lưu</button>
            ${saved ? `<button type="button" class="btn" id="ly-del">Xóa lời đã thêm</button>` : ""}
          </div>
        </div>`;
      const zh = root.querySelector("#ly-zh"), vi = root.querySelector("#ly-vi"), info = root.querySelector("#ly-info");
      const shiftEl = root.querySelector("#ly-shift");
      const read = () => {
        const p = parse(zh.value, vi.value);
        const d = parseFloat(shiftEl.value) || 0;
        if (p.timed && d) p.lines.forEach((l) => { l.start = +Math.max(0, l.start + d).toFixed(2); l.end = +Math.max(l.start + 0.3, l.end + d).toFixed(2); });
        return p;
      };
      const show = () => {
        const p = parse(zh.value, vi.value);
        root.querySelector("#ly-shift-row").hidden = !p.timed;
        info.textContent = p.lines.length ? `${p.lines.length} câu${p.timed ? " · đã có mốc thời gian" : ""}` : "Chưa có câu nào có chữ Hán.";
      };
      zh.oninput = vi.oninput = show;
      show();
      if (window.MediaViews && MediaViews.hasServer) MediaViews.hasServer().then((ok) => { const a = root.querySelector("#ly-auto"); if (a) a.hidden = !ok; });
      root.querySelector("#ly-file").onchange = async (e) => {
        const f = e.target.files[0];
        e.target.value = "";
        if (!f) return;
        const known = parse(zh.value, "").lines.map((l) => l.zh);
        const box = root.querySelector("#ly-auto");
        box.classList.add("busy");
        box.querySelector("label").setAttribute("aria-disabled", "true");
        box.querySelector("select").disabled = true;
        const engine = root.querySelector("#ly-engine").value;
        info.textContent = engine.startsWith("faster-whisper") ? "Đang nghe bài hát bằng Whisper, một bài 4 phút mất khoảng 5–10 phút…" : "Đang nghe bài hát…";
        try {
          const fd = new FormData();
          fd.append("file", f);
          fd.append("engine", engine);
          fd.append("text", known.join("\n"));
          const r = await fetch("/api/lyrics/transcribe", { method: "POST", body: fd });
          const j = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(j.detail || `Lỗi ${r.status}`);
          if (!j.lines || !j.lines.length) throw new Error("Không nghe ra câu hát nào");
          zh.value = toLrc(j.lines);
          if (!vi.value.trim()) vi.value = j.lines.map((l) => l.vi || "").join("\n");
          shiftEl.value = "0";
          show();
          const guessed = j.lines.filter((l) => l.guessed).length;
          toast(!known.length ? `Đã nghe xong ${j.lines.length} câu. Đọc lại lời và bản dịch máy rồi bấm Lưu.`
            : guessed ? `Đã gắn mốc cho ${j.lines.length} câu, trong đó ${guessed} câu model không nghe ra nên mốc chỉ là ước lượng.`
            : `Đã gắn mốc cho ${j.lines.length} câu. Bấm Lưu để xem thử.`);
        } catch (err) {
          info.textContent = "";
          toast("Không nghe được tệp này: " + err.message, { type: "error" });
        } finally {
          box.classList.remove("busy");
          box.querySelector("label").removeAttribute("aria-disabled");
          box.querySelector("select").disabled = false;
        }
      };
      root.querySelector("#ly-save").onclick = () => {
        const p = read();
        if (!p.lines.length) return toast("Chưa có câu nào có chữ Hán", { type: "error" });
        // giữ mốc đã khớp nếu chỉ sửa chữ, số câu không đổi
        const keep = !p.timed && saved && saved.synced && saved.lines.length === p.lines.length;
        if (keep) p.lines.forEach((l, i) => { l.start = saved.lines[i].start; l.end = saved.lines[i].end; });
        if (!set(id, p.lines, p.timed || keep)) return toast("Không lưu được: bộ nhớ trình duyệt đã đầy", { type: "error" });
        toast(p.timed || keep ? "Đã lưu" : "Đã lưu, lời chưa khớp nhạc");
        location.hash = `#/media/watch/${encodeURIComponent(id)}`;
      };
      root.querySelector("#ly-sync").onclick = () => {
        const p = read();
        if (!p.lines.length) return toast("Chưa có câu nào có chữ Hán", { type: "error" });
        start = p.lines; timed = p.timed;   // bấm "Sửa lời" quay lại thì vẫn còn lời vừa dán
        step2(p.lines.map((l) => Object.assign({}, l)));
      };
      const del = root.querySelector("#ly-del");
      if (del) del.onclick = async () => {
        if (!(await uiConfirm("Lời và mốc thời gian đã thêm cho mục này sẽ mất, không lấy lại được.", { title: "Xóa lời đã thêm?", okText: "Xóa", danger: true }))) return;
        remove(id);
        location.hash = `#/media/watch/${encodeURIComponent(id)}`;
      };
    }

    // Bấm đúng lúc từng câu bắt đầu hát; câu kết thúc ngay trước câu sau
    function step2(lines) {
      root.innerHTML = `
        <div class="ly-sync">
          <div class="mp-video-wrap" id="ly-video"></div>
          <div class="card ly-board">
            <div class="small muted" id="ly-count"></div>
            <div class="ly-now zh" lang="zh-CN" id="ly-now"></div>
            <div class="ly-next zh muted" lang="zh-CN" id="ly-next"></div>
            <div class="row" style="flex-wrap:wrap">
              <button type="button" class="btn btn-primary" id="ly-mark">Câu này bắt đầu <kbd>Space</kbd></button>
              <button type="button" class="btn" id="ly-undo">Lùi một câu</button>
              <button type="button" class="btn" id="ly-back">Sửa lời</button>
            </div>
            <p class="small muted">Phát video, nghe tới đâu bấm tới đó: mỗi lần câu mới bắt đầu thì bấm một lần. Bấm xong câu cuối thì bấm thêm một lần khi câu đó hát hết.</p>
          </div>
        </div>`;
      ctrl = MediaPlayer.mountMediaEngine(root.querySelector("#ly-video"), doc, 1, () => {});
      const marks = [];   // marks[i] = lúc câu i bắt đầu; marks[lines.length] = lúc câu cuối hết
      const $ = (s) => root.querySelector(s);
      function paint() {
        const k = marks.length;
        $("#ly-count").textContent = k < lines.length ? `Câu ${k + 1}/${lines.length}` : "Xong câu cuối";
        $("#ly-now").textContent = k < lines.length ? lines[k].zh : (k === lines.length ? "Bấm khi câu cuối hát hết" : "");
        $("#ly-next").textContent = k + 1 < lines.length ? lines[k + 1].zh : "";
        $("#ly-mark").innerHTML = k < lines.length ? "Câu này bắt đầu <kbd>Space</kbd>" : "Hết câu cuối <kbd>Space</kbd>";
      }
      function mark() {
        if (ctrl.isPaused() && !marks.length) { ctrl.play(); return; }   // lần bấm đầu tiên chỉ phát video
        const t = Math.max(0, ctrl.getTime() - 0.2);   // trừ thời gian phản xạ
        if (marks.length && t <= marks[marks.length - 1]) return;
        marks.push(t);
        if (marks.length > lines.length) {
          lines.forEach((l, i) => { l.start = +marks[i].toFixed(2); l.end = +Math.max(marks[i] + 0.3, marks[i + 1] - 0.05).toFixed(2); });
          if (!set(id, lines, true)) return toast("Không lưu được: bộ nhớ trình duyệt đã đầy", { type: "error" });
          ctrl.pause();
          toast("Đã khớp lời theo nhạc");
          location.hash = `#/media/watch/${encodeURIComponent(id)}`;
          return;
        }
        paint();
      }
      $("#ly-mark").onclick = mark;
      $("#ly-undo").onclick = () => { if (!marks.length) return; marks.pop(); ctrl.seek(Math.max(0, (marks[marks.length - 1] ?? 0) - 1)); paint(); };
      $("#ly-back").onclick = step1;
      App.keyHandler = (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); mark(); } };
      paint();
      const watch = () => { if (!root.isConnected) { if (ctrl) ctrl.destroy(); return; } requestAnimationFrame(watch); };
      watch();
    }

    step1();
  }

  window.MediaLocal = { get, set, remove, apply, parse, toLrc, buildSegments, syllables };
  window.MediaLyrics = { mount };
})();
