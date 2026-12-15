/**
 * Minimal Chrome CDP helper for journey UI when Playwright cannot be
 * installed (npm registry egress blocked). Uses Google Chrome + repo `ws`.
 * Surface covers what journey 75 needs — not a general Playwright shim.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

function resolveChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.PW_CHROMIUM_PATH,
    "/opt/google/chrome/chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
  ].filter(Boolean);
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return candidates[0] || "/opt/google/chrome/chrome";
}

const CHROME = resolveChrome();

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForJson(url, attempts = 50) {
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return r.json();
    } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Chrome DevTools not ready at ${url}`);
}

class Session {
  constructor(ws, sessionId) {
    this.ws = ws;
    this.sessionId = sessionId;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this._onMessage = (raw) => {
      const msg = JSON.parse(String(raw));
      if (this.sessionId && msg.sessionId && msg.sessionId !== this.sessionId) return;
      if (msg.id != null && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
        return;
      }
      if (msg.method) {
        for (const h of this.handlers.get(msg.method) || []) h(msg.params || {});
      }
    };
    ws.on("message", this._onMessage);
  }
  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }
  send(method, params = {}) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (this.sessionId) payload.sessionId = this.sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }
  dispose() {
    try { this.ws.off("message", this._onMessage); } catch { /* ignore */ }
  }
}

class Locator {
  constructor(page, selector) {
    this.page = page;
    this.selector = selector;
  }
  first() { return this; }
  last() {
    return new Locator(this.page, this.selector);
  }
  async _els() {
    return this.page.evaluate((sel) => Array.from(document.querySelectorAll(sel)).length, this.selector);
  }
  async count() { return this._els(); }
  async click() {
    await this.page._waitFor(this.selector);
    await this.page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`click missing ${sel}`);
      el.scrollIntoView({ block: "center", inline: "nearest" });
      el.click();
    }, this.selector);
  }
  async check() {
    await this.page._waitFor(this.selector);
    await this.page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`check missing ${sel}`);
      if (el.checked) return;
      el.focus();
      el.click();
      if (!el.checked) {
        el.checked = true;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }, this.selector);
  }
  async fill(value) {
    await this.page._waitFor(this.selector);
    await this.page.evaluate(({ sel, value }) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error(`fill missing ${sel}`);
      el.focus();
      const proto = el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, value); else el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, { sel: this.selector, value });
  }
  async isChecked() {
    return this.page.evaluate((sel) => !!document.querySelector(sel)?.checked, this.selector);
  }
  async isVisible() {
    return this.page.evaluate((sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const st = getComputedStyle(el);
      return st.display !== "none" && st.visibility !== "hidden" && el.getClientRects().length > 0;
    }, this.selector);
  }
  async isDisabled() {
    return this.page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return !el || el.disabled === true || el.getAttribute("aria-disabled") === "true";
    }, this.selector);
  }
  async innerText() {
    return this.page.evaluate((sel) => (document.querySelector(sel)?.innerText ?? ""), this.selector);
  }
  async inputValue() {
    return this.page.evaluate((sel) => (document.querySelector(sel)?.value ?? ""), this.selector);
  }
  async getAttribute(name) {
    return this.page.evaluate(({ sel, name }) => document.querySelector(sel)?.getAttribute(name) ?? null, {
      sel: this.selector, name,
    });
  }
  /** WO #11375 cure 5: native file input (ObjectUploader) for licence specimen. */
  async setInputFiles(filePath) {
    const paths = Array.isArray(filePath) ? filePath : [filePath];
    await this.page._waitFor(this.selector);
    const { root } = await this.page.session.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await this.page.session.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: this.selector,
    });
    if (!nodeId) throw new Error(`setInputFiles missing ${this.selector}`);
    await this.page.session.send("DOM.setFileInputFiles", { nodeId, files: paths });
    // Give the ObjectUploader onChange + PUT a moment to finish.
    await this.page.waitForTimeout(800);
  }
}

