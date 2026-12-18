# AGENTS.md — Pie

Pie（π·e）是 Pi coding agent 的跨设备客户端：Electron 桌面 + Expo 移动 + Web。
daemon 内嵌 Pi SDK，与 `pi` TUI/CLI 共享 `~/.pi/agent` 存储。

先读本文件，再按需读 `docs/agents/` 下的仓库配置。非平凡任务按 pi-dev-mode 路由
（spec → tickets → implement → review），不要直接开写。

## 常用命令

```bash
npm run check                 # 五个包 typecheck + vitest（合并前必跑）
npm run typecheck             # 只跑类型
npx vitest run                # 只跑测试
npm run smoke                 # 无 LLM 端到端烟测（临时 agent dir）
npm run ui-walkthrough        # UI 交互验收，截图落 ./ui-walkthrough-shots
npm run daemon                # 本地 daemon，默认 127.0.0.1:8760
npm run app:web               # Expo web
npm run app:build:web         # 静态 web 导出 → packages/app/dist
```

UI / daemon 行为改动的验收走 `.pi/skills/verify-pie/`（真实面驱动 + 证据落盘），
不要用"应该能工作"替代。

## 仓库结构

```
packages/protocol   wire 协议类型与编解码
packages/client     类型化 daemon 客户端（连接/重放/会话树同步）
packages/daemon     内嵌 Pi SDK 的本地服务 + 内置演示页
packages/app        正式 UI（Expo Router，中/英）
packages/desktop    Electron 壳 + sidecar
docs/               架构、ADR、术语、agent 配置、设计
.dev/               agent 过程记忆与工单（见 .dev/README.md）
```

## Agent skills

### Issue tracker

工单唯一权威源为 **GitHub Issues**（`gh` CLI）：父需求标题写作
`[<short-slug>] <Feature title>`，子工单标题写作 `[<short-slug>/T-XXX] <Summary>`，
配合 `feature:<short-slug>` 与五角色 triage labels，子工单挂为父需求 sub-issues。
需求规格保留在 `.dev/feature-<slug>/spec.md`。见 `docs/agents/issue-tracker.md`。

### Triage labels

五角色词汇原样作为 GitHub Issue labels 使用（`needs-triage` / `needs-info` /
`ready-for-agent` / `ready-for-human` / `wontfix`），配合 `feature:<short-slug>`
区分不同特性。见 `docs/agents/triage-labels.md`。

### Domain docs

单一上下文：术语在 `docs/GLOSSARY.md`，决策在 `docs/adr/`，架构在
`docs/architecture.md`；视觉契约在根 `DESIGN.md`，质量门槛在
`docs/CONSTRAINTS.md`。见 `docs/agents/domain.md`。

## 工作流

- **spec**：`.dev/feature-<slug>/spec.md`（随 git 跟踪）；不再有根 `spec/`。
- **tickets**：发布到 GitHub Issues（`[<short-slug>/T-XXX]` + `feature:<short-slug>` + sub-issues）。
- **账本**：`.dev/lifecycle/`（gate.sh，ignored，本地过程账本）。开票/关门/裁决按
  `.dev/README.md` 的命令执行，item id 用 `feature-<short-slug>/T-XXX`；台账行落
  `.dev/audit/feature-<short-slug>-T-XXX.tsv`（ignored）。
- **证据**：`.dev/audit/evidence/<run>/`（ignored）；结论里引用可复跑的路径，
  不贴大段日志。
- **设计**：任何 UI 改动先读根 `DESIGN.md`；参考图与方案预览在 `docs/design/`。
  视觉改动不得绕过契约临时发明 token。
- **提交**：按 `commit` 技能（Conventional Commits、英文 subject），只提交
  本次改动；不 push、不 squash。

## 记录在案的偏差

这些是与 pi-dev-mode 默认约定的刻意差异，改之前先改这里：

1. **工单切回 GitHub Issues，规格保留在 `.dev/feature-<slug>/spec.md`**：
   2026-12 起新特性工单统一用 GitHub Issues（`[<short-slug>/T-XXX]` + `feature:<short-slug>`
   + sub-issues）作为单一权威源，避免跨特性重号与双源漂移；历史本地目录
   `.dev/feature-composable-ui/`、`.dev/feature-ui-redesign/`、`.dev/feature-archive/`
   保持只读存档。
2. **`.dev/` 只跟踪需求文档**：`README.md` 与 `feature-*` 随 git 跟踪；`lifecycle/`、
   `audit/`、`inbox/` 等本地临时账本与证据不入库。
3. **术语文件在 `docs/GLOSSARY.md`**（旧路径根 `GLOSSARY.md` 已迁移）；
   ADR 继续放 `docs/adr/`。
