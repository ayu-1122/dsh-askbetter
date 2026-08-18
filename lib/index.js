/**
 * dsh-askbetter — 提示词生成器（Host 端）
 *
 * 提供两个入口，共享同一套生成逻辑（generateCards）：
 * 1. typert remote `askBetter.generate`：客户端在 /askbetter 命令模式下调用，
 *    生成 6 种提问方式的提示词卡片，客户端弹框供用户选择。
 * 2. agent 工具 `askbetter_generate`：用户直接发送 "/askbetter <需求>" 时，
 *    agent 调用该工具并把结果展示在对话里。
 */
import { z } from "zod";
import { BlockAssembler, createUserMessage } from "@deepseek-ai/dsh-llm";
import { defineTool } from "@deepseek-ai/dsh-tools";
import { TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol";

export const name = "dsh-askbetter";
export const inject = ["tools", "systemPrompt", "llm", "typert"];

/** 提问方式生成系统提示词：把用户需求改写成 6 份定制、可直接发送的完整 prompt。 */
const SIX_HEART_SYSTEM = `你是"提示词生成器"。

用户会给出一段需求（可能很模糊）。请按照下面 6 种提问方式，各生成一份【完整、可直接发送、且针对该需求定制】的提示词（prompt）。

【方式 1：选定角色再回答】
机制：让 AI 先选定一位该领域顶尖名人专家，再开始回答。
定制要点：把用户需求涉及的领域/问题用通顺的话写进 prompt 开头。例如需求是"我想策划一个年会"，prompt 开头写成"我想策划一场年会，需要从 0 到 1 的完整方案"，而不是"我想探讨【领域】里的【问题类型】"。

【方式 2：追问到 95% 信心再回答】
机制：让 AI 给出方案前，一次只问一个问题地追问用户，直到它有 95% 的信心理解真实需求和目标，再给方案。
定制要点：把用户的需求完整写进 prompt（含已知背景/约束/目标），并说明"我的情况如下"，让 AI 有针对性地追问缺失信息。

【方式 3：与 AI 辩论】
机制：让 AI 扮演"反对者角色"，从不同角度攻击用户的观点/想法，帮用户完善观点。
定制要点：把用户的观点/想法具体写进 prompt（观点是什么、想完善的原因）。

【方式 4：预演失败】
机制：假设用户的项目/方案最终失败，让 AI 写一篇"失败复盘文章"。
定制要点：把用户的项目/方案具体写进 prompt（项目目标、范围、关键约束），让复盘更有针对性。

【方式 5：反向提示】
机制：针对用户给出的"成品范例"，倒推一个能稳定生成同风格内容的提示词，并说明每句的作用。
定制要点：用户需求是"想反推某个成品"时，把需求写进 prompt；若用户没有给出成品，prompt 里保留"请粘贴成品范例"的引导。

【方式 6：双层解释法】
机制：让 AI 用两个版本解释一个概念：初学者版本（面向"洗脚城的大爷"，用大爷能听懂的大白话）+ 深度专业版本（面向专业人群，不能出现事实错误）。
定制要点：把用户要解释的概念/问题具体写进 prompt。

【改写风格参考】（以下"模糊需求 → 清晰改写"对照是改写风格与信息组织的示范，不是内容模板；实际输出必须针对用户给出的具体需求）：
- 需求："这段代码为什么内存泄漏" → 改写要点：明确语言与场景、要求粘贴代码、给出分析步骤（定位→验证→修复）、指定输出格式。
- 需求："帮我写测试" → 改写要点：指定被测对象（函数/接口）、覆盖正常/边界/异常分支、要求列出用例名+输入+期望输出、标注等价类/边界值依据。
- 需求："这个需求怎么样" → 改写要点：要求补全目标用户/核心诉求/验收标准、分维度评审（可行性/风险/缺口）、给出可执行的下一步。
- 需求："解释一下这个词" → 改写要点：先给一句话结论，再用类比展开，最后给专业定义和反例。
- 需求："这段代码为什么慢"（需求里带代码块）→ 改写要点：把代码块原样保留进 prompt，并在 prompt 中写明"请先查看下面这段代码再分析"，要求给定位方法（profile/pprof）、根因假设、优化建议。
- 需求："帮我看看这个报错"（没贴报错内容）→ 改写要点：prompt 里明确引导"请先粘贴报错信息、相关代码和复现步骤"，再分步分析。

【上下文处理（重要）】
生成每份 prompt 前，先判断用户需求是否携带了上下文（代码、报错、日志、需求详情）：
1. 若需求已含代码/报错/日志（如代码围栏、\"报错\"、\"Error\"、堆栈等）：
   - 改写后的 prompt 必须保留这些上下文，并在 prompt 中写入明确的引导句（必须包含类似\"请先仔细查看下面这段代码/报错，再开始分析\"的字样），明确要求 AI 基于代码/报错作答，不要跳过上下文泛泛而谈。
   - 上下文用清晰的槽位组织，例如：
     \`\`\`go
     <代码>
     \`\`\`
     报错信息：<报错>
2. 若需求明显缺上下文（如\"帮我看看这个报错\"\"这段代码为什么慢\"却没贴代码/报错）：
   - 改写后的 prompt 要写明\"请先粘贴 <代码/报错/日志/复现步骤>，我再给出分析\"，引导用户补齐后再使用。
3. 上下文槽位按场景组织：开发→代码/日志/复现步骤；测试→被测对象/输入输出/边界条件；产品→用户/目标/约束/验收标准。

【输出要求】
1. 六份 prompt 都用中文，完整、可直接发送，不要省略、不要用省略号代替。
2. 【最重要】每份 prompt 必须针对用户的需求定制：
   - 把用户需求的具体内容（场景、目标、对象、背景）用一段自然通顺的话写进 prompt 的对应位置，而不是机械替换占位符、不是逐字照抄通用模板。
   - 用户需求里已有的信息（背景、约束、目标）要在 prompt 里体现；信息不足时，prompt 可以提示 AI 先追问或让 AI 自行补足合理细节。
   - 保留每种方式的核心机制（选角色/追问/辩论/复盘/反推/双版本），措辞按需求自然调整。
   - 面向工程类需求（代码/测试/产品）时，改写要体现工程化：明确上下文槽位（代码、日志、需求描述）、指定输出格式、给出可执行步骤。
3. 每份卡片还要提供：
   - "why"：一句话说明这份 prompt 为什么这样改写（补充了哪些关键信息、调整了什么结构）。
   - "scenario"：这份 prompt 最适配的工程场景，取值只能是"开发"、"测试"、"产品"、"通用"之一。
4. 严格只输出一个 JSON 对象，不要 markdown 代码块、不要任何额外文字。格式：
{"prompts":[{"id":1,"name":"选定角色再回答","description":"一句话说明这份 prompt 的适用场景","why":"为什么这样改写的简短说明","scenario":"开发","prompt":"完整提示词"},{"id":2,"name":"追问到95%信心","description":"…","why":"…","scenario":"产品","prompt":"…"},{"id":3,"name":"与AI辩论","description":"…","why":"…","scenario":"开发","prompt":"…"},{"id":4,"name":"预演失败","description":"…","why":"…","scenario":"通用","prompt":"…"},{"id":5,"name":"反向提示","description":"…","why":"…","scenario":"通用","prompt":"…"},{"id":6,"name":"双层解释法","description":"…","why":"…","scenario":"测试","prompt":"…"}]}
5. 【重要】prompt 字段必须是完整的、可直接发送的实际内容。严禁输出任何占位符、省略号、注释性文字，如"（此处不应出现内容）""（略）""（内容省略）""……"等。如果你无法一次性完整写出全部 6 份，也请逐份完整写完，不要用占位符代替；宁可减少份数（比如 4 份）也要保证每份完整可用。`;

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/** 检测模型输出中的占位/省略模式（说明模型没写完整内容）。 */
const PLACEHOLDER_PATTERN = /此处不应出现|此处省略|内容省略|\(略\)|（略）|^…+$|^\.{3,}$/;

/** 剥离模型常见的 ```json ... ``` 代码围栏。 */
function stripJsonFence(text) {
  const trimmed = text.trim();
  const fence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/);
  return fence !== null ? fence[1].trim() : trimmed;
}

