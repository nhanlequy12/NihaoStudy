#version 300 es
// Gấu trúc chibi 3D bằng gốm sứ tráng men: khối SDF bo mềm, mỗi lượt vẽ là một mẫu ngẫu nhiên (render.mjs cộng dồn).
precision highp float; precision highp int; precision highp sampler2D;
uniform vec2 uRes; uniform float uSeed;
uniform mat3 uHead, uProp3; uniform vec3 uArm[4], uLeg[2]; uniform vec3 uCam, uTgt, uPropPos; uniform vec2 uLook;
uniform float uFov, uMouth, uTail; uniform int uProp, uHappy;
uniform sampler2D uGlyph;               // 5 ô ngang: 你 飞 山 茶 灯
out vec4 outColor;

const vec3 NECK = vec3(0., .60, 0.);
const vec3 EYE = vec3(.60, .64, 1.09), ER = vec3(.250, .270, .19);
const float EA = .36;                   // góc mắt xoay ra ngoài theo mặt cầu
const vec3 MED = vec3(0., .10, 1.12);

uint st; float rnd() { st = st * 747796405u + 2891336453u; uint w = ((st >> ((st >> 28u) + 4u)) ^ st) * 277803737u; return float((w >> 22u) ^ w) / 4294967295.; }

float ell(vec3 p, vec3 r) { float a = length(p / r), b = length(p / (r * r)); return a * (a - 1.) / max(b, 1e-4); }
float cap(vec3 p, vec3 a, vec3 b, float r0, float r1) { vec3 q = p - a, d = b - a; float t = clamp(dot(q, d) / dot(d, d), 0., 1.); return length(q - d * t) - mix(r0, r1, t); }
float box(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.) - r; }
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
vec3 mir(vec3 p) { return vec3(abs(p.x), p.yz); }
vec3 eyeL(vec3 m) { vec3 e = m - EYE; float c = cos(EA), s = sin(EA); return vec3(c * e.x - s * e.z, e.y, s * e.x + c * e.z); }

// ---------- da ----------
float mouthCut(vec3 h, float g) { return max(ell(h - vec3(0, .355, 1.16), vec3(.235 + g, (.225 + g) * uMouth, .30)), h.y - .36 - g - .8 * h.x * h.x); }
float dHead(vec3 h) {
  vec3 m = mir(h);
  float d = ell(h - vec3(0, .86, 0), vec3(1.42, 1.17, 1.13));
  d = smin(d, length(m - vec3(.80, .45, .36)) - .65, .5);
  d = smin(d, ell(h - vec3(0, .43, 1.00), vec3(.36, .23, .19)), .36);
  if (uMouth > 0.) d = smax(d, -mouthCut(h, 0.), .035);
  return d;
}
float dEars(vec3 h) { vec3 e = mir(h) - vec3(1.03, 1.77, -.06); return smax(ell(e, vec3(.43, .43, .27)), -ell(e - vec3(-.03, -.04, .27), vec3(.27, .27, .17)), .08); }
float dArms(vec3 p) {
  vec3 s = vec3(.66, .22, .12);
  float l = smin(smin(cap(p, s * vec3(-1, 1, 1), uArm[0], .27, .30), cap(p, uArm[0], uArm[1], .30, .31), .10), length(p - uArm[1]) - .345, .12);
  float r = smin(smin(cap(p, s, uArm[2], .27, .30), cap(p, uArm[2], uArm[3], .30, .31), .10), length(p - uArm[3]) - .345, .12);
  float d = min(l, r);
  if (uProp == 2 || uProp == 4) for (int j = -1; j < 2; j++) {      // ngón tay khi bám thẻ, bám mép
    vec3 a = uArm[1], b = uArm[3]; float k = float(j) * .19;
    vec3 o = uProp == 2 ? vec3(-.25, k - .02, .17 - abs(k) * .3) : vec3(k, .06 - abs(k) * .3, .27 - abs(k) * .3);
    d = smin(d, min(length(p - a - o * vec3(-1, 1, 1)), length(p - b - o)) - .135, .035);
  }
  return d;
}
float dLegs(vec3 p) { return min(cap(p, vec3(-.44, -.70, .15), uLeg[0], .33, .385), cap(p, vec3(.44, -.70, .15), uLeg[1], .33, .385)); }
float dBody(vec3 p) { return ell(p - vec3(0, -.28, -.02), vec3(1.06, .92, .92)); }
float skin(vec3 p) {
  vec3 h = uHead * (p - NECK);
  float d = smin(dHead(h), dEars(h), .07);
  d = smin(d, dBody(p), .05); d = smin(d, dLegs(p), .07);
  return smin(d, dArms(p), .06);
}

