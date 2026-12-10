# Spec — UI 重做：quiet-saas 契约 + 导航收敛

- 日期：2026-10-23
- 状态：方向已确认（owner：A · quiet-saas；导航按预览收敛）
- 契约：根 `DESIGN.md` v1
- 基线：`docs/design/audit-2026-10.md`、`docs/design/variants/index.html`

## Objective

把 `packages/app` 的视觉语言从「Paseo 移植皮肤」换成 `DESIGN.md` v1，并把三层
导航收敛为两层；同时清掉审计里的真实缺陷。不新增产品功能。

## Implementation decisions

1. **Token 单一真源**：`packages/app/src/styles/theme.ts` 按 DESIGN.md 的
   palette / type / radius 重写；组件只读 token。允许字面量的文件仅
   `theme.ts`、`syntax-palette.ts`、`material-file-icons.ts`、`*.platform.*`。
2. **浅色为 v1 唯一主题**：删除不可达的 dark 注册与 `_layout.tsx` 的强制
   `setTheme("light")`；`accentBright` 不再退化为 `accent`。暗色是独立决策，
   重新引入需要完整 token 与对比度复核。
3. **导航两层**：侧栏（工作区 + 会话）→ 主区 tab（会话/文件/变更）→ 检查器
   （主区上下文，单开关 + 文件/变更/用量分段）。删除常驻 `New session` tab、
   rail 模式条与重复的新会话入口；tab 行尾只留一个 `+`。
4. **选中态一套语汇**：`surface-raised` 底 + `ink` 字；tab 选中为 canvas 底；
   导航选中不用强调色填充。强调色只给主操作、运行状态点、焦点环。
5. **排版**：正文 15，UI 13，最小 12；不出现 9/10/11px；密度靠间距与字重。
6. **文案边界**：用户可见字符串只在 app 的 i18n（en + zh-CN）；daemon/protocol
   不承载展示文案。
7. **缺陷并入对应切面**：重复 `<Package>` 图标、rail 选中白图标（1.2:1）、
   重复 `RailMode`、`SIDEBAR_WIDTH` 常量漂移在所属票内修掉。

## Out of scope

- 暗色主题、暖纸方案（已否决）、新面板/新功能、Paseo 结构替换、relay/推送。
- 协议与 daemon 行为改动（除文案边界一处）。

## Acceptance criteria

- [ ] [check] `theme.ts` 的 token 与 DESIGN.md 一致；allowlist 之外无新增 hex/rgba。
- [ ] [check] `npm run typecheck` 5 包 0 错；`npx vitest run` 0 failure。
- [ ] [check] 导航唯一性：无恒驻 `New session` tab；`+` 只有一个；检查器只有一个开关；rail 模式条不存在。
- [ ] [check] 字号下限 12；正文 15；强调色 ≤ 2/视口，主操作 ≤ 1。
- [ ] [evidence] `npm run ui-walkthrough` 全步绿 + 桌面/紧凑截图对照 DESIGN.md。
- [ ] [evidence] 对比度表（前景/实际底色，实测）写进各票。
- [ ] [judgment] 审计中的 4 个真实缺陷全部复核关闭；无新增同类缺陷。

## Ask-first triggers

- 改动 DESIGN.md 的 token、层级或导航模型。
- 新增第二种强调色、引入暗色主题、改 Paseo 结构边界。
- 需要放宽 `docs/CONSTRAINTS.md` 的底线或既有断言。

## Open questions

无。方向与导航已由 owner 确认；实现细节落在各票。
