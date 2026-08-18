# dsh-askbetter

提示词生成器（DeepSeek Harness Web 插件）。

## 使用

在聊天输入框**直接发送**（回车 = 普通发送，不拦截、可随意编辑）：

```
/askbetter 我想实现一个需求
/askbetter 我想策划一个年会
/askbetter 我该不该先招一个 HR
```

agent 识别到 `/askbetter` 前缀后，会用当前会话的模型生成**多种提问方式**、
**针对该需求定制**的提示词，直接展示在回复里——复制粘贴即可使用。

## 六种提问方式

1. **选定角色再回答** — 让 AI 先选一位该领域顶尖名人专家再回答
2. **追问到 95% 信心** — 让 AI 一次一问地追问，直到 95% 信心再给方案
3. **与 AI 辩论** — 让 AI 扮演反对者攻击你的观点，帮你完善想法
4. **预演失败** — 假设项目失败，让 AI 写"失败复盘文章"
5. **反向提示** — 成品倒推提示词，学习别人的结构与节奏
6. **双层解释法** — 初学者版（洗脚城大爷）+ 深度专业版双版本解释

生成时会把你的需求（场景/目标/对象/背景）写进每份 prompt，而不是机械套模板。

## 原理

- **Host**（`lib/index.js`）：
  - typert remote `askBetter.generate`：客户端命令模式下调用，一次生成 6 份提示词（JSON 输出 + 校验 + 占位符拦截）；
  - agent 工具 `askbetter_generate`：直接发送 `/askbetter 需求` 时 agent 调用并在对话流展示；
  - 系统提示词含：六种提问方式、few-shot 工程示例、每卡 why/scenario、上下文感知（保留代码/引导先看、缺上下文引导补齐）；
  - 通过 `ctx.systemPrompt.section` 注入 agent 指令。
- **Client**（`lib/client.js`）：
  - `/askbetter` 命令模式（占位提示）→ 回车调 remote → 弹框选择；
  - 弹框：卡片折叠/展开、"为什么这么改"、场景自动判断（评分制）+ 可点击切换纠错 + 推荐标记、代码/报错上下文识别提示；
  - 直接输入 `/askbetter 需求` 回车 → 走 agent 工具路径。

## 开发与测试

```sh
# 单元测试（先同步副本）
robocopy lib "C:\Users\zhengby\.dsh\profiles\web\node_modules\dsh-askbetter\lib" /E /NFL /NDL /NJH /NJS
node test/unit.test.mjs          # host 纯函数（validatePrompts/formatCards）
node test/client-unit.test.mjs   # client 纯函数（detectScenario/sortCards/detectContext）
# E2E（CDP 驱动 headless Chrome，需本机 Chrome + 重启后的 host）
node test/cdp-menu-test.mjs
node test/cdp-dock-test.mjs      # 弹框交互（折叠/场景切换）
node test/cdp-context-test.mjs   # 上下文识别提示
node test/cdp-e2e-test.mjs       # agent 工具路径
# V0.3a 上下文感知实测（调 API 生成，检查 prompt 行为）
node test/v03a-check.mjs
```

流程闭环见 `DEVELOPMENT.md`。

## 已知实现要点

- **客户端必须 `$mount` remote contribution**（`ASK_BETTER_REMOTE`），否则
  `ctx.reflect.get("remote.askBetter")` 返回 undefined——这是 typert 客户端
  的显式挂载机制（dsh-at-file 同样做法）。
- **Host 调 LLM 必须用 `createUserMessage`**（`content` 是
  `[{type:"text",text}]` blocks 数组 + `source`），裸字符串 content 会让
  adapter 报错。
- 模型路由优先 `agent.session.requestHeader()?.config`（会话实际路由），
  回退 `agent.options`。

## License

MIT
