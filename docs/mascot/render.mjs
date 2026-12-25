// Dựng gấu trúc 3D ra PNG nền trong: node docs/mascot/render.mjs <thư mục ra> [cạnh dài=1024] [số mẫu=64] [tư thế…]
// Chạy ở gốc dự án, cần Chrome và data/raw/mmah_graphics.txt (nét chữ Hán).
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const [out, size = "1024", spp = "64", ...only] = process.argv.slice(2);
const rad = Math.PI / 180;
// Ma trận xoay đầu (cột trước): ngửa/cúi x, quay y, nghiêng z; đảo để đưa điểm về hệ của khối
const rot = (x, y, z) => { const [a, b, c] = [x, y, z].map((v) => v * rad), [ca, sa, cb, sb, cc, sc] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b), Math.cos(c), Math.sin(c)];
  return [cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa, sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa, -sb, cb * sa, cb * ca]; };
const base = { w: 1, h: 1, head: [0, 0, 0], arm: [[-.92, -.12, .42], [-.74, -.40, .82], [.92, -.12, .42], [.74, -.40, .82]], leg: [[-.60, -.90, .78], [.60, -.90, .78]], cam: [0, .9, 11], tgt: [0, .80, 0], fov: 4.6, mouth: 1, tail: 0, prop: 0, propPos: [0, 0, 0], propRot: [0, 0, 0], look: [0, 0], happy: 0 };
const poses = {
  ride: { w: 1.1, head: [2, 10, -8], arm: [[-.95, -.30, .32], [-1.02, -.84, .50], [1.20, .10, .30], [1.62, .46, .45]], cam: [.8, 1.9, 11], tgt: [.05, .46, 0], fov: 4.0, tail: 1, prop: 1, propPos: [.1, -1.30, .2], propRot: [14, 14, 8] },
  cards: { h: 1.05, head: [4, 0, 6], arm: [[-1.22, -.24, .50], [-1.40, -.70, 1.02], [1.22, -.24, .50], [1.40, -.70, 1.02]], leg: [[-.62, -1.02, .82], [.62, -1.02, .82]], prop: 2, tgt: [0, .72, 0], fov: 4.4 },
  cheer: { w: 1.06, happy: 1, head: [-5, 0, 4], arm: [[-1.20, .14, .25], [-1.60, .56, .40], [1.20, .14, .25], [1.60, .56, .40]] },
  peek: { h: .7, head: [2, 0, 0], arm: [[-1.15, .0, .9], [-1.22, .62, 1.18], [1.15, .0, .9], [1.22, .62, 1.18]], mouth: 0, prop: 4, cam: [0, 1.7, 11], tgt: [0, 1.87, 0], fov: 7.3, look: [0, .04] },
  sleep: { w: 1.08, h: .76, happy: 2, head: [6, 4, 11], arm: [[-1.20, .0, .8], [-1.50, .60, .95], [1.15, .0, .9], [1.24, .60, 1.18]], mouth: 0, prop: 4, cam: [0, 1.7, 11], tgt: [0, 1.85, 0], fov: 7.0 },
  assist: { head: [0, 4, -7], arm: [[-.92, -.12, .42], [-.74, -.40, .82], [1.20, .12, .35], [1.56, .50, .55]], tgt: [.10, .84, 0], fov: 4.7 },
  flag: { w: 1.16, head: [-2, 4, -5], arm: [[-1.02, -.20, .40], [-1.02, -.52, .74], [1.24, .06, .34], [1.60, .36, .56]], prop: 5, propPos: [1.60, .40, .60], propRot: [0, 0, -7], tgt: [.64, .82, 0], fov: 4.6 },
  trophy: { happy: 1, head: [3, 0, 5], arm: [[-1.02, -.20, .72], [-.76, -.45, 1.12], [1.02, -.20, .72], [.76, -.45, 1.12]], leg: [[-.82, -.92, .74], [.82, -.92, .74]], prop: 6, propPos: [0, -.50, 1.42] },
  mic: { head: [0, -5, -5], arm: [[-1.20, -.06, .35], [-1.52, .28, .62], [1.06, -.10, .80], [.77, .17, 1.52]], prop: 7, propPos: [.57, .47, 1.52], propRot: [-14, 0, 34] },
  listen: { head: [2, 0, 7], mouth: 0, prop: 3, tgt: [0, .86, 0], fov: 4.7 },
};
const glyphs = Object.fromEntries(readFileSync("data/raw/mmah_graphics.txt", "utf8").split("\n").filter((l) => l && "你飞山茶灯".includes(l[14])).map((l) => { const o = JSON.parse(l); return [o.character, o.strokes.join(" ")]; }));
const frag = readFileSync("docs/mascot/panda.frag", "utf8");

