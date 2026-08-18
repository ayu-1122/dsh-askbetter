# 开发流程（闭环迭代）

每个迭代周期按以下顺序执行，循环往复：

```
TDD → E2E → 产品评审 → 提意见 → 评审（与需求方确认）→ 回到 TDD → 回顾闭环
```

## 各环节

1. **TDD（单元测试先行）**
   - 改代码前先写/更新 `test/unit.test.mjs`（覆盖 `validatePrompts`、`formatCards` 等纯函数）
   - 先同步副本（robocopy lib → profile node_modules）再跑：`node test/unit.test.mjs`
   - **测试通过才允许提交**

2. **E2E（端到端验证）**
   - `test/cdp-menu-test.mjs`：菜单/占位提示显示
   - `test/cdp-probe.mjs`：输入 → 拦截/发送 → 弹框流程
   - `test/cdp-e2e-test.mjs`：新建会话 → 发送 → agent 工具路径
   - API 实测：`askBetter/generate` 真实调用，检查返回结构（why/scenario/无占位符）

3. **产品评审（产品经理/真实用户视角）**
   - 以"第一次用这个插件的用户"体验当前交互，检查：
     - 交互是否自然、是否符合用户操作习惯
     - 文案是否清晰、例子是否贴近真实
     - 有无反直觉、卡顿感、选择困难、信息过载
     - 两条使用路径（菜单弹框 vs 直接发送）是否一致
   - 输出：问题清单（P0 体验硬伤 / P1 一致性与体验 / P2 细节打磨）

4. **提意见 → 评审**
   - 把问题清单按优先级呈现给需求方确认
   - 确认后按优先级进入下一轮 TDD

5. **回顾闭环**
   - 每轮结束：本轮完成项、遗留问题、下一轮范围
   - 保证每轮交付都能被用户实际使用（重启即用）

## 验证命令

```sh
# 1. 同步副本（改 host/client 代码后必做）
robocopy lib "C:\Users\zhengby\.dsh\profiles\web\node_modules\dsh-askbetter\lib" /E /NFL /NDL /NJH /NJS

# 2. 单元测试（通过才提交）
node test/unit.test.mjs

# 3. E2E（浏览器自动化）
node test/cdp-menu-test.mjs
node test/cdp-probe.mjs
node test/cdp-e2e-test.mjs

# 4. 提交推送
git add -A && git commit -m "..." && git push origin master
```
