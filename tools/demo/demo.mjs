// Records the remote-chrome demo: four agents work in parallel, one hits a
// 2FA prompt, a person takes over through the live view, the agent goes on.
// Needs the demo container (wall on 16080, CDP 19222-19225, API 19230).
// Output: out/frames/ + out/frames.txt (ffmpeg concat list). Run via record.sh.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { sleep, slotPage, startCamera } from "./cdp.mjs";

const OUT = new URL("out/", import.meta.url).pathname;
const W = 1920, H = 1200, API = "http://127.0.0.1:19230";
const api = (p) => fetch(API + p).then((r) => r.json());

// Voiceover line lengths (out/vo.json from voiceover.py): each beat is held
// until its line is spoken. Markers (out/markers.json) place voice and sound
// effects on the video's timeline.
const VO = existsSync(OUT + "vo.json") ? JSON.parse(readFileSync(OUT + "vo.json", "utf8")) : {};
const vo = (name, min) => Math.max(min, ((VO[name] || 0) + 0.5) * 1000);
const markers = [];
const mark = (name) => markers.push({ name, t: Date.now() / 1000 });

rmSync(OUT + "frames", { recursive: true, force: true });
mkdirSync(OUT + "frames");

for (const n of [1, 2, 3, 4]) await api(`/release?slot=${n}`);
await api("/collapse");
await sleep(6000);

const { chrome, cam } = await startCamera({ port: 19300, profile: OUT + "camera-profile", width: W, height: H });
const slots = {};
for (const n of [1, 2, 3, 4]) slots[n] = await slotPage(19221 + n);

// ---------- recording ----------
const frames = [];
cam.on("Page.screencastFrame", (f) => {
  const name = `frames/${String(frames.length).padStart(5, "0")}.jpg`;
  writeFileSync(OUT + name, Buffer.from(f.data, "base64"));
  frames.push({ name, t: f.metadata.timestamp });
  cam.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
});

// ---------- wall page decorations (outside #overlay, which re-renders) ----------
const DECOR = `(() => {
  const css = document.createElement('style');
  css.textContent = \`
  #demo-cap{position:fixed;left:50%;bottom:44px;transform:translate(-50%,12px);z-index:100;
    font:600 30px/1.3 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:#fff;
    background:rgba(12,14,18,.86);padding:16px 30px;border-radius:14px;white-space:nowrap;
    box-shadow:0 10px 40px rgba(0,0,0,.45);opacity:0;transition:opacity .45s,transform .45s}
  #demo-cap.on{opacity:1;transform:translate(-50%,0)}
  #demo-card{position:fixed;inset:0;z-index:200;display:flex;flex-direction:column;align-items:center;
    justify-content:center;background:#0d1117;color:#e6edf3;font-family:-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;
    transition:opacity .8s}
  #demo-card h1{font-size:84px;margin:0 0 18px;letter-spacing:-.02em}
  #demo-card p{font-size:32px;margin:6px 0;color:#9da7b3;text-align:center;max-width:1300px;line-height:1.4}
  #demo-card .url{margin-top:34px;font:500 28px ui-monospace,Menlo,monospace;color:#5eead4}
  #demo-cur{position:fixed;left:0;top:0;z-index:150;width:34px;height:34px;pointer-events:none;opacity:0;
    transition:transform .9s cubic-bezier(.45,0,.2,1),opacity .3s;filter:drop-shadow(0 2px 4px rgba(0,0,0,.5))}
  #demo-ring{position:fixed;z-index:149;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;
    border:3px solid #5eead4;pointer-events:none;opacity:0}
  #demo-ring.go{animation:ring .5s ease-out}
  @keyframes ring{from{opacity:1;transform:scale(.3)}to{opacity:0;transform:scale(1.4)}}\`;
  document.head.appendChild(css);
  const cap = document.createElement('div'); cap.id = 'demo-cap'; document.body.appendChild(cap);
  const cur = document.createElement('div'); cur.id = 'demo-cur';
  cur.innerHTML = '<svg viewBox="0 0 24 24" width="34" height="34"><path d="M3 2l17 10-7.5 1.6L9 21z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  document.body.appendChild(cur);
  const ring = document.createElement('div'); ring.id = 'demo-ring'; document.body.appendChild(ring);
  // the Selkies sidebar handle at the left edge is not part of the product view
  const fr = document.getElementById('stream');
  const hideHandle = () => { try { const d = fr.contentDocument; if (d && d.head && !d.getElementById('demo-hide')) {
    const st = d.createElement('style'); st.id = 'demo-hide'; st.textContent = '.toggle-handle{display:none!important}'; d.head.appendChild(st); } } catch (e) {} };
  hideHandle(); fr.addEventListener('load', hideHandle); setInterval(hideHandle, 1000);
  window.demoCaption = (t) => { if (!t) { cap.classList.remove('on'); return; }
    cap.classList.remove('on'); setTimeout(() => { cap.textContent = t; cap.classList.add('on'); }, t && cap.textContent ? 350 : 0); };
  window.demoCursor = (x, y, show = true) => { cur.style.opacity = show ? 1 : 0; cur.style.transform = 'translate(' + (x - 4) + 'px,' + (y - 2) + 'px)'; };
  window.demoRing = (x, y) => { ring.style.left = x + 'px'; ring.style.top = y + 'px'; ring.classList.remove('go'); void ring.offsetWidth; ring.classList.add('go'); };
  window.demoCard = (html) => { let c = document.getElementById('demo-card');
    if (!html) { if (c) { c.style.opacity = 0; setTimeout(() => c.remove(), 900); } return; }
    if (!c) { c = document.createElement('div'); c.id = 'demo-card'; document.body.appendChild(c); }
    c.innerHTML = html; c.style.opacity = 1; };
  // desktop pixel -> wall page pixel, honouring the expand zoom
  window.demoMap = (dx, dy) => { const r = contentRect();
    let x = r.x + dx * r.w / 2880, y = r.y + dy * r.h / 1800;
    const m = /translate\\(([-\\d.]+)px,\\s*([-\\d.]+)px\\) scale\\(([\\d.]+)\\)/.exec(document.getElementById('stream').style.transform);
    if (m) { x = +m[1] + x * +m[3]; y = +m[2] + y * +m[3]; }
    return { x, y }; };
  return true;
})()`;

