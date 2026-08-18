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
  - 注册 agent 工具 `askbetter_generate`（`ctx.tools.register`），用当前会话的
    provider/model 调用 LLM 一次生成 6 份提示词（JSON 输出 + 校验），
    返回 markdown 文本；
  - 通过 `ctx.systemPrompt.section` 注入指令：用户消息以 `/askbetter` 开头时，
    agent 调用该工具并把结果原样展示给用户。
- **Client**（`lib/client.js`）：只在 `/` 菜单里提示 `/askbetter` 用法，
  不拦截回车、无弹窗——消息走正常发送流程。

## 开发与测试

```sh
node --check lib/index.js
node --check lib/client.js
# 同步源码到 profile 安装副本（改代码后执行，host 代码变更需重启 dsh web）
powershell -File sync.ps1
# 浏览器端端到端自动化测试（CDP 驱动 headless Chrome，需本机 Chrome）
node test/cdp-probe.mjs
```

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
