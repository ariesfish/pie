# Spec: feature-composable-ui

## Objective

让 Pie 桌面端（Electron 与宽屏 Web）从单一硬编码的「编码三栏工作台」演进为**文件驱动的可组合工作台**：根据工作区与已装 Pi Package/扩展，切换不同**布局（Layout）**并挂载**内置块**与受控外部 **Mod**，使同一个 Pie 能自然呈现开发工具、媒体/剪辑工作台、个人助手等不同形态，同时让 Pi Agent 可通过编辑宿主机文件即时创建和热重载界面。手机端保持固定**伴侣视图**，共享同一工作区、会话与审批流。

## Implementation Decisions

- **DESIGN.md**: exists — repo root (`DESIGN.md` v1.8)；默认内置 `coding` 布局、所有宿主系统面（权限卡、设置页、错误条、逃生重置）及手机伴侣视图严格遵守 `DESIGN.md` v1.8 与 `docs/CONSTRAINTS.md`；宿主将 `theme.ts` token 映射为 CSS 变量注入 Mod；自定义 Layout 允许声明局部外观覆写（如深色画布），但不得影响宿主系统面的可读性与对比度。
- **架构裁决**：全部关键边界固化于 `docs/adr/0009-composable-ui-layouts-and-mods.md` 与 `docs/GLOSSARY.md`（工作台界面术语簇）。
- **跨端分界**：布局树引擎与外部 Mod 运行时仅在桌面端（非 compact 视口）生效；compact / 手机端维持现有 `mobile-panels` 伴侣视图壳，只继续消费会话、审批、输出预览与轻卡片（widgets）。
- **声明式布局树与内置块**：
  - 桌面顶层工作区渲染由声明式 Layout 树驱动（节点类型：`row` / `column` / `stack` / `block` / `floating`，支持尺寸、显隐、拖拽调宽、局部外观覆写与快捷键映射）。
  - Pie 现有核心面板（会话列表、会话聊天与输入、多标签分栏容器、文件树、文件查看/编辑、Git 变更与 diff、会话树历史、资源、用量、活动流）全部以**内置块**注册进入同一面板/块注册表，现有编码工作台重构为内置只读 `coding` 布局的实例，保持零功能与视觉回归。
  - 布局声明文件与用户交互状态（拖拽宽度、折叠显隐、活动栈子项、浮层位置）分离持久化；提供不可重绑的逃生快捷键，随时恢复默认 `coding` 布局。
- **外部 Mod 沙箱运行时**：
  - 外部 Mod 为独立目录（含清单 `mod.json` 与 Web 入口），运行在受控 `iframe` 沙箱中（禁止与主壳共享同源存储），使用标准 Web（HTML/CSS/JS/Canvas/Video）编写。
  - 宿主通过版本化 `pie` Bridge 向 Mod 暴露：只读响应式状态快照（工作区、会话、工具调用流、扩展 widgets、共享状态 `shared`、主题 CSS 变量）、统一命令总线 `run(command, args)`、工作区文件受限读写、短时效单路径媒体票据换取、以及确定性**扩展动作**调用。
  - 跨 `iframe` 拖拽分栏把手期间，宿主对所有 `iframe` 覆盖透明事件遮罩防止吞掉鼠标事件，作为标准交互实现细节。
  - 热重载与容错：保存布局或 Mod 文件后经 daemon 推送热更新；解析/运行错误时保留上一份正常版本并在宿主侧暴露诊断错误（`*.error` / 错误提示），单 Mod 异常绝不导致主窗口崩溃。
