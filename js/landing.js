/* Trang giới thiệu (gioi-thieu.html). Kiểu chuyển động: css/landing-motion.css.

   header             nhận "scrolled" khi đã cuộn, "past-hero" khi #hero và #bat-dau đều ngoài màn hình
   [data-theme-btn]   đổi sáng/tối, nhớ trong localStorage "nihaostudy.landing-theme"
   button[data-say]   đọc chữ Hán bằng giọng zh-CN của máy; [data-listen] đọc lần lượt từng thẻ, [data-listen-msg] báo khi thiếu giọng
   .scene[data-scene] cảnh cuộn: --p và data-step đổi theo vị trí cuộn; khi không dính thì chạy một lượt lúc cuộn tới
   .board             xếp hạng tuần từ tiến độ thật của app (js/week.js), chưa có thì giữ ví dụ trong HTML
   [data-auto]        "Xem tự chạy": tự cuộn qua từng cảnh; cuộn tay, chạm hay bấm phím là dừng
   #tro-ly            bảng trợ lý, mở bằng popover của trình duyệt
   [data-strip]       dừng / chạy dải thẻ cuối trang
   dialog#menu        mở bằng #menu-btn, đóng bằng [data-close], liên kết, màn che hoặc Esc
   data-reveal        hiện khi cuộn tới
   i[data-bar]        chạy ngang từ 0 tới --v, --i để so le; khung cha giữ bo góc và overflow
                      Mỗi lúc chỉ một thứ tự chạy, thứ đến sau hiện luôn. Thanh nằm trong khung data-reveal thì chạy cùng khung đó
   svg.hz-draw        viết nối nhau, [data-replay] viết lại

   data-demo:
   tone     button[data-tone] chọn path[data-path] (data-dur, data-label) và [data-panel]; [data-dot] chạy theo đường
   card     [data-card] có [data-back] · [data-flip] (data-label-again) và [data-grades] thay nhau · [data-grade][data-msg] · [data-status]
            vuốt: phải Tốt, trái Quên. Phím: Space lật, 1–4 chấm, ← →
   lookup   button.lk-w[data-hz|py|hv|vi|tone] đổ vào [data-f] trong .lk-pop; nhiều âm tiết: data-py="Zhōng|guó" data-tone="1|2"
   mic      [data-mic] (data-label-again) · [data-mic-label] · [data-status][data-rec] · lần bấm thứ n hiện [data-result] thứ n, dừng ở cái cuối */