class Page {
  constructor(session) {
    this.session = session;
    this._routes = [];
    this._url = "about:blank";
    session.on("Fetch.requestPaused", (params) => {
      this._onPaused(params).catch(async () => {
        try { await session.send("Fetch.continueRequest", { requestId: params.requestId }); } catch { /* ignore */ }
      });
    });
    session.on("Page.frameNavigated", (p) => {
      if (p.frame?.parentId == null && p.frame?.url) this._url = p.frame.url;
    });
  }
  locator(selector) { return new Locator(this, selector); }
  /** Prefer live location.href — wouter Link navigations do not always emit frameNavigated. */
  url() { return this._url; }
  async liveUrl() {
    const href = await this.evaluate(() => location.href).catch(() => this._url);
    this._url = href || this._url;
    return this._url;
  }
  async evaluate(fn, arg) {
    const expression = arg === undefined
      ? `(${fn.toString()})()`
      : `(${fn.toString()})(${JSON.stringify(arg)})`;
    const r = await this.session.send("Runtime.evaluate", {
      expression, awaitPromise: true, returnByValue: true, userGesture: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || "evaluate failed");
    }
    return r.result?.value;
  }
  async goto(url) {
    await this.session.send("Page.navigate", { url });
    const start = Date.now();
    while (Date.now() - start < 30000) {
      const ready = await this.evaluate(() => document.readyState).catch(() => "loading");
      if (ready === "interactive" || ready === "complete") {
        this._url = await this.evaluate(() => location.href).catch(() => url);
        return;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`goto timeout ${url}`);
  }
  async _waitFor(selector, timeout = 20000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (await this.evaluate((sel) => document.querySelectorAll(sel).length, selector) > 0) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`waitForSelector timeout: ${selector}`);
  }
  async waitForSelector(selector, opts = {}) {
    await this._waitFor(selector, opts.timeout ?? 20000);
  }
  async waitForURL(re, opts = {}) {
    const rx = re instanceof RegExp ? re : new RegExp(re);
    const start = Date.now();
    const timeout = opts.timeout ?? 15000;
    while (Date.now() - start < timeout) {
      const href = await this.evaluate(() => location.href).catch(() => "");
      this._url = href;
      if (rx.test(href)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`waitForURL timeout: ${re}`);
  }
  async waitForTimeout(ms) { await new Promise((r) => setTimeout(r, ms)); }
  async click(selector) { await this.locator(selector).click(); }
  async route(pattern, handler) {
    const match = (url) => {
      if (typeof pattern === "string") {
        const body = pattern.replace(/^\*\*\//, "").replace(/\*\*/g, ".*").replace(/\*/g, ".*");
        return new RegExp(body).test(url);
      }
      return pattern.test(url);
    };
    this._routes.unshift({ match, handler, pattern });
    await this.session.send("Fetch.enable", {
      patterns: [{ urlPattern: "*", requestStage: "Request" }],
    });
  }
  async unroute(pattern) {
    this._routes = this._routes.filter((r) => r.pattern !== pattern);
    if (!this._routes.length) {
      try { await this.session.send("Fetch.disable"); } catch { /* ignore */ }
    }
  }
  async _onPaused(params) {
    const url = params.request?.url || "";
    for (const route of this._routes) {
      if (!route.match(url)) continue;
      let done = false;
      await route.handler({
        fulfill: async ({ status = 200, contentType = "application/json", body = "" }) => {
          done = true;
          const text = typeof body === "string" ? body : JSON.stringify(body);
          await this.session.send("Fetch.fulfillRequest", {
            requestId: params.requestId,
            responseCode: status,
            responseHeaders: [
              { name: "Content-Type", value: contentType },
              { name: "Access-Control-Allow-Credentials", value: "true" },
            ],
            body: Buffer.from(text).toString("base64"),
          });
        },
      });
      if (done) return;
      break;
    }
    await this.session.send("Fetch.continueRequest", { requestId: params.requestId });
  }
}

export async function launchChromeBrowser() {
  const port = await freePort();
  const userData = mkdtempSync(join(tmpdir(), "pgride-chrome-"));
  const child = spawn(CHROME, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userData}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-sync",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--no-proxy-server",
    "about:blank",
  ], { stdio: "ignore" });
  child.on("error", () => { /* ENOENT etc — surfaced by waitForJson timeout */ });

  let version;
  try {
    version = await waitForJson(`http://127.0.0.1:${port}/json/version`);
  } catch (err) {
    try { child.kill("SIGKILL"); } catch { /* ignore */ }
    throw new Error(`Chrome CDP launch failed (${CHROME}): ${err.message || err}`);
  }
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  const root = new Session(ws, null);
  await root.send("Target.setDiscoverTargets", { discover: true });

  return {
    async newContext() {
      const { targetId } = await root.send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await root.send("Target.attachToTarget", { targetId, flatten: true });
      const session = new Session(ws, sessionId);
      const page = new Page(session);
      await session.send("Page.enable");
      await session.send("Runtime.enable");
      await session.send("Network.enable");
      return {
        async newPage() { return page; },
        async close() {
          try { await root.send("Target.closeTarget", { targetId }); } catch { /* ignore */ }
          session.dispose();
        },
      };
    },
    async close() {
      try { child.kill("SIGKILL"); } catch { /* ignore */ }
      try { root.dispose(); } catch { /* ignore */ }
      try { ws.close(); } catch { /* ignore */ }
      try { rmSync(userData, { recursive: true, force: true }); } catch { /* ignore */ }
    },
    chromePath: CHROME,
  };
}

export async function getChromium() {
  try {
    const pw = await import("playwright");
    return {
      kind: "playwright",
      launch: async (opts) => pw.chromium.launch(opts),
    };
  } catch (err) {
    return {
      kind: "chrome-cdp",
      reason: String(err?.message || err).slice(0, 120),
      launch: async () => launchChromeBrowser(),
      chromePath: CHROME,
    };
  }
}