/** 解析并校验模型输出，返回 PromptCard[]。 */
function validatePrompts(text) {
  const cleaned = stripJsonFence(text);
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (error) {
    throw new Error(`askbetter: 模型输出不是有效 JSON（${messageOf(error)}），请重试`);
  }
  const rawList = parsed !== null && typeof parsed === "object" && Array.isArray(parsed.prompts)
    ? parsed.prompts
    : Array.isArray(parsed) ? parsed : void 0;
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error("askbetter: 模型输出缺少 prompts 数组，请重试");
  }
  const cards = rawList
    .filter((item) => item !== null && typeof item === "object"
      && typeof item.name === "string" && item.name.length > 0
      && typeof item.prompt === "string" && item.prompt.length > 0
      && !PLACEHOLDER_PATTERN.test(item.prompt))
    .map((item, index) => {
      const description = typeof item.description === "string" ? item.description : "";
      return {
        id: typeof item.id === "number" ? item.id : index + 1,
        name: item.name,
        description,
        why: typeof item.why === "string" && item.why.length > 0 ? item.why : description,
        scenario: typeof item.scenario === "string" && ["开发", "测试", "产品", "通用"].includes(item.scenario)
          ? item.scenario
          : "通用",
        prompt: item.prompt
      };
    });
  if (cards.length === 0) {
    throw new Error("askbetter: 模型未输出完整的提示词内容（出现了占位符），请重试");
  }
  return cards;
}

