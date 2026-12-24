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
<radialGradient id="iris" cx=".5" cy=".95" r=".8"><stop offset="0" stop-color="#8a5630"/><stop offset=".45" stop-color="#2c1710"/><stop offset="1" stop-color="#0b0608"/></radialGradient><radialGradient id="patch" cx=".4" cy=".3" r=".8"><stop offset="0" stop-color="#5a5668"/><stop offset=".6" stop-color="#3d3a49"/><stop offset="1" stop-color="#2b2835"/></radialGradient>
<radialGradient id="blush"><stop offset="0" stop-color="#ff8a8c" stop-opacity=".85"/><stop offset="1" stop-color="#ff8f8a" stop-opacity="0"/></radialGradient>
<linearGradient id="r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f26a4f"/><stop offset=".5" stop-color="#d63d2a"/><stop offset="1" stop-color="#a32517"/></linearGradient>
<radialGradient id="g" cx=".38" cy=".3" r=".8"><stop offset="0" stop-color="#ffe9a6"/><stop offset=".6" stop-color="#f2b632"/><stop offset="1" stop-color="#c48410"/></radialGradient>
<linearGradient id="paper" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffaf0"/><stop offset="1" stop-color="#f1e4c9"/></linearGradient>
<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5"/></filter>
<filter id="shade" x="-30%" y="-80%" width="160%" height="260%"><feGaussianBlur stdDeviation="9"/></filter>
</defs>`;

const pads = (x, y, r = 1, rot = 0) => `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${r})" fill="#f7a8a4"><ellipse cy="6" rx="14" ry="11"/><circle cx="-15" cy="-8" r="5.5"/><circle cy="-13" r="6"/><circle cx="15" cy="-8" r="5.5"/></g>`;
// Tay: khúc ngắn mập, xoay quanh vai (x, y), chĩa lên khi rot = 0
const arm = (x, y, rot, len = 118, pad = true) => `<g transform="translate(${x} ${y}) rotate(${rot})"><path d="M-38 0C-46 ${-len * 0.5} -42 ${-len} 0 ${-len}C42 ${-len} 46 ${-len * 0.5} 38 0C32 38-32 38-38 0Z" fill="url(#k)"/><ellipse cx="-14" cy="${-len * 0.62}" rx="7" ry="${len * 0.2}" fill="#8b879c" opacity=".45" filter="url(#soft)"/>${pad ? pads(0, -len + 32, 0.95) : ""}</g>`;
const foot = (x, y, rot) => `<g transform="translate(${x} ${y}) rotate(${rot})"><ellipse rx="50" ry="46" fill="url(#k)"/>${pads(0, 3, 1.5)}</g>`;