- **Daemon 托管与安全通道（ADR-0008 / ADR-0002）**：
  - UI 资源分层解析优先级：项目级 `<workspace>/.pi/pie/` > 全局 `~/.pi/agent/pie/` > 已装 Pi Package 附带的 `layouts/` 与 `mods/` > 内置 shipped 模板（shipped 只读，支持 clone 为个人副本后再编辑）。
  - 协议按加法扩展 `ui.*` 命令与热推事件（清单、读取、clone、错误状态、工作区默认布局绑定、共享状态同步、短时效媒体票据签发），以及 `ext.action`（确定性调用已加载 Pi 扩展暴露的动作，不经过 LLM 回合，受 ADR-0002 权限策略与项目信任约束）。
  - Daemon 提供受鉴权的本地 HTTP 端点，用于供给 Mod 静态资源与工作区媒体文件（媒体读取采用宿主经 Bridge 换取的短时效单路径票据，避免把主 daemon 长效 token 暴露进 iframe DOM/URL；强制路径穿越与 symlink 逃逸防护及 HTTP Range 分段读取，支撑大视频/音频零拷贝播放）。
  - 外部 Mod 不开放任意 shell `exec`；外网请求默认由 CSP 阻断，仅放行在 `mod.json` 中显式声明且符合策略的白名单来源；`auth.json` 密钥永不暴露。
- **单活跃会话约束（首期）**：首期维持每工作区单活跃会话模型（同一布局中多个内置块与 Mod 共享并监听当前活跃会话的状态与事件），Layout Schema 在会话块上预留可选 `sessionId` 字段以备后续多会话并发池演进。
- **Agent 自造 UI 闭环**：daemon 自动产出当前版本的 `AGENTS.md` 与 `pie-mod.d.ts`（版本不漂移），并提供无头校验命令（检查 Layout Schema 与 Mod 清单/加载错误）与基于现有浏览器验收能力的窗口截图闭环。
- **端到端非编码样板**：随仓内置 1 个非编码形态样板——**个人助手工作台（待办/日程 + 对话 + 媒体预览）**，含自定义布局（带局部外观覆写）与真实外部 iframe Mod，打穿 Layout 切换、短时效票据 HTTP Range 媒体预览、Bridge 状态同步、扩展动作直调、文件保存热重载与故障回退。
- **测试接缝**：
  - 纯函数层：Layout Schema 校验/规范化、分层解析优先级、交互态合并与错误回退（vitest 单测；不覆盖真实浏览器渲染与 iframe 沙箱行为）。
  - Daemon 层：`ui.*` wire 命令、watcher 热推、HTTP Range 与路径穿越/鉴权边界、扩展动作权限门控（daemon vitest + `npm run smoke`；不覆盖前端渲染）。
  - 真实 UI 层：默认 `coding` 布局全量回归 + 切换非编码样板 + Mod Bridge/热重载/异常隔离（`npm run ui-walkthrough` 浏览器驱动 + 截图证据；不覆盖 iOS/Android 真机编译）。

## Out of Scope

- iOS / Android 原生端动态加载外部 Mod 或渲染桌面多栏布局（手机端保持伴侣视图）。
- `connection-store` 改造为多会话并发池（同屏多独立聊天面板同时流式输出留待后续阶段）。
- 宿主全局明/暗双主题体系（本次仅支持自定义 Layout 的局部外观覆写，不改变 `DESIGN.md` 对宿主系统面与默认 `coding` 形态的浅色约定）。
- 向外部 Mod 开放任意本机 shell `exec` 或无限制外网访问。
- 面向公网的 Mod 市场/分发服务与远程 relay 传输优化（留待 P3）。
- 完整可用的专业非线性视频剪辑软件（首期样板只交付打穿全链路能力的最小媒体/剪辑骨架，不实现完整剪辑工程编解码管线）。

## Acceptance Criteria

- **默认开发台零回归**
  - [check: `npm run check`] — 五包 typecheck 0 error，全部既有与新增 vitest 用例通过。
  - [check: `npm run smoke`] — 无 LLM daemon/wire 端到端烟测全部通过（含新增 `ui.*`、HTTP 媒体与扩展动作步骤）。
  - [evidence: 运行 `npm run ui-walkthrough` 并核对截图] — 默认 `coding` 布局由 Layout 引擎渲染，原有 38 项交互断言零放宽全部通过，视觉与 `DESIGN.md` v1.8 一致。

- **多形态切换与工作区绑定**
  - [evidence: 在桌面端通过命令/工作区绑定在 `coding` 与非编码样板布局间切换，捕获两种形态的窗口截图] — 窗口结构按 Layout 树真实重组（非仅隐藏三栏），工作区默认布局可持久化并在重开后恢复，逃生快捷键可无条件切回 `coding`。
  - [check: daemon 单测验证全局、Pi Package、项目 `.pi/pie/` 三层同名布局与 Mod 的覆盖优先级与 shipped 只读 clone 保护] — 覆盖顺序与防误改逻辑全部通过。