// ---------- helpers ----------
const caption = (t) => cam.eval(`demoCaption(${JSON.stringify(t)})`);
const card = (html) => cam.eval(`demoCard(${JSON.stringify(html)})`);
let curPos = { x: W * 0.5, y: H * 0.55 };
async function moveTo(x, y) { curPos = { x, y }; await cam.eval(`demoCursor(${x}, ${y})`); await sleep(1000); }
async function camClick(x, y) {
  await moveTo(x, y);
  mark("sfx:click");
  await cam.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cam.eval(`demoRing(${x}, ${y})`);
  for (const type of ["mousePressed", "mouseReleased"])
    await cam.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  await sleep(350);
}
// types through the live view; `check` returns the field's current value, so
// a key the stream dropped is sent again (keys can get lost under load)
async function camType(text, check) {
  let want = "";
  for (const ch of text) {
    want += ch;
    const digit = /\d/.test(ch);
    const ev = { key: ch, code: digit ? "Digit" + ch : "Key" + ch.toUpperCase(), windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) };
    for (let tries = 0; tries < 4; tries++) {
      await cam.send("Input.dispatchKeyEvent", { type: "keyDown", text: ch, ...ev });
      await sleep(70);
      await cam.send("Input.dispatchKeyEvent", { type: "keyUp", ...ev });
      await sleep(380);
      if (!check) break;
      let got = await check();
      for (let w = 0; w < 6 && got.length < want.length; w++) { await sleep(200); got = await check(); }
      if (got === want) break;
      if (got.length >= want.length) throw new Error("unexpected field value " + got);
      if (tries === 3) throw new Error("key lost: " + ch);
    }
  }
}
// position of an element of a slot page on the wall page
async function wallPos(slot, sel) {
  const d = await slots[slot].eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();
    return { x: screenX + (outerWidth - innerWidth) / 2 + r.x + r.width / 2, y: screenY + (outerHeight - innerHeight) + r.y + r.height / 2 }; })()`);
  return cam.eval(`demoMap(${d.x}, ${d.y})`);
}
async function wallButton(title) {
  return cam.eval(`(() => { const b = [...document.querySelectorAll('#overlay .btn')].find(e => e.title === ${JSON.stringify(title)});
    const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
}

// agent actions inside a slot (CDP on the slot itself)
async function nav(n, url) { await slots[n].send("Page.navigate", { url }); await sleep(1800); }
async function click(n, sel) {
  const p = await slots[n].eval(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.scrollIntoView({block:'center'});
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await sleep(250);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
    await slots[n].send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1 });
  await sleep(500);
}
async function type(n, sel, text, delay = 70) {
  await click(n, sel);
  for (const ch of text) { await slots[n].send("Input.insertText", { text: ch }); await sleep(delay); }
  await sleep(300);
}
async function enter(n) {
  for (const t of ["keyDown", "keyUp"])
    await slots[n].send("Input.dispatchKeyEvent", { type: t, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: t === "keyDown" ? "\r" : undefined });
  await sleep(1500);
}
async function scroll(n, steps, dy = 220, pause = 450) {
  for (let i = 0; i < steps; i++) {
    await slots[n].send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 700, y: 400, deltaX: 0, deltaY: dy });
    await sleep(pause);
  }
}
const until = async (n, cond, ms = 60000) => { const end = Date.now() + ms;
  while (Date.now() < end) { if (await slots[n].eval(cond).catch(() => false)) return; await sleep(300); } throw new Error("timeout " + cond); };

