// CDP 快速验证：/ 菜单里 askbetter 的显示
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";

const require = createRequire("C:/Users/zhengby/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/ws/package.json");
const WebSocket = require("ws");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const DEBUG_PORT = 9335;
const PROFILE_DIR = process.env.TEMP + "\\dsh-cdp-menu-" + Date.now();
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
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (p) { this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
        console.log("CONSOLE-ERR:", (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400));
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

    // 找 textarea 并输入 /ask
    const typed = await cdp.eval(`
      (() => {
        const ta = document.querySelector('textarea');
        if (!ta) return 'no textarea';
        ta.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, '/ask');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        return 'typed';
      })()
    `);
    console.log("输入 /ask:", typed);
    await sleep(3000);

    // dump 菜单内容（找包含 askbetter 的区域）
    const menu = await cdp.eval(`
      (() => {
        // 找菜单：包含 askbetter 或命令文本的元素
        const all = [...document.querySelectorAll('*')].filter(el => el.children.length === 0 && el.textContent && el.textContent.includes('askbetter'));
        const texts = all.map(el => el.textContent.trim()).slice(0, 5);
        // 找菜单容器文本
        const menuRoot = [...document.querySelectorAll('[role="listbox"], [class*="menu"], [class*="listbox"], [data-menu]')].map(el => el.textContent.slice(0, 500));
        return JSON.stringify({ askbetterLeaves: texts, menuRoots: menuRoot.slice(0, 3) });
      })()
    `);
    console.log("菜单状态:", menu);

    // dump body 文本（找"正在加载"或说明）
    const body = await cdp.eval(`document.body.innerText.slice(0, 800)`);
    const hasLoading = await cdp.eval(`document.body.innerText.includes('正在加载')`);
    const hasDesc = await cdp.eval(`document.body.innerText.includes('六种提问技巧') || document.body.innerText.includes('question-technique')`);
    console.log("含'正在加载':", hasLoading, "| 含说明文字:", hasDesc);
    console.log("body head:", body.slice(0, 400).replace(/\n/g, ' | '));
    chrome.kill();
  } catch (err) {
    console.error("失败:", err.message);
    chrome.kill();
    process.exit(1);
  }
}
main();
