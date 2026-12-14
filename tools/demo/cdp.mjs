// Minimal CDP helpers (Node 22+: global WebSocket and fetch, no packages).
import { spawn } from "node:child_process";

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class CDP {
  static async connect(url) {
    const c = new CDP();
    c.ws = new WebSocket(url);
    c.id = 0;
    c.pending = new Map();
    c.handlers = new Map();
    c.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && c.pending.has(m.id)) {
        const { res, rej } = c.pending.get(m.id);
        c.pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      } else if (m.method) {
        for (const h of c.handlers.get(m.method) || []) h(m.params);
      }
    };
    await new Promise((res, rej) => { c.ws.onopen = res; c.ws.onerror = rej; });
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  async eval(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  close() { this.ws.close(); }
}

// Page target of a slot: the spawner's CDP forward listens on host port
// `port`, but /json reports the container-internal address -> rewrite it.
export async function slotPage(port) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = list.find((t) => t.type === "page");
  const ws = page.webSocketDebuggerUrl.replace(/ws:\/\/[^/]+/, `ws://127.0.0.1:${port}`);
  const c = await CDP.connect(ws);
  await c.send("Page.enable");
  await c.send("Runtime.enable");
  return c;
}

export async function startCamera({ port, profile, width, height }) {
  const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
    "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`, "--autoplay-policy=no-user-gesture-required",
    "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--mute-audio",
    "about:blank",
  ], { stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) {
        const c = await CDP.connect(page.webSocketDebuggerUrl);
        await c.send("Page.enable");
        await c.send("Runtime.enable");
        await c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
        return { chrome, cam: c };
      }
    } catch {}
    await sleep(200);
  }
  chrome.kill();
  throw new Error("camera Chrome did not start");
}
