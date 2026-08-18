// V0.3a 上下文感知验证：调 API 生成，检查 prompt 是否符合上下文处理规则
// 用法：node test/v03a-check.mjs （需 host 已重启加载新提示词）
import { createRequire } from "node:module";

const req = createRequire("file:///C:/Users/zhengby/dsh-askbetter/test/v03a-check.mjs");

async function rpc(method, payload) {
  const res = await fetch("http://127.0.0.1:3080/api/" + method, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "client-request", rpcId: "v" + Date.now(), method, payload: { args: payload } })
  });
  const data = await res.json();
  if (!data.result || !data.result.ok) throw new Error(method + " failed: " + JSON.stringify(data.result?.error).slice(0, 300));
  return data.result.value;
}

let passed = 0;
let failed = 0;
function check(cond, name) {
  if (cond) { passed++; console.log("  ✓", name); }
  else { failed++; console.log("  ✗ FAIL:", name); }
}

const sessions = await rpc("session.list", {});
const sid = sessions.items[0]?.sessionId;
if (!sid) { console.log("✗ 无会话"); process.exit(1); }

// 用例 1：带代码块的需求 → prompt 应保留代码/引导 AI 先看代码
console.log("== 用例 1：带代码需求 ==");
const c1 = await rpc("askBetter/generate", {
  agentId: sid,
  request: "```go\nfunc main() { for { go leak() } }\n```\n这段代码为什么内存泄漏"
});
check(c1.length >= 4, `生成 ${c1.length} 张卡`);
const allPrompt1 = c1.map((x) => x.prompt).join("\n");
check(allPrompt1.includes("代码"), "prompt 提到代码上下文");
check(/先.{0,20}(看|分析|查看)/.test(allPrompt1), "prompt 引导 AI 先看代码");

// 用例 2：缺上下文 → prompt 引导用户粘贴报错/复现
console.log("== 用例 2：缺上下文需求 ==");
const c2 = await rpc("askBetter/generate", {
  agentId: sid,
  request: "帮我看看这个报错，程序起不来"
});
check(c2.length >= 4, `生成 ${c2.length} 张卡`);
const allPrompt2 = c2.map((x) => x.prompt).join("\n");
check(/粘贴/.test(allPrompt2) || /提供/.test(allPrompt2), "prompt 引导用户补充信息（粘贴/提供）");
check(/报错/.test(allPrompt2), "prompt 提到报错");
check(/复现|日志|代码/.test(allPrompt2), "prompt 提到复现/日志/代码等上下文");

console.log(`\nV0.3a 结果: ${passed} 通过, ${failed} 失败`);
process.exit(failed > 0 ? 1 : 0);
