---
version: 2.2
name: Pie design system
description: 面向多风格人格 Agentic Cockpit 驾驶舱的工程工具视觉体系：桌面 Web（@pie/web）提供 5 套差异化设计语言且均经 WCAG AA 验算的主题（Noir Technical / Neon Terminal / Twilight Studio / Swiss Studio / Warm Editorial）与精细化控件组件体系；移动伴侣端（@pie/app）在 compact 使用 WT-Bot 风格的浅色对话界面。
resolved-from-defaults:
  palette: multi_theme_five_personas  # v2.1: 5 套差异化风格人格主题（obsidian 默认 / emerald / violet / precisionLight / warmPaper）
  typography: inter                   # 系统 UI 栈；emerald 控件 chrome 走 mono，warmPaper 标题走衬线 display
  display: theme_persona_driven       # warmPaper 启用 editorial serif display (500)；其余主题同体或 mono
  mood: agentic_cockpit               # 暗色驾驶舱默认 + 终端/暮色/瑞士白/暖纸编辑五种性格
  density: compact                    # 桌面工具；移动伴侣端在 compact 断点按 density 放大触控尺寸
  exclude: [stock_photos, arbitrary_unverified_hex, sub_12px_text]
colors:
  # Default theme (v2.1 Web): Obsidian Signal — Noir Technical (dark, WCAG AA >= 4.87)
  background: "#0A0B0F"
  surface: "#111319"
  surface-raised: "#181C24"
  surface-strong: "#222733"
  surface-code: "#0E1117"
  text-primary: "#EDF2F7"
  text-secondary: "#A2ABB9"
  text-tertiary: "#8994A6"
  accent: "#38BDF8"
  hairline: "#222631"
  hairline-strong: "#33394A"
  on-accent: "#06131F"
typography:
  display:
    fontFamily: "System (iOS/Android) / var(--font-display) on web (editorial serif in warmPaper)"
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.25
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

v2.1 方向（审计基线见 `docs/design/audit-2026-12.md`，承接 ADR-0010）：
- **桌面 Web（`@pie/web`）**：**五种风格人格的多主题 Agentic Cockpit**。5 套主题不再只是强调色互换，而是分别映射 `ui-design` 风格库中的五种设计语言——从色彩亮度阶梯、圆角几何、画布材质、字体声部到浮层质感全面分化，同时全部通过自动化 WCAG AA 对比度门禁（所有文本/表面组合 ≥ 4.74:1，正文字号严格 ≥ 12px）。各大核心控件（Command-Dock 自定义选择器、凹槽分段轨道、用户消息卡、工具执行卡、Launchpad 任务卡、KPI 仪表卡、Diff 行内柔和高亮、命令面板与可视化主题预览卡）按统一工程质感重制。
- **移动伴侣（`@pie/app`）**：宽屏遵循 v1.8，窄屏按下文 v2.2 覆盖。

## Multi-Theme Personas (v2.1 Web — 5 Distinct WCAG AA Design Languages)

`@pie/web` 通过根元素 `data-theme="<id>"` 与 CSS 自定义属性热切换 5 套风格人格主题（快捷键 `1–5` / Settings → Theme / `⌘K`），并同步将核心色映射为 `--pie-*` 注入所有外部沙箱 Mod（ADR-0009）：

