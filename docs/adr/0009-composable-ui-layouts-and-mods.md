---
status: accepted
---

# ADR-0009: 可组合工作台界面（桌面布局引擎、受控 iframe Mod 与 daemon 托管）

- 状态：已接受（2026-12-11）
- 关联：ADR-0001（wire 协议）、ADR-0002（权限层）、ADR-0005（骨骼复用策略）、ADR-0007（视觉语言自立）、ADR-0008（本地 daemon 数据面）、`DESIGN.md` v1.8

## 背景

Pi 本质是可组合工具与扩展的 agent 内核：搭配不同工具与扩展，可以形成开发工具、视频剪辑工具、个人助手等不同工具形态。当前 `@pie/app` 的顶层壳把「左会话栏 + 中央分栏区 + 右侧检查器」硬编码为唯一编码工作台形态，面板只在编译期静态注册，无法随工具形态重组窗口，也不支持用户或 Pi Agent 通过修改文件即时定制界面（参考 Herdr 的文件驱动布局与 Mod 闭环）。

同时，Pie 具备三条与 Herdr 不同的约束：
1. Pie 覆盖桌面（Electron / Web）与移动端（iOS / Android），桌面与手机的交互形态天然不同；
2. Pie 已有权限审批层（ADR-0002）、单一 daemon 数据面（ADR-0008）与「`auth.json` 密钥不出 daemon」红线；
3. Pi 自身已有全局与项目级 Package/扩展/技能加载语义，不应在 Pie 侧造第二套平行工具加载器。

## 决策

**1. 跨端边界：桌面完整自定义 + 手机伴侣视图。**
自定义布局（`layouts/<name>.json`）与外部 Mod（`mods/<name>/`）面向桌面端（Electron 与宽屏 Web），充分释放浏览器图形、画布与媒体能力。手机等窄屏端保持固定伴侣视图（会话、审批、输出预览与轻卡片），不强行套用桌面多栏布局，也不背负原生端动态加载任意重面板的复杂度。

**2. 面板运行时：内置块留在主应用 + 外部 Mod 运行在受控 iframe 沙箱。**
Pie 现有核心能力（会话、文件查看/编辑、Diff、会话树、用量、活动流、分栏容器等）抽象为可自由排布的**内置块**留在主 React 树，确保默认开发台零性能回退。外部自定义 **Mod** 运行在受控 `iframe` 沙箱中，使用标准 Web（HTML/CSS/JS/Canvas/Video）编写，通过宿主注入的 `pie` Bridge 订阅实时状态、调用统一命令总线并接收主题 CSS 变量。任何外部 Mod 崩溃或写坏只影响自身槽位，并保留上一份可用版本与 `*.error` 诊断，绝不拖垮主窗口或阻断审批/逃生恢复。

**3. 领域绑定：Layout 与 Mod 独立，复用 Pi Package 与工作区绑定。**
不新增平行于 Pi `settings.json` 的第二套工具加载器。Pi Package（全局或项目级）可附带 `layouts/` 与 `mods/`；工作区绑定自身默认布局（支持项目级 `.pi/pie/` 声明与用户随时手动切换），未指定时回退到内置 `coding` 布局。

**4. 托管与热重载：Daemon 为 UI 文件唯一数据面（延续 ADR-0008）。**
布局与 Mod 源文件统一托管在 daemon 宿主机侧（按 shipped 只读内置 → 全局 `~/.pi/agent/pie/` → 已装 Pi Package → 项目 `.pi/pie/` 分层解析；个人编辑经 clone 与 shipped 分离，交互点击状态与声明文件分离）。Electron 桌面壳与 Web 端统一经 daemon wire 协议获取清单与变更热推，经 daemon 本地 HTTP 端点按需加载 Mod 静态资源与媒体文件。daemon 同时产出当前版本的 `AGENTS.md` 与 `pie-mod.d.ts`，供 Pi Agent 自行编写和迭代 Mod。

