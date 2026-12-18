---
version: 2.0
name: Pie design system
description: 面向多主题 Agentic Cockpit 驾驶舱的工程工具视觉体系：桌面 Web（@pie/web）默认 Obsidian Signal 深色并支持 5 套 WCAG AA 主题热切，保留彩色语义强调与悬浮 Command-Dock；移动伴侣端（@pie/app）暂保持 v1.8 浅色墨字契约。
resolved-from-defaults:
  palette: multi_theme_dark_default   # v2.0: 5 套 WCAG AA 主题（obsidian 默认 / emerald / violet / precisionLight / warmPaper）
  typography: inter                   # 系统 UI 栈；不引入需授权的字体
  display: same_as_body               # 工具型产品不做展示字体
  mood: agentic_cockpit               # 暗色驾驶舱默认 + 浅色精准/暖纸可选
  density: compact                    # 桌面工具；移动伴侣端在 compact 断点按 density 放大触控尺寸
  exclude: [stock_photos, serif_display, arbitrary_unverified_hex]
colors:
  # Default theme (v2.0 Web): Obsidian Signal (dark, WCAG AA >= 4.76)
  background: "#0B0E14"
  surface: "#10141D"
  surface-raised: "#171C28"
  surface-strong: "#202736"
  surface-code: "#0E121A"
  text-primary: "#EDF2F7"
  text-secondary: "#A0ACC2"
  text-tertiary: "#8593AC"
  accent: "#38BDF8"
  hairline: "#1E2534"
  hairline-strong: "#2E374B"
  on-accent: "#06131F"
typography:
  display:
    fontFamily: "System (iOS/Android) / platform system-ui stack (web)"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "System (iOS/Android) / platform system-ui stack (web)"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.65
  mono:
    fontFamily: "Menlo (iOS) / monospace (Android) / ui-monospace stack (web)"
    fontSize: "12.5px"
    lineHeight: 1.65
---

## Overview

Pie 是给 Pi coding agent 的跨设备客户端：原生 Web 桌面驾驶舱（`@pie/web`，ADR-0010）、Electron 桌面与移动伴侣（`@pie/app`）。主循环是**跨工作区调度 agent 任务、读推理与工具输出、批准权限动作、按工作形态组合界面**。

v2.0 方向（参考 `docs/design/variants/agentic-v2.html`，ADR-0010）：
- **桌面 Web（`@pie/web`）**：**Agentic Cockpit 多主题驾驶舱**。提供 5 套经过 WCAG AA 验算（最低三级文本对比度 ≥ 4.76:1）的主题热切，默认 **Obsidian Signal** 深色（`#0B0E14` + `#38BDF8` 信号天蓝）。界面由四档表面阶梯（`s0` / `s1` / `s2` / `s3`）+ `code` 纸面 + 1px 细线构成；主画布允许极细 24px 点阵纹理与悬浮 Command-Dock；强调色用于活跃状态点、主操作、活跃行左侧 2px 指示条与焦点环。
- **移动伴侣（`@pie/app`）**：在独立迁入新主题前，继续严格遵循 v1.8 的**近白纸 + 墨字 + 全墨色强调**浅色契约（见下方 Legacy v1.8 兼容说明），保障既有 45 项 walkthrough 与原生浅色壳零破坏。

## Multi-Theme Palette (v2.0 Web — 5 WCAG AA Themes)

`@pie/web` 通过根元素 `data-theme="<id>"` 与 CSS 自定义属性热切换 5 套主题，并同步将当前主题色映射为 `--pie-*` 注入所有外部沙箱 Mod（ADR-0009）：