// Đầu: tâm (0,0), rộng khoảng 350, má phính ở nửa dưới. mouth: open | smile
const head = ({ look = [0, 0], mouth = "open" } = {}) => {
  const eye = (s) => `<g transform="translate(${s * 78} 26)">
    <ellipse rx="44" ry="51" transform="rotate(${s * -34}) translate(0 5)" fill="url(#patch)"/>
    <g transform="translate(${-s * 3 + look[0]} ${look[1]})"><circle r="30" fill="url(#iris)"/>
    <circle cx="-9" cy="-11" r="11" fill="#fff"/><circle cx="10" cy="10" r="5" fill="#fff" opacity=".9"/></g></g>`;
  const ear = (s) => `<g transform="translate(${s * 116} -106)"><circle r="46" fill="url(#k)"/><circle cx="${-s * 5}" cy="8" r="24" fill="#14121a" opacity=".45"/></g>`;
  const lips = mouth === "open"
    ? `<path d="M-19 74Q0 80 19 74Q18 102 0 103Q-18 102-19 74Z" fill="#8a2b2e"/><path d="M-12 94Q0 84 12 94Q7 102 0 102Q-7 102-12 94Z" fill="#ff9a94"/>`
    : `<path d="M-19 72Q-10 84 0 73Q10 84 19 72" fill="none" stroke="#3a2f35" stroke-width="5.500" stroke-linecap="round"/>`;
  return `${ear(-1)}${ear(1)}
  <path d="M0-144C98-144 170-84 179 12C187 98 108 142 0 142C-108 142-187 98-179 12C-170-84-98-144 0-144Z" fill="url(#w)"/>
  <ellipse cx="-52" cy="-92" rx="60" ry="24" fill="#fff" opacity=".85" filter="url(#soft)" transform="rotate(-18 -52 -92)"/>
  ${eye(-1)}${eye(1)}
  <ellipse cx="-126" cy="80" rx="37" ry="25" fill="url(#blush)"/><ellipse cx="126" cy="80" rx="37" ry="25" fill="url(#blush)"/>
  ${lips}<path d="M-15 54Q0 47 15 54Q15 65 0 71Q-15 65-15 54Z" fill="#2a2630"/><ellipse cx="-4" cy="56" rx="5" ry="2.600" fill="#9a96a8"/>
  `;
};
// Khăn đỏ son + huy hiệu vàng chữ 你. tail: "wind" bay ngang | "down" rủ xuống
const scarf = (tail = "down") => `<g transform="scale(1.2)">${tail === "wind"
  ? `<path d="M-84-4C-128-26-150 10-196-14C-216-24-226-14-218 6C-206 38-160 36-132 30C-110 26-92 36-78 28Z" fill="url(#r)"/><path d="M-90 12C-130 4-160 22-204 6" fill="none" stroke="#8f1f13" stroke-width="4" opacity=".5"/>`
  : `<path d="M-78 10C-92 44-96 78-88 104L-46 98C-52 70-46 42-38 18Z" fill="url(#r)"/><path d="M-84 88L-49 83" stroke="#ffd77a" stroke-width="6"/>`}
  <path d="M-108-22C-62 14 62 14 108-22C122 0 114 24 98 32C52 56-52 56-98 32C-114 24-122 0-108-22Z" fill="url(#r)"/>
  <path d="M-92-2C-44 24 44 24 92-2" fill="none" stroke="#ff9d86" stroke-width="7" stroke-linecap="round" opacity=".55"/>
  <circle cy="42" r="31" fill="url(#g)"/><circle cy="42" r="25" fill="none" stroke="#a96f08" stroke-width="2.5" opacity=".6"/>${hz("你", 0, 42, 36, "#8a1f12")}</g>`;
