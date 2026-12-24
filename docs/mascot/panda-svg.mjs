// Gấu trúc SVG tạm, chờ ảnh 3D thật (xem brief.md). Chạy ở gốc dự án: node docs/mascot/panda-svg.mjs
// Cần data/raw/mmah_graphics.txt (Make Me a Hanzi) để lấy nét chữ Hán in trên khăn và thẻ.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const glyphs = {};
for (const l of readFileSync("data/raw/mmah_graphics.txt", "utf8").split("\n")) {
  if (l && "你飞茶山灯".includes(JSON.parse(l).character)) { const o = JSON.parse(l); glyphs[o.character] = o.strokes.join(" "); }
}
// Chữ Hán vẽ bằng nét, tâm (x, y), cạnh s
const hz = (c, x, y, s, fill) => `<g transform="translate(${x - s / 2} ${y - s / 2 + s * 0.88}) scale(${s / 1024} ${-s / 1024})"><path d="${glyphs[c]}" fill="${fill}"/></g>`;

const DEFS = `<defs>
<radialGradient id="w" cx=".38" cy=".28" r=".85"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#f8f3ea"/><stop offset=".85" stop-color="#e2d8c8"/><stop offset="1" stop-color="#c5b8a5"/></radialGradient>
<radialGradient id="k" cx=".36" cy=".26" r=".85"><stop offset="0" stop-color="#5d5a6c"/><stop offset=".4" stop-color="#322f3d"/><stop offset="1" stop-color="#17151d"/></radialGradient>
<radialGradient id="iris" cx=".5" cy=".82" r=".75"><stop offset="0" stop-color="#c07a35"/><stop offset=".45" stop-color="#5a2f14"/><stop offset="1" stop-color="#170b06"/></radialGradient>
<radialGradient id="blush"><stop offset="0" stop-color="#ff8f8a" stop-opacity=".75"/><stop offset="1" stop-color="#ff8f8a" stop-opacity="0"/></radialGradient>
<linearGradient id="r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f26a4f"/><stop offset=".5" stop-color="#d63d2a"/><stop offset="1" stop-color="#a32517"/></linearGradient>
<radialGradient id="g" cx=".38" cy=".3" r=".8"><stop offset="0" stop-color="#ffe9a6"/><stop offset=".6" stop-color="#f2b632"/><stop offset="1" stop-color="#c48410"/></radialGradient>
<linearGradient id="paper" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffaf0"/><stop offset="1" stop-color="#f1e4c9"/></linearGradient>
<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5"/></filter>
<filter id="shade" x="-30%" y="-80%" width="160%" height="260%"><feGaussianBlur stdDeviation="9"/></filter>
</defs>`;

// Tay, chân: nét dày bo tròn, thêm một vệt sáng mờ cho có khối
const limb = (d, w = 58) => `<path d="${d}" fill="none" stroke="#17151d" stroke-width="${w}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#2f2c39" stroke-width="${w - 12}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="#6b687b" stroke-width="${w * 0.2}" stroke-linecap="round" opacity=".55" filter="url(#soft)" transform="translate(-9 -9)"/>`;
const pads = (x, y, r = 1, rot = 0) => `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${r})" fill="#f09a94"><ellipse cy="5" rx="12" ry="10"/><circle cx="-14" cy="-8" r="5"/><circle cy="-13" r="5.4"/><circle cx="14" cy="-8" r="5"/></g>`;
const foot = (x, y, rot) => `<g transform="translate(${x} ${y}) rotate(${rot})"><ellipse rx="42" ry="47" fill="url(#k)"/>${pads(0, 4, 1.35)}</g>`;