| Theme ID | 显示名 | 模式 | `s0` (Canvas) | `s1` (Sub) | `s2` (Raise) | `fg` / `fg2` / `fg3` | `accent` / `on-accent` |
|---|---|---|---|---|---|---|---|
| `obsidian`（默认） | Obsidian Signal | dark | `#0B0E14` | `#10141D` | `#171C28` | `#EDF2F7` / `#A0ACC2` / `#8593AC` | `#38BDF8` / `#06131F` |
| `emerald` | Carbon Emerald | dark | `#0A0F0E` | `#0F1614` | `#16201D` | `#ECF5F1` / `#9EB4AC` / `#829A91` | `#34D399` / `#041A12` |
| `violet` | Midnight Violet | dark | `#0B0A14` | `#11101E` | `#19172B` | `#F0EEFA` / `#ABA6C9` / `#908AB5` | `#A78BFA` / `#120B29` |
| `precisionLight` | Precision Light | light | `#FFFFFF` | `#F4F6FA` | `#EAEFF6` | `#0F172A` / `#445268` / `#536175` | `#2563EB` / `#FFFFFF` |
| `warmPaper` | Warm Paper | light | `#FAF7F2` | `#F2EDE4` | `#E9E2D6` | `#1E1B18` / `#544D44` / `#60584D` | `#B54A25` / `#FFFDF9` |

### Agentic Cockpit Layout & Surfaces (v2.0 Web)

- **统一顶栏（44px）**：`π Pie` 品牌标记 + 当前工作区面包屑 & git 分支 + 实时运行状态 pill（`RUNNING · N tools`）+ 主题快切 + 布局切换（`Coding` / `Personal Assistant` / 自定义 Layout）+ `⌘K` 命令面板 + 检查器开关。
- **左栏（236px）**：全局会话搜索（`/`）+ 多工作区与各自会话列表（活跃会话左缘 2px `accent` 竖条 + 实时状态点：running / warn-pending / idle）+ Settings / Pi 版本底栏。
- **中央主舞台**：
  - 36px **跨工作区标签条**：可同时打开来自不同工作区的会话/文件/变更标签 + `+` 新建入口；仅当前活跃 Tab 同步完整会话流。
  - **Agentic Cockpit 流画布**（max-width `740px`，24px 细点阵底纹）：右对齐用户气泡（`--user-bg`）、左侧 `accent-ring` 边线 Reasoning 块、结构化工具执行卡（`--code` 纸面 + 耗时/状态 chip）、左 3px `warn` 边 Security Clearance 权限审批卡。
  - **悬浮 Command-Dock Composer**：无通栏顶线，以 `--dock-bg` + `--shadow-float` + focus 时 `accent` 描边与 3px `accent-soft` 光环悬浮于底部；底条集成附件、模型、Thinking、Context 水位条与 Stop / ⚡Steer / Send 操作。
  - **Agent Launchpad 空态**：工作区/分支/技能/模型状态徽章 + 22px 居中标题 + 2×2 快捷任务卡 + 悬浮 Composer。
- **右检查器（304px，可收起/调宽）**：6 段切换（Dir / Git / Tree / Pkg / Ctx / Log），采用 10px 圆角卡片承载 Context 仪表盘、会话分支树与实时活动流。

---

## Legacy v1.8 Contract (`@pie/app` Mobile Companion — Light Ink)

以下原 v1.8 规则继续作为 `@pie/app`（Expo 移动伴侣壳与历史稳定基线）的唯一视觉契约，直至移动端单独立项迁入 v2.0 多主题：

## Colors

### Brand & Accent

- `accent #14161A`：强调色就是 ink 本身，不另立色相。白字在其上 **18.1:1**；
  作为文字落在任何一档表面上都是最高对比。
- hover/active：主操作填充降到 90% 不透明度，不新增 token，也不换成第二种颜色。
- **预算**：每视口最多 2 处墨色强调。通常是「一个主按钮 + 一个运行/焦点状态」。
- 允许：主操作填充、运行状态点、焦点环、图表中的单条强调。
- 链接：`ink` + 常驻下划线（不靠颜色区分），hover 只改变下划线/不透明度。
- 禁止：导航选中填充、正文着色、卡片整块着色、用强调色画分隔线；
  除语义状态与代码语法外，不引入任何彩色 token。

### Surface

三档，按信息层级使用，不按组件方便程度使用：

