<div align="center">

# 🔧 askbetter

**把模糊需求变成多种高质量的工程化提问** —— 面向开发 / 测试 / 产品工程师的 DSH Web 插件

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-v0.3.0-9cf.svg)](https://github.com/ayu-1122/dsh-askbetter)
[![Platform](https://img.shields.io/badge/platform-DSH%20Web-important.svg)]()
[![Status](https://img.shields.io/badge/status-active-success.svg)]()

</div>

---

## ✨ 特性

- 🧠 **六种提问方式** — 选定角色再回答 / 追问到95%信心 / 与AI辩论 / 预演失败 / 反向提示 / 双层解释法
- 🎯 **场景智能** — 自动识别需求属于开发 / 测试 / 产品场景，推荐最适配的提问方式并标记「推荐」；判断错了可点击切换纠错
- 🛠 **上下文感知** — 识别粘贴的代码 / 报错，生成时保留上下文并引导 AI「先看代码再分析」；缺上下文时自动引导补齐
- 📋 **弹框选择** — 卡片默认折叠、点开看完整提示词，每份附「为什么这么改」，一键插入输入框
- 🔄 **双通道** — 菜单选中走弹框选择；直接发送 `/askbetter 需求` 走 agent 工具，在对话流展示

## 🚀 使用

在聊天输入框直接输入（回车 = 普通发送，可随意编辑）：

```text
/askbetter 帮我写这个 Go 函数的单元测试用例
/askbetter 帮我看看这个报错，程序起不来
/askbetter 帮我评审一下这个产品需求
/askbetter 帮我理解一下 goroutine 和 channel
```

**菜单方式**：输入 `/askbetter` 后从 `/` 菜单选中，输入框出现占位提示 → 回车 → 弹框选择。
**直接方式**：`/askbetter 需求` 完整输入后回车，agent 识别前缀并生成。

> 生成约需 30-60 秒（一次生成 6 份完整提示词）。

## 📚 六种提问方式

| # | 方式 | 适用 |
|---|---|---|
| 1 | **选定角色再回答** | 想让领域顶尖专家直接给方案 |
| 2 | **追问到 95% 信心** | 需求模糊，让 AI 先澄清再给方案 |
| 3 | **与 AI 辩论** | 已有观点，让反对者帮你完善 |
| 4 | **预演失败** | 想提前看到项目失败的教训 |
| 5 | **反向提示** | 从成品反推可复现的提示词 |
| 6 | **双层解释法** | 概念既讲给小白又讲给专业人群 |

## 📦 安装（DSH Web profile）

1. 将仓库加入 `~/.dsh/profiles/web/package.json`：

   ```json
   {
     "dependencies": {
       "dsh-askbetter": "github:ayu-1122/dsh-askbetter"
     },
     "dsh": { "profile": { "bundles": ["dsh-askbetter"] } }
   }
   ```

2. 安装依赖并重启：

   ```sh
   cd ~/.dsh/profiles/web && pnpm install
   dsh web
   ```

## 🏗 原理

| 层 | 职责 |
|---|---|
| **Host** `lib/index.js` | typert remote `askBetter.generate`（弹框用）+ agent 工具 `askbetter_generate`（对话流用），共享一套生成逻辑：LLM 一次输出 6 份结构化提示词（JSON），含每份的 `why`（为什么这么改）与 `scenario`（适配场景）；系统提示词内置六种提问方式、few-shot 工程示例、上下文感知规则、占位符拦截 |
| **Client** `lib/client.js` | `/askbetter` 命令模式（占位提示）→ 回车调 remote → 弹框：场景判断（评分制）+ 可切换纠错 + 推荐标记、卡片折叠/展开、代码/报错上下文识别提示、`setDraft` 插入输入框 |

## 🧪 开发与测试

```sh
# 同步副本（host 代码变更需重启 dsh web）
robocopy lib "C:\Users\zhengby\.dsh\profiles\web\node_modules\dsh-askbetter\lib" /E /NFL /NDL /NJH /NJS

# 单元测试
node test/unit.test.mjs            # host：validatePrompts / formatCards
node test/client-unit.test.mjs     # client：detectScenario / sortCards / detectContext

# E2E（CDP 驱动 headless Chrome，需本机 Chrome）
node test/cdp-menu-test.mjs        # 菜单与占位提示
node test/cdp-dock-test.mjs        # 弹框交互（折叠/场景切换）
node test/cdp-context-test.mjs     # 上下文识别提示
node test/cdp-e2e-test.mjs         # agent 工具路径

# API 实测（上下文感知生成质量）
node test/v03a-check.mjs
```

开发流程闭环（TDD → E2E → 产品评审 → 迭代 → 回顾）见 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 🗺 路线图

- ✅ **V0.2** 生成质量（few-shot / why / scenario）+ 场景预选
- ✅ **V0.3** 上下文工程化（上下文感知提示词 + 代码/报错识别）
- ⬜ **V0.4** 模板库 + 版本管理 + 采纳率采集
- ⬜ **V0.5** 按场景数据驱动推荐 + 团队共享

## 📄 License

[MIT](LICENSE) © [ayu-1122](https://github.com/ayu-1122)
