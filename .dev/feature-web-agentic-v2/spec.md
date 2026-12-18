# Spec: feature-web-agentic-v2

## Objective

基于 `docs/design/variants/agentic-v2.html` 与 `DESIGN.md` v2.0，构建独立的原生 Web 桌面客户端 **`@pie/web`（`packages/web`）**，直连现有 `@pie/daemon`，让用户能立即通过浏览器打开日常主用、并在真实使用中以毫秒级 Vite HMR 持续打磨。支持 5 套 WCAG AA 主题热切、跨工作区多任务标签（活跃 Tab 同步活跃会话）、Agentic Cockpit 流式驾驶舱、Launchpad 发射台、6 段检查器（含文件查看编辑、Git Diff、会话树、包/技能、用量、活动）、可组合 Layout 引擎与沙箱 Mod 运行时、⌘K 命令面板及基础 Settings。

## Implementation Decisions

- **DESIGN.md**: exists — repo root (`DESIGN.md` v2.0)，`packages/web` 严格构建在 v2.0 多主题与 Agentic Cockpit 规范内；`@pie/app` 维持 v1.8 浅色移动伴侣壳零破坏。
- **架构裁决**：固化于 `docs/adr/0010-web-client-and-agentic-v2.md`（并延续 ADR-0008 单一 daemon 数据面、ADR-0009 可组合 Layout 与沙箱 Mod、ADR-0006 `fs.write` CAS）。
- **独立轻量 Web 栈**：
  - `packages/web` 作为新的 npm workspace（`@pie/web`），使用 `vite` + `@vitejs/plugin-react` + React 19 + 原生 CSS 自定义属性 + `lucide-react`；复用仓库已有的 `@pie/protocol`、`@pie/client`、`zustand`、`i18next`/`react-i18next`、`markdown-it`、`@codemirror/*`、`@getpaseo/highlight`。
  - 根 `package.json` 纳入 `packages/web` workspace，新增 `npm run web`（Vite dev）、`npm run web:build`（静态构建），以及一键联调脚本（同时启动本地 daemon 与 Vite dev，自动注入本机连接参数免手输 token）。
- **5 套主题热切与 CSS 变量真源**：
  - 在 `packages/web` 定义 5 套 WCAG AA 主题（`obsidian` 默认 / `emerald` / `violet` / `precisionLight` / `warmPaper`），通过根级 `data-theme` 切换并持久化到 `localStorage`，支持顶栏快切与数字键/命令面板切换。
  - 当前主题 token（及自定义 Layout 局部外观覆写）统一映射为 `--pie-*` CSS 变量注入所有外部沙箱 Mod iframe；宿主系统面（权限审批卡、设置弹窗、错误诊断条）始终保持当前主题的高对比可读性。
- **跨工作区多任务 Tab + 活跃 Tab 同步模型**：
  - 左侧栏展示多工作区及各自会话树（含搜索、新建工作区/会话、右键重命名/清除会话名、状态点指示运行/待审批/空闲）。
  - 主区标签栏可同时打开来自不同工作区的多个 Tab（`session` / `files` / `changes` / `launchpad`），切换 Tab 时对旧活跃会话按需 `detach`、对新活跃会话 `attach` 拉取快照并同步对应工作区上下文；后台任务依赖列表级事件维持状态点与标题更新。
- **Agentic Cockpit & Launchpad 主舞台**：
  - **Cockpit**：24px 细点阵画布、用户气泡、可折叠 Reasoning 块、Markdown + 代码高亮消息流、带耗时与结果折叠的工具执行卡（含嵌套子调用）、Security Clearance 权限审批卡（单条与批量）、悬浮 Command-Dock Composer（附件、模型/Thinking 选择、Context 水位条、流式期显式 Stop / ⚡Steer / ⏱Follow-up、队列展示与清空）。
  - **Launchpad 空态**：工作区/分支/技能/模型状态徽章 + 2×2 快捷任务卡（点击可一键起新会话并发出初始指令）+ 悬浮 Composer。
- **右侧 6 段检查器（304px，可收起/调宽）**：
  - `Files`（懒加载目录树 → 点开文件 Tab 用 CodeMirror 6 查看/编辑 + `fs.write` CAS 冲突处理 + Markdown 预览）；
  - `Changes`（Git 变更列表 → 点开变更 Tab 查看结构化 Unified/Split Diff）；
  - `Tree`（会话树分支视图 → Navigate 回退与 Fork 分叉并打开新 Tab）；
  - `Packages`（Pi 包安装/移除/更新 + 已加载技能列表与全文预览）；
  - `Usage`（Context 窗口水位、Input/Output/Cache Hit/Cost 指标卡）；
  - `Activity`（实时协议事件与工具活动流）。
- **可组合 Layout 与沙箱 Mod 引擎（承接 ADR-0009）**：
  - 桌面工作区由 `@pie/protocol` 的 `DesktopLayoutDocument` 引擎驱动，默认 `coding` 驾驶舱，顶栏布局下拉框与 `⌘K` 支持切换 daemon 托管的 `coding` / `assistant`（个人助手样板）及全局/项目自定义布局，支持 `ui.changed` 热重载、坏文件回退 + 系统错误条、`Ctrl+Alt+Shift+Escape` 不可重绑逃生键。
  - 原生 DOM 实现严格沙箱 `ModFrame`（`sandbox="allow-scripts"`、来源校验 `postMessage` Bridge v1、短时效单路径 HTTP Range 媒体票据、`pie.invokeAction` 确定性扩展动作、跨 iframe 拖拽遮罩、槽位级异常隔离）。
