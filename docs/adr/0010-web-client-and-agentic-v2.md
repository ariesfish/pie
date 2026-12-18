---
status: accepted
---

# ADR-0010: 独立原生 Web 客户端（`@pie/web`）与 Agentic v2.0 视觉体系

- 状态：已接受（2026-12-18）
- 关联：ADR-0005（Paseo 骨骼复用）、ADR-0007（视觉语言自立）、ADR-0008（本地 daemon 数据面）、ADR-0009（可组合工作台界面）、`DESIGN.md` v2.0、`docs/design/variants/agentic-v2.html`

## 背景

ADR-0009 已明确 Pie 的跨端边界为「桌面/Web 完整自定义 + 手机伴侣视图」。随后基于 `docs/design/variants/agentic-v2.html` 确立了新一代 **Agentic Cockpit** 视觉与交互方案（5 套 WCAG AA 主题、暗色默认 Obsidian Signal、统一 44px 顶栏、点阵主画布、悬浮 Command-Dock Composer、Launchpad 空态、可组合布局与沙箱 Mod），目标是尽快产出可日常主用的 Web 版并在真实使用中高频迭代。

`@pie/app` 当前承载 54.9k LOC 的 Expo / React Native Web / Unistyles 与 Paseo 移植骨骼，每次完整导出与样式抽象层均拖慢纯 Web 界面的快速试错，且其既有视觉回归与浅色移动端约束会与新驾驶舱体系产生摩擦。

## 决策

**1. 新增独立原生 Web 客户端包 `@pie/web`（`packages/web`）。**
采用 Vite + React 19 + 原生 CSS 自定义属性（CSS Variables），直接复用仓库既有的 `@pie/protocol`、`@pie/client`、`zustand`、`i18next`、`markdown-it`、`@codemirror/*`、`@getpaseo/highlight`，仅新增极轻量前端依赖（`vite`、`@vitejs/plugin-react`、`lucide-react`）。后端数据面 100% 沿用 `@pie/daemon`（延续 ADR-0008，零后端重复）。

**2. 跨工作区多任务 Tab，活跃 Tab 同步会话。**
`@pie/web` 的左侧栏支持同时管理多个工作区与各自会话；主区标签栏支持同时并开来自不同工作区的多个任务 Tab（会话 / 文件 / 变更 / 新建），但只对当前**活跃 Tab** 保持全量会话快照与流式增量同步，切换 Tab 时按需 `detach` / `attach`，后台会话仅通过轻量列表级状态更新展示运行/待审批指示点。首期不做同屏双流式并发渲染（View C 延后），以显著降低内存与同步复杂度。

**3. 视觉契约升级至 `DESIGN.md` v2.0（与 ADR-0007 的边界演进）。**
- 桌面 Web 端（`@pie/web`）采用 `DESIGN.md` v2.0：5 套 WCAG AA 验证主题热切（`obsidian` 默认暗色、`emerald`、`violet`、`precisionLight`、`warmPaper`），通过根级 CSS 变量切换、零重挂载，并实时同步为 `--pie-*` 注入外部沙箱 Mod。
- `@pie/app`（Expo 移动伴侣壳）保持零破坏与 v1.8 浅色实现，直到后续统一立项。
- ADR-0005 的 Paseo 骨骼继续服务 `@pie/app`，不再约束 `@pie/web`。

**4. 原生承接 ADR-0009 可组合布局与沙箱 Mod。**
`@pie/web` 直接消费 `@pie/protocol` 的 `DesktopLayoutDocument` 与 daemon 的 `ui.*` / `ext.action.*` / 本地 HTTP Range 端点，默认提供 `coding` 驾驶舱布局与 shipped `assistant` 个人助手样板，并在顶栏直接切换布局与挂载受控 `sandbox="allow-scripts"` iframe Mod。

## 备选方案

| 备选 | 否决原因 |
|---|---|
| 直接在 `@pie/app`（Expo / RN-Web / Unistyles）内大改版 | 受 RN-Web 样式抽象与 Expo 构建链拖慢高频「边用边改」迭代；与移动端浅色外壳及 45 项既有 walkthrough 断言正面冲突 |
| 首期即实现同屏双活跃会话并发池（View C） | 同步状态机、写锁管理与渲染开销显著增加，而用户真实主需求是跨工作区多任务分 Tab 切换 |
| 先不更新根 `DESIGN.md`，只在私有草稿里试跑 | 容易导致新界面脱离视觉契约与对比度门槛失控；升级到 `DESIGN.md` v2.0 同时保留 v1.8 移动伴侣说明更清晰 |

## 影响与约束

- **收益**：毫秒级 Vite HMR 支持高速边用边改；100% 精确还原 `agentic-v2.html` 5 套主题与现代 Web 交互；原生兼容 `@pie/daemon` 全部协议与 Mod 沙箱；未来成熟后可直接接入 Electron 桌面壳替代 Expo Web 导出。
- **代价**：仓库暂时并存 `@pie/web`（桌面 Web）与 `@pie/app`（Expo 移动伴侣）两套前端视图代码（共享 `@pie/protocol`、`@pie/client`、`@pie/daemon`）。
- **明确不做**：首期不修改 `@pie/app` 代码、不替换 Electron 打包目标、不实现同屏双会话并发流式池。
