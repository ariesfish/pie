# Spec: feature-workbench-hardening

## Objective

夯实 [`feature-composable-ui`](../feature-composable-ui/spec.md) 引入的可组合工作台架构（ADR-0009），打通从“架构验收通过”到“日常稳定可用、安全边界完整、扩展生态零适配闭环”的最后一公里：
1. 将宿主审批浮层与 Pi 扩展阻塞式交互（`dialog` / `notify` / `status` / `title` / `editorText`）提升为独立于桌面布局的系统面；
2. 补齐桌面端布局切换、无侧栏布局导航、Layouts/Mods/诊断管理面与 `packages.*` 热更新联动；
3. 加固 Mod/媒体票据生命周期、目录监听与自带 `assistant` 样板扩展的开箱体验；
4. 落地真实的项目信任门控，拦截未信任工作区的项目级 `.pi/extensions/` 与 `.pi/pie/`；
5. 补齐 `ui:check` ESM/交叉引用校验与 Electron 打包态跨源 Mod 实测证据。

## Implementation Decisions

- **DESIGN.md**: exists — repo root (`DESIGN.md` v1.8)。所有新增宿主系统面（权限兜底浮层、扩展弹窗、项目信任条、顶栏布局切换菜单、设置页工作台管理分区）严格遵守 `DESIGN.md` v1.8 与 `docs/CONSTRAINTS.md`：
  - 全部颜色走 `theme.ts` token，不新增颜色、字号档位或第四个主设置 tab；
  - 墨色强调每视口 ≤ 2 处、主操作 ≤ 1 个；导航/布局切换控件用次要样式（`surface0`/`surface2` + `border` + `ink`），不占用主操作强调预算；
  - 宿主系统浮层渲染在 `LayoutAppearanceContext` 之外，永不受自定义布局局部外观覆写影响；
  - compact（`< 720px`）保持伴侣视图，新增扩展弹窗与项目信任确认在 compact 下同样满足 ≥ 44×44 触控目标；
  - 全部用户可见文案走 `en` / `zh-CN` i18n，daemon/protocol 不发展示文案。
- **全局宿主系统面与 Pi 扩展 UI（T-001）**：
  - 协议按加法新增 `session.ext.dialog.settled`（`{ sessionId, requestId, source: "user" | "timeout" | "dispose" }`），与 `session.permission.settled` 对称，确保超时/销毁/他端应答时客户端可靠撤除弹窗。
  - `@pie/app` 的 `connection-store` 严格按 `sessionId === activeSessionId` 隔离消费 `session.ext.dialog`、`session.ext.dialog.settled`、`session.ext.notify`、`session.ext.status`、`session.ext.title`、`session.ext.editorText`；新增 `respondDialog`（乐观移除 + 失败回滚）。
  - 权限卡唯一渲染原则（CONSTRAINTS C8）：抽离纯函数 `hasVisibleChatSurface(layout, interaction)`；桌面布局存在可见 `session` 或 `split_workspace` 块时（含默认 `coding` 与 compact 伴侣视图），权限卡维持在 `ChatList` 辅助区渲染，既有 45 项 walkthrough 行为与位置零回归；当桌面布局隐藏或不包含聊天块时，`HostSystemOverlay` 自动接管渲染 `PermissionBatchBar` + `PermissionCard`，保证 Mod 触发 `ext.action.invoke` 审批绝不死锁。
  - `HostSystemOverlay` 同时渲染队列头部 `ExtDialogModal`（支持 `select` / `confirm` / `input` / `editor`，`Escape` 取消）、将 `session.ext.notify` 桥接到 `ToastProvider`、将 `session.ext.title` 同步到 Web `document.title`；`Composer` 消费 `session.ext.editorText`；`WorkspaceHeaderBar` 紧凑展示活跃的 `session.ext.status` 徽标。
- **工作台发现、无侧栏导航与管理面（T-002）**：
  - 桌面端 `WorkspaceHeaderBar` 增加克制的**布局切换器**按钮（显示当前布局名称，次要描边样式），点击打开布局菜单：列出四层解析出的所有布局（标记当前选中与 tier）、支持切换并绑定工作区默认布局、重置回 `coding`、以及跳转管理工作台。
  - 当桌面当前布局不含可见 `sidebar` 块（如内置 `assistant` 布局）时，`WorkspaceHeaderBar` 左侧渲染紧凑的**工作台导航按钮**（菜单提供：切换会话、打开工作区列表、打开设置），默认 `coding` 布局下 `sidebar` 可见时不渲染，零视觉回归。
  - 在 `Settings → Extensions` 下新增「工作台界面（Layouts & Mods）」分区（维持三 tab 结构），展示四层 Layouts（含 tier、默认绑定状态、诊断错误，支持切换/设为默认/克隆副本 `ui.layouts.clone`）、Mods（含权限/允许域名/错误状态）以及 `diagnostics` 详情；检查器 `Resources` 段同步展示 Layouts & Mods 摘要，并把现存硬编码 `tShim` 替换为真实中英 i18n。
  - Daemon 的 `packages.install` / `packages.remove` / `packages.update` 完成后调用 `uiService.notifyPackageChange(workspaceId)`，向已认证客户端热推 `ui.changed`（`kinds: ["layouts", "mods"]`）。
