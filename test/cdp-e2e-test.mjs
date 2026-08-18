// CDP 端到端验证：新建会话 → 发送 /askbetter → 检查 agent 是否调用工具生成提示词
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";

const require = createRequire("C:/Users/zhengby/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/ws/package.json");
const WebSocket = require("ws");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const DEBUG_PORT = 9336;
const PROFILE_DIR = process.env.TEMP + "\\dsh-cdp-e2e-" + Date.now();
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
        const t = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300);
        this.consoleErr.push(t);
        console.log("CONSOLE-ERR:", t);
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

    // 新建会话
    const clicked = await cdp.eval(`
      (() => {
        const btns = [...document.querySelectorAll('button, [role="button"], a')];
        const hit = btns.find(b => ((b.textContent || '') + (b.title || '') + (b.getAttribute('aria-label') || '')).includes('新会话'));
        if (hit) { hit.click(); return 'clicked 新会话'; }
        return 'no 新会话 button';
      })()
    `);
    console.log("新建会话:", clicked);
    await sleep(4000);

    // 发送 /askbetter
    const typed = await cdp.eval(`
      (() => {
        const ta = document.querySelector('textarea');
        if (!ta) return 'no textarea';
        ta.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, '/askbetter 我想优化一下这个插件');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        return 'typed: ' + ta.value;
      })()
    `);
    console.log("输入:", typed);
    await sleep(800);
    await cdp.eval(`
      (() => {
        const ta = document.querySelector('textarea');
        if (!ta) return;
        ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        ta.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      })()
    `);
    console.log("已回车，等待 agent 响应（最多 90s）...");

    // 轮询消息流：找工具调用记录或生成结果
    let final = "";
    for (let i = 0; i < 45; i++) {
      await sleep(2000);
      const state = await cdp.eval(`
        (() => {
          const body = document.body.innerText;
          return JSON.stringify({
            hasAskbetterTool: body.includes('askbetter_generate'),
            hasGenResult: body.includes('### 1.') || body.includes('选定角色再回答') || body.includes('方式 1') || body.includes('1. 选定角色'),
            hasLoading: body.includes('正在思考') || body.includes('正在加载') || body.includes('思考中'),
            snippet: body.slice(0, 600)
          });
        })()
      `);
      const s = JSON.parse(state);
      if (i % 5 === 0 || s.hasAskbetterTool || s.hasGenResult) {
        console.log(`  [${i * 2}s] tool=${s.hasAskbetterTool} result=${s.hasGenResult} loading=${s.hasLoading}`);
        if (s.hasGenResult) { final = s.snippet; break; }
      }
      if (s.hasAskbetterTool) console.log("  → agent 调用了 askbetter_generate 工具");
      if (i === 44) final = s.snippet;
    }
    console.log("=== 最终消息流前 600 字 ===");
    console.log(final.replace(/\n/g, " | "));
    console.log("=== console 错误 ===");
    for (const e of cdp.consoleErr.slice(0, 10)) console.log("  ", e);
    chrome.kill();
  } catch (err) {
    console.error("失败:", err.message);
    chrome.kill();
    process.exit(1);
  }
}
main();
