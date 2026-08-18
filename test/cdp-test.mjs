/**
 * dsh-askbetter 自动化验证脚本（CDP 驱动真实 Chrome）
 *
 * 启动 headless Chrome 连接 dsh web GUI，加载页面、监听 console/网络错误、
 * 注入 JS 检查 remote 服务与 slash 源、模拟输入 /askbetter 并抓取结果。
 *
 * 用法：node test/cdp-test.mjs
 * 依赖：本机 Chrome + node 的 ws（从 dsh 安装的 node_modules 解析）
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import http from "node:http";

const require = createRequire("C:/Users/zhengby/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/ws/package.json");
const WebSocket = require("ws");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const GUI = "http://127.0.0.1:3080/";
const DEBUG_PORT = 9333;
const PROFILE_DIR = process.env.TEMP + "\\dsh-cdp-profile-" + Date.now();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fetchJson(url, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error("bad json from " + url + ": " + data.slice(0, 200)));
        }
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
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
        }
      } else if (msg.method === "Runtime.consoleAPICalled") {
        const args = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        const level = msg.params.type;
        this.consoleLines.push(`[console.${level}] ${args}`);
        if (level === "error" || level === "warning") {
          console.log(`  ${level.toUpperCase()}: ${args.slice(0, 500)}`);
        }
      } else if (msg.method === "Runtime.exceptionThrown") {
        const d = msg.params.exceptionDetails;
        const text = d.exception?.description ?? d.text ?? "";
        console.log("  PAGE-EXCEPTION:", text.slice(0, 800));
        this.consoleLines.push(`[exception] ${text}`);
      } else if (msg.method === "Log.entryAdded") {
        const e = msg.params.entry;
        if (e.level === "error") {
          console.log("  LOG-ERROR:", e.text.slice(0, 500));
          this.consoleLines.push(`[log.error] ${e.text}`);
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
    const r = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (r.exceptionDetails) {
      throw new Error("eval exception: " + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text));
    }
    return r.result?.value;
  }
}

async function main() {
  // 1. 启动 headless Chrome
  console.log("== 启动 headless Chrome ==");
  const chrome = spawn(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${PROFILE_DIR}`,
    "--no-first-run",
    "--disable-gpu",
    "--window-size=1400,900",
    "about:blank"
  ], { stdio: "ignore" });

  try {
    // 2. 等调试端口
    let targets = null;
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      try {
        targets = await fetchJson(`http://127.0.0.1:${DEBUG_PORT}/json`);
        break;
      } catch { /* retry */ }
    }
    if (!targets) throw new Error("Chrome CDP 端口未就绪");
    console.log("== Chrome 就绪，targets:", targets.length);

    // 3. 创建新 tab 并连接
    const tab = await fetchJson(`http://127.0.0.1:${DEBUG_PORT}/json/new?about:blank`, "PUT");
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.on("open", resolve);
      ws.on("error", reject);
    });
    const cdp = new CDP(ws);
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");
    await cdp.send("Page.enable");

    // 4. 导航到 GUI
    console.log("== 导航到 GUI ==");
    await cdp.send("Page.navigate", { url: GUI });
    await sleep(4000); // 等待加载

    // 5. 检查页面状态
    const boot = await cdp.eval(`typeof window.__DSH_BOOT__ !== 'undefined'`);
    console.log("== window.__DSH_BOOT__ 存在:", boot);

    const hasModule = await cdp.eval(`typeof window.__ModuleLoader__ !== 'undefined'`);
    console.log("== __ModuleLoader__ 存在:", hasModule);

    // 6. 尝试从页面运行时探测 remote.askBetter（通过 window 暴露的调试钩子？先探测）
    // 页面内部 ctx 不在 window 上，先看 boot manifest 里的模块清单
    const manifestInfo = await cdp.eval(`
      (() => {
        const boot = window.__DSH_BOOT__;
        if (!boot) return 'no boot';
        return JSON.stringify({
          entries: (boot.entries ?? []).length,
          hasAskbetter: JSON.stringify(boot.entries ?? []).includes('dsh-askbetter'),
          hasAtFile: JSON.stringify(boot.entries ?? []).includes('dsh-at-file')
        });
      })()
    `);
    console.log("== boot manifest:", manifestInfo);

    // 7. 等更多时间（client 连接 host、插件 apply）
    await sleep(6000);
    console.log("== 等待 6s 后 console 累计 ==");
    console.log("console lines so far:", cdp.consoleLines.length);
    for (const line of cdp.consoleLines.slice(0, 30)) console.log("   ", line.slice(0, 300));

    // 8. 在页面里搜索 reflect 相关全局（dsh 可能暴露调试钩子）
    const globals = await cdp.eval(`
      (() => {
        const out = [];
        for (const k of Object.getOwnPropertyNames(window)) {
          if (/dsh|DSH|reflect|remote|module/i.test(k)) out.push(k);
        }
        return out.join(',');
      })()
    `);
    console.log("== dsh 相关全局:", globals);

    // 9. 模拟输入 /askbetter（聚焦输入框并输入文本）
    const typed = await cdp.eval(`
      (() => {
        const ta = document.querySelector('textarea');
        if (!ta) return 'no textarea';
        ta.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, '/askbetter 我想策划一个年会');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        return 'typed, draft=' + ta.value;
      })()
    `);
    console.log("== 模拟输入:", typed);
    await sleep(1500);

    // 10. 按回车（keydown Enter）
    const enter = await cdp.eval(`
      (() => {
        const ta = document.querySelector('textarea');
        if (!ta) return 'no textarea';
        const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
        const dispatched = ta.dispatchEvent(new KeyboardEvent('keydown', opts));
        const dispatchedUp = ta.dispatchEvent(new KeyboardEvent('keyup', opts));
        return 'keydown dispatched:' + dispatched + ', up:' + dispatchedUp;
      })()
    `);
    console.log("== 回车:", enter);

    // 11. 等待生成（LLM 需要时间）
    await sleep(15000);

    // 12. 检查结果卡片 / 错误
    const result = await cdp.eval(`
      (() => {
        const dock = document.querySelector('[data-askbetter-dock]');
        const text = dock ? dock.textContent : '';
        return JSON.stringify({
          dockExists: !!dock,
          dockText: text.slice(0, 500),
          draft: document.querySelector('textarea')?.value ?? ''
        });
      })()
    `);
    console.log("== 生成结果:", result);

    // 13. 汇总 console
    console.log("== 最终 console 错误 ==");
    const errors = cdp.consoleLines.filter((l) => l.includes("error") || l.includes("FAIL") || l.includes("failed"));
    for (const e of errors.slice(0, 40)) console.log("   ", e.slice(0, 400));
    console.log("== 完成 ==");
    chrome.kill();
  } catch (err) {
    console.error("测试失败:", err.message);
    chrome.kill();
    process.exit(1);
  }
}

main();