- **运行时健壮性与样板开箱体验（T-003）**：
  - **票据滑动续期**：`UiHttpService` 对活跃使用的有效 `media` / `mod` 票据实施滑动窗口续期（单次续期 + 绝对最大生命周期上限，默认绝对上限 2 小时，仍严格限定在原路径/原 Mod 根目录与实路径边界内），并保持长效 daemon token 永不进入 iframe DOM/URL；同时 `ModFrame` 在检测到 Mod 票据临近绝对上限或显式刷新时可平滑重签。
  - **父目录热监听**：`UiService.ensureWatch()` 除监听现有 `layouts/`、`mods/` 外，同时监听其父目录（`<agentDir>/pie`、`<workspace>/.pi`、`<workspace>/.pi/pie` 若存在），当首次创建 `layouts/` 或 `mods/` 子目录时自动挂载监听并推送 `ui.changed`，消除“建目录后必须手动刷新一次”的断层。
  - **样板扩展显式启用（不污染默认 `coding` 会话）**：不将 `shipped-ui/extensions/assistant-todos.js` 静默注入所有普通编码会话（避免污染 LLM tool schema）；新增 `ui.sampleExtension.install`（白名单限定 `shipped-ui/extensions/` 下的只读示例扩展，复制到 `<workspace>/.pi/extensions/` 并对当前空闲会话触发 `reload`），并在 `assistant-todos` Mod 检测到 `assistant_todos_list` 缺失时提供清晰引导与一键启用按钮（经 Bridge 触发宿主安装，走正常项目信任/权限流程）。
- **真实项目信任门控（T-004）**：
  - Daemon 新增 `ProjectTrustService`，在 `<agentDir>/pie/trusted-workspaces.json` 原子持久化已信任工作区的 `realpath` 集合；提供检查函数 `inspectWorkspaceProjectConfig(workspaceDir)`，检测目录内是否存在项目级可执行/自定义配置（`.pi/extensions/`、`.pi/pie/layouts/`、`.pi/pie/mods/`、`.pi/settings.json` 中的 `extensions`/`packages`）。
  - 策略：无项目级扩展/UI 配置的普通目录不打扰用户（直接放行）；若存在项目级配置且未在已信任列表：
    - `workspace.open` 返回 `trusted: false` 与 `pendingTrustReasons`；
    - `UiService` 在未信任时跳过 `project` 层解析（仅返回 global / package / shipped）；
    - `HostSession` 以 `projectTrusted: false` 打开并拒绝来自未信任项目路径的 `ext.action.invoke`；
    - 用户点击确认卡「信任此工作区」调用 `workspace.trust { workspaceId, trusted: true }` 后，持久化信任记录、广播 `ui.changed` 并重载该工作区空闲会话，立即生效。
  - 为自动化/CI/既有非信任测试流程提供明确 CLI 选项（`--trust-all-workspaces` 仅显式传入时生效，默认严格模式）；新增专项单测、`pie-smoke` 与 `ui-walkthrough` 完整覆盖「未信任拦截 → 确认信任 → 项目级扩展与 Mod 生效」路径。
- **校验器深化与 Electron 打包态 Mod 验证（T-005）**：
  - `ui-validator.ts`（`npm run ui:check`）：
    - 对 `.js`/`.mjs` 中的 ES Module 语法用 Node 原生模块解析校验（无新增第三方依赖），不再直接跳过 `import`/`export` 文件的语法错误；
    - 支持 `--workspace <dir>` / `--agent-dir <dir>` 交叉检查 Layout JSON 中每个 `{ mod: "<id>" }` 是否在四层目录中解析得到有效 Mod，缺失时明确报错；
    - 检查 Mod 入口 HTML 是否引入 `/pie-mod-sdk.js`，缺失时输出可读 warning。
  - Electron 打包态实测：扩展 `packages/desktop/electron/main.mjs` 与 `packages/desktop/scripts/pack-smoke.mjs`（支持 `PIE_SMOKE_UI=1` 阶段），真实加载打包后的 `pie-app://app/`，切到 `assistant` 布局，自动化断言 `http://127.0.0.1:<port>/pie-mod/...` 沙箱 iframe 成功加载、`pie` Bridge 初始化与 `--pie-*` CSS 变量注入、跨源 `postMessage` 与 Range 媒体流 206 均正常且无 console/CSP 异常。

