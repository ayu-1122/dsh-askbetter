/**
 * dsh-askbetter — 提示词生成器（浏览器端）
 *
 * 交互：输入 "/" 菜单选中 /askbetter（或直接输入），进入命令模式后输入框
 * 显示幽灵占位提示"描述你的需求…"；输入需求回车 → 客户端调用 host 的
 * askBetter.generate 生成多种提问方式的提示词 → 输入框上方弹出选择框
 * （每种方式一张卡：名称 + 说明 + prompt 预览）→ 点选后 prompt 插入输入框，
 * 可编辑后发送。
 */
window.__ModuleLoader__.load({ id: "dsh-askbetter", factory: (require) => {
  var module = { exports: {} };
  var exports = module.exports;

  const React = require("react");
  const { useState, useEffect } = React;

  const inject = ["inputTriggers", "sessions", "remote", "slots", "locale"];
  const NS = "askbetter";

  const zh = {
    "menu.desc": "为你的需求生成多种提问方式",
    "claim.hint": "描述你的需求，例如：我想实现一个需求",
    "claim.empty": "请在 /askbetter 后描述你的需求",
    "dock.generating": "正在生成多种提问方式…（约需 30-60 秒）",
    "dock.errorTitle": "生成失败",
    "dock.retry": "重试",
    "dock.close": "关闭",
    "dock.use": "使用此提示词",
    "dock.title": "已为「{request}」生成 {n} 种提问方式",
    "dock.usage": "点击卡片展开/收起完整提示词；点“使用此提示词”插入输入框",
    "dock.why": "为什么这么改",
    "dock.recommended": "推荐",
    "dock.scenario": "场景：{scenario}",
    "dock.scenarioHint": "点击切换场景（开发/测试/产品/通用），会重新排序和推荐",
    "dock.expand": "展开完整提示词 ▾",
    "dock.collapse": "收起 ▴",
    "dock.ctxCode": "✓ 已识别代码上下文，生成时会保留并引导 AI 先看代码",
    "dock.ctxError": "✓ 已识别报错/异常上下文",
    "dock.ctxBoth": "✓ 已识别代码与报错上下文",
    "dock.ctxNone": "未检测到代码/报错——如需分析具体代码，建议粘贴后再生成"
  };
  const en = {
    "menu.desc": "Generate multiple question approaches for your need",
    "claim.hint": "Describe your need, e.g. I want to achieve a goal",
    "claim.empty": "Describe your need after /askbetter",
    "dock.generating": "Generating question approaches… (about 30-60s)",
    "dock.errorTitle": "Generation failed",
    "dock.retry": "Retry",
    "dock.close": "Close",
    "dock.use": "Use this prompt",
    "dock.title": "Generated {n} question approaches for「{request}」",
    "dock.usage": "Click a card to expand/collapse the full prompt; click “Use this prompt” to insert it",
    "dock.why": "Why this rewrite",
    "dock.recommended": "Recommended",
    "dock.scenario": "Scenario: {scenario}",
    "dock.scenarioHint": "Click to switch scenario (dev/test/product/general); re-sorts and re-marks recommendations",
    "dock.expand": "Expand full prompt ▾",
    "dock.collapse": "Collapse ▴"
  };

  // ---- 场景判断：按需求关键词评分（每个关键词独立计数，命中数取最高）----
  const SCENARIO_PATTERNS = [
    { scenario: "开发", patterns: [/代码/gi, /报错/gi, /error/gi, /bug/gi, /编译/gi, /重构/gi, /接口/gi, /函数/gi, /架构/gi, /部署/gi, /崩溃/gi, /异常/gi, /日志/gi, /debug/gi, /内存/gi, /性能/gi, /并发/gi, /依赖/gi, /堆栈/gi, /死锁/gi, /goroutine/gi] },
    { scenario: "测试", patterns: [/测试/gi, /用例/gi, /回归/gi, /断言/gi, /复现/gi, /覆盖/gi, /单测/gi, /边界/gi, /测试计划/gi, /验收测试/gi, /集成测试/gi, /e2e/gi] },
    { scenario: "产品", patterns: [/需求/gi, /prd/gi, /产品/gi, /评审/gi, /验收/gi, /用户/gi, /竞品/gi, /迭代/gi, /排期/gi, /功能设计/gi, /交互设计/gi] }
  ];
  function detectScenario(request) {
    const text = String(request ?? "");
    const scores = { 开发: 0, 测试: 0, 产品: 0 };
    for (const entry of SCENARIO_PATTERNS) {
      for (const p of entry.patterns) {
        const m = text.match(p);
        if (m !== null) scores[entry.scenario] += m.length;
      }
    }
    let best = "通用";
    let bestScore = 0;
    for (const s of ["开发", "测试", "产品"]) {
      if (scores[s] > bestScore) {
        best = s;
        bestScore = scores[s];
      }
    }
    return best;
  }

  /** 按场景排序卡片：匹配场景的排前，其余保持原序（按 id 稳定）。 */
  function sortCards(cards, scenario) {
    return [...cards].sort((a, b) => {
      const am = a.scenario === scenario ? 0 : 1;
      const bm = b.scenario === scenario ? 0 : 1;
      return am - bm || a.id - b.id;
    });
  }

  const SCENARIO_ORDER = ["开发", "测试", "产品", "通用"];

  /** 检测需求是否携带代码/报错上下文（V0.3b：弹框提示用）。 */
  function detectContext(request) {
    const text = String(request ?? "");
    const hasCode = /```|`/.test(text) || /(?:^|\n)[ \t]{2,}\S/.test(text);
    const hasError = /error|panic|exception|traceback|failed|报错|异常|堆栈|崩溃/i.test(text);
    return { hasCode, hasError };
  }

  // ---- 轻量 zod 兼容 schema（typert codec 只用 .parse(value)）----
  const strSchema = {
    parse(value) {
      if (typeof value !== "string") throw new Error("expected string, got " + typeof value);
      return value;
    }
  };
  const numSchema = {
    parse(value) {
      if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("expected finite number");
      return value;
    }
  };
  const objSchema = (fields) => ({
    parse(value) {
      if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("expected object");
      const out = {};
      for (const key of Object.keys(fields)) out[key] = fields[key].parse(value[key]);
      return out;
    }
  });
  const arrSchema = (item) => ({
    parse(value) {
      if (!Array.isArray(value)) throw new Error("expected array");
      return value.map((entry) => item.parse(entry));
    }
  });

  // ---- 客户端侧 remote contribution（必须与 host 端 TYPERT_MANIFEST 一致）----
  const ASK_BETTER_INVOCATIONS = [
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
            schema: strSchema
          }
        },
        {
          name: "request",
          wire: "request",
          source: "json",
          codec: {
            mode: "strict",
            typeSymbol: "dsh-askbetter#GenerateRequest",
            schema: strSchema
          }
        }
      ],
      cancellation: { parameter: "signal" },
      result: {
        mode: "strict",
        typeSymbol: "dsh-askbetter#PromptCard[]",
        schema: arrSchema(objSchema({
          id: numSchema,
          name: strSchema,
          description: strSchema,
          why: strSchema,
          scenario: strSchema,
          prompt: strSchema
        }))
      }
    }
  ];
  const ASK_BETTER_REMOTE = {
    package: "dsh-askbetter",
    descriptors: ASK_BETTER_INVOCATIONS
  };

  // ---- 生成状态 store（模块级单例；单窗口一个活跃 composer）----
  const store = {
    status: "idle", // idle | generating | ready | error
    request: "",
    prompts: [],
    error: null,
    listeners: /* @__PURE__ */ new Set(),
    set(next) {
      Object.assign(this, next);
      for (const listener of [...this.listeners]) {
        try { listener(); } catch (error) { console.error("[dsh-askbetter] store listener failed:", error); }
      }
    },
    reset() {
      this.set({ status: "idle", request: "", prompts: [], error: null });
    },
    subscribe(listener) {
      this.listeners.add(listener);
      return () => { this.listeners.delete(listener); };
    },
    get() {
      return { status: this.status, request: this.request, prompts: this.prompts, error: this.error };
    }
  };

  /** 生成执行器：apply 里赋值（持有 remote），组件 retry 复用。 */
  let runGenerate = null;

  const buttonStyle = {
    border: "1px solid var(--dsw-alias-border-l1)",
    borderRadius: "8px",
    background: "transparent",
    color: "var(--dsw-alias-label-secondary)",
    cursor: "pointer",
    fontSize: "12px",
    lineHeight: "18px",
    padding: "3px 10px"
  };
  const cardStyle = {
    boxSizing: "border-box",
    border: "1px solid var(--dsw-alias-border-l2-thin, #3a3a3a)",
    borderRadius: "12px",
    padding: "10px 12px",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    background: "var(--dsw-specific-input-major, rgba(255,255,255,0.02))",
    minWidth: 0
  };
  const preStyle = {
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    margin: 0,
    maxHeight: "120px",
    overflowY: "auto",
    font: "var(--ds-font-family-code)",
    fontSize: "12px",
    lineHeight: "18px",
    color: "var(--dsw-alias-label-secondary)",
    borderTop: "1px solid var(--dsw-alias-border-l1)",
    paddingTop: "6px"
  };

  // ---- 选择框组件（注入输入框上方）----
  function AskBetterDock({ input, inputActions, t }) {
    const [snapshot, setSnapshot] = useState(() => store.get());
    useEffect(() => store.subscribe(() => setSnapshot(store.get())), []);
    // 场景（null = 未初始化，ready 时按需求自动判断；可点击循环切换纠错）
    const [scenario, setScenario] = useState(null);
    // 当前展开的卡片 id（null = 全部折叠）
    const [expandedId, setExpandedId] = useState(null);

    const draft = input === void 0 || input === null ? "" : input.draft ?? "";
    const s = snapshot;
    if (s.status === "idle") return null;

    const close = () => store.reset();
    const retry = () => {
      if (runGenerate !== null) {
        store.set({ status: "generating", error: null });
        runGenerate(s.request);
      }
    };
    const usePrompt = (prompt) => {
      if (inputActions !== void 0 && inputActions !== null && typeof inputActions.setDraft === "function") {
        inputActions.setDraft(prompt);
      } else {
        console.error("[dsh-askbetter] inputActions.setDraft unavailable");
      }
      store.reset();
    };

    const rows = [];
    // 上下文提示：需求是否带了代码/报错（generating 与 ready 都显示）
    if (s.status === "generating" || s.status === "ready") {
      const ctx = detectContext(s.request);
      const ctxText = ctx.hasCode || ctx.hasError
        ? (ctx.hasCode && ctx.hasError ? t("dock.ctxBoth") : ctx.hasCode ? t("dock.ctxCode") : t("dock.ctxError"))
        : t("dock.ctxNone");
      rows.push(
        React.createElement("div", { key: "ctx", style: { fontSize: "12px", lineHeight: "18px", color: ctx.hasCode || ctx.hasError ? "var(--dsw-alias-state-success-primary)" : "var(--dsw-alias-label-tertiary)", padding: "2px 0" } },
          ctxText
        )
      );
    }
    if (s.status === "generating") {
      rows.push(
        React.createElement("div", { key: "gen", style: { color: "var(--dsw-alias-label-tertiary)", fontSize: "13px", lineHeight: "20px", padding: "4px 2px" } },
          t("dock.generating")
        )
      );
    } else if (s.status === "error") {
      rows.push(
        React.createElement("div", { key: "err", style: { display: "flex", flexDirection: "column", gap: "8px", padding: "4px 2px" } },
          React.createElement("div", { style: { color: "var(--dsw-alias-state-error-primary)", fontSize: "13px", lineHeight: "20px" } },
            t("dock.errorTitle"), ": ", String(s.error ?? "")
          ),
          React.createElement("div", { style: { display: "flex", gap: "8px" } },
            React.createElement("button", { onClick: retry, style: buttonStyle }, t("dock.retry")),
            React.createElement("button", { onClick: close, style: buttonStyle }, t("dock.close"))
          )
        )
      );
    } else if (s.status === "ready") {
      // 场景：自动判断（可点击循环切换纠错）
      const effective = scenario !== null ? scenario : detectScenario(s.request);
      const cycleScenario = () => {
        const i = SCENARIO_ORDER.indexOf(effective);
        setScenario(SCENARIO_ORDER[(i + 1) % SCENARIO_ORDER.length]);
      };
      const ordered = sortCards(s.prompts, effective);
      rows.push(
        React.createElement("div", { key: "head", style: { fontSize: "13px", fontWeight: "500", lineHeight: "20px", color: "var(--dsw-alias-label-primary)", padding: "2px 0", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
          React.createElement("span", {}, t("dock.title", { request: s.request, n: String(s.prompts.length) })),
          React.createElement("button", {
            onClick: cycleScenario,
            title: t("dock.scenarioHint"),
            style: {
              border: "1px solid var(--dsw-alias-border-l1)",
              borderRadius: "8px",
              background: "transparent",
              color: "var(--dsw-alias-label-tertiary)",
              cursor: "pointer",
              fontSize: "11px",
              lineHeight: "18px",
              padding: "0 8px"
            }
          }, t("dock.scenario", { scenario: effective }))
        ),
        React.createElement("div", { key: "usage", style: { fontSize: "12px", lineHeight: "18px", color: "var(--dsw-alias-label-tertiary)", paddingBottom: "2px" } },
          t("dock.usage")
        ),
        ...ordered.map((card) => {
          const expanded = expandedId === card.id;
          return React.createElement("div", { key: String(card.id), style: cardStyle },
            React.createElement("div", {
              onClick: () => setExpandedId(expanded ? null : card.id),
              style: { display: "flex", alignItems: "center", gap: "8px", justifyContent: "space-between", cursor: "pointer" }
            },
              React.createElement("span", { style: { display: "flex", alignItems: "center", gap: "6px", minWidth: 0 } },
                React.createElement("span", { style: { fontWeight: "600", fontSize: "13px", color: "var(--dsw-alias-label-primary)" } }, card.name),
                card.scenario === effective &&
                  React.createElement("span", { style: { border: "1px solid var(--dsw-alias-state-success-primary)", color: "var(--dsw-alias-state-success-primary)", borderRadius: "4px", fontSize: "10px", lineHeight: "14px", padding: "0 4px", flex: "none" } },
                    t("dock.recommended")
                  )
              ),
              React.createElement("button", {
                onClick: (e) => { e.stopPropagation(); usePrompt(card.prompt); },
                style: buttonStyle
              }, t("dock.use"))
            ),
            card.description !== "" &&
              React.createElement("div", { style: { fontSize: "12px", lineHeight: "18px", color: "var(--dsw-alias-label-tertiary)", marginTop: "4px" } }, card.description),
            card.why !== "" &&
              React.createElement("div", { style: { fontSize: "12px", lineHeight: "18px", color: "var(--dsw-alias-label-secondary)", marginTop: "2px" } },
                t("dock.why"), ": ", card.why
              ),
            expanded
              ? React.createElement(React.Fragment, {},
                  React.createElement("pre", { style: { ...preStyle, marginTop: "6px" } }, card.prompt),
                  React.createElement("div", { style: { fontSize: "11px", lineHeight: "16px", color: "var(--dsw-alias-label-tertiary)", cursor: "pointer", marginTop: "2px" }, onClick: () => setExpandedId(null) },
                    t("dock.collapse")
                  )
                )
              : React.createElement("div", { onClick: () => setExpandedId(card.id), style: { fontSize: "11px", lineHeight: "16px", color: "var(--dsw-alias-label-tertiary)", cursor: "pointer", marginTop: "2px" } },
                  t("dock.expand")
                )
          );
        }),
        React.createElement("div", { key: "foot", style: { display: "flex", justifyContent: "flex-end" } },
          React.createElement("button", { onClick: close, style: buttonStyle }, t("dock.close"))
        )
      );
    }

    return React.createElement("div", {
      "data-askbetter-dock": true,
      style: {
        boxSizing: "border-box",
        width: "100%",
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        padding: "8px 12px",
        border: "1px solid var(--dsw-alias-border-l1)",
        borderRadius: "12px",
        background: "var(--dsw-specific-tip, rgba(0,0,0,0.3))",
        marginBottom: "8px",
        maxHeight: "40vh",
        overflowY: "auto"
      }
    }, rows);
  }

  // ---- apply ----
  function apply(ctx) {
    ctx.effect(() => ctx.locale.register(NS, { zh, en }), "ui-askbetter: dictionaries");
    const t = ctx.locale.bind(NS);
    const inputTriggers = ctx.get("inputTriggers");
    if (inputTriggers === void 0) throw new Error("ui-askbetter: inputTriggers service unavailable");

    // 关键：客户端必须显式挂载 remote contribution，reflect 才能解析到 remote.askBetter
    ctx.remote.$mount(ASK_BETTER_REMOTE).catch((error) => {
      console.error("[dsh-askbetter] $mount failed:", error);
    });

    const remoteOf = () => {
      const reflect = ctx.reflect;
      return reflect === void 0 ? void 0 : reflect.get("remote.askBetter");
    };

    let lastSessionId = null;
    runGenerate = async (request, signal) => {
      const remote = remoteOf();
      if (remote === void 0) {
        store.set({ status: "error", error: "askBetter 服务未挂载，请确认插件已加载并重启 dsh web" });
        return;
      }
      if (lastSessionId === null) {
        store.set({ status: "error", error: "缺少会话上下文" });
        return;
      }
      try {
        const result = await remote.generate(lastSessionId, request, signal);
        if (!result.ok) {
          if (signal !== void 0 && signal.aborted) return;
          store.set({ status: "error", error: `${result.error.code}: ${result.error.message}` });
          return;
        }
        store.set({ status: "ready", prompts: result.value });
      } catch (error) {
        if (signal !== void 0 && signal.aborted) return;
        store.set({ status: "error", error: String(error && error.message ? error.message : error) });
      }
    };

    const source = {
      trigger: "/",
      name: "askbetter",
      order: 3,
      async candidates(session, { query }) {
        const q = (query ?? "").toLowerCase();
        if (q !== "" && !"askbetter".startsWith(q) && !q.startsWith("askbetter")) return [];
        return [{ name: "askbetter", description: t("menu.desc") }];
      },
      onPick({ session }) {
        const sessionId = session.sessionId;
        // 命令模式：token "/askbetter " 受保护，args 为空时渲染幽灵占位提示
        return {
          claim: {
            token: "/askbetter ",
            hint: t("claim.hint"),
            submit: async (args, actx) => {
              const text = (args ?? "").trim();
              if (text.length === 0) {
                return { kind: "error", text: t("claim.empty") };
              }
              lastSessionId = sessionId;
              store.set({ status: "generating", request: text, prompts: [], error: null });
              // 启动生成（不阻塞 claim 结束），结果在输入框上方弹框展示
              runGenerate(text).catch(() => {});
              return { kind: "success" };
            }
          }
        };
      },
      warm() {}
    };

    ctx.effect(() => inputTriggers.registerSource(source), "ui-askbetter: source");

    ctx.slots.inject("conversation.input.dock", () => ctx.slots.register({
      name: "conversation.input.dock",
      id: "askbetter",
      order: 15,
      locale: NS
    }, AskBetterDock));
  }

  exports.apply = apply;
  exports.inject = inject;
  // 测试钩子：导出纯函数供 node 单元测试（不影响 cordis runner，它只用 apply/inject）
  exports.__internals = { detectScenario, sortCards, detectContext };
  return module.exports;
} });