const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${mkdtempSync(join(tmpdir(), "shoot-"))}`, "--no-first-run", "--disable-gpu-watchdog", `--use-angle=${process.env.ANGLE || "gl"}`, "--ignore-gpu-blocklist", "about:blank"]);
const ws = await new Promise((ok, no) => { let s = ""; chrome.stderr.on("data", (d) => { s += d; const m = s.match(/ws:\/\/\S+/); if (m) { clearTimeout(hen); ok(m[0]); } }); const hen = setTimeout(() => { chrome.kill(); no(new Error("Chrome không mở được")); }, 15000); });
const page = (await (await fetch(`http://127.0.0.1:${new URL(ws).port}/json`)).json()).find((t) => t.type === "page");
const sock = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (sock.onopen = r));
sock.onclose = (e) => { console.error("Mất kết nối Chrome", e.code, e.reason); chrome.kill(); process.exit(1); };
chrome.on("exit", (c) => console.error("Chrome thoát", c));
let id = 0; const wait = new Map(); sock.onmessage = (e) => { const m = JSON.parse(e.data); wait.get(m.id)?.(m.result); };
const js = async (expression) => { const r = await new Promise((ok) => { wait.set(++id, ok); sock.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } })); }); if (r.exceptionDetails) { chrome.kill(); console.error(r.exceptionDetails.exception?.description?.slice(0, 1500)); process.exit(1); } return r.result.value; };

const setup = async (frag, glyphs) => {
  const cv = document.createElement("canvas"), gl = cv.getContext("webgl2", { premultipliedAlpha: false, preserveDrawingBuffer: true }); gl.getExtension("EXT_color_buffer_float"); gl.getExtension("EXT_float_blend");
  const prog = (fs) => { const p = gl.createProgram(); for (const [t, s] of [[gl.VERTEX_SHADER, "#version 300 es\nvoid main(){gl_Position=vec4(vec2(gl_VertexID%2,gl_VertexID/2)*4.-1.,0,1);}"], [gl.FRAGMENT_SHADER, fs]]) { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); gl.attachShader(p, o); } gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
  const P = prog(frag), Q = prog(`#version 300 es
precision highp float; uniform sampler2D t; uniform float n; out vec4 o;
void main(){ vec4 c = texelFetch(t, ivec2(gl_FragCoord.xy), 0) / n; vec3 x = c.rgb / max(c.a, 1e-4) * .70; x = (x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14); o = vec4(pow(clamp(x, 0., 1.), vec3(1. / 2.2)), c.a); }`);
  const a = document.createElement("canvas"); a.width = 1280; a.height = 256; const c = a.getContext("2d"); [..."你飞山茶灯"].forEach((g, i) => { c.setTransform(.25, 0, 0, -.25, i * 256, 225); c.fill(new Path2D(glyphs[g])); });
  const tx = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tx); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, a); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  window.draw = async (W, H, spp, o) => {
    cv.width = W; cv.height = H; const ac = gl.createTexture(), fb = gl.createFramebuffer(); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, ac); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, W, H); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ac, 0); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(P); const u = (n) => gl.getUniformLocation(P, n);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tx); gl.uniform1i(u("uGlyph"), 0); gl.uniform2f(u("uRes"), W, H); gl.uniformMatrix3fv(u("uHead"), false, o.H); gl.uniformMatrix3fv(u("uProp3"), false, o.P); gl.uniform3fv(u("uArm"), o.arm.flat()); gl.uniform3fv(u("uLeg"), o.leg.flat());
    for (const [k, v] of [["uCam", o.cam], ["uTgt", o.tgt], ["uPropPos", o.propPos]]) gl.uniform3fv(u(k), v); gl.uniform2fv(u("uLook"), o.look); gl.uniform1f(u("uFov"), o.fov); gl.uniform1f(u("uMouth"), o.mouth); gl.uniform1f(u("uTail"), o.tail); gl.uniform1i(u("uProp"), o.prop); gl.uniform1i(u("uHappy"), o.happy);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.enable(gl.SCISSOR_TEST); const S = 128, px = new Float32Array(4);
    // Vẽ từng ô nhỏ rồi nhường máy, để card đồ hoạ không bị treo
    for (let s = 0; s < spp; s++) { gl.uniform1f(u("uSeed"), s + 1); for (let y = 0; y < H; y += S) for (let x = 0; x < W; x += S) { gl.scissor(x, y, S, S); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, px); } if (gl.isContextLost()) throw new Error("mất ngữ cảnh đồ hoạ"); await new Promise((r) => setTimeout(r)); }
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.useProgram(Q); gl.activeTexture(gl.TEXTURE1); gl.uniform1i(gl.getUniformLocation(Q, "t"), 1); gl.uniform1f(gl.getUniformLocation(Q, "n"), spp); gl.drawArrays(gl.TRIANGLES, 0, 3);
    return cv.toDataURL("image/png").split(",")[1];
  };
  const d = gl.getExtension("WEBGL_debug_renderer_info"); return d && gl.getParameter(d.UNMASKED_RENDERER_WEBGL);
};
console.time("biên dịch"); console.log(await js(`(${setup})(${JSON.stringify(frag)}, ${JSON.stringify(glyphs)})`)); console.timeEnd("biên dịch");
mkdirSync(out, { recursive: true });
for (const [name, p] of Object.entries(poses)) {
  if (only.length && !only.includes(name)) continue;
  const o = { ...base, ...p }, k = +size / Math.max(o.w, o.h), t0 = Date.now();
  o.H = rot(...o.head); o.P = rot(...o.propRot);
  writeFileSync(join(out, name + ".png"), Buffer.from(await js(`draw(${Math.round(o.w * k)}, ${Math.round(o.h * k)}, ${+spp}, ${JSON.stringify(o)})`), "base64"));
  console.log(name, ((Date.now() - t0) / 1000).toFixed(1) + "s");
}
chrome.kill(); process.exit(0);