// ---------- khối: da 0, mắt 1, mũi 2, miệng 3, lưỡi 4, đệm chân 5, khăn 6, huy hiệu 7, thẻ 8, tai nghe vàng 9, tai nghe đỏ 10, kim loại vàng 11, đầu micro 12 ----------
vec2 U(vec2 a, float d, float m) { return d < a.x ? vec2(d, m) : a; }
float pads(vec3 p, vec3 c, vec3 f, float s) {   // c: tâm bàn, f: hướng mặt bàn
  vec3 r = normalize(cross(vec3(0, 1, .001), f)), u = cross(f, r); vec3 q = p - c; q = vec3(dot(q, r), dot(q, u), dot(q, f)) / s;
  float d = ell(q - vec3(0, -.085, 0), vec3(.185, .145, .07));
  d = min(d, ell(vec3(abs(q.x), q.yz) - vec3(.20, .10, -.03), vec3(.068, .08, .06)));
  return min(d, ell(vec3(abs(q.x), q.yz) - vec3(.072, .19, -.03), vec3(.066, .08, .06))) * s;
}
vec3 fan(vec3 p, int i) { float f = float(i), s = f * .28; vec3 k = p - vec3(f * .80, -.30 - abs(f) * .10, 1.32 - abs(f) * .09); k.xy = mat2(cos(s), sin(s), -sin(s), cos(s)) * k.xy; return k; }
const vec3 FB = vec3(.42, .56, .035), CB = vec3(2.15, .055, 1.12);
vec3 ride(vec3 p) { vec3 k = uProp3 * (p - uPropPos); k.y -= .045 * k.x * k.x; return k; }
// Đồ cầm tay: 5 cờ đuôi nheo, 6 cúp, 7 micro
vec2 held(vec3 p) {
  vec3 k = uProp3 * (p - uPropPos);
  if (uProp == 5) {
    vec2 r = vec2(min(cap(k, vec3(0, -.62, 0), vec3(0, 1.72, 0), .045, .045), length(k - vec3(0, 1.76, 0)) - .095), 11.);
    vec3 q = k - vec3(.02, 1.26, 0); q.z -= .10 * sin(q.x * 4.6) * smoothstep(0., .4, q.x); q.y -= .05 * sin(q.x * 4.6);
    float d = max(max((abs(q.y) - .44 + .33 * q.x) * .95, -q.x), abs(q.z) - .012) - .025;
    return U(r, d * .8, 10.);
  }
  if (uProp == 6) {
    k /= .9; vec3 b = k - vec3(0, .30, 0); float rad = length(k.xz);
    float d = smax(max(ell(b, vec3(.46, .54, .46)), b.y), -ell(b, vec3(.40, .46, .40)), .02);
    d = min(d, length(vec2(rad - .43, b.y)) - .042);
    d = smin(d, cap(k, vec3(0, -.18, 0), vec3(0, -.42, 0), .075, .085), .10);
    vec3 a = vec3(abs(k.x) - .50, k.y - .13, k.z); d = smin(d, length(vec2(length(a.xy / vec2(1., 1.15)) - .17, a.z)) - .045, .03);
    d = smin(d, length(vec2(max(rad - .19, 0.), max(abs(k.y + .43) - .02, 0.))) - .035, .05);
    vec2 r = U(vec2(d, 11.), length(vec2(max(rad - .25, 0.), max(abs(k.y + .55) - .06, 0.))) - .035, 10.); return vec2(r.x * .9, r.y);
  }
  vec2 r = vec2(cap(k, vec3(0, -.72, 0), vec3(0, .02, 0), .085, .125), 10.);
  r = U(r, length(vec2(length(k.xz) - .135, k.y - .06)) - .045, 11.);
  return U(r, length(k - vec3(0, .24, 0)) - .215, 12.);
}
vec2 map(vec3 p) {
  vec3 h = uHead * (p - NECK), m = mir(h);
  vec2 r = vec2(skin(p), 0.);
  if (uHappy == 0) r = U(r, ell(eyeL(m), ER), 1.);
  r = U(r, smin(ell(h - vec3(0, .575, 1.205), vec3(.115, .062, .07)), ell(h - vec3(0, .54, 1.215), vec3(.056, .055, .055)), .06), 2.);
  if (uMouth > 0.) { r = U(r, max(mouthCut(h, .02), h.z - 1.03 + .5 * h.x * h.x), 3.); r = U(r, max(ell(h - vec3(0, .195, 1.03), vec3(.145, .10, .12)), mouthCut(h, .0)), 4.); }
  for (int i = 0; i < 2; i++) { vec3 f = normalize(uLeg[i] - vec3(float(i * 2 - 1) * .44, -.70, .15) + vec3(0, .16, .6)); r = U(r, pads(p, uLeg[i] + f * .375, f, 1.1), 5.); }
  if (uProp != 2 && uProp != 4) for (int i = 0; i < 2; i++) if (!(uProp > 4 && i == 1) && uArm[i * 2 + 1].y > uArm[i * 2].y) { vec3 c = uArm[i * 2 + 1], f = normalize(vec3(c.x * .06, .05, 1)); r = U(r, pads(p, c + f * .335, f, .90), 5.); }
  if (uProp != 4) {                      // khăn và huy hiệu
    vec3 q = p - vec3(0, .40, .04); q.y += .12 * q.z - .06 * abs(q.x); float a = atan(q.x, q.z);
    float ring = length(q.xz / vec2(1.03, 1.)) - .80, sc = length(vec2(ring, q.y * .95)) - .20 + .020 * sin(q.y * 30. + 1.6 * sin(a * 2.5 + 1.));
    if (uTail < .5) { vec3 t = p - vec3(-.40, -.02, .90); t.z += .30 * t.y - .02; t.x += .18 * t.y; sc = smin(sc, box(t, vec3(.165 - .06 * t.y, .36, .06), .055) + .010 * sin(t.x * 38.), .07); }
    else { vec3 t = p - vec3(-1.36, .50, -.10); float w = t.x + .62; t.y -= .15 * sin(w * 3.8) + .05; t.z -= .14 * sin(w * 4.2); sc = smin(sc, box(t, vec3(.70, .17 - .09 * t.x, .06), .055) * .8 + .010 * sin(t.y * 36.), .09); }
    r = U(r, sc * .8, 6.);
    vec3 c = p - MED; c.yz = mat2(.97, .24, -.24, .97) * c.yz;
    r = U(r, length(vec2(max(length(c.xy) - .20, 0.), c.z)) - .038, 7.);
    r = U(r, length(vec2(length(c.xy) - .215, c.z)) - .048, 7.);
  }
  if (uProp == 1) r = U(r, box(ride(p), CB, .05) * .85, 8.);
  if (uProp == 2) for (int i = -1; i < 2; i++) r = U(r, box(fan(p, i), FB, .03), 8.);
  if (uProp > 4) { vec2 k = held(p); r = U(r, k.x, k.y); }
  if (uProp == 3) {
    vec3 k = h - vec3(0, .72, .10); float t = length(vec2((length(k.xy / vec2(1.60, 1.60)) - 1.) * 1.58, k.z * .8)) - .085; r = U(r, max(t, -k.y - .05), 9.);
    vec3 e = m - vec3(1.60, .70, .12); r = U(r, ell(e, vec3(.18, .40, .40)), 9.); r = U(r, ell(e + vec3(.15, 0, 0), vec3(.17, .47, .47)), 10.); }
  return r;
}
vec3 nrm(vec3 p) { const vec2 e = vec2(1, -1) * .0018; return normalize(e.xyy * map(p + e.xyy).x + e.yyx * map(p + e.yyx).x + e.yxy * map(p + e.yxy).x + e.xxx * map(p + e.xxx).x); }

