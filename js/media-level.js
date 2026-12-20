// Cấp độ của video / bài hát / ảnh có phụ đề thật (data/media/levels.json, dựng bằng data/scripts/build_media_levels.js):
// huy hiệu "HSK 3 · biết 62%", thẻ "Từ mới trong video", chọn video hợp trình độ cho trang chủ và lộ trình.
// "Biết" = từ có trong từ điển của app (Lookup) và đã có thẻ ôn (SRS) hoặc thẻ viết (WSRS); phần trăm tính theo số lần xuất hiện.
(function () {
  let LV = null, CAT = [], P = null;
  const esc = (s) => Views.util.esc(s);
  const COLOR = { 1: "blue", 2: "gold", 3: "green", 4: "red", 5: "purple", 6: "teal", 7: "teal" };
  const KIND = { video: "video", song: "bài hát", image: "ảnh", meme: "ảnh" };
  const lvName = (lv) => (lv >= 7 ? "HSK 7–9" : `HSK ${lv}`);
  const getJson = (u) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const hasCards = () => Object.keys(Store.state.cards || {}).length + Object.keys(Store.state.writeCards || {}).length > 0;

  function load() {
    return P || (P = Promise.all([getJson("data/media/levels.json"), getJson("data/media/catalog.json")]).then(([lv, cat]) => {
      LV = lv || {};
      CAT = ((cat && cat.items) || []).filter((it) => it.subtitle_mode === "full" && (!it.status || it.status === "published") && LV[it.content_id]);
      return LV;
    }));
  }

  function info(id) {
    const e = LV && LV[id];
    if (!e || !window.Lookup) return null;
    const dict = Lookup.index(), newWords = [];
    let total = 0, known = 0;
    for (const [hz, n] of e.words) {
      const w = dict.get(hz);
      if (!w || !w.id) continue;
      total += n;
      if (SRS.has(w.id) || WSRS.has(w.id)) known += n;
      else if (newWords.length < 12) newWords.push({ hz, py: w.py, vi: w.vi, ref: w.id });
    }
    return { level: e.level, total, known, pct: total ? Math.round((known * 100) / total) : 0, newWords };
  }

  function badgeHtml(id) {
    const x = info(id);
    if (!x) return "";
    const pct = hasCards() && x.total;
    return `<span class="pill ${COLOR[x.level] || ""}"${pct ? ` title="Đã có thẻ cho ${x.pct}% số lần các từ xuất hiện"` : ""}>${lvName(x.level)}${pct ? ` · biết ${x.pct}%` : ""}</span>`;
  }

  function newWordsHtml(id) {
    const x = info(id);
    if (!x || !x.newWords.length) return "";
    const it = CAT.find((c) => c.content_id === id), { pyHtml, speakBtn } = Views.util;
    return `<div class="card ml-new" data-ml-id="${esc(id)}">
      <div class="row between"><h3 style="margin:0">Từ mới trong ${KIND[it && it.content_type] || "video"}</h3>${badgeHtml(id)}</div>
      <ul class="ml-words">${x.newWords.map((w) => `<li><span class="zh ml-hz">${esc(w.hz)}</span><span class="ml-mean"><span class="py">${pyHtml(w.py)}</span><span class="small">${esc(w.vi)}</span></span>${speakBtn(w.hz)}</li>`).join("")}</ul>
      <button class="btn btn-sm" data-ml-add>${ic("plus")} Thêm ${x.newWords.length} từ vào bộ thẻ</button></div>`;
  }

  function bind(el) {
    el.querySelectorAll(".ml-new").forEach((card) => {
      const id = card.dataset.mlId, redraw = () => { if (!card.isConnected) return; card.insertAdjacentHTML("afterend", newWordsHtml(id)); const parent = card.parentNode; card.remove(); bind(parent); };
      Views.util.bindSpeak(card);
      const b = card.querySelector("[data-ml-add]");
      if (b) b.onclick = () => {
        const ids = info(id).newWords.map((w) => w.ref).filter((r) => !SRS.has(r));
        const wids = ids.filter((r) => /^[一-鿿]+$/.test(vocabById(r).hz) && !WSRS.has(r)); // như views-h30: từ toàn chữ Hán vào cả thẻ viết
        SRS.addWords(ids); WSRS.addWords(wids); App.updateBadge(); redraw();
        toast(`Đã thêm ${ids.length} từ vào bộ thẻ ôn tập`, { undo: () => { ids.forEach((r) => SRS.remove(r)); wids.forEach((r) => WSRS.remove(r)); App.updateBadge(); redraw(); } });
      };
    });
  }

  // Chọn n mục gần cấp `level` nhất; cùng khoảng cách thì xếp theo băm (seed + mã), nên cùng seed (vd. ngày) luôn ra cùng kết quả
  function pick(level, n = 1, seed = "", kinds) {
    const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
    return CAT.filter((it) => !kinds || kinds.includes(it.content_type))
      .map((it) => ({ it, d: Math.abs(LV[it.content_id].level - level), r: hash(seed + it.content_id) }))
      .sort((a, b) => a.d - b.d || a.r - b.r).slice(0, n).map((x) => x.it);
  }

  const cardHtml = (it) => {
    const thumb = (it.source && (it.source.public_thumbnail_url || it.source.thumbnail_url)) || "";
    return `<a class="card ml-pick" href="#/media/watch/${encodeURIComponent(it.content_id)}">
      <span class="ml-thumb">${thumb ? `<img src="${esc(thumb)}" alt="" loading="lazy" decoding="async">` : ic("video")}</span>
      <span class="ml-body"><span class="ml-title">${esc(it.title)}</span><span class="ml-meta">${badgeHtml(it.content_id)}<span class="small muted">${esc(it.artist || KIND[it.content_type] || "")}</span></span></span></a>`;
  };

  // Điền khối gợi ý vào `el` sau khi tải xong; lỗi hay không có mục nào thì để trống
  function mount(el, { level, n = 1, seed = "", title }) {
    if (!el || !level) return;
    load().then(() => {
      const items = pick(level, n, seed, ["video", "song"]);
      if (!items.length || !el.isConnected) return;
      el.innerHTML = `<div class="ml-block"><div class="row between"><h3 style="margin:0">${esc(title)}</h3><a class="small" href="#/media">Thư viện</a></div>
        <div class="ml-picks">${items.map(cardHtml).join("")}</div></div>`;
    }).catch(() => {});
  }

  window.MediaLevel = { load, info, badgeHtml, newWordsHtml, bind, pick, cardHtml, mount };
})();