const torso = `<ellipse rx="162" ry="126" fill="url(#w)"/><path d="M-159-24A162 126 0 0 1 159-24C90 8-90 8-159-24Z" fill="url(#k)"/><ellipse cx="-44" cy="34" rx="46" ry="30" fill="#fff" opacity=".7" filter="url(#soft)"/>`;
const at = (x, y, rot, s) => `<g transform="translate(${x} ${y}) rotate(${rot})">${s}</g>`;
const flash = (c, x, y, rot, s = 1) => `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})"><rect x="-56" y="-72" width="112" height="148" rx="16" fill="#cdbb95"/><rect x="-56" y="-76" width="112" height="146" rx="16" fill="url(#paper)"/><rect x="-47" y="-67" width="94" height="128" rx="10" fill="none" stroke="#d63d2a" stroke-width="3"/>${hz(c, 0, -3, 80, "#1b2230")}</g>`;
const ground = (x, y, rx) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="13" fill="#000" opacity=".28" filter="url(#shade)"/>`;

const poses = {
  // Cưỡi thẻ chữ 飞 bay, khăn tung ngược gió
  ride: ["0 0 640 600", `
    <g transform="translate(334 482) rotate(-8) scale(.96)"><path d="M-214-44H262Q284-44 274-24L222 56Q212 74 190 74H-286Q-310 74-298 54L-246-26Q-236-44-214-44Z" fill="#c9b588" transform="translate(0 14)"/>
    <path d="M-214-44H262Q284-44 274-24L222 56Q212 74 190 74H-286Q-310 74-298 54L-246-26Q-236-44-214-44Z" fill="url(#paper)"/>
    <path d="M-206-31H246Q258-31 252-20L208 50Q202 61 188 61H-268Q-282 61-275 49L-232-18Q-224-31-206-31Z" fill="none" stroke="#d63d2a" stroke-width="4"/>
    <g transform="translate(190 14) skewX(-32) scale(1 .72)">${hz("飞", 0, 0, 104, "#1b2230")}</g></g>
    ${ground(306, 484, 150)}${arm(408, 366, 48, 124)}
    ${at(304, 384, -4, torso)}${arm(196, 372, -152, 104, false)}${foot(236, 470, -20)}${foot(372, 460, 16)}
    ${at(304, 304, -4, scarf("wind"))}${at(306, 186, -4, head({ look: [2, -2] }))}`],
  // Ôm chồng thẻ từ vựng
  cards: ["0 0 512 560", `${ground(256, 540, 150)}${at(256, 412, 0, torso)}
    ${at(256, 318, 0, scarf())}${at(256, 196, 3, head())}
    ${flash("山", 146, 410, -18, 0.94)}${flash("灯", 366, 410, 18, 0.94)}${flash("茶", 256, 404, 0, 1.06)}
    ${arm(82, 470, 76, 92, false)}${arm(430, 470, -76, 92, false)}${foot(186, 514, -12)}${foot(326, 514, 12)}`],
  // Giơ hai tay cổ vũ
  cheer: ["0 0 600 580", `${ground(300, 560, 150)}${arm(196, 400, -56, 146)}${arm(404, 400, 56, 146)}
    ${at(300, 436, 0, torso)}${foot(228, 532, -12)}${foot(372, 532, 12)}${at(300, 336, 0, scarf())}${at(300, 214, 0, head())}`],
  // Ló đầu ra từ mép dưới của cảnh
  peek: ["0 0 512 318", `${at(256, 190, 0, head({ look: [0, -3], mouth: "smile" }))}
    ${[112, 400].map((x) => `<g transform="translate(${x} 302)"><ellipse rx="48" ry="38" fill="url(#k)"/><path d="M-14-22V-10M0-26V-12M14-22V-10" stroke="#14121a" stroke-width="4" stroke-linecap="round"/></g>`).join("")}`],
  // Nút trợ lý: bán thân, vẫy tay
  assist: ["36 24 440 440", `${arm(372, 418, 46, 118)}${at(256, 446, 0, torso)}${at(256, 340, 0, scarf())}${at(256, 214, -4, head())}`],
  // Đeo tai nghe
  listen: ["36 14 440 440", `${at(256, 446, 0, torso)}${at(256, 340, 0, scarf())}
    ${at(256, 214, 4, `${head({ mouth: "smile" })}<path d="M-176 0C-180-212 180-212 176 0" fill="none" stroke="#a96f08" stroke-width="27" stroke-linecap="round"/><path d="M-176 0C-180-212 180-212 176 0" fill="none" stroke="#f2b632" stroke-width="19" stroke-linecap="round"/><path d="M-138-92C-112-128-66-144-24-148" fill="none" stroke="#ffe9a6" stroke-width="6" stroke-linecap="round"/>${[-1, 1].map((k) => `<rect x="${k * 180 - 27}" y="-36" width="54" height="94" rx="27" fill="url(#g)"/><rect x="${k * 166 - 12}" y="-26" width="24" height="74" rx="12" fill="url(#r)"/>`).join("")}`)}`],
};
mkdirSync("public/mascot", { recursive: true });
for (const [name, [box, body]] of Object.entries(poses)) {
  const [, , w, h] = box.split(" ");
  writeFileSync(`public/mascot/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${w}" height="${h}">${DEFS}${body}</svg>`.replace(/\n\s*/g, ""));
}