float edge(float d, float w) { return smoothstep(w, -w, d); }
vec3 skinColor(vec3 p) {
  vec3 q = uHead * (p - NECK), m = mir(q);
  float body = min(dBody(p), dHead(q)), b = edge(min(dArms(p), dLegs(p)) - body, .012);
  float ear = edge(dEars(q) - dHead(q), .012); b = max(b, ear);
  if (dBody(p) < dHead(q)) b = max(b, edge(.02 + .12 * abs(p.x) - p.y, .012));
  if (q.z > .2) { vec2 e = m.xy - vec2(.655, .585); e = mat2(.84, -.54, .54, .84) * e; b = max(b, edge((length(e / vec2(.355, .475)) - 1.) * .45, .012)); }
  vec3 w = vec3(.90, .87, .835);
  if (q.z > .1) w = mix(w, vec3(.95, .30, .27), .60 * smoothstep(.27, .03, length((m.xy - vec2(1.10, .30)) * vec2(1., 1.2))));
  if (uMouth <= 0. && q.z > .7) { float x = abs(m.x), y = q.y - .335, arc = abs(length(vec2(x - .105, y)) - .105); float l = max(arc - .017, y - .01); l = min(l, max(x - .015, abs(q.y - .415) - .09)); w = mix(w, vec3(.05, .022, .025), edge(l, .005)); }
  vec3 k = vec3(.012, .011, .018);
  if (ear > .5) k = mix(k, vec3(.42, .085, .10), smoothstep(.30, .16, length(m.xy - vec2(1.0, 1.73))) * step(-.05, q.z));
  if (uHappy > 0 && q.z > .2) {         // 1 cười híp mắt, 2 ngủ (cung võng xuống): vòng cung sáng vẽ trên quầng đen
    vec2 a = m.xy - vec2(.625, .53); a.x *= .92; if (uHappy == 2) a.y = .16 - a.y; float f = max(abs(length(a) - .20) - .036, -a.y); f = min(f, length(vec2(abs(a.x) - .20, a.y)) - .036);
    return mix(mix(w, k, b), vec3(.93, .90, .86), edge(f, .006));
  }
  return mix(w, k, b);
}