| token | 值 | 用途 |
|---|---|---|
| `surface0` (canvas) | `#FFFFFF` | 主内容、对话、编辑器 |
| `surface1` (sub) | `#F6F7F9` | 侧栏、tab 条、检查器这类「框架」面 |
| `surface2` (raise) | `#EEF0F4` | 选中行、hover、分段控件选中、行内 code |
| `surface3` (strong) | `#E1E5EB` | 默认 chip 底、需要更强一档的填充 |
| `surface-code` | `#F8F9FB` | 代码块、工具卡 header、diff 纸面 |
| `hairline` | `#E4E7EC` | 1px 收边（装饰性，不单独承担结构） |
| `hairline-strong` | `#D0D5DD` | 输入框、卡片边界等需要被看见的边 |

规则：相邻表面的差异必须是可见的一档；结构不能只靠 1.4:1 的细线。代码/diff 永远
回到中性纸面，不跟随侧栏的 sub 色。

### Text

| 角色 | 值 | 对比度（对白底） | 用途 |
|---|---|---|---|
| `ink` | `#14161A` | 18.1:1 | 标题、正文、选中态 |
| `ink-2` | `#4B5361` | 7.75:1 | 次要正文、控件标签 |
| `ink-3` | `#5D6678` | 5.77:1 | 时间戳、占位符、辅助信息（**最低档**） |

正文小字必须 ≥ 4.5:1；`ink-3` 是下限，不得再引入更浅的文本色。`ink-3` 在每一档
表面上都达标：sub **5.39:1**、raise **5.06:1**、strong step **4.57:1**。选值依据是
「三级文本会落在选中行上」，不是只对白底验算。

### Semantic

| token | 值 | 用途 |
|---|---|---|
| `success` | `#1F7A4D` | 完成、已连接、diff 新增文字 |
| `warning` | `#9A6700` | 待授权、需要注意 |
| `danger` | `#B42318` | 错误、拒绝、diff 删除文字 |
| `success-soft` | `#E7F4EC` | 状态 chip 底 |
| `warning-soft` | `#F3EDE0` | 待授权 / 运行中的 chip 底 |
| `danger-soft` | `#FDECEA` | 错误 chip / diff 删除行底 |
| `diff-add` | `#EAF6EE` | diff 新增行底 |
| `diff-del` | `#FBEAE8` | diff 删除行底 |

状态色只用于状态，不做装饰；语义色不参与导航选中。soft 底是**固定 hex**，
不按 alpha 现算：同一个 chip 落在 canvas / sub / raise 上必须同色，对比度才能
按写下的值复核。

**对比度可达面**（实测，前景 / 实际底色）：`ink` 与 `ink-2` 在四档表面都 ≥ 6.1:1；
`ink-3` 最低 4.57:1。墨色 `accent` 就是 `ink`，在所有表面都远超 4.5:1，可以安全
承载小字。语义色作为**文字**只保证到 sub 档：`statusWarning` 在 raise 上 4.27:1，
低于 4.5——只允许用于图标或形状。要在 raise 上写状态文字，用 `ink-2` + soft tint 底，
不要让状态色本身当正文色。代码语法高亮使用独立的 highlight palette，不属于 UI
强调色，也不参与每视口的强调预算。

## Typography

### Font Family

- UI / 正文：平台系统字体。iOS 用 `System`，Android 用 `sans-serif`，
  Web 用 `system-ui` 栈。React Native 的 `fontFamily` 只接受真实平台字体名，
  不接受 CSS font stack。
- Mono：iOS `Menlo`，Android `monospace`，Web `ui-monospace` 栈；只给代码、命令、
  diff、token 数。
- 中文与英文共用同一套尺寸；不因语言切换字号。

### Hierarchy