// ---------- the agents ----------
async function agent1() {                       // research on Wikipedia
  // keep the fundraising banner out of the demo
  await slots[1].send("Page.addScriptToEvaluateOnNewDocument", { source:
    "addEventListener('DOMContentLoaded', () => { const s = document.createElement('style'); s.textContent = '#centralNotice,#wmde-banner-app,.wmde-banner{display:none!important}'; document.head.appendChild(s); });" });
  await nav(1, "https://en.wikipedia.org/wiki/Main_Page");
  await type(1, "input[name=search]", "Chromium web browser");
  await enter(1);
  await sleep(1500);
  await scroll(1, 14, 200, 700);
}
async function agent2() {                       // reads the project README on GitHub
  await sleep(1200);
  await nav(2, "https://github.com/diem2001/remote-chrome");
  await sleep(1500);
  await scroll(2, 16, 220, 650);
}
async function agent3() {                       // shops and checks out
  await sleep(600);
  await nav(3, "http://shop.example/");
  await type(3, "#q", "tent");
  await click(3, ".search button");
  await sleep(800);
  await click(3, "#grid .card:nth-child(1) .btn");
  await click(3, "#grid .card:nth-child(2) .btn");
  await click(3, "#cart");
  await sleep(600);
  await type(3, "#fn", "Jane", 60); await type(3, "#ln", "Doe", 60);
  await type(3, "#st", "1 Example Street", 50);
  await type(3, "#pc", "12345", 60); await type(3, "#ci", "Springfield", 55);
  await type(3, "#em", "jane.doe@example.com", 45);
  await click(3, "#place");
}
async function agent4Login() {                  // signs in, then hits 2FA
  await sleep(300);
  await nav(4, "http://app.example/");
  await type(4, "#email", "jane.doe@example.com", 55);
  await type(4, "#pw", "demo-password", 55);
  await click(4, "#signin");
}