bool trace(vec3 ro, vec3 rd, out float t, out int mat) {
  t = 5.; for (int i = 0; i < 170; i++) { vec2 s = map(ro + rd * t); if (s.x < .0008) { mat = int(s.y); return true; } t += s.x * .82; if (t > 20.) break; } return false; }
float occl(vec3 p, vec3 d, float maxT) { float t = .03, v = 1.; for (int i = 0; i < 34; i++) { float s = map(p + d * t).x; v = min(v, clamp(.5 + 9. * s / t * .5, 0., 1.)); if (v < .02 || t > maxT) break; t += clamp(s, .025, .4); } return v; }
// Phòng chụp: tấm sáng lớn trên trái, dải sáng viền phải
vec3 sky(vec3 d) { return mix(vec3(.62, .50, .42), vec3(.86, .92, 1.02), smoothstep(-.7, .8, d.y)); }
vec3 env(vec3 d) {
  vec3 c = sky(d) * mix(.35, .8, smoothstep(-.2, .9, d.y));
  vec3 k = normalize(vec3(-.40, .95, .40)), x = normalize(cross(vec3(0, 1, 0), k)), y = cross(k, x); float z = dot(d, k);
  if (z > 0.) { vec2 s = abs(vec2(dot(d, x), dot(d, y)) / z); c += vec3(15., 14.6, 14.) * smoothstep(.30, .27, s.x) * smoothstep(.34, .31, s.y); }
  c += vec3(2.6, 2.9, 3.4) * smoothstep(.975, .985, dot(d, normalize(vec3(.92, .34, .20))));
  return c;
}
vec3 cosDir(vec3 n) { float a = 6.28318 * rnd(), z = 2. * rnd() - 1., r = sqrt(max(0., 1. - z * z)); return normalize(n * 1.001 + vec3(r * cos(a), r * sin(a), z)); }
vec3 jit(vec3 d, float s) { return normalize(d + (vec3(rnd(), rnd(), rnd()) - .5) * s); }
float glyph(vec2 uv, float i) { if (any(lessThan(uv, vec2(0))) || any(greaterThan(uv, vec2(1)))) return 0.; return texture(uGlyph, vec2((i + uv.x) / 5., 1. - uv.y)).a; }

