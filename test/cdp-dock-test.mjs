// CDP E2E：验证弹框的折叠卡片 + 场景切换交互
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";

const require = createRequire("C:/Users/zhengby/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/ws/package.json");
const WebSocket = require("ws");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const DEBUG_PORT = 9337;
const PROFILE_DIR = process.env.TEMP + "\\dsh-cdp-dock-" + Date.now();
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

    // 菜单选中路径：输入 "/askbetter" → 菜单出现 → 点候选 → 进入命令模式 → 输入需求 → 回车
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
        const candidates = [...document.querySelectorAll('[role="option"]')];
        const hit = candidates.find((el) => el.textContent.includes('askbetter') && el.children.length <= 2);
        if (hit) {
          hit.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
          hit.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
          hit.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
          return 'mousedown picked: ' + hit.textContent.slice(0, 40);
        }
        return 'no candidate element';
      })()
    `);
    console.log("菜单选中:", picked);
    await sleep(800);
    const afterPick = await cdp.eval(`document.querySelector('textarea') ? document.querySelector('textarea').value : 'no ta'`);
    console.log("选中后 draft:", afterPick.slice(0, 40));

    // 输入需求（用真实输入在 claim 的 draft 末尾追加）并回车
    await cdp.send("Input.insertText", { text: "帮我写这个 Go 函数的单元测试用例" });
    await sleep(300);
    const draftAfterInsert = await cdp.eval(`document.querySelector('textarea') ? document.querySelector('textarea').value : 'no ta'`);
    console.log("插入需求后 draft:", draftAfterInsert.slice(0, 60));
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    console.log("已回车（claim 提交），等待生成（最多 90s）...");

    let dockText = "";
    for (let i = 0; i < 45; i++) {
      await sleep(2000);
      const state = await cdp.eval(`
        (() => {
          const dock = document.querySelector('[data-askbetter-dock]');
          if (!dock) return JSON.stringify({ ready: false });
          const t = dock.textContent;
          const isReady = t.includes('场景：') || t.includes('使用此提示词');
          return JSON.stringify({
            ready: isReady,
            hasScenarioBtn: t.includes('场景：'),
            hasExpand: t.includes('展开完整提示词'),
            hasWhy: t.includes('为什么这么改'),
            hasRecommended: t.includes('推荐'),
            preview: t.slice(0, 220)
          });
        })()
      `);
      const s = JSON.parse(state);
      if (s.ready) { dockText = s.preview; console.log("dock ready:", JSON.stringify(s)); break; }
      if (i % 10 === 0) console.log(`  [${i * 2}s] 生成中...`);
      if (i === 44) dockText = JSON.stringify(s);
    }

    // 场景切换交互
    const scenarioBtn = await cdp.eval(`
      (() => {
        const dock = document.querySelector('[data-askbetter-dock]');
        if (!dock) return 'no dock';
        const btns = [...dock.querySelectorAll('button')];
        const hit = btns.find((b) => b.textContent.includes('场景：'));
        if (!hit) return 'no scenario btn';
        const before = hit.textContent;
        hit.click();
        return 'clicked: ' + before;
      })()
    `);
    console.log("场景切换:", scenarioBtn);
    await sleep(500);
    const after = await cdp.eval(`
      (() => {
        const dock = document.querySelector('[data-askbetter-dock]');
        const btns = [...dock.querySelectorAll('button')];
        const hit = btns.find((b) => b.textContent.includes('场景：'));
        return hit ? hit.textContent : 'no btn';
      })()
    `);
    console.log("切换后场景:", after);

    // 卡片展开交互
    const expand = await cdp.eval(`
      (() => {
        const dock = document.querySelector('[data-askbetter-dock]');
        const expandEl = [...dock.querySelectorAll('*')].find((el) => el.children.length === 0 && el.textContent.includes('展开完整提示词'));
        if (!expandEl) return 'no expand el';
        expandEl.click();
        return 'clicked expand';
      })()
    `);
    console.log("展开:", expand);
    await sleep(500);
    const expanded = await cdp.eval(`
      (() => {
        const dock = document.querySelector('[data-askbetter-dock]');
        return JSON.stringify({ hasCollapse: dock.textContent.includes('收起'), pre: dock.querySelector('pre') !== null });
      })()
    `);
    console.log("展开后:", expanded);

    console.log("console 错误:", cdp.consoleErr.length ? cdp.consoleErr.slice(0, 5) : "无");
    chrome.kill();
  } catch (err) {
    console.error("失败:", err.message);
    chrome.kill();
    process.exit(1);
  }
}
main();