// ---------- script ----------
try {
  await cam.send("Page.navigate", { url: "http://127.0.0.1:16080/" });
  await sleep(2500);
  await cam.eval(DECOR);
  await card(`<h1>remote-chrome</h1><p>Visible Chromium browsers for AI agents,<br>isolated in a Docker container.</p>`);
  await sleep(5000);                            // stream connects behind the card
  await cam.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
  await sleep(500);
  mark("vo:intro");
  await sleep(vo("intro", 3200));
  mark("sfx:whoosh");
  await card(null);
  await sleep(900);

  for (const n of [1, 2, 3, 4]) await api("/claim");
  await caption("Four agents, four isolated browsers, one live view");
  mark("vo:agents");
  const agentsEnd = Date.now() + vo("agents", 0);
  setTimeout(() => caption("Each agent claims its own browser over the API"), 6500);
  const a1 = agent1(), a2 = agent2(), a3 = agent3();
  await agent4Login();
  await until(4, "document.body.dataset.state === 'mfa'");
  await sleep(Math.max(1200, agentsEnd - Date.now()));
  await caption("Slot 4 needs a 2FA code. The agent waits for you.");
  mark("vo:mfa");
  await sleep(vo("mfa", 3200));

  // the person takes over through the live view
  await caption("You take over in the live view");
  mark("vo:takeover");
  const ex = await wallButton("Slot 4 vergrößern");
  await moveTo(curPos.x, curPos.y);
  await camClick(ex.x, ex.y);
  await sleep(2600);
  const code = await wallPos(4, "#code");
  for (let attempt = 0; attempt < 3; attempt++) {
    await camClick(code.x, code.y);
    // the stream's keyboard capture wakes up on the first key: send a Shift
    for (const t of ["keyDown", "keyUp"])
      await cam.send("Input.dispatchKeyEvent", { type: t, key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 });
    await sleep(300);
    // type only once the click has reached the slot: its window has keyboard
    // focus and the code field is focused (takes a moment through the stream)
    const t0 = Date.now(); let focus = "";
    while (Date.now() - t0 < 8000) {
      focus = await slots[4].eval("document.hasFocus() + ':' + document.activeElement.id");
      if (focus === "true:code") break;
      await sleep(200);
    }
    console.log("focus after", Date.now() - t0, "ms:", focus);
    mark("sfx:keys");
    await camType("482913", () => slots[4].eval("document.getElementById('code').value"));
    await sleep(800);
    if (await slots[4].eval("document.getElementById('code').value") === "482913") break;
    console.log("retyping, got", await slots[4].eval("document.getElementById('code').value"));
    await slots[4].eval("document.getElementById('code').value = ''");
  }
  await sleep(700);
  const ver = await wallPos(4, "#verify");
  await camClick(ver.x, ver.y);
  try { await until(4, "document.body.dataset.state === 'dash'", 15000); }
  catch (e) {
    const shot = await cam.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(OUT + "fail.png", Buffer.from(shot.data, "base64"));
    console.log("code value:", await slots[4].eval("document.getElementById('code').value"), "active:", await slots[4].eval("document.activeElement.id"),
      "mapped:", JSON.stringify(code), JSON.stringify(ver), "transform:", await cam.eval("document.getElementById('stream').style.transform"));
    throw e;
  }
  await caption("Signed in. The agent carries on.");
  mark("sfx:chime");
  mark("vo:signed");
  await sleep(vo("signed", 2200));
  const back = await wallButton("Zurück zum Grid");
  await camClick(back.x, back.y);
  await cam.eval(`demoCursor(${curPos.x}, ${curPos.y}, false)`);
  await sleep(1500);
  await click(4, "#export");
  await sleep(2500);

  await Promise.all([a1, a2, a3]);
  await caption("Done? Release the slot. It is wiped for the next agent.");
  mark("vo:release");
  const releaseEnd = Date.now() + vo("release", 7000);
  await sleep(1500);
  await api("/release?slot=3");
  await sleep(Math.max(5500, releaseEnd - Date.now()));
  await caption(null);
  await sleep(800);
  mark("sfx:whoosh");
  await card(`<h1>remote-chrome</h1><p>Agents drive the browsers over CDP:<br>chrome-devtools-mcp, Playwright, any CDP client.</p><div class="url">github.com/diem2001/remote-chrome</div>`);
  await sleep(400);
  mark("vo:outro");
  await sleep(vo("outro", 4500) + 1000);
  await cam.send("Page.stopScreencast");
} finally {
  for (const n of [1, 2, 3, 4]) { slots[n]?.close(); await api(`/release?slot=${n}`).catch(() => {}); }
  cam.close();
  chrome.kill();
}

// ffmpeg concat list with real frame durations
const lines = ["ffconcat version 1.0"];
for (let i = 0; i < frames.length; i++) {
  const d = i + 1 < frames.length ? frames[i + 1].t - frames[i].t : 0.5;
  lines.push(`file '${frames[i].name}'`, `duration ${d.toFixed(4)}`);
}
lines.push(`file '${frames[frames.length - 1].name}'`);
writeFileSync(OUT + "frames.txt", lines.join("\n") + "\n");
writeFileSync(OUT + "markers.json", JSON.stringify(markers.map((m) => ({ name: m.name, t: +(m.t - frames[0].t).toFixed(3) })), null, 1));
console.log(`frames: ${frames.length}, seconds: ${(frames.at(-1).t - frames[0].t).toFixed(1)}`);