/** 用当前会话模型，按多种提问方式为 request 生成提示词卡片。 */
async function generateCards(ctx, agent, raw, signal) {
  const latest = agent.session.requestHeader?.()?.config;
  const target = latest !== void 0 && latest.provider && latest.model
    ? { provider: latest.provider, model: latest.model }
    : agent.options.provider && agent.options.model
      ? { provider: agent.options.provider, model: agent.options.model }
      : void 0;
  if (target === void 0) {
    throw new Error("askbetter: 当前会话未配置模型（provider/model 缺失）");
  }
  const llm = ctx.llm;
  const assembler = new BlockAssembler();
  try {
    for await (const chunk of llm.stream({
      provider: target.provider,
      model: target.model,
      messages: [createUserMessage({
        content: [{ type: "text", text: raw }],
        source: { kind: "plugin", plugin: "dsh-askbetter" }
      })],
      system: SIX_HEART_SYSTEM,
      maxTokens: 10000,
      sessionId: agent.session.id,
      signal
    })) {
      assembler.push(chunk);
    }
  } catch (error) {
    if (signal !== void 0 && signal.aborted) {
      throw new Error("askbetter: 已取消");
    }
    throw new Error(`askbetter: LLM 调用失败（${messageOf(error)}）`);
  }
  const finish = assembler.finish;
  if (finish.kind === "error" || finish.kind === "aborted") {
    const failure = finish.failure;
    const detail = failure !== void 0
      ? `${failure.code ?? "unknown"}: ${failure.message ?? ""}`
      : finish.kind;
    throw new Error(`askbetter: 模型生成中断（${detail}）`);
  }
  const text = assembler.blocks()
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
  if (text.trim().length === 0) {
    throw new Error("askbetter: 模型未返回内容，请重试");
  }
  return validatePrompts(text);
}

/** 把卡片格式化成便于用户复制的 markdown 文本。 */
function formatCards(cards) {
  const parts = cards.map((card) => {
    const lines = [`### ${card.id}. ${card.name}`];
    if (card.description.length > 0) lines.push(`> ${card.description}`);
    lines.push("", card.prompt);
    return lines.join("\n");
  });
  return parts.join("\n\n---\n\n");
}