// Đầu: tâm (0,0), rộng 300. look: hướng nhìn; mouth: open | smile
const head = ({ look = [0, 0], mouth = "open" } = {}) => {
  const eye = (s) => `<g transform="translate(${s * 66} 6)">
    <ellipse rx="47" ry="56" transform="rotate(${s * -30}) translate(0 8)" fill="url(#k)"/>
    <g transform="translate(${-s * 5 + look[0]} ${look[1]})"><circle r="34" fill="#fffdf8"/><circle cx="${look[0] * 0.4}" cy="${look[1] * 0.4}" r="30" fill="url(#iris)"/>
    <circle cx="-10" cy="-12" r="11" fill="#fff"/><circle cx="11" cy="11" r="5.5" fill="#fff" opacity=".9"/><circle cx="13" cy="-9" r="3" fill="#fff" opacity=".8"/></g></g>`;
  const ear = (s) => `<g transform="translate(${s * 114} -104)"><circle r="49" fill="url(#k)"/><circle cx="${-s * 4}" cy="7" r="25" fill="#17151d" opacity=".6"/></g>`;
  const lips = mouth === "open"
    ? `<path d="M-25 64Q0 74 25 64Q24 101 0 103Q-24 101-25 64Z" fill="#6d1f22"/><path d="M-15 91Q0 78 15 91Q8 102 0 102Q-8 102-15 91Z" fill="#f2857f"/>`
    : `<path d="M-24 62Q-12 76 0 63Q12 76 24 62" fill="none" stroke="#3a2f35" stroke-width="6" stroke-linecap="round"/>`;
  return `${ear(-1)}${ear(1)}
  <path d="M0-131C92-131 158-76 158 8C158 88 92 128 0 128C-92 128-158 88-158 8C-158-76-92-131 0-131Z" fill="url(#w)"/>
  <ellipse cx="-50" cy="-88" rx="62" ry="22" fill="#fff" opacity=".8" filter="url(#soft)" transform="rotate(-16 -50 -88)"/>
  ${eye(-1)}${eye(1)}
  <ellipse cx="-106" cy="66" rx="34" ry="23" fill="url(#blush)"/><ellipse cx="106" cy="66" rx="34" ry="23" fill="url(#blush)"/>
  ${lips}<path d="M-17 43Q0 35 17 43Q17 56 0 62Q-17 56-17 43Z" fill="#26222c"/><ellipse cx="-5" cy="45" rx="6" ry="3" fill="#8d899b"/>
`;
};
// Khăn đỏ son + huy hiệu vàng chữ 你. tail: "wind" bay ngang | "down" rủ xuống
const scarf = (tail = "down") => `${tail === "wind"
  ? `<path d="M-84-4C-128-26-150 10-196-14C-216-24-226-14-218 6C-206 38-160 36-132 30C-110 26-92 36-78 28Z" fill="url(#r)"/><path d="M-90 12C-130 4-160 22-204 6" fill="none" stroke="#8f1f13" stroke-width="4" opacity=".5"/>`
  : `<path d="M-78 10C-92 44-96 78-88 104L-46 98C-52 70-46 42-38 18Z" fill="url(#r)"/><path d="M-84 88L-49 83" stroke="#ffd77a" stroke-width="6"/>`}
  <path d="M-108-22C-62 14 62 14 108-22C122 0 114 24 98 32C52 56-52 56-98 32C-114 24-122 0-108-22Z" fill="url(#r)"/>
  <path d="M-92-2C-44 24 44 24 92-2" fill="none" stroke="#ff9d86" stroke-width="7" stroke-linecap="round" opacity=".55"/>
  <circle cy="42" r="31" fill="url(#g)"/><circle cy="42" r="25" fill="none" stroke="#a96f08" stroke-width="2.5" opacity=".6"/>${hz("你", 0, 42, 36, "#8a1f12")}`;
