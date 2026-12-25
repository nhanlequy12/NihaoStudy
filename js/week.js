/* Xếp hạng điểm XP theo tuần từ nhật ký của app (Store.state.log: { "2026-12-25": { xp, … } }). Tuần bắt đầu từ thứ Hai.
   Trả về null khi chưa có điểm nào; weeks xếp giảm dần, days là các ngày đã qua của tuần này. */
(() => {
  const DAYS = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ nhật"], SHORT = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
  window.weekBoard = (log, now = new Date(), top = 5) => {
    const key = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    const back = (now.getDay() + 6) % 7;                                   // đã qua mấy ngày kể từ thứ Hai
    const day = (w, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back - w * 7 + i);
    const xp = (d) => { const n = log?.[key(d)]?.xp; return Number.isFinite(n) && n > 0 ? n : 0; };
    const weeks = Array.from({ length: 12 }, (_, w) => ({ ago: w, xp: Array.from({ length: 7 }, (_, i) => xp(day(w, i))).reduce((a, b) => a + b, 0) }));
    if (!weeks.some((w) => w.xp)) return null;
    const ranked = weeks.filter((w) => w.xp || !w.ago).sort((a, b) => b.xp - a.xp || a.ago - b.ago).map((w, i) => ({ ...w, rank: i + 1, name: ["Tuần này", "Tuần trước"][w.ago] || `${w.ago} tuần trước` }));
    const list = ranked.slice(0, top), mine = ranked.find((w) => !w.ago);
    if (!list.includes(mine)) list[top - 1] = mine;                        // tuần này luôn có mặt, giữ đúng hạng thật
    return { weeks: list, days: Array.from({ length: back + 1 }, (_, i) => ({ short: SHORT[i], name: DAYS[i], xp: xp(day(0, i)), today: i === back })) };
  };
})();