| Theme ID | 显示名 | 风格语言（`ui-design` 库） | 模式 | `s0` / `s1` / `s2` | `fg` / `fg2` / `fg3` | `accent` / `accent-ink` / `on-accent` | 圆角 (`sm/md/lg/xl`) | 材质与字声 |
|---|---|---|---|---|---|---|---|---|
| `obsidian`（默认） | Obsidian Signal | `noir-technical` | dark | `#0A0B0F` / `#111319` / `#181C24` | `#EDF2F7` / `#A2ABB9` / `#8994A6` | `#38BDF8` / `#56CCF9` / `#06131F` | `6 / 8 / 11 / 14px` | 纯碳石墨 + 24px 细点阵 + 顶缘微高光 |
| `emerald` | Carbon Emerald | `neon-terminal` | dark | `#050807` / `#0A100D` / `#111A16` | `#E6F4EE` / `#98B3A7` / `#7E9C8F` | `#22E59B` / `#2EEAA2` / `#031910` | `2 / 3 / 4 / 6px` | 纯黑硬件台 + 28px 细线网格 + 控件等宽字 |
| `violet` | Midnight Violet | `atmospheric-wash` + `glassmorphic` | dark | `#141224` / `#1B1831` / `#242041` | `#F3F0FC` / `#B9B2D8` / `#9D96C2` | `#C084FC` / `#D4A8FF` / `#160A2B` | `8 / 10 / 14 / 18px` | 抬升暮紫底 + 柔和极光晕（无点阵）+ 毛玻璃浮层 |
| `precisionLight` | Precision Light | `quiet-saas` + `institutional-fintech` | light | `#FFFFFF` / `#F6F7FA` / `#ECEFF5` | `#0F172A` / `#445066` / `#536075` | `#2563EB` / `#1D4ED8` / `#FFFFFF` | `6 / 8 / 12 / 16px` | 纯净白纸（无网格）+ 冷石材边栏 + 轻阴影抬升控件 |
| `warmPaper` | Warm Paper | `warm-editorial` | light | `#FAF7F2` / `#F2ECE2` / `#E8E0D2` | `#211C17` / `#544C42` / `#60574C` | `#B54A25` / `#9A3412` / `#FFFDF9` | `7 / 9 / 13 / 18px` | 亚麻暖纸 + 象牙白抬升卡（`#FFFDF9`）+ 衬线展示标题（500） |

### Agentic Cockpit Layout & Control Contracts (v2.1 Web)

- **统一顶栏（44px）**：左侧精炼 `π Pie` 品牌徽章与在线状态点 + 无框 ghost 布局切换器（`Coding` / `Personal Assistant` / 自定义 Layout）+ 仅在非就绪/运行中/待审批时显示的动态状态 pill；右侧为凹槽式 `⌘K` 命令搜索胶囊与右侧面板开关。主题切换集中在 Settings → Theme（含可视化预览卡）与 `1–5` / `⌘K`。
- **左栏（240px）**：内嵌搜索框（`/`）+ 可折叠多工作区组（微圆角字母标 + 计数 + 新建图标）与会话列表（活跃行左缘 2px `accent` 指示条 + 柔和表面抬升）+ 带图标与 `⌘,` 键帽的 Settings 底栏与 Pi 版本号。
- **中央主舞台**：
  - 38px **跨工作区标签条**：活跃标签抬升并连接画布；跨工作区徽章限制最大宽度（76px 省略）以保障标签标题完整可读；关闭按钮悬停/激活可见。
  - **Agentic Cockpit 流画布**（内容列 max-width `960px`，画布材质随主题切换）：
    - **用户消息卡**：去告警式粗左边框，采用柔和色阶卡片（`--user-bg` + `--user-border` + 微高光 + 精炼头像徽标），与助手内容拉开清晰轮次节奏。
    - **Reasoning 折叠块**：悬停有表面反馈的胶囊头 + 细竖轨正文 + 耗时/token 元信息胶囊。
    - **工具执行卡**：头部收敛为单枚状态染色图标徽章 + 等宽工具名 + 单行参数摘要 + 耗时 + 状态胶囊 + 尾置 chevron；展开体以细线分节与单一内嵌代码井消除多层套盒。
    - **Security Clearance 权限审批卡**：顶部/左侧 `warn` 语义边 + 清晰结构化参数表 + 明确优先级操作条。
    - **代码与 Diff 视图**：代码块底面与画布拉开清晰明度差；Diff 行内词级变更使用柔和半透明高亮（`--diff-inline-add` / `--diff-inline-del`）配 `--fg` 文本，杜绝刺眼纯色块。
  - **悬浮 Command-Dock Composer**：采用 `--dock-bg` + `--shadow-float` + 顶缘微高光（`violet` 叠加毛玻璃）；彻底替换原生 `<select>` 为自定义无障碍 Popover Picker（模型按 provider 分组含上下文窗口胶囊；思考强度带 5 格视觉等级条）；内置环形 Context 水位计与 Stop / ⚡Steer / Follow-up / Send 操作组。
  - **Agent Launchpad 空态**：细线分隔状态胶囊 + 26px 展示标题（`warmPaper` 启用 500 字重衬线）+ 2×2 带语义图标徽章与微抬升悬停反馈的快捷任务卡 + 悬浮 Composer。