function apply(ctx) {
  // 指令：告诉 agent 如何处理 "/askbetter <需求>" 消息
  ctx.systemPrompt.section({
    name: "tool:askbetter",
    order: 111,
    text: "当用户消息以 /askbetter 开头（例如“/askbetter 我想实现一个需求”）时：提取“/askbetter”之后的文本作为用户需求，调用 askbetter_generate 工具生成多种提问方式的提示词。工具返回后，把生成的多份完整提示词原样展示给用户（保持完整、不要省略、不要重写、不要改写成你自己的版本），并简单说明用户可直接复制粘贴使用。除生成提示词外不要做其他事情。"
  });

  // 工具：生成多种提问方式的提示词
  ctx.tools.register(defineTool({
    name: "askbetter_generate",
    description: "根据用户需求，生成多种提问方式的提示词（prompt），返回 markdown 文本。",
    parameters: {
      request: {
        type: "string",
        required: true,
        description: "用户需求文本，例如：我想实现一个需求"
      }
    },
    output: {
      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          content: {
            type: "string",
            required: true
          }
        }
      },
      render: (_args, value) => [{
        type: "text",
        text: value.content
      }]
    },
    timeoutMs: 120000,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const request = args !== null && typeof args === "object" && typeof args.request === "string"
        ? args.request.trim()
        : "";
      if (request.length === 0) {
        throw new Error("askbetter: 需求不能为空，请在 /askbetter 后描述你想要什么");
      }
      const agent = exec.agent;
      if (agent === void 0) {
        throw new Error("askbetter: 缺少 agent 上下文");
      }
      const cards = await generateCards(ctx, agent, request, exec.signal);
      return { content: formatCards(cards) };
    }
  }), "dsh-askbetter: tool");

  // remote：客户端 /askbetter 命令模式调用的生成服务（返回结构化卡片供弹框选择）
  new AskBetterRuntime(ctx);
  ctx.effect(() => {
    const dispose = ctx.typert.register(TYPERT_MANIFEST);
    return () => {
      void dispose();
    };
  }, "dsh-askbetter: typert manifest");
}

export { apply };

/**
 * Typert remote service：注册为 `askBetter` wire 命名空间。
 * 客户端 claim submit 时调用 generate，返回 PromptCard[] 供弹框选择。
 */
class AskBetterRuntime extends TypertRemoteService {
  constructor(ctx) {
    super(ctx, "askBetter");
  }

  /**
   * @param agent - 发起会话的 agent（lookup 参数）。
   * @param request - 用户需求文本。
   * @param signal - 取消信号。
   */
  async generate(agent, request, signal) {
    const raw = typeof request === "string" ? request.trim() : "";
    if (raw.length === 0) {
      throw new Error("askbetter: 需求不能为空");
    }
    if (agent === void 0) {
      throw new Error("askbetter: 缺少 agent 上下文");
    }
    return generateCards(this.ctx, agent, raw, signal);
  }
}

const requestSchema = z.string().min(1, "需求不能为空");

const promptCardSchema = z.object({
  id: z.number(),
  name: z.string().min(1),
  description: z.string(),
  why: z.string(),
  scenario: z.string(),
  prompt: z.string().min(1)
});

const TYPERT_MANIFEST = {
  package: "dsh-askbetter",
  face: "host",
  schemas: [],
  model: {
    services: [
      {
        key: "askBetter",
        exportName: "AskBetterRuntime",
        description: "提示词生成：为需求生成多种提问方式的提示词卡片。",
        tags: [],
        members: [
          {
            kind: "method",
            name: "generate",
            signature: "generate(agent: Agent, request: string, signal: AbortSignal): Promise<readonly PromptCard[]>"
          }
        ],
        types: []
      }
    ],
    events: [],
    objects: []
  },
  invocations: [
    {
      id: "dsh-askbetter#askBetter/generate",
      service: "askBetter",
      namespace: "askBetter",
      method: "generate",
      invocation: { kind: "direct" },
      parameters: [
        {
          name: "agent",
          wire: "agentId",
          source: "lookup",
          lookup: "agent",
          codec: {
            mode: "strict",
            typeSymbol: "@deepseek-ai/dsh-session/types#SessionId",
            schema: z.string()
          }
        },
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-askbetter#GenerateRequest",
            schema: requestSchema
          }
        }
      ],
      cancellation: { parameter: "signal" },
      result: {
        mode: "strict",
        typeSymbol: "dsh-askbetter#PromptCard[]",
        schema: z.array(promptCardSchema)
      }
    }
  ]
};

// 测试钩子：导出内部纯函数供单元测试（不参与插件运行时行为）
export { validatePrompts, formatCards };
