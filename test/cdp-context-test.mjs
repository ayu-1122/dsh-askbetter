// CDP E2E：验证弹框的上下文识别提示（generating 状态即显示，无需等生成完成）
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";

const require = createRequire("C:/Users/zhengby/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/ws/package.json");
const WebSocket = require("ws");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const DEBUG_PORT = 9338;
const PROFILE_DIR = process.env.TEMP + "\\dsh-cdp-ctx-" + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fetchJson(url, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (e) { reject(new Error("bad json")); } });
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
    this.consoleErr = [];
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        this.consoleErr.push((msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300));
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
  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${PROFILE_DIR}`, "--no-first-run", "--disable-gpu", "--window-size=1400,900", "about:blank"], { stdio: "ignore" });
  try {
    let targets = null;
    for (let i = 0; i < 30; i++) { await sleep(500); try { targets = await fetchJson(`http://127.0.0.1:${DEBUG_PORT}/json`); break; } catch { /* retry */ } }
    const tab = await fetchJson(`http://127.0.0.1:${DEBUG_PORT}/json/new?about:blank`, "PUT");
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
    const cdp = new CDP(ws);
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:3080/" });
    await sleep(12000);

    // 菜单选中 → 输入带代码需求 → 回车
    await cdp.eval(`
      (() => {
        const ta = document.querySelector('textarea');
        if (!ta) return;
        ta.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, '/askbetter');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      })()
    `);
    await sleep(1500);
    const picked = await cdp.eval(`
      (() => {
        const hit = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent.includes('askbetter'));
        if (!hit) return 'no candidate';
        hit.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
        hit.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
        hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        return 'picked';
      })()
    `);
    console.log("菜单选中:", picked);
    await sleep(500);
    await cdp.send("Input.insertText", { text: "panic: runtime error\nfunc main() { var s []int; println(s[0]) }" });
    await sleep(300);
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await sleep(3000);

    const dock = await cdp.eval(`
      (() => {
        const d = document.querySelector('[data-askbetter-dock]');
        if (!d) return JSON.stringify({ exists: false });
        const t = d.textContent;
        return JSON.stringify({
          exists: true,
          hasCtxHint: t.includes('已识别') || t.includes('未检测到'),
          hasCode: t.includes('已识别代码') || t.includes('报错'),
          preview: t.slice(0, 200)
        });
      })()
    `);
    console.log("dock 上下文提示:", dock);

    // 关闭 dock（避免继续生成浪费）
    await cdp.eval(`
      (() => {
        const d = document.querySelector('[data-askbetter-dock]');
        if (!d) return;
        const btns = [...d.querySelectorAll('button')];
        const close = btns.find((b) => b.textContent.includes('关闭'));
        if (close) close.click();
      })()
    `);
    console.log("已关闭 dock");
    console.log("console 错误:", cdp.consoleErr.length ? cdp.consoleErr.slice(0, 3) : "无");
    chrome.kill();
  } catch (err) {
    console.error("失败:", err.message);
    chrome.kill();
    process.exit(1);
  }
}
main();