- **命令面板与 Settings**：
  - `⌘K / Ctrl+K` 命令面板（切工作区、切会话、切主题、切布局、开面板、新建会话、重置布局）。
  - Settings 弹窗/视图（连接配置、主题与语言 en/zh-CN、Pi `settings.json`/`models.json` 自定义 provider 与默认模型、扩展包管理，复用 daemon `config.*` 与 `packages.*`）。
- **测试接缝**：
  - 纯状态/工具单测：跨工作区 Tab 模型、活跃会话切换与 `detach/attach` 顺序、主题持久化、Mod Bridge 权限与 CSS 变量映射（vitest；不覆盖真实浏览器渲染）。
  - 真实 Web 端到端验收：新增面向 `@pie/web` 的 Playwright 浏览器验收脚本（真实 daemon + fixture 仓库 + `packages/web` 构建产物），验证 5 主题切换、跨工作区多 Tab、Launchpad、Cockpit 流式/工具/权限、6 段检查器、布局切换与 `assistant` 沙箱 Mod，截图落 `.dev/audit/evidence/`（不改动现有 `@pie/app` 的 `ui-walkthrough`）。

## Out of Scope

- View C 同屏双活跃会话并发流式池（Multi-Session Concurrent Pool 延后，仅在架构上保留扩展空间）。
- 修改 `@pie/app`（Expo 移动伴侣壳保持原状，不改其 45 项既有 walkthrough 与 v1.8 浅色主题）。
- 替换 `@pie/desktop` Electron 打包壳的渲染目标（待 `@pie/web` 边用边改稳定后再单独立项切换）。
- 移动窄屏手势抽屉适配（`@pie/web` 定位桌面浏览器优先；移动伴侣由 `@pie/app` 承担）。
- 后端新协议大改（尽可能 100% 复用现有 `@pie/daemon` wire v1 命令与事件）。

## Acceptance Criteria

- **构建、类型与既有回归保护**
  - [check: `npm run check`] — 六个包（含新 `@pie/web`）typecheck 0 error，全部既有与新增 vitest 测试通过。
  - [check: `npm run web:build`] — `@pie/web` Vite 生产构建干净输出 `packages/web/dist`，无报错。
  - [check: `npm run smoke`] — 现有 daemon 端到端烟测保持 ALL GREEN。

- **视觉还原与 5 套主题热切**
  - [evidence: 在真实浏览器打开 `@pie/web`，分别切换 `obsidian` / `emerald` / `violet` / `precisionLight` / `warmPaper` 并捕获 Cockpit 与 Launchpad 截图] — 布局结构、色彩阶梯、点阵画布、悬浮 Command-Dock 与 `agentic-v2.html` 一致，切换无刷新无白屏且刷新后持久化。
  - [judgment: owner 对照 `docs/design/variants/agentic-v2.html` 审阅真实 `@pie/web` 截图与日常交互手感] — 确认视觉还原度与可用性达到边用边改标准。

- **跨工作区多任务 Tab 与核心 Agent 循环**
  - [check: vitest 集成测试覆盖跨工作区多 Tab 打开/切换/关闭、`detach`→`attach` 顺序与后台会话状态点隔离] — 切换不同工作区的会话 Tab 不串消息、不泄露流式 delta。
  - [evidence: Playwright `@pie/web` 端到端验证连接本地 daemon、多工作区并开 Tab、Launchpad 起会话、流式/工具卡/权限卡审批、Steer/Follow-up 双队列与模型/Thinking 切换] — 全流程真实可交互。

- **检查器、编辑/Diff、会话树、设置与可组合 Layout/Mod**
  - [evidence: Playwright `@pie/web` 验收验证 6 段检查器（文件树 + CodeMirror CAS 保存 + Markdown 预览、Git Diff、会话树 Navigate/Fork、包/技能、Usage、Activity）、⌘K 命令面板、Settings 模型配置、以及顶栏切到 `Personal Assistant` 加载沙箱 `assistant-todos` / `media-preview` Mod 并用逃生键切回 `coding`] — 全部端到端绿灯并留存截图证据。

- **一键本地开发体验**
  - [check: 运行一键联调命令启动本地 daemon + Vite dev，自动打开/打印带连接参数的本地 Web 入口并能连上 daemon] — 免手输 token 即可开聊并支持 HMR 边用边改。

## Ask First

- **额外第三方运行时依赖**：超出已确认的 `vite`、`@vitejs/plugin-react`、`lucide-react` 之外，若需引入新的 npm 运行时包，须先确认。
- **修改 `@pie/daemon` 或 `@pie/protocol` 协议**：若发现现有 wire v1 命令不足（例如获取工作区 git 分支名显示在顶栏面包屑）需要给协议加字段，按加法演进前须说明。
- **修改 `@pie/app` 代码**：本 feature 明确不碰 `@pie/app`；若遇到共享抽离诱惑，先确认再动。

## Open Questions + Assumptions

### Assumptions
1. 顶栏面包屑中的 git 分支名优先直接从已有 `git.status` 返回的 `branch` 字段读取，无需修改 daemon 协议。
2. `packages/web` 沿用 `@pie/app` 已有的中/英双语习惯（`i18next` en + zh-CN，支持在 Settings 切换）。
3. `packages/web` 复用 `@pie/protocol`（含 `layout.ts` / `ui.ts`）与 `@pie/client`（`PieConnection` + `SessionTreeStore`），不另写 WebSocket 协议客户端。
4. 本地一键联调命令使用临时/本机 daemon 默认端口（`127.0.0.1:8760`）与 Vite dev 端口（如 `5173`），启动时打印完整直连 URL（含当前随机或本机 token）。

### Open Questions
无（所有架构、视觉、依赖与范围边界均已确认；如在审阅 Spec 或切片草案时需调整直接指出）。
