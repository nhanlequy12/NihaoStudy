/* Phần chuyển động phải dùng JS; kiểu nằm ở css/motion.css.
   Motion.confetti(el)     pháo giấy bung từ giữa el (bỏ qua khi máy bật giảm chuyển động)
   Motion.go(dir, update)  đổi nội dung có hướng: "forward" | "back" | "fade"; trình duyệt cũ thì đổi thẳng */
window.Motion = (() => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const COLORS = ["#f4b92f", "#d8402c", "#5cc99a", "#8ab8f0", "#fff8ec", "#9d3a5b"];

  async function confetti(el, count = 48) {
    if (calm.matches) return;
    const r = el.getBoundingClientRect(), box = document.createElement("div");
    box.className = "confetti";
    box.setAttribute("aria-hidden", "true");
    const runs = Array.from({ length: count }, (_, i) => {
      const p = document.createElement("i"), a = Math.random() * Math.PI * 2, v = 90 + Math.random() * 190, x = Math.cos(a) * v, y = Math.sin(a) * v - 130, spin = (Math.random() - 0.5) * 1080;
      p.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;background:${COLORS[i % COLORS.length]}`;
      box.append(p);
      return [p, [{ transform: "none", opacity: 1 }, { transform: `translate(${x}px, ${y}px) rotate(${spin / 2}deg)`, opacity: 1, offset: 0.35, easing: "cubic-bezier(.4,0,.9,.6)" }, { transform: `translate(${x * 1.35}px, ${y + 420}px) rotate(${spin}deg)`, opacity: 0 }], { duration: 1300 + Math.random() * 500, easing: "cubic-bezier(.15,.8,.4,1)", fill: "forwards" }];
    });
    document.body.append(box);
    await Promise.allSettled(runs.map(([p, frames, opt]) => p.animate(frames, opt).finished));
    box.remove();
  }

  async function go(dir, update) {
    if (!document.startViewTransition) return void (await update());
    const root = document.documentElement;
    root.dataset.nav = dir;
    const t = document.startViewTransition(update);
    // bị lượt sau cắt ngang thì finished vẫn xong; lỗi trong update vẫn báo ra ngoài
    try { await t.updateCallbackDone; await t.finished; } finally { if (root.dataset.nav === dir) delete root.dataset.nav; }
  }
  return { confetti, go };
})();