| 角色 | 字号 / 行高 / 字重 | 用途 |
|---|---|---|
| page | 26 / 1.25 / 600 | 页面级标题（设置、工作区首页） |
| section | 20 / 1.3 / 600 | 空状态标题、面板标题 |
| body | 15 / 1.62 / 400 | 会话正文 |
| ui | 13 / 1.5 / 400–500 | 会话行、tab、控件标签 |
| base | 14 / 1.5 / 400 | 表单、一般界面文字 |
| caption | 12 / 1.45 / 400 | 时间戳、辅助信息 |
| mono | 12.5 / 1.7 / 400 | 代码、命令、diff |

**最小 12px。** 不使用 9/10/11px；密度靠间距、留白与字重，不靠缩小字号。
字重只用 400 / 500 / 600，不用 700 及以上。

### Principles

层级来自字号 + 字重 + 颜色三者的组合，不靠加粗一切。同一屏最多两个层级的标题；
正文保持 15px，代码保持 mono。中文行高略大于英文（1.62 起）。

内容标题（markdown h1–h6）从 body 起按同一比例表派生（22 / 20 / 18 / 16），
属于正文内部层级，不新增 UI 档位。

### Substitutes

- 系统无 `PingFang SC`（Windows/Linux）：落到 `system-ui` 的 CJK 字体，不另配。
- Mono 缺失：`Menlo` → `Consolas` → `monospace`，不下载字体。
- 本期不引入衬线展示字体（暖纸方案未采用）。

## Layout

### Spacing System

4 的倍数：`4 / 8 / 12 / 16 / 24 / 32 / 48`。两档半档 `2 / 6` 只用于图标旁距、
chip 内衬这类控件内部微调，不做分栏与页面级留白。禁止 3 / 5 这类未声明的裸值；
1px 只用于描边，2px 只用于选中下划线/左条。

### Grid & Container

- 桌面三栏：侧栏 **232px**（固定）· 主区自适应 · 检查器 **300px**（可拖 264–520）。
- 对话与 composer 的内容列 **max-width 720px**，居中；不随窗口无限拉宽。
- 检查器可关闭；关闭后主区占满，不保留空列。
- 侧栏/检查器的分隔用 1px hairline，不用阴影。

### Responsive Behavior

- 断点沿用 `md: 720` / `lg: 992`；`< md` 为 compact。
- compact：侧栏与检查器变成左右抽屉（边缘手势 + 顶部按钮），不引入第三套导航。
- compact 触控目标 ≥ 44×44；桌面控件高度 28–32。header 返回/清空、列表删除、
  空态主操作同样适用，不能只靠 `hitSlop` 补到 40。
- 会话行：桌面 32，compact 44；tab：桌面 33，compact 40。
- 手机与 iPad 允许横竖屏（`orientation: default`）；compact/desktop 继续按宽度
  断点决定，不为旋转单独做第三套导航。
- Safe area：根布局统一消费 top/bottom/left/right insets；sheet、toast、menu 在
  自己的 portal 内继续消费 insets，避免双重 padding。

## Native (iOS / Android)

- **只发布浅色**：`app.json` 使用 `userInterfaceStyle: "light"`，根布局显式
  `StatusBar style="dark"`。深色主题等功能完善后单独立项，不允许“自动深色 +
  只有浅色 token”的中间态。
- **字体**：见 Typography 的平台映射。iOS 使用 `System` / `Menlo`，Android 使用
  `sans-serif` / `monospace`；CSS font stack 只给 Web。
- **Safe area**：根布局的 `SafeAreaFrame` 用 `useSafeAreaInsets` 消费四边 inset；浮层在自己 portal 内
  处理 inset，不叠两层。
- **方向**：手机与 iPad 都允许横竖屏；宽度断点决定 compact/desktop，不锁死
  portrait。
- **Dynamic Type**：正文跟随系统字号缩放；固定高度控件必须有 `minHeight`，不能
  在大字号下裁切内容。原生大字号回归属于发布前检查。
- **键盘与手势**：composer 跟随键盘上移；抽屉边缘手势避开系统返回/主屏手势区；
  home indicator 区域不得放唯一主操作。
- **Haptics**：本期不作为硬要求；删除、权限批准、抽屉开合可后续按 HIG 评估。

## Elevation & Depth