- **外部 Mod 沙箱、Bridge、媒体流与容错**
  - [evidence: 在非编码样板中加载真实外部 iframe Mod，驱动其通过 `pie` Bridge 读取活跃会话状态、调用统一命令总线、播放工作区媒体文件并触发扩展动作，修改 Mod 文件验证热重载，记录验证过程与截图] — 全链路端到端可用。
  - [check: daemon 测试验证 HTTP 媒体端点对缺失/错误 token、越界路径（`../`、symlink 逃逸）返回拒绝，并对有效视频/大文件返回 `206 Partial Content` Range 响应] — 安全与流式能力可机械判定。
  - [check: 测试验证外部 Mod 抛出未捕获异常或写入非法 Layout JSON 时，主应用保持可交互、保留上一份正常状态并暴露可读错误诊断；未声明网络白名单时外网请求被 CSP 阻断] — 隔离与容错达标。

- **手机伴侣视图边界**
  - [evidence: 在 compact 视口（`<720px`）打开已绑定非编码桌面布局的工作区并运行移动抽屉断言与截图] — 保持伴侣视图壳，不崩溃、不硬塞桌面多栏，且可正常对话与审批。

- **Agent 自造 UI 闭环**
  - [check: 无头校验命令对合法与非法 Layout/Mod 分别返回 0 / 非 0 及精确报错，且生成的 `AGENTS.md` 与 `pie-mod.d.ts` 与运行时 Bridge 契约一致] — 可供 Pi Agent 自主检查。
  - [judgment: owner 审阅样板形态切换、深色画布下的系统面对比度及 Pi Agent 编写 Mod 的文档可用性] — 确认产品手感与扩展开发体验达到预期。

## Ask First

- **新增运行时依赖**：若实现 Layout 校验、Mod 打包/转译或沙箱通信需要引入新的 npm 运行时依赖，须先征得确认。
- **Pi SDK 扩展动作注册方式**：若 `@earendil-works/pi-coding-agent@1.1.0` 现有扩展 API 未直接暴露无 LLM 确定性调用入口、需要在 daemon adapter 层约定额外扩展导出接口或升版 Pi SDK，须在动工前确认方案。
- **CSP 与本地 HTTP 鉴权细则**：Electron `pie-app://` 自定义协议与本地 `http://127.0.0.1:<port>` 跨源 iframe 嵌入（含 cookie/token 传递方式，避免 token 泄漏到日志或 Referer）的最终安全方案须确认后再冻结协议。
- **修改 `DESIGN.md` 或 `CONSTRAINTS.md` 条目**：若需要微调 `DESIGN.md` 写入“自定义 Layout 局部外观覆写”章节并 bump 版本，须按契约先评审文档 diff 再改代码。

## Open Questions + Assumptions

### Assumptions
1. Electron 打包模式（`pie-app://app/`）与本地开发 Web 模式（Expo dev server / 静态服务器）均允许嵌入指向 sidecar daemon 本地 HTTP 服务的受控 `iframe`，并可通过 `postMessage` / `MessagePort` 建立双向 Bridge。
2. 首期外部 Mod 允许原生无构建标准 ESM（`index.html` + `main.js` + `style.css`），不强制在 daemon 内置 TypeScript/JSX 实时编译器（开发者若用 TS 可自行构建或后续扩展）。
3. Pi Package 附带 UI 资源采用约定目录（如包内 `pie/layouts/`、`pie/mods/` 或 `package.json` 声明字段），不修改 Pi 本体对 packages 的安装与更新机制。
4. 现有 `scripts/ui-walkthrough.mjs` 在默认 `coding` 布局迁移为 Layout 驱动后，原有选择器和断言语义继续有效，无需放宽。

### Open Questions
无（首期选型、短时效媒体票据与跨 iframe 拖拽遮罩均已于 2026-12-11 评审拍板并迁入 Implementation Decisions）。
