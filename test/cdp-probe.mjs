/**
 * dsh-askbetter CDP 深度探测：模块加载、fetch 拦截、进入会话、输入 /askbetter。
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";

const require = createRequire("C:/Users/zhengby/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/ws/package.json");
const WebSocket = require("ws");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const GUI = "http://127.0.0.1:3080/";
const DEBUG_PORT = 9334;
const PROFILE_DIR = process.env.TEMP + "\\dsh-cdp-profile2-" + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fetchJson(url, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try { resolve(JSON.parse(data)); } catch (e) { reject(new Error("bad json: " + data.slice(0, 150))); }
      });
    });
    req.on("error", reject);
    req.end();
  });
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.consoleLines = [];
    this.requests = [];
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
      } else if (msg.method === "Runtime.consoleAPICalled") {
        const args = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        const level = msg.params.type;
        this.consoleLines.push(`[console.${level}] ${args}`);
        if (level === "error") console.log("  CONSOLE-ERROR:", args.slice(0, 600));
      } else if (msg.method === "Runtime.exceptionThrown") {
        const d = msg.params.exceptionDetails;
        const text = d.exception?.description ?? d.text ?? "";
        console.log("  PAGE-EXCEPTION:", text.slice(0, 800));
        this.consoleLines.push(`[exception] ${text}`);
      } else if (msg.method === "Network.requestWillBeSent") {
        const u = msg.params.request.url;
        if (/askbetter|typert|api\//i.test(u)) {
          this.requests.push(u);
          console.log("  REQ:", u.slice(0, 300));
        }
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("eval exception: " + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
    return r.result?.value;
  }
}

async function main() {
  console.log("== 启动 Chrome ==");
  const chrome = spawn(CHROME, [
    "--headless=new", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${PROFILE_DIR}`,
    "--no-first-run", "--disable-gpu", "--window-size=1400,900", "about:blank"
  ], { stdio: "ignore" });

  try {
    let targets = null;
    for (let i = 0; i < 30; i++) { await sleep(500); try { targets = await fetchJson(`http://127.0.0.1:${DEBUG_PORT}/json`); break; } catch { /* retry */ } }
    if (!targets) throw new Error("CDP 端口未就绪");

    const tab = await fetchJson(`http://127.0.0.1:${DEBUG_PORT}/json/new?about:blank`, "PUT");
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
    const cdp = new CDP(ws);
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Log.enable");
    await cdp.send("Page.enable");

    console.log("== 导航 ==");
    await cdp.send("Page.navigate", { url: GUI });
    await sleep(12000);

    // 1. 模块加载状态
    const mods = await cdp.eval(`
      (() => {
        const m = window.__DSH_MODULES__;
        if (!m) return 'no __DSH_MODULES__';
        const keys = [];
        for (const k of Object.keys(m)) keys.push(k);
        return JSON.stringify({
          count: keys.length,
          hasAskbetter: keys.some(k => k.includes('askbetter')),
          hasAtFile: keys.some(k => k.includes('at-file') || k.includes('atFile')),
          sample: keys.slice(0, 30)
        });
      })()
    `);
    console.log("== __DSH_MODULES__:", mods);

    // 2. DOM 结构（找会话入口）
    const dom = await cdp.eval(`
      (() => {
        const btns = [...document.querySelectorAll('button, [role="button"], a')].map(b => (b.textContent || b.title || '').trim()).filter(t => t && t.length < 30);
        const ta = document.querySelector('textarea');
        return JSON.stringify({ buttons: [...new Set(btns)].slice(0, 40), hasTextarea: !!ta, bodyText: document.body.innerText.slice(0, 300) });
      })()
    `);
    console.log("== DOM:", dom);

    // 3. 尝试点击新建会话按钮（关键词）
    const clicked = await cdp.eval(`
      (() => {
        const candidates = [...document.querySelectorAll('button, [role="button"], a')];
        const hit = candidates.find(b => {
          const t = ((b.textContent || '') + ' ' + (b.title || '') + ' ' + (b.getAttribute('aria-label') || '')).toLowerCase();
          return /新会话|新建|new session|新对话/.test(t);
        });
        if (hit) { hit.click(); return 'clicked: ' + (hit.textContent || hit.title || 'button'); }
        // 没有新建按钮：尝试点击第一个会话卡片
        const card = document.querySelector('[data-session-id], [role="listitem"], .session-row, [class*="session"]');
        if (card) { card.click(); return 'clicked session card: ' + (card.textContent || '').trim().slice(0, 40); }
        return 'no clickable session found';
      })()
    `);
    console.log("== 点击:", clicked);
    await sleep(4000);

    const dom2 = await cdp.eval(`
      (() => {
        const ta = document.querySelector('textarea');
        return JSON.stringify({ hasTextarea: !!ta, bodyText: document.body.innerText.slice(0, 200) });
      })()
    `);
    console.log("== 点击后:", dom2);

    // 4. 输入 /askbetter
    const typed = await cdp.eval(`
      (() => {
        const ta = document.querySelector('textarea');
        if (!ta) return 'no textarea';
        ta.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, '/askbetter 我想策划一个年会');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        return 'typed: ' + ta.value;
      })()
    `);
    console.log("== 输入:", typed);
    await sleep(1000);

    // 5. 回车
    await cdp.eval(`
      (() => {
        const ta = document.querySelector('textarea');
        if (!ta) return;
        ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        ta.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      })()
    `);
    console.log("== 已回车，等待生成 ==");
    await sleep(20000);

    const result = await cdp.eval(`
      (() => {
        const dock = document.querySelector('[data-askbetter-dock]');
        return JSON.stringify({
          dockExists: !!dock,
          dockText: dock ? dock.textContent.slice(0, 800) : '',
          draft: document.querySelector('textarea')?.value ?? ''
        });
      })()
    `);
    console.log("== 结果:", result);

    // 6. fetch 请求汇总
    console.log("== askbetter/typert 相关请求 ==");
    for (const u of cdp.requests.slice(0, 20)) console.log("  ", u.slice(0, 300));

    // 7. console 汇总
    console.log("== console 错误 ==");
    for (const l of cdp.consoleLines.filter(l => /error|fail|askbetter/i.test(l)).slice(0, 30)) console.log("  ", l.slice(0, 400));

    console.log("== 完成 ==");
    chrome.kill();
  } catch (err) {
    console.error("测试失败:", err.message);
    chrome.kill();
    process.exit(1);
  }
}

main();