- 默认零阴影：卡片、面板、侧栏只用表面档位 + 1px 细线。
- 允许一层阴影的只有真正浮起的层：composer、权限卡、菜单、sheet、toast。
  阴影值 `0 1px 2px rgba(16,24,40,.04), 0 8px 24px rgba(16,24,40,.06)`。
- 禁止堆叠阴影、发光、毛玻璃、渐变。暗色主题本期不发布：`theme.ts` 里的 dark
  token 要么删除，要么接到真实开关；不允许留不可达的死主题。

## Shapes

- `radius-sm 4`：行内 code、小 chip。
- `radius 6`：按钮、输入框、tab、图标按钮。
- `radius-lg 10`：卡片、diff 容器、权限卡。
- `radius-xl 14`：composer、sheet。
- `radius-2xl 16`：sheet 顶角（`BORDER_RADIUS["2xl"]`，控件几何表使用）。
- `999`：只有状态点与胶囊 chip。
- 同一元素不得出现两套圆角；不使用 5/8/20 等裸值。

## Components

### Buttons

- 高度：桌面 28（紧凑行内）/ 32（表单）；compact 44。
- 主操作：`accent`（ink）填充 + `on-accent`（白）文字，每视口最多一个。
- 次要：canvas 底 + `hairline-strong` 边 + `ink` 文字。
- 幽灵：透明底 + `ink-2` 文字，仅用于「拒绝 / 取消」这类低优先动作。
- 发送按钮：`ink` 圆形 30px，白图标（不占强调色预算）。
- 禁用：`ink-3` 文字 + `surface1` 底，不降低整体不透明度。

### Cards & Containers

- 卡片：canvas + 1px `hairline` + `radius-lg`；无阴影（浮层除外）。
- 权限卡：`hairline-strong` 边 + 一层阴影 + 顶部状态 chip；主按钮唯一墨色填充。
- 工具卡：header 用 `surface-code`，正文 mono；状态 chip 用语义 soft 底。
- diff：容器 `radius-lg`，行底用 `diff-add` / `diff-del`，行号 `ink-3`。

### Inputs & Forms

- 高度 32（桌面）/ 44（compact），`radius 6`，1px `hairline-strong`。
- focus：2px `accent`（ink）环（外扩 1px），不改变布局尺寸。
- placeholder 用 `ink-3`，不得更浅。
- 错误：`danger` 边 + `danger` 文字一行，不用红色整块底。

### Navigation

**两层，每类对象一个主入口：**

1. **侧栏**：工作区 + 会话列表。选中 = `surface2` 底 + `ink` + 500；运行中 = `accent`（ink）点。
2. **主区 tab**：会话 / 文件 / 变更。选中 = canvas 底 + `ink` + 500（tab 条本身是 sub）。
3. **检查器**：主区的上下文，不参与一级导航。一个开关（顶部图标）控制开合；
   内部用分段控件切换 文件 / 变更 / 历史 / 包 / 用量 / 活动，选中 = `surface2` + `ink`。
   历史面板展示会话树：缩进表示分支，当前路径 `surface2` + `ink`，节点可回到该点或从这里分叉。

- 不设常驻「新会话」tab；新会话的唯一入口是 tab 行尾 `+`（侧栏不再放同名按钮）。
- 导航选中态不用强调色填充；墨色强调只给运行状态点、主操作、焦点。
- 同类控件只有一种选中语汇；禁止「一个用填充、一个用下划线、一个用白图标」。

## Motion & Interaction

- 时长 120ms（hover/press）/ 160ms（面板开合）；缓动 `ease-out`。
- 只动透明度、位置、尺寸；不动颜色以外的装饰。
- tab 切换不做过场动画；流式输出不做打字机效果。
- `prefers-reduced-motion` 下取消所有非必要位移与淡入。

## Do's and Don'ts

**Do**