const torso = `<path d="M0-82C68-82 104-26 104 34C104 88 60 112 0 112C-60 112-104 88-104 34C-104-26-68-82 0-82Z" fill="url(#w)"/><path d="M-90-22C-60-74 60-74 90-22C60-6-60-6-90-22Z" fill="url(#k)"/>`;
const at = (x, y, rot, s) => `<g transform="translate(${x} ${y}) rotate(${rot})">${s}</g>`;
const flash = (c, x, y, rot, s = 1) => `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})"><rect x="-56" y="-72" width="112" height="148" rx="16" fill="#cdbb95"/><rect x="-56" y="-76" width="112" height="146" rx="16" fill="url(#paper)"/><rect x="-47" y="-67" width="94" height="128" rx="10" fill="none" stroke="#d63d2a" stroke-width="3"/>${hz(c, 0, -3, 80, "#1b2230")}</g>`;
const ground = (x, y, rx) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="13" fill="#000" opacity=".28" filter="url(#shade)"/>`;

const poses = {
  // Cưỡi thẻ chữ 飞 bay, khăn tung ngược gió
  ride: ["0 0 640 630", `
    <g transform="translate(338 492) rotate(-9) scale(.94)"><path d="M-214-44H262Q284-44 274-24L222 56Q212 74 190 74H-286Q-310 74-298 54L-246-26Q-236-44-214-44Z" fill="#c9b588" transform="translate(0 13)"/>
    <path d="M-214-44H262Q284-44 274-24L222 56Q212 74 190 74H-286Q-310 74-298 54L-246-26Q-236-44-214-44Z" fill="url(#paper)"/>
    <path d="M-206-31H246Q258-31 252-20L208 50Q202 61 188 61H-268Q-282 61-275 49L-232-18Q-224-31-206-31Z" fill="none" stroke="#d63d2a" stroke-width="4"/>
    <g transform="translate(176 14) skewX(-32) scale(1 .72)">${hz("飞", 0, 0, 112, "#1b2230")}</g></g>
    ${ground(310, 484, 128)}
    ${at(312, 390, -5, `${torso}`)}
    ${foot(248, 470, -24)}${foot(376, 460, 20)}
    ${limb("M226 356C190 384 178 424 184 456")}
    ${limb("M394 344C446 330 476 286 488 232", 60)}${pads(490, 224, 1.15, 16)}
    ${at(310, 330, -5, scarf("wind"))}${at(312, 206, -5, head({ look: [3, -3] }))}`],
  // Ôm chồng thẻ từ vựng
  cards: ["0 0 512 620", `${ground(256, 592, 140)}${at(256, 462, 0, torso)}${foot(192, 562, -14)}${foot(320, 562, 14)}
    ${at(256, 352, 0, scarf())}${at(256, 234, 3, head())}
    ${flash("山", 146, 452, -24)}${flash("灯", 366, 452, 24)}${flash("茶", 256, 452, 0, 1.12)}
    ${limb("M150 404C92 440 96 506 186 526", 52)}${limb("M362 404C420 440 416 506 326 526", 52)}`],
  // Giơ hai tay cổ vũ
  cheer: ["0 0 560 640", `${ground(280, 612, 130)}${limb("M196 422C140 396 104 338 96 274", 60)}${limb("M364 422C420 396 456 338 464 274", 60)}${pads(95, 266, 1.15, -10)}${pads(465, 266, 1.15, 10)}
    ${at(280, 478, 0, torso)}${foot(218, 580, -10)}${foot(342, 580, 10)}${at(280, 368, 0, scarf())}${at(280, 250, 0, head())}`],
  // Ló đầu ra từ mép dưới của cảnh
  peek: ["0 0 512 330", `${at(256, 196, 0, head({ look: [0, 4], mouth: "smile" }))}
    ${["118", "394"].map((x) => `<g transform="translate(${x} 316)"><ellipse rx="42" ry="34" fill="url(#k)"/><path d="M-14-24V-8M0-28V-10M14-24V-8" stroke="#0f0d14" stroke-width="4" stroke-linecap="round"/></g>`).join("")}`],
  // Nút trợ lý: bán thân, vẫy tay
  assist: ["70 60 400 400", `${at(256, 462, 0, torso)}${limb("M356 424C402 406 424 372 428 336", 56)}${pads(429, 328, 1.05, 12)}${at(256, 356, 0, scarf())}${at(256, 240, -4, head())}`],
  // Đeo tai nghe
  listen: ["56 60 400 400", `${at(256, 462, 0, torso)}${at(256, 356, 0, scarf())}
    ${at(256, 240, 4, `${head({ mouth: "smile" })}<path d="M-158-6C-168-196 168-196 158-6" fill="none" stroke="#a96f08" stroke-width="26" stroke-linecap="round"/><path d="M-158-6C-168-196 168-196 158-6" fill="none" stroke="#f2b632" stroke-width="18" stroke-linecap="round"/><path d="M-128-88C-104-124-60-138-20-141" fill="none" stroke="#ffe9a6" stroke-width="6" stroke-linecap="round"/>${[-1, 1].map((k) => `<rect x="${k * 160 - 25}" y="-38" width="50" height="86" rx="24" fill="url(#g)"/><rect x="${k * 148 - 12}" y="-30" width="24" height="70" rx="12" fill="url(#r)"/>`).join("")}`)}`],
};
mkdirSync("public/mascot", { recursive: true });
for (const [name, [box, body]] of Object.entries(poses)) {
  const [, , w, h] = box.split(" ");
  writeFileSync(`public/mascot/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${w}" height="${h}">${DEFS}${body}</svg>`.replace(/\n\s*/g, ""));
}