(() => {
  const root = document.documentElement;
  const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const EASE_OUT = getComputedStyle(root).getPropertyValue("--ease-out").trim() || "ease-out";
  const MIC_MS = 2000, FLY_MS = 200, BACK_MS = 220, SWIPE_PART = 0.35, SWIPE_V = 0.5, HZ_PAUSE = 160, HZ_FADE_MS = 220, REVEAL_MS = 400;
  const replay = (el, cls) => { el.classList.remove(cls); void el.getBoundingClientRect(); el.classList.add(cls); };

  // ---------- Hiện khi cuộn ----------
  // Lề trên rất lớn: phần tử nằm phía trên màn hình (mở bằng #neo, khôi phục vị trí cuộn) cũng tính là đã tới
  const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  const now = () => performance.now();
  // Chống tranh chú ý: mỗi lúc chỉ một mục có chuyển động tự chạy. who = chủ của chuyển động, các phần cùng mục chung một chủ và hiện so le theo --i
  let auto = { who: null, until: 0 };
  const left = () => (auto.who && onScreen(auto.who) ? Math.max(0, auto.until - now()) : 0);
  const claim = (el, who, ms) => {
    // chữ sắp viết luôn được ưu tiên: trình duyệt không hứa thứ tự gọi giữa các IntersectionObserver
    if (!onScreen(el) || (!hz[0].classList.contains("play") && onScreen(hz[0])) || (who !== auto.who && left())) return false;
    auto = { who, until: now() + ms };
    return true;
  };
  const once = (els, threshold, fn) => {
    const io = new IntersectionObserver((list) => list.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); fn(e.target); } }), { rootMargin: "100000px 0px 0px 0px", threshold });
    els.forEach((el) => io.observe(el));
  };

  // ---------- Chữ viết từng nét ----------
  const hz = $$(".hz-draw");
  const write = (wait = 0) => {
    hz.forEach((s) => { s.classList.remove("play"); s.style.setProperty("--hz-delay", `${wait}ms`); wait += +s.dataset.total + HZ_PAUSE; });
    void root.offsetWidth;
    hz.forEach((s) => s.classList.add("play"));
    auto = { who: hz[0], until: now() + (calm.matches ? HZ_FADE_MS : wait) };
  };
  once([hz[0]], 0.4, () => write(left()));
  $("[data-replay]").addEventListener("click", () => write());

  // Hết lượt thì hiện luôn, không chạy
  once($$("[data-reveal]"), 0.15, (el) => {
    el.classList.toggle("still", !claim(el, el.closest("section") || el, REVEAL_MS));
    el.classList.add("in");
  });
  once($$("[data-bar]").map((b) => b.parentElement), 0.15, (track) => {
    const still = !claim(track, track.closest("section"), REVEAL_MS);
    track.classList.toggle("still", still);
    track.classList.add("in");
  });

  root.classList.add("lm");   // từ đây các phần ẩn chắc chắn được hiện, tắt chốt an toàn trong css

  // ---------- Đầu trang ----------
  const header = $("header");
  if (header) {
    const mark = document.createElement("div");
    mark.style.cssText = "position:absolute;top:0;left:0;width:1px;height:8px;pointer-events:none";
    document.body.prepend(mark);
    new IntersectionObserver(([e]) => header.classList.toggle("scrolled", !e.isIntersecting)).observe(mark);
    const seen = new Map();
    const io = new IntersectionObserver((list) => {
      list.forEach((e) => seen.set(e.target, e.isIntersecting));
      header.classList.toggle("past-hero", ![...seen.values()].some(Boolean));
    }, { rootMargin: `-${header.offsetHeight}px 0px 0px 0px` });
    $$("#hero, #bat-dau").forEach((el) => io.observe(el));
  }

  // ---------- Sáng / tối ----------
  const themeBtns = $$("[data-theme-btn]");   // trên header, và trong menu điện thoại
  const showTheme = () => {
    const light = root.dataset.theme === "light";
    themeBtns.forEach((b) => {
      b.setAttribute("aria-label", `Đổi sang giao diện ${light ? "tối" : "sáng"}`);
      $("use", b).setAttribute("href", light ? "#i-moon" : "#i-sun");
    });
  };
  themeBtns.forEach((b) => b.addEventListener("click", () => {
    root.dataset.theme = root.dataset.theme === "light" ? "dark" : "light";
    try { localStorage.setItem("nihaostudy.landing-theme", root.dataset.theme); } catch (e) { /* không lưu được thì chỉ đổi cho lần xem này */ }
    showTheme();
  }));
  showTheme();

  // ---------- Thẻ bấm nghe ----------
  const synth = window.speechSynthesis, fcs = $$("[data-say]"), listenMsg = $("[data-listen-msg]"), SYL_MS = 380, TONE_MS = 620;
  const NO_VOICE = "Máy chưa có giọng đọc tiếng Trung";
  synth?.getVoices();   // gọi trước để danh sách giọng kịp tải
  let turn = 0, nextFc = 0;
  const sayCard = (fc) => {
    const me = ++turn, chars = $$(".ch", fc);
    fcs.forEach((x) => x.classList.remove("say"));
    chars.forEach((c, i) => c.style.setProperty("--n", i));
    replay(fc, "say");
    replay($(".hero-panda img"), "nod");   // gấu trúc nghiêng đầu nghe
    const shown = new Promise((ok) => setTimeout(ok, TONE_MS + (chars.length - 1) * SYL_MS));
    const spoken = new Promise((ok) => {
      if (!synth) { listenMsg.textContent = NO_VOICE; return ok(); }
      const all = synth.getVoices(), zh = all.filter((v) => /^(zh|cmn)([-_](hans|cn).*)?$/i.test(v.lang));
      if (all.length && !zh.length) { listenMsg.textContent = NO_VOICE; return ok(); }
      synth.cancel();
      const u = new SpeechSynthesisUtterance(fc.dataset.say);
      u.lang = "zh-CN"; u.rate = 0.8; u.voice = zh.find((v) => /Xiaoxiao|Google/i.test(v.name)) || zh[0] || null;
      u.onend = u.onerror = ok;
      synth.speak(u);
      setTimeout(ok, 4000);   // có máy không bao giờ báo onend
    });
    Promise.all([shown, spoken]).then(() => { if (me === turn) fc.classList.remove("say"); });
  };
  fcs.forEach((fc) => fc.addEventListener("click", () => sayCard(fc)));
  $("[data-listen]").addEventListener("click", () => {
    const on = fcs.filter((fc) => fc.offsetParent);   // điện thoại chỉ hiện ba thẻ
    sayCard(on[nextFc++ % on.length]);
  });

  // ---------- Cảnh cuộn ----------
  const stuck = matchMedia("(min-width: 900px) and (min-height: 600px) and (prefers-reduced-motion: no-preference)");
  const COUNTS = [0, 150, 300, 600, 1200, 2500, 5000], LEVELS = COUNTS.map((n) => n.toLocaleString("vi-VN"));   // tổng từ HSK 2.0 tính đến từng cấp
  const cap = $("#cap");
  // Cảnh tự đổi cấp: số và núm chạy tới giá trị mới. Kéo tay thì đổi ngay
  let ease = 0;
  const runLevel = (n) => {
    const from = Math.round(cap.value), t0 = now(), mix = (a, b, k) => Math.round(COUNTS[a] + (COUNTS[b] - COUNTS[a]) * k).toLocaleString("vi-VN");
    showLevel(n);
    if (calm.matches || from === n || n > 5 || from > 5) return;
    cap.step = "any";
    const tick = () => {
      const k = Math.min(1, (now() - t0) / 380), e = 1 - (1 - k) ** 3, v = from + (n - from) * e;
      cap.value = v; cap.style.setProperty("--fill", `${(v / 6) * 100}%`);
      $("[data-level-words]").textContent = `${mix(from, n, e)}–${mix(from + 1, n + 1, e)}`;
      if (k < 1) ease = requestAnimationFrame(tick); else showLevel(n);
    };
    tick();
  };
  const showLevel = (n) => {
    cancelAnimationFrame(ease); cap.step = 1;
    const words = n < 6 ? `${LEVELS[n]}–${LEVELS[n + 1]}` : LEVELS[6], got = n ? `Đạt HSK ${n}` : "Chưa đạt HSK 1";
    cap.value = n; cap.style.setProperty("--fill", `${(n / 6) * 100}%`);
    cap.setAttribute("aria-valuetext", n < 6 ? `${got}, khoảng ${LEVELS[n]} đến ${LEVELS[n + 1]} từ` : `${got}, khoảng ${words} từ`);
    $("[data-level-label]").textContent = `${got}, vốn từ khoảng`;
    $("[data-level-words]").textContent = words;
    $("[data-level-next]").textContent = `Nên bắt đầu từ giai đoạn ${Math.min(n + 1, 6)} · HSK ${Math.min(n + 1, 6)}. Kéo thanh để xem từng cấp.`;
  };
  let dragged = false;
  cap.addEventListener("input", () => { dragged = true; showLevel(Math.round(cap.value)); });
  const SCENES = {
    pain: { steps: 3 },
    level: { steps: 3, show: (el, n) => { if (!dragged) runLevel(n); } },
    day: { steps: 5, show: (el, n) => {
      $$(".jobs li", el).forEach((li, i) => li.classList.toggle("done", i < n));
      $(".day-arc", el).style.setProperty("--v", n / 4);
      $("[data-day-n]", el).textContent = `${n}/4`;
    } },
  };
  const scenes = $$(".scene[data-scene]").map((el) => ({ el, track: el.parentElement, ...SCENES[el.dataset.scene] }));
  const setStep = (sc, n) => { if (+sc.el.dataset.step === n && sc.set) return; sc.set = true; sc.el.dataset.step = n; sc.show?.(sc.el, n); };
  const bar = $(".read-bar"), barByJs = !CSS.supports("animation-timeline", "scroll()");
  const onScroll = () => {
    if (barByJs) bar.style.transform = `scaleX(${scrollY / Math.max(1, root.scrollHeight - innerHeight)})`;
    if (!stuck.matches) return;
    scenes.forEach((sc) => {
      const r = sc.track.getBoundingClientRect(), hold = r.height - 2 * innerHeight, p = -r.top / hold;
      if (r.top > innerHeight || r.bottom < 0) return;
      sc.el.classList.toggle("near", p > -0.35);
      setStep(sc, Math.max(0, Math.min(sc.steps - 1, Math.floor(p * sc.steps))));
      // vòng tròn lan ra trong lúc chuyển sang câu hỏi cuối
      if (sc.el.dataset.scene === "pain") sc.el.style.setProperty("--disc", Math.max(0, Math.min(1, (p - 0.52) / 0.18)));
    });
  };
  let frame = 0;
  const queue = () => { frame ||= requestAnimationFrame(() => { frame = 0; onScroll(); }); };
  addEventListener("scroll", queue, { passive: true });
  addEventListener("resize", queue);
  // Không dính: mỗi cảnh chạy một lượt khi cuộn tới; giảm chuyển động thì hiện luôn bước cuối
  const playScene = (sc, n = 0) => { if (stuck.matches) return onScroll(); setStep(sc, n); if (n < sc.steps - 1) setTimeout(playScene, 700, sc, n + 1); };
  const settle = () => { if (stuck.matches) onScroll(); else scenes.forEach((sc) => { if (calm.matches || sc.ran) setStep(sc, sc.steps - 1); }); };
  if (!stuck.matches && !calm.matches) scenes.forEach((sc) => setStep(sc, 0));
  scenes.forEach((sc) => once([$(".shots, .jobs, .huge", sc.el)], 0.35, () => { sc.ran = true; if (!stuck.matches && !calm.matches) playScene(sc); }));
  [stuck, calm].forEach((m) => m.addEventListener("change", settle));
  settle(); onScroll();
  // Tab tới liên kết trong cảnh đang bị cảnh sau che thì cuộn về lại cảnh đó
  scenes.forEach((sc) => sc.track.addEventListener("focusin", (e) => {
    if (stuck.matches && e.target.matches(":focus-visible") && sc.track.getBoundingClientRect().bottom < innerHeight * 1.9) scrollTo({ top: scrollY + sc.track.getBoundingClientRect().bottom - 2 * innerHeight, behavior: "instant" });
  }));

  // ---------- Xem tự chạy ----------
  const autoBtn = $("[data-auto]"), HEAD = 64;
  // Các điểm dừng [vị trí cuộn, thời gian đứng xem]. Cảnh dính: mỗi bước một điểm; mục cao hơn màn hình: chia thành nhiều đoạn
  const stops = () => $$("main > :is(section, .scene-track)[id]").flatMap((el) => {
    const r = el.getBoundingClientRect(), top = r.top + scrollY, sc = scenes.find((x) => x.track === el);
    if (sc && stuck.matches) {
      const hold = r.height - 2 * innerHeight, n = sc.steps;
      return Array.from({ length: n }, (_, i) => [top + ((i + 0.5) / n) * hold, n > 3 && i < n - 1 ? 650 : 2000]);
    }
    const view = innerHeight - HEAD, list = [[top - HEAD, 2000]];
    for (let y = top - HEAD + view * 0.8; y + innerHeight * 0.75 < top + r.height; y += view * 0.8) list.push([y, 1500]);
    return list;
  });
  let tour = 0;   // số lượt đang chạy; đổi số là lượt cũ tự thôi
  const stopAuto = () => { if (!tour) return; tour = 0; autoBtn.classList.remove("on"); $("span", autoBtn).textContent = "Xem tự chạy"; $("use", autoBtn).setAttribute("href", "#i-play"); };
  const glide = (to, run) => new Promise((done) => {
    const from = scrollY, dist = to - from, ms = calm.matches ? 0 : Math.min(2200, Math.max(700, (Math.abs(dist) / innerHeight) * 1200)), t0 = performance.now();
    const tick = (t) => {
      if (tour !== run) return done();
      const k = ms ? Math.min(1, Math.max(0, t - t0) / ms) : 1;
      scrollTo({ top: from + dist * (k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2), behavior: "instant" });
      if (k < 1) requestAnimationFrame(tick); else done();
    };
    requestAnimationFrame(tick);
  });
  async function runAuto() {
    const run = (tour = performance.now()), max = root.scrollHeight - innerHeight;
    autoBtn.classList.add("on"); $("span", autoBtn).textContent = "Dừng"; $("use", autoBtn).setAttribute("href", "#i-pause");
    const all = stops().map(([y, wait]) => [Math.max(0, Math.min(y, max)), wait]), rest = all.filter(([y]) => y > scrollY + 40);
    for (const [y, wait] of rest.length ? rest : all) {   // đang ở cuối trang thì chạy lại từ đầu
      await glide(y, run);
      if (tour === run) await new Promise((r) => setTimeout(r, wait));
      if (tour !== run) return;
    }
    stopAuto();
  }
  autoBtn.addEventListener("click", () => (tour ? stopAuto() : runAuto()));
  ["wheel", "touchmove", "pointerdown", "keydown"].forEach((n) => addEventListener(n, (e) => { if (!autoBtn.contains(e.target)) stopAuto(); }, { passive: true }));
  document.addEventListener("visibilitychange", () => { if (document.hidden) stopAuto(); });

  // Trợ lý: liên kết tới mục trong trang thì đóng bảng lại
  const guide = $("#tro-ly");
  guide.addEventListener("click", (e) => { if (e.target.closest("a[href^='#']")) guide.hidePopover?.(); });

  // ---------- Bảng điểm tuần ----------
  const board = $(".board"), tabs = $$("[role=tab]", board);
  const pickTab = (t) => tabs.forEach((x) => { const on = x === t; x.setAttribute("aria-selected", on); x.tabIndex = on ? 0 : -1; $(`#${x.getAttribute("aria-controls")}`).hidden = !on; });
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => pickTab(t));
    t.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { const n = tabs[(i + 1) % tabs.length]; pickTab(n); n.focus(); } });
  });
  let mine = null, saved = null;
  try { saved = JSON.parse(localStorage.getItem("nihaostudy.v1")); mine = weekBoard(saved?.log); } catch (e) { /* tiến độ hỏng hoặc bị chặn: giữ bảng ví dụ */ }
  // Đã học dở: nút chính ở đầu trang vào thẳng kế hoạch hôm nay
  if (Object.keys(saved?.log || {}).length) $$(".header-cta .btn, .hero-cta .btn-primary").forEach((a) => { a.href = "index.html#/"; a.firstChild.data = "Học tiếp"; });
  if (mine) {
    const fill = (id, rows) => {
      const max = Math.max(1, ...rows.map((x) => x.xp)), list = $("ol", $(id)), model = $("li", list);
      list.replaceChildren(...rows.map((x) => {
        const li = model.cloneNode(true);
        li.className = x.me ? "me" : "";
        $(".rank", li).textContent = x.rank; $("b", li).textContent = x.name; $(".board-n", li).textContent = `${x.xp.toLocaleString("vi-VN")} XP`;
        $("i", li).style.setProperty("--v", x.xp / max);
        return li;
      }));
    };
    fill("#bang-tuan", mine.weeks.map((x) => ({ ...x, me: !x.ago })));
    fill("#bang-ngay", mine.days.map((x) => ({ ...x, me: x.today, rank: x.short })));
    $("[data-board-note]").textContent = "Số liệu trên máy này";
  }
  once([board, $(".ringed")], 0.4, (el) => el.classList.add("in"));

  const stripBtn = $("[data-strip]");
  stripBtn.addEventListener("click", () => {
    const off = $("#dai-the").classList.toggle("paused");
    stripBtn.setAttribute("aria-pressed", off);
    $("use", stripBtn).setAttribute("href", off ? "#i-play" : "#i-pause");
  });

  // ---------- Menu điện thoại ----------
  // showModal lo sẵn: giữ focus, phần sau bất hoạt, Esc, trả focus về nút
  const menu = $("#menu"), menuBtn = $("#menu-btn");
  menuBtn.addEventListener("click", () => menu.showModal());
  menu.addEventListener("click", (e) => {
    const outside = e.target === menu && e.clientY < menu.getBoundingClientRect().top;   // bảng dán đáy, rộng hết màn hình
    if (outside || e.target.closest("a, [data-close]")) menu.close();
  });
  addEventListener("resize", () => { if (menu.open && !menuBtn.offsetParent) menu.close(); });

  // ---------- Mockup ----------
  // Bật tắt bằng visibility (.is-off) để khung khỏi nhảy
  const demos = {
    tone(el) {
      const dot = $("[data-dot]", el), btns = $$("[data-tone]", el);
      const pick = (n, run) => {
        btns.forEach((b) => b.setAttribute("aria-pressed", b.dataset.tone === n));
        $$("[data-path]", el).forEach((p) => p.classList.toggle("on", p.dataset.path === n));
        $$("[data-panel]", el).forEach((p) => { p.hidden = p.dataset.panel !== n; });
        const path = $(`[data-path="${n}"]`, el), len = path.getTotalLength(), STEPS = 24;
        path.ownerSVGElement.setAttribute("aria-label", path.dataset.label);
        const pts = Array.from({ length: STEPS + 1 }, (_, i) => path.getPointAtLength((len * i) / STEPS));
        const x0 = pts[0].x, w = pts[STEPS].x - x0;
        dot.getAnimations().forEach((a) => a.cancel());
        dot.style.transform = `translate(${pts[STEPS].x}px, ${pts[STEPS].y}px)`;
        if (!run) return;
        if (calm.matches) return void dot.animate({ opacity: [0, 1] }, 160);
        // trục ngang là thời gian: mốc của mỗi khung hình theo x, nên chấm đi đúng nhịp đọc
        dot.animate(pts.map((p) => ({ transform: `translate(${p.x}px, ${p.y}px)`, offset: (p.x - x0) / w })), +path.dataset.dur);
      };
      btns.forEach((b) => b.addEventListener("click", () => pick(b.dataset.tone, true)));
      pick("1");
    },

    card(el) {
      const card = $("[data-card]", el), flipBtn = $("[data-flip]", el), grades = $("[data-grades]", el), status = $("[data-status]", el);
      const hint = document.createElement("div");
      hint.setAttribute("aria-hidden", "true");
      let busy = false, g = null;
      const flipped = () => card.classList.contains("flipped");
      const turn = (on) => {
        // nút vừa bấm sắp ẩn: đưa focus về thẻ để phím tắt còn dùng được
        if (el.contains(document.activeElement)) card.focus({ preventScroll: true });
        card.classList.toggle("flipped", on); flipBtn.classList.toggle("is-off", on); grades.classList.toggle("is-off", !on);
      };
      const flip = () => { if (!busy && !flipped()) { turn(true); status.textContent = ""; } };
      const grade = async (n, dir = 0) => {
        if (busy || !flipped()) return;
        busy = true;
        const out = dir && !calm.matches ? { opacity: 0, transform: `translateX(${dir * (card.offsetWidth + 80)}px) rotate(${dir * 12}deg)` } : { opacity: 0 };
        const a = card.animate(out, { duration: dir ? FLY_MS : 120, easing: EASE_OUT, fill: "forwards" });
        await a.finished;
        turn(false); card.style.transform = ""; hint.remove(); a.cancel();
        status.textContent = $(`[data-grade="${n}"]`, el).dataset.msg;
        flipBtn.textContent = flipBtn.dataset.labelAgain;
        card.animate(calm.matches ? { opacity: [0, 1] } : { opacity: [0, 1], transform: ["translateY(8px) scale(0.98)", "none"] }, { duration: BACK_MS, easing: EASE_OUT });
        busy = false;
      };
      turn(false);
      flipBtn.addEventListener("click", flip);
      card.addEventListener("click", flip);
      $$("[data-grade]", el).forEach((b) => b.addEventListener("click", () => grade(+b.dataset.grade)));
      el.addEventListener("keydown", (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if ((e.key === " " || e.key === "Enter") && e.target === card) { e.preventDefault(); flip(); }
        else if (/^[1-4]$/.test(e.key)) grade(+e.key);
        else if (flipped() && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); const r = e.key === "ArrowRight"; grade(r ? 3 : 1, r ? 1 : -1); }
      });

      // Vuốt thẻ đã lật (như màn Ôn tập của app): phải = Tốt, trái = Quên
      card.addEventListener("pointerdown", (e) => {
        if (g || busy || !flipped() || e.button > 0) return;
        // bắt lại khi thẻ đang bật về: đi tiếp từ chỗ nó đang đứng
        g = { id: e.pointerId, x: e.clientX, y: e.clientY, from: new DOMMatrix(getComputedStyle(card).transform).m41, dx: 0, v: 0, lx: e.clientX, lt: e.timeStamp, on: false };
      });
      card.addEventListener("pointermove", (e) => {
        if (!g || e.pointerId !== g.id) return;
        const mx = e.clientX - g.x, my = e.clientY - g.y;
        if (!g.on) {
          if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { g = null; return; }   // đang cuộn dọc
          if (Math.abs(mx) < 8) return;
          g.on = true; card.setPointerCapture(g.id); card.getAnimations().forEach((a) => a.cancel()); card.append(hint);
        }
        g.v = (e.clientX - g.lx) / Math.max(1, e.timeStamp - g.lt); g.lx = e.clientX; g.lt = e.timeStamp;
        g.dx = g.from + mx;
        card.style.transform = `translateX(${g.dx}px) rotate(${g.dx / 24}deg)`;
        hint.className = `swipe-hint ${g.dx > 0 ? "good" : "bad"}`;
        hint.textContent = g.dx > 0 ? "Tốt" : "Quên";
        hint.style.opacity = Math.min(1, Math.abs(g.dx) / (card.offsetWidth * SWIPE_PART));
      });
      const end = (e) => {
        if (!g || e.pointerId !== g.id) return;
        const s = g; g = null;
        if (!s.on) return;
        const dir = Math.sign(s.dx), held = e.timeStamp - s.lt > 80;   // dừng tay rồi mới thả thì không tính là vuốt nhanh
        const ok = Math.abs(s.dx) > card.offsetWidth * SWIPE_PART || (!held && Math.abs(s.v) > SWIPE_V && Math.sign(s.v) === dir);
        if (ok && e.type === "pointerup") return grade(dir > 0 ? 3 : 1, dir);
        const at = card.style.transform;
        card.style.transform = ""; hint.remove();
        if (!calm.matches) card.animate({ transform: [at, "none"] }, { duration: BACK_MS, easing: EASE_OUT });
      };
      card.addEventListener("pointerup", end);
      card.addEventListener("pointercancel", end);
    },

    lookup(el) {
      const words = $$(".lk-w", el), pop = $(".lk-pop", el);
      words.forEach((w) => w.addEventListener("click", () => {
        if (w.getAttribute("aria-expanded") === "true") return;
        words.forEach((x) => x.setAttribute("aria-expanded", x === w));
        $$("[data-f]", pop).forEach((f) => { f.textContent = w.dataset[f.dataset.f]; f.hidden = !f.textContent; });
        const tones = w.dataset.tone.split("|");
        $("[data-f=py]", pop).replaceChildren(...w.dataset.py.split("|").map((t, i) => { const x = document.createElement("span"); x.className = `t${tones[i]}`; x.textContent = t; return x; }));
        replay(pop, "swap");
      }));
    },

    mic(el) {
      const btn = $("[data-mic]", el), outs = $$("[data-result]", el), status = $("[data-status]", el), label = $("[data-mic-label]", el);
      let timer = 0, turn = 0;
      const hide = () => outs.forEach((o) => o.classList.add("is-off"));
      const stop = () => {
        clearTimeout(timer); timer = 0;
        btn.classList.remove("rec");
        const out = outs[Math.min(turn++, outs.length - 1)];
        outs.forEach((o) => { o.hidden = o !== out; });
        out.classList.remove("is-off"); replay(out, "result-in");
        label.textContent = btn.dataset.labelAgain; btn.setAttribute("aria-label", btn.dataset.labelAgain);
        status.textContent = "";
      };
      hide();
      btn.addEventListener("click", () => {
        if (timer) return stop();
        hide();
        btn.classList.add("rec");
        status.textContent = status.dataset.rec;
        timer = setTimeout(stop, MIC_MS);
      });
    },
  };
  // một mockup thiếu markup thì chỉ mockup đó đứng yên
  Object.entries(demos).forEach(([name, run]) => { try { run($(`[data-demo="${name}"]`)); } catch (e) { console.error(name, e); } });
})();