- 只用 `theme.ts` 的 token；新增 token 先改本文件再改代码。
- 新文本先选层级（body / ui / caption）再选字号；不即兴写 `fontSize: 11`。
- 每个视口数一遍墨色强调事件，超过 2 个就删；语义状态不算强调。
- 对比度按「实际前景 / 实际底色」计算并写进票；不靠截图感觉。
- 图标按钮必须有 `accessibilityLabel`；focus 必须可见。
- 浮层才用阴影；静态卡片用细线。

**Don't**

- 不引入第二个强调色（含 success/danger 当装饰）。
- 不用强调色填充导航选中态。
- 不用 1.4:1 的细线单独承担结构。
- 不出现 9/10/11px 文本。
- 不留不可达的主题/组件/常量（dark token、重复 `RailMode`、未使用 `SIDEBAR_WIDTH`）。
- 不把用户可见文案写进 daemon/protocol；一律走 app 的 i18n（en + zh-CN）。
- 不复制 Paseo 的商标、截图或具体 trade dress；结构参照不等于皮肤复制。

## Agent Rules

编码 agent 在任何 UI 改动前必须：

1. 读本文件与 `docs/CONSTRAINTS.md`；票上写明涉及的 token 与对比度。
2. 颜色只从 `packages/app/src/styles/theme.ts` 取；允许的字面量文件只有
   `styles/theme.ts`、`components/material-file-icons.ts`
   与 `*.platform.*` 适配层。
3. 字号只从本文件的层级取；不新增档位。
4. 墨色强调预算 ≤ 2/视口；主操作每视口 ≤ 1。
5. 新增/修改的图标按钮补 `accessibilityLabel`；交互元素补 focus 态。
6. 改完跑 `npm run check`；UI 改动再跑 `npm run ui-walkthrough`，截图对照本文件。
7. 视觉决策变化先改本文件并 bump `version`，再改代码——不做静默改版。

## Iteration Guide

- 本文件是设计决策记录：每次修改写清「改什么 / 为什么 / 代价」，并 bump `version`。
- v2.0（2026-12-18，ADR-0010）：**独立原生 Web 客户端（`@pie/web`）与 Agentic Cockpit 多主题体系**。
  采纳 `docs/design/variants/agentic-v2.html`，为桌面 Web 引入 5 套经 WCAG AA 验算的主题（默认暗色
  Obsidian Signal + Carbon Emerald + Midnight Violet + Precision Light + Warm Paper）、44px 统一顶栏、
  236px 多工作区侧栏、24px 细点阵画布、悬浮 Command-Dock Composer、Launchpad 空态与 304px 卡片化检查器；
  重新启用 `Warm Paper` 作为 5 套可选主题之一（由新视觉预览草稿与 owner 明确拍板），并支持自定义 Layout
  局部外观覆写经 `--pie-*` CSS 变量透传外部沙箱 Mod（ADR-0009）。
  代价：`@pie/web`（v2.0 多主题）与 `@pie/app`（v1.8 浅色移动伴侣）在移动伴侣迁移前并存两套主题基线。
- v1.8（2026-10-24，T-048）：**RN/Expo 原生原则收口**。显式锁定浅色模式
  （`userInterfaceStyle: light` + `StatusBar style="dark"`），放弃“自动深色 + 只有
  浅色 token”的混合态；补根布局 Safe area、平台字体映射（iOS `System`/`Menlo`，
  Android `sans-serif`/`monospace`，Web 才用 CSS stack）、手机/iPad 横竖屏、compact
  44 目标覆盖 header/清空/列表删除/空态。error boundary 的旧蓝色 accent 改回 ink。
  代价：深色模式推迟到功能完善后；Dynamic Type 与真机手势仍需设备验证。
- v1.7（2026-10-23，T-037）：设置页聚焦 Pi 核心：**模型配置 + 扩展/包**。标签改为
  通用 / 模型 / 扩展；模型页展示自定义 provider（名称、baseUrl、api、模型数、key
  是否配置）、默认模型与可用模型目录，原始 `models.json` 仍在下方可编辑；扩展页
  用 Pi 的 PackageManager 安装/移除/更新扩展包，并展示当前会话已加载的扩展 /
  skills / prompts。MCP 不是 Pi 核心能力，从主设置界面移除；后端 `mcp.json`
  读写保留，但不再作为核心配置展示。