- **右检查器（默认 360px，最小 340px，可收起/拖宽/配置可见标签）**：顶部采用统一**凹槽分段控件**（`.seg-track` + 抬升激活项）切换 Files / Git / Tree / Ext / Usage / Events；Usage 面板强化 18–22px 等宽 KPI 层级；Session Tree 全部节点标签 ≥ 12px。
- **浮层弹窗**：`⌘K` 命令面板去全宽霓虹输入底线、增加分类图标/主题色块与底部快捷键图例；Settings 弹窗左侧导航带图标，Theme 页以**迷你工作台可视化预览卡**呈现五套主题的真实色阶、圆角与字声。

---

## 手机端对话（v2.2，@pie/app，宽度小于 720）

连接、工作区和聊天参照 WT-Bot 浅色界面，以下差异优先于 v1.8。暖白画布 phonePaper（#FEFDFB）、正文 phoneInk（#222825）、用户气泡 phoneMist（#EBF2EE）、中性底 phoneWash（#F3F3EF）、主操作和 π 标识 phoneTint（#216D60）。白色浮层和现有辅助文字、语义色、代码样式保留。
- 单行居中标题。左侧会话，右侧检查器，点标题打开已开页面、新会话和命令菜单。原生与 Web 共用 44px 以上触控目标和可滚动菜单。
- 对话用 16px 正文，助手直接排在纸上，用户气泡右对齐，最大宽度 88%，圆角 24、右下角 6。空会话显示 π 标识和可编辑的任务提示。
- 输入栏用白底、26px 圆角和一层阴影，收起时仅显示附图、输入框和圆形上箭头。编辑时展开模型、思考和发送操作。流式期间保留停止、引导、排队。按键、提示与头像允许胶囊或圆形轮廓。

## Legacy v1.8 Contract (`@pie/app` Mobile Companion — Light Ink)

以下原 v1.8 规则继续作为 `@pie/app`（Expo 移动伴侣壳与历史稳定基线）的基础契约，手机端差异见上节：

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
- v2.2（2026-12-24）借鉴 WT-Bot 的单行标题、对话气泡与伸缩输入栏，给手机键盘和消息留出空间。切换已开标签与调用命令需要先点标题，桌面布局保持不变。
- v2.1（2026-12-19，UI 风格分化与核心控件重制，审计见 `docs/design/audit-2026-12.md`）：
  **改什么**：① 将 5 套 Web 主题按 `ui-design` 风格库分化为五种完整设计人格（`obsidian` = Noir Technical 碳石墨点阵、`emerald` = Neon Terminal 纯黑锐角网格 + 等宽控件字、`violet` = Twilight Studio 抬升暮紫 + 极光晕 + 柔角毛玻璃、`precisionLight` = Swiss Studio 纯净无底纹白纸 + 轻阴影抬升、`warmPaper` = Warm Editorial 亚麻暖纸 + 象牙白卡片 + 500 字重衬线标题），全量文本/表面对比度经自动化 WCAG AA 单测锁定（≥ 4.74:1）；② 重制主要控件：用无障碍自定义 Popover Picker 替代 Command-Dock 原生 `<select>`，统一凹槽分段控件（检查器 / Diff / 语言），重制用户消息卡（去告警式左粗边）、工具执行卡（消除三图标堆叠与三层套盒）、Diff 行内柔和高亮、Launchpad 图标任务卡、Usage KPI 仪表卡、命令面板与 Settings 迷你工作台主题预览卡；③ 清理全部 <12px 违规字号，并使文档与 960px 流宽 / 360px 检查器对齐。
  **为什么**：v2.0 实拍审计显示 5 套主题仅替换强调色、辨识度弱，且原生 `<select>`、散落分段按钮、三层套盒工具卡与刺眼实心 diff 高亮拉低了整体工具质感。
  **代价**：主题级 CSS 变量与自定义 Picker 代码量小幅增加；`warmPaper` 启用平台系统衬线作为展示字体（正文仍为无衬线）；`@pie/app` 移动伴侣维持 v1.8 浅色契约不受影响。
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
