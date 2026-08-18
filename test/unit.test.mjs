/**
 * dsh-askbetter 单元测试（node 直跑，不依赖浏览器/host）
 * 用法：
 *   1) 先同步副本：robocopy lib → profile node_modules（或手动）
 *   2) node test/unit.test.mjs
 * 测试对象是部署副本（profile node_modules\dsh-askbetter\lib\index.js），
 * 保证测的就是实际运行的代码；副本依赖（zod 等）在 profile node_modules 可解析。
 */
import { validatePrompts, formatCards } from "file:///C:/Users/zhengby/.dsh/profiles/web/node_modules/dsh-askbetter/lib/index.js";

let passed = 0;
let failed = 0;

function assert(cond, name) {
  if (cond) {
    passed++;
    console.log("  ✓", name);
  } else {
    failed++;
    console.log("  ✗ FAIL:", name);
  }
}

// ---- 1. 模型输出含 why/scenario → 原样保留 ----
{
  const input = `{"prompts":[
    {"id":1,"name":"选定角色再回答","description":"让Go专家解答","why":"补充了具体场景与输出要求","scenario":"开发","prompt":"完整提示词内容A"},
    {"id":2,"name":"追问到95%信心","description":"澄清需求","why":"先澄清再给方案","scenario":"产品","prompt":"完整提示词内容B"}
  ]}`;
  const cards = validatePrompts(input);
  assert(cards.length === 2, "含 why/scenario：解析出 2 张卡");
  assert(cards[0].why === "补充了具体场景与输出要求", "why 字段保留");
  assert(cards[0].scenario === "开发", "scenario 字段保留");
  assert(cards[1].scenario === "产品", "第二个 scenario 保留");
}

// ---- 2. 模型未输出 why/scenario → why 回退 description、scenario 默认通用 ----
{
  const input = `{"prompts":[
    {"id":1,"name":"与AI辩论","description":"反对者视角拷问方案","prompt":"完整内容X"}
  ]}`;
  const cards = validatePrompts(input);
  assert(cards.length === 1, "无 why/scenario：解析出 1 张卡");
  assert(cards[0].why === "反对者视角拷问方案", "why 回退到 description");
  assert(cards[0].scenario === "通用", "scenario 默认通用");
}

// ---- 3. 非法 scenario 值 → 归一为通用 ----
{
  const input = `{"prompts":[{"id":1,"name":"A","description":"d","scenario":"运维","prompt":"完整内容"}]}`;
  const cards = validatePrompts(input);
  assert(cards[0].scenario === "通用", "非法 scenario 归一为通用");
}

// ---- 4. 占位符 prompt → 过滤并报错 ----
{
  const input = `{"prompts":[{"id":1,"name":"A","description":"d","prompt":"（此处不应出现内容）"}]}`;
  let threw = false;
  try {
    validatePrompts(input);
  } catch (e) {
    threw = e.message.includes("占位符");
  }
  assert(threw, "占位符 prompt 被拦截并提示重试");
}

// ---- 5. JSON 容错：代码围栏 ----
{
  const input = "```json\n{\"prompts\":[{\"id\":1,\"name\":\"A\",\"description\":\"d\",\"prompt\":\"完整内容\"}]}\n```";
  const cards = validatePrompts(input);
  assert(cards.length === 1 && cards[0].prompt === "完整内容", "剥离 ```json 代码围栏");
}

// ---- 6. 无效 JSON → 报错 ----
{
  let threw = false;
  try {
    validatePrompts("not json at all");
  } catch (e) {
    threw = e.message.includes("不是有效 JSON");
  }
  assert(threw, "无效 JSON 报错提示");
}

// ---- 7. formatCards 生成 markdown 含标题/说明/prompt ----
{
  const md = formatCards([{ id: 1, name: "选定角色再回答", description: "适用说明", why: "原因", scenario: "开发", prompt: "完整提示词" }]);
  assert(md.includes("### 1. 选定角色再回答"), "formatCards 含标题");
  assert(md.includes("完整提示词"), "formatCards 含 prompt 内容");
  assert(md.includes("适用说明"), "formatCards 含 description");
}

console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
if (failed > 0) process.exit(1);