- v1.6（2026-10-23，T-036）：新增设置页（`/settings`）。顶部是 Pi agent 目录与
  默认模型 / auth provider / 模型 provider / MCP 计数摘要；下面用分段控件切换
  `settings.json` / `models.json` / `mcp.json`，正文是 mono JSON 编辑器。只开放
  这三个文件，`auth.json` 只显示 provider 名、不返回密钥；保存带 revision CAS，
  冲突时要求先重载。页面沿用 canvas + hairline + 墨色主按钮，不新增 token。
- v1.5（2026-10-23，T-035）：检查器新增「历史」段，展示 Pi 会话树：缩进表示
  分支、当前根到叶路径抬升、分叉点显示分支图标；选中节点可 Navigate（同一文件
  内 rewind）或 Fork（新会话）。会话树来自快照的扁平原数据，不在客户端重算 Pi
  语义；条目预览使用 daemon 给的纯文本 preview。分页见 `session.entries` 的
  cursor 契约（最近一页随快照，旧页按需加载）。
- v1.4（2026-10-23，T-029）：**去掉蓝色强调，改为全墨色**。`accent` 直接等于
  `ink #14161A`，主按钮、焦点环、运行状态点、链接都用它；链接改为常驻下划线，
  因为墨色不再靠色相区分可点击。删除 `accentBright`（与 accent 重复）和
  `statusMerged`（重命名/复制文件状态改用 `ink-3`，不再引入紫色）；diff 选区改用
  中性 `borderAccent`。彩色只剩语义状态与代码语法高亮。代价：强调的层级改由
  填充/线宽/下划线承担，同一屏两个墨色主操作会比两个蓝色按钮更难区分——所以
  每视口仍限一个主操作。
- v1.3（2026-10-23，T-025）：**token 与实际代码对齐**。代码块 / 工具卡 header / diff
  纸面统一到 `surface-code`（此前文档写了 token、组件用 surface1/2 顶替）；语义
  soft 与 diff 行底色改为固定值（`success-soft #E7F4EC`、新增 `warning-soft
  #F3EDE0`、`danger-soft #FDECEA`、`diff-add #EAF6EE`、`diff-del #FBEAE8`），
  不再按 12% alpha 现算——固定值才能在每一档表面复核对比度；删除无人使用且从未
  实现的 `accent-soft`；`surface3`（strong）补进表面表，此前只写在正文里。字重
  700 档（`FONT_WEIGHT.bold`）从 token 与代码中移除，标题统一 600；间距表补上
  控件内部的 2 / 6 半档，并删除未使用的 64+ 档。检查器宽度代码回到文档值
  300 / 264–520。
- v1.2（2026-10-23，T-019）：检查器分段补齐「包」与「活动」——v1.1 只写了三项，
  但资源面板与事件流是既有能力，不能因为没写进契约就消失；同时明确新会话只有一个
  入口（tab 行尾 `+`），并新增 `FONT_SIZE.ui = 13` 作为会话行/控件标签档。
- v1.1（2026-10-23，T-018）：`ink-3` 由 `#667085` 改为 `#5D6678` —— 实测该色落在
  raise 档（选中行）只有 4.36:1，低于正文门槛；新值在每档表面 ≥ 4.57:1。同时补
  `radius-2xl 16`（sheet 用），因为组件几何表按角色取该档。
- 改版先审计：对照 `docs/design/audit-2026-10.md` 列出现状差异，再提改动。
- 已否决方向：暖纸 / 衬线标题（`docs/design/variants/index.html` 方案 B）。
  重新考虑需要新的证据（用户测试或品牌决策），不能凭口味回滚。
- 已知债务与还账顺序见 `docs/CONSTRAINTS.md` 的「当前基线」；还清一项就从基线里删一项。
- 暗色主题是独立决策：实现时必须有真实开关、完整 token 与对比度复核，才算进入本文件。
