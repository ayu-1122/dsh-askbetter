/**
 * dsh-askbetter 客户端单元测试（node 直跑）
 * 用法：
 *   1) 先同步副本：robocopy lib → profile node_modules
 *   2) node test/client-unit.test.mjs
 * 覆盖：detectScenario 关键词判断、sortCards 场景排序（client.js 导出的 __internals）。
 */
import { createRequire } from "node:module";

global.window = { __ModuleLoader__: { load: (m) => { global.__loadedClientModule = m; } } };
const reqRoot = createRequire("C:/Users/zhengby/.dsh/profiles/web/node_modules/dsh-askbetter/lib/client.js");
reqRoot("C:/Users/zhengby/.dsh/profiles/web/node_modules/dsh-askbetter/lib/client.js");
const m = global.__loadedClientModule;
if (!m) {
  console.log("✗ 未加载 client 模块（先同步副本）");
  process.exit(1);
}
const req = reqRoot;
const mod = m.factory((name) => req(name));

const internals = mod.__internals;
if (!internals || typeof internals.detectScenario !== "function" || typeof internals.sortCards !== "function" || typeof internals.detectContext !== "function") {
  console.log("✗ client 未导出 __internals（detectScenario/sortCards/detectContext）——测试预期为红，等待实现");
  process.exit(2);
}
const { detectScenario, sortCards, detectContext } = internals;

let passed = 0;
let failed = 0;
function assert(cond, name) {
  if (cond) { passed++; console.log("  ✓", name); }
  else { failed++; console.log("  ✗ FAIL:", name); }
}

// ---- detectScenario ----
assert(detectScenario("帮我看看这段 Go 代码为什么内存泄漏，怎么定位") === "开发", "含'代码'→开发");
assert(detectScenario("这个接口的并发问题怎么排查") === "开发", "含'接口/并发'→开发");
assert(detectScenario("帮我写这个函数的单元测试用例，覆盖边界") === "测试", "含'测试/边界'→测试");
assert(detectScenario("这个 bug 怎么复现，写个回归用例") === "测试", "含'bug/复现/回归'→测试");
assert(detectScenario("帮我评审一下这个产品需求，列验收标准") === "产品", "含'产品/需求/验收'→产品");
assert(detectScenario("帮我写一份年会策划方案") === "通用", "无场景关键词→通用");
assert(detectScenario("") === "通用", "空文本→通用");

// ---- sortCards：匹配场景排前，其余保持原序 ----
const cards = [
  { id: 1, name: "A", scenario: "开发" },
  { id: 2, name: "B", scenario: "通用" },
  { id: 3, name: "C", scenario: "测试" },
  { id: 4, name: "D", scenario: "开发" }
];
const sorted = sortCards(cards, "开发");
assert(sorted[0].name === "A" && sorted[1].name === "D", "开发场景：匹配卡排最前（保持原序）");
assert(sorted.length === 4, "排序后数量不变");

const sortedTest = sortCards(cards, "测试");
assert(sortedTest[0].name === "C", "测试场景：C 排最前");

const sortedGeneral = sortCards(cards, "通用");
assert(sortedGeneral[0].name === "B", "通用场景：B 排最前");

// 稳定性：同组内保持原顺序
const cards2 = [
  { id: 1, name: "X", scenario: "产品" },
  { id: 2, name: "Y", scenario: "开发" },
  { id: 3, name: "Z", scenario: "产品" }
];
const s2 = sortCards(cards2, "产品");
assert(s2.map((c) => c.name).join("") === "XZY", "同组内保持原序（X 在 Z 前）");

// ---- detectContext ----
{
  const c1 = detectContext("```go\nfunc main() {}\n```\n这段代码为什么慢");
  assert(c1.hasCode === true, "代码围栏→hasCode");
  const c2 = detectContext("    func main() {\n        fmt.Println(x)\n    }");
  assert(c2.hasCode === true, "缩进代码→hasCode");
  const c3 = detectContext("panic: runtime error: index out of range");
  assert(c3.hasError === true, "panic/error→hasError");
  const c4 = detectContext("程序报错了，一直崩溃，帮我看看");
  assert(c4.hasError === true, "中文报错→hasError");
  const c5 = detectContext("帮我写一个年会策划方案");
  assert(c5.hasCode === false && c5.hasError === false, "普通需求→无上下文");
}

console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
if (failed > 0) process.exit(1);