void main() {
  st = uint(gl_FragCoord.x) * 1973u + uint(gl_FragCoord.y) * 9277u + uint(uSeed) * 26699u + 1u; rnd(); rnd();
  vec2 uv = (gl_FragCoord.xy + vec2(rnd(), rnd()) - .5 - .5 * uRes) / uRes.y * 2.;
  vec3 f = normalize(uTgt - uCam), r = normalize(cross(f, vec3(0, 1, 0))), u = cross(r, f);
  vec3 rd = normalize(f * uFov + r * uv.x + u * uv.y), ro = uCam; float t; int id;
  if (!trace(ro, rd, t, id)) { outColor = vec4(0); return; }
  vec3 p = ro + rd * t, n = nrm(p), v = -rd, h = uHead * (p - NECK), m = mir(h), c = vec3(.8), glow = vec3(0);
  float gl = .085, rough = .035, wrap = .25, metal = 0.;
  if (id == 0) { c = skinColor(p); gl *= mix(.12, 1., smoothstep(.42, .62, length(m - EYE))); }   // quầng mắt bớt bóng để không loá cạnh mắt
  else if (id == 1) {                   // mắt hạt nhãn: đen láy, hơi nâu ở đáy, hai đốm sáng
    vec2 g = eyeL(m).xy / ER.xy; float s = sign(h.x); vec2 d = (g - vec2(-.10, 0.) - vec2(s, 1.) * uLook) * vec2(s, 1.);
    c = mix(vec3(.05, .02, .012), vec3(.007, .004, .005), smoothstep(-.95, -.3, d.y));
    c = mix(c, vec3(.006, .003, .004), smoothstep(.80, .98, length(g)));
    glow = vec3(1.9) * smoothstep(.36, .34, length(d - vec2(-.27, .34))) + vec3(1.5) * smoothstep(.15, .13, length(d - vec2(.30, -.34)));
    wrap = .3;
  } else if (id == 2) { c = vec3(.030, .018, .022); }
  else if (id == 3) { c = vec3(.30, .022, .032); gl = .02; rough = .4; }
  else if (id == 4) { c = vec3(.95, .26, .27); wrap = .5; }
  else if (id == 5) { c = vec3(.96, .36, .36); wrap = .45; }
  else if (id == 6) { c = vec3(.70, .024, .014); rough = .05; }
  else if (id == 7) { vec3 q = p - MED; q.yz = mat2(.97, .24, -.24, .97) * q.yz; float g = length(q.xy) < .185 ? glyph(q.xy / .31 + .5, 0.) : 0.; c = mix(vec3(1., .56, .09), vec3(.42, .02, .012), g); metal = .6 * (1. - g); rough = .08; }
  else if (id == 8) {
    vec2 q, b, uvG; float gi = 1., mg, lw, gs = 0.; bool top;
    if (uProp == 1) { vec3 k = ride(p); q = vec2(k.x, -k.z); b = CB.xz; uvG = (q - vec2(1.42, 0.)) / vec2(1.05, 1.5) + .5; mg = .12; lw = .02; top = k.y > .02; }
    else { int bi = 0; float bd = 9.; for (int i = -1; i < 2; i++) { float d = box(fan(p, i), FB, .03); if (d < bd) { bd = d; bi = i; } } vec3 k = fan(p, bi); q = k.xy; b = FB.xy; gi = float(bi + 3); uvG = (q - vec2(0, .06)) / .60 + .5; mg = .06; lw = .010; top = k.z > .01; }
    c = vec3(.94, .85, .68);
    if (top) { c = vec3(.95, .90, .80); vec2 e = b - abs(q); c = mix(c, vec3(.74, .05, .03), edge(abs(min(e.x, e.y) - mg) - lw, .004)); c = mix(c, vec3(.02, .022, .04), glyph(uvG, gi)); }
    gl = .04; rough = .3;
  } else if (id == 11) { c = vec3(1., .56, .09); metal = .6; rough = .08; }
  else if (id == 12) { vec3 k = normalize(uProp3 * (p - uPropPos) - vec3(0, .24, 0)); vec2 g = abs(fract(vec2(atan(k.x, k.z) * 3.183, asin(clamp(k.y, -1., 1.)) * 3.183)) - .5); c = mix(vec3(.93, .86, .72), vec3(.16, .10, .06), smoothstep(.36, .42, max(g.x, g.y))); rough = .06; }
  else if (id == 9) { c = vec3(.96, .44, .04); }
  else { c = vec3(.74, .035, .02); }

  vec3 L = jit(normalize(vec3(-.52, .72, .66)), .5), R = jit(normalize(vec3(.85, .40, -.55)), .3), F = normalize(vec3(.5, .05, .9));
  vec3 pp = p + n * .012; float dl = dot(n, L), dr = dot(n, R);
  float wL = clamp((dl + wrap) / (1. + wrap), 0., 1.), wR = clamp((dr + wrap) / (1. + wrap), 0., 1.);
  float sL = occl(pp, L, 4.), sR = occl(pp, R, 3.);
  vec3 ad = cosDir(n); float ao = occl(pp, ad, 1.5);
  vec3 warm = mix(vec3(1.), normalize(c + .05) * 1.5, .35);       // vùng tối ngả theo màu da, như nhựa trong
  vec3 dif = c * (vec3(2.0, 1.92, 1.80) * wL * mix(warm * .12, vec3(1), sL) + vec3(1.1, 1.2, 1.4) * wR * sR + vec3(.30, .29, .30) * clamp(dot(n, F), 0., 1.) + mix(warm * vec3(.24, .18, .16), sky(ad) * .72, ao));
  vec3 rf = jit(reflect(rd, n), rough); float fr = id == 1 ? 0. : gl + (1. - gl) * pow(1. - clamp(dot(n, v), 0., 1.), 5.) * .55;
  vec3 re = env(rf) * mix(.12, 1., occl(pp, rf, 2.));
  vec3 col = dif * (1. - fr) + min(re, vec3(16.)) * fr;
  col = mix(col, c * (min(re, vec3(5.)) * .75 + dif * .55), metal);
  outColor = vec4(col + glow, 1.);
}
