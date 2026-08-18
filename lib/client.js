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
    "dock.generating": "正在生成多种提问方式…",
    "dock.errorTitle": "生成失败",
    "dock.retry": "重试",
    "dock.close": "关闭",
    "dock.use": "使用此提示词",
    "dock.title": "已为「{request}」生成 {n} 种提问方式",
    "dock.usage": "点击卡片把提示词插入输入框，可编辑后发送",
    "dock.why": "为什么这么改",
    "dock.recommended": "推荐",
    "dock.scenario": "检测到场景：{scenario}"
  };
  const en = {
    "menu.desc": "Generate multiple question approaches for your need",
    "claim.hint": "Describe your need, e.g. I want to achieve a goal",
    "claim.empty": "Describe your need after /askbetter",
    "dock.generating": "Generating question approaches…",
    "dock.errorTitle": "Generation failed",
    "dock.retry": "Retry",
    "dock.close": "Close",
    "dock.use": "Use this prompt",
    "dock.title": "Generated {n} question approaches for「{request}」",
    "dock.usage": "Click a card to insert the prompt into the composer, then edit and send.",
    "dock.why": "Why this rewrite",
    "dock.recommended": "Recommended",
    "dock.scenario": "Detected scenario: {scenario}"
  };

  // ---- 场景判断：按需求关键词匹配开发/测试/产品 ----
  const SCENARIO_PATTERNS = [
    { scenario: "开发", patterns: [/代码|报错|error|bug|编译|重构|接口|函数|架构|部署|崩溃|异常|日志|debug|内存|性能|并发|依赖/i] },
    { scenario: "测试", patterns: [/测试|用例|回归|缺陷|复现|覆盖率|边界|断言|测试计划|验收测试/i] },
    { scenario: "产品", patterns: [/需求|产品|方案|prd|用户|功能|评审|迭代|排期|交互|竞品/i] }
  ];
  function detectScenario(request) {
    const text = String(request ?? "");
    for (const entry of SCENARIO_PATTERNS) {
      if (entry.patterns.some((p) => p.test(text))) return entry.scenario;
    }
    return "通用";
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
      // 场景判断：按需求关键词匹配开发/测试/产品，匹配场景的卡排前面并标"推荐"
      const detected = detectScenario(s.request);
      const ordered = [...s.prompts].sort((a, b) => {
        const am = a.scenario === detected ? 0 : 1;
        const bm = b.scenario === detected ? 0 : 1;
        return am - bm || a.id - b.id;
      });
      rows.push(
        React.createElement("div", { key: "head", style: { fontSize: "13px", fontWeight: "500", lineHeight: "20px", color: "var(--dsw-alias-label-primary)", padding: "2px 0" } },
          t("dock.title", { request: s.request, n: String(s.prompts.length) }),
          detected !== "通用" &&
            React.createElement("span", { style: { marginLeft: "8px", fontSize: "11px", fontWeight: "400", color: "var(--dsw-alias-label-tertiary)" } },
              t("dock.scenario", { scenario: detected })
            )
        ),
        React.createElement("div", { key: "usage", style: { fontSize: "12px", lineHeight: "18px", color: "var(--dsw-alias-label-tertiary)", paddingBottom: "2px" } },
          t("dock.usage")
        ),
        ...ordered.map((card) =>
          React.createElement("div", { key: String(card.id), style: cardStyle },
            React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px", justifyContent: "space-between" } },
              React.createElement("span", { style: { display: "flex", alignItems: "center", gap: "6px", minWidth: 0 } },
                React.createElement("span", { style: { fontWeight: "600", fontSize: "13px", color: "var(--dsw-alias-label-primary)" } }, card.name),
                card.scenario === detected &&
                  React.createElement("span", { style: { border: "1px solid var(--dsw-alias-state-success-primary)", color: "var(--dsw-alias-state-success-primary)", borderRadius: "4px", fontSize: "10px", lineHeight: "14px", padding: "0 4px", flex: "none" } },
                    t("dock.recommended")
                  )
              ),
              React.createElement("button", { onClick: () => usePrompt(card.prompt), style: buttonStyle }, t("dock.use"))
            ),
            card.description !== "" &&
              React.createElement("div", { style: { fontSize: "12px", lineHeight: "18px", color: "var(--dsw-alias-label-tertiary)" } }, card.description),
            card.why !== "" &&
              React.createElement("div", { style: { fontSize: "12px", lineHeight: "18px", color: "var(--dsw-alias-label-secondary)" } },
                t("dock.why"), ": ", card.why
              ),
            React.createElement("pre", { style: preStyle }, card.prompt)
          )
        ),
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
  return module.exports;
} });