**5. 安全与能力边界：严格沙箱 + Bridge + 直调扩展动作与 HTTP Range 媒体流。**
- 外部 Mod 默认运行在严格 `iframe` 沙箱，不共享主壳存储，不暴露 `auth.json`；
- **不向 Mod 裸开任意本机 shell `exec`**。领域计算与外部工具调用（如剪辑抽帧、探测媒体、同步日程）由 Pi 扩展暴露为确定性**扩展动作**，Mod 经 `pie` Bridge 直接触发（不经过 LLM 对话回合），与 agent 共用同一份工具实现并受 ADR-0002 权限策略与项目信任约束；
- 工作区大文件与音视频预览通过 daemon 本地 HTTP 端点提供，采用宿主经 Bridge 换取的短时效单路径媒体票据（避免把主 daemon 长效 token 暴露进 iframe DOM/URL），强制工作区路径穿越与 symlink 逃逸防护，并支持 HTTP Range 分段流式读取；
- 外部 Mod 访问外网须在 `mod.json` 中显式声明白名单，默认由 CSP 拦截。

**6. 与既有 ADR 及视觉契约的边界演进（不推翻，明确生效域）。**
- **ADR-0005**：Paseo 骨骼（`SplitContainer`、`RetainedPanel`、`mobile-panels` 等）从“整窗唯一硬编码顶层壳”演进为“默认 `coding` 布局与可复用内置块”；既有骨骼与测试继续保留。
- **ADR-0007 与 `DESIGN.md` v1.8**：继续作为默认 `coding` 形态、所有宿主系统面（权限卡、设置页、错误条、逃生提示）以及手机伴侣视图的唯一视觉契约。宿主把 `theme.ts` token 映射为 CSS 变量注入 Mod；自定义 Layout 可在声明中提供局部外观覆写（如剪辑台的深色画布），但不得破坏宿主系统面的对比度与可读性。

## 备选方案

| 备选 | 否决原因 |
|---|---|
| 全端动态自定义（同一形态下发 desktop + mobile 双布局，全端跑自定义 Mod） | 受 iOS/Android 静态打包与原生交互限制，要么把桌面表现力锁死在受限原语集，要么强依赖移动端 WebView 承载重 UI，工程复杂度高且违背手机伴侣使用习惯 |
| 同进程动态 ESM + 宿主暴露 React/Unistyles 原语（仿 Herdr `gpui-kit`） | 坏 Mod 易污染或拖垮主窗口；React/Expo 大版本升级易破坏外部 Mod；剪辑画布/第三方 Web 媒体库受 RN-Web 封装层束缚 |
| 对齐 Herdr 本地完全信任模型（Mod 直接调 `exec` 与 `fetch`） | 与 Pie 第三方 Pi Package 分发场景及 ADR-0002 权限审批模型冲突，且导致业务逻辑在 Mod 与 Pi 扩展间重复实现 |
| 引入独立的「工具形态 Mode」一等对象接管 Pi 工具启停 | 与 Pi 自身的全局/项目 `settings.json` 及 Package 加载语义重叠，违背 ADR-0001「不发明第二套 Pi 语义」原则 |

## 影响与约束

- **收益**：同一套 Pie 客户端可根据项目与已装 Pi 工具自然变身为开发台、剪辑台、个人助手等形态；默认 `coding` 形态零功能/视觉回退；Pi Agent 可直接按生成文档编写标准 Web Mod 并热重载自检。
- **代价**：daemon 需新增 UI 资源托管、本地 HTTP Range 媒体/Mod 服务与扩展动作直调通道；桌面壳拖拽跨越 `iframe` 边界需处理事件遮罩；首期仍保持每工作区单活跃会话槽位（Schema 预留 `sessionId`，多会话并发池留待后续阶段）。
- **明确不做**：首期不做原生移动端自定义 Mod 运行时、不做宿主全局暗色主题体系、不向外部 Mod 暴露任意 shell `exec`。