## Out of Scope

- `connection-store` 改造为多会话并发池（留待独立 feature）。
- 移动端（iOS/Android）动态加载外部 Mod、LAN 二维码配对、E2E Relay 与推送通知。
- 新增宿主暗色主题或第四个主设置 tab。
- 向 Mod Bridge 新增完整代码库/Git/多会话读写 API（Bridge v2 留待真实 Pi Package 工作台需求驱动）。
- 放宽任何既有 `ui-walkthrough` 45 项断言。

## Acceptance Criteria

- **全局系统面与 Pi 扩展 UI**
  - [check: `npm run check`] — 五包 typecheck 0 error；单测覆盖 `DialogRegistry` settled 广播、`connection-store` 扩展 UI 事件会话隔离、`hasVisibleChatSurface` 权限兜底切换逻辑、`ExtDialogModal` 四种交互形态。
  - [check: `npm run smoke`] — smoke 新增 `session.ext.dialog` / `ext.dialog.respond` / `session.ext.dialog.settled` 端到端断言。
  - [evidence: `npm run ui-walkthrough` 截图] — 无聊天块布局下触发权限卡可在宿主浮层正确审批；触发 `ext.dialog`（select/confirm/input）与 `ext.notify` 在桌面及 compact 均清晰可读且符合 `DESIGN.md` 对比度。
- **工作台发现、无侧栏导航与管理面**
  - [check: `npm run check`] — 单测覆盖 `packages.*` 触发 `ui.changed`、顶栏布局切换与无侧栏导航显隐规则、Settings 工作台管理分区（含 clone 与诊断渲染）。
  - [evidence: `npm run ui-walkthrough` 截图] — 通过顶栏按钮切换 `coding` ↔ `assistant`；在无侧栏的 `assistant` 布局中通过顶栏导航菜单进入 Settings 并克隆一个新布局，检查默认 `coding` 布局零视觉回归。
- **运行时健壮性与样板开箱**
  - [check: `npm run check`] — 单测覆盖媒体/Mod ticket 滑动续期与绝对上限拒绝、新建 `.pi/pie/mods` 目录自动建 watch、以及 `ui.sampleExtension.install` 白名单边界与工作区安装。
  - [evidence: `npm run ui-walkthrough`] — 未预置 `.pi/extensions/assistant-todos.js` 时切换到 `assistant`，点击 Mod 内一键启用后立即可添加/勾选待办并落盘。
- **项目信任门控**
  - [check: `npm run check` & `npm run smoke`] — 含 `.pi/extensions/` 或 `.pi/pie/` 的未信任工作区打开时 `trusted === false`、跳过项目级布局/Mod 并拒绝项目扩展动作；调用 `workspace.trust` 后立即放行并持久化。
  - [evidence: `npm run ui-walkthrough` 截图] — 打开含项目级 Mod 的未信任工作区弹出符合 `DESIGN.md` 的信任确认条，点击信任后项目级覆盖热加载生效。
- **校验器深化与 Electron 打包态 Mod 验证**
  - [check: `npm run ui:check`] — 对含语法错误的 ESM Mod 返回非 0 及精确报错；对引用不存在 `mod` 的 Layout 在带 `--workspace`/`--agent-dir` 校验时返回非 0。
  - [evidence: `npm run smoke:packaged -w @pie/desktop`（含 `PIE_SMOKE_UI=1`）] — 打包后的 Electron `.app` 加载 `pie-app://app/` 成功渲染 `assistant` 布局与 `http://127.0.0.1` 沙箱 Mod iframe、完成 Bridge 握手与 Range 媒体播放。
  - [judgment: owner 审阅顶栏布局切换器、扩展弹窗、项目信任条及 Settings 工作台管理区截图] — 确认视觉克制、无强调预算超标且操作顺手。

## Ask First

- **新增运行时依赖**：本 feature 计划零新增 npm 运行时依赖（ESM 语法检查使用 Node 原生能力）；如遇特殊平台兼容问题确需引入依赖，须先确认。
- **修改 `DESIGN.md`**：默认严守 v1.8 现有 token 与三 tab 结构不改动视觉契约；若评审中认为需要将“布局切换器/工作台管理”写入 `DESIGN.md` 导航节并 bump 版本，须先审文档 diff。
- **Electron 打包环境约束**：执行 `smoke:packaged` 依赖本地可运行 Electron / electron-builder 与网络（若打包阶段需拉取依赖）；若在受限环境无法完成打包，须如实报告并记录原因，不得跳过伪造绿灯。
