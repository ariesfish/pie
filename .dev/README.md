# `.dev/` — agent process memory & tracker

pi-dev-mode 约定：`.dev/` 是 agent 的工作区，不是产品源码。目录在场即启用对应能力；删除即回到无账本行为。

本仓库采用 **feature-first** 布局：一次大需求 = 一个 `.dev/feature-<slug>/` 目录，spec、票图、勾选全在里面。

## 布局

```
.dev/
├── README.md                  # 本文件（tracked）
├── feature-<slug>/            # 一次工作的全部（tracked）
│   ├── spec.md                # 契约
│   ├── plan.md                # 切片图 = 工单索引
│   ├── todo.md                # 勾选 + triage 标记
│   ├── research.md            # 调研笔记（可选）
│   └── tickets/T-XXX.md       # 全文票（plan 行装不下时）
├── feature-archive/           # 2026-10 迁移前的 SPEC/spec/tasks 冻结记录（tracked，只读）
├── inbox/                     # 未归属入件（ignored）
├── lifecycle/                 # gate.sh 本地账本（ignored）
│   ├── README.md
│   ├── items/<slug>/T-XXX/state.json
│   └── observe/               # L4 桩，故意不实现
└── audit/                     # 本地决策台账与证据（ignored）
    ├── <slug>-T-XXX.tsv       # 七列决策台账
    └── evidence/              # 截图 / report / verdict / ws 录包
```

命名契约：顶层 feature 目录以 `feature-` 起头，整名即 slug；保留名 `inbox/`、`lifecycle/`、`audit/`、`feature-archive/` 不用该前缀。**T-id 在各自 feature 目录内从 `T-001` 起唯一递增**（跨需求可重号，目录内永不重排），跨需求引用写作 `<slug>/T-XXX`。历史全库编号（`T-001..T-048`）保留只读兼容。

## tracked / ignored 的取舍

- **`README.md` 与 `feature-*` 入库**：需求契约（`spec.md`）、切片图（`plan.md`）、检查单（`todo.md`）随 git 走，便于跨设备续跑与同仓评审。
- **`lifecycle/`、`audit/`、`inbox/` 不入库**：本地门控账本、临时证据截图、过程台账属于易变/大体积临时产物，不污染提交历史。

当前特性：**`feature-web-agentic-v2/`**（独立原生 Web 客户端 `@pie/web` + Agentic v2.0）：规格在本目录 `spec.md`，工单权威源迁至 GitHub Issues（`feature:web-agentic-v2`，`#1` Parent + `#2`..`#7` 子工单 `[web-agentic-v2/T-001..T-006]`）。
历史本地存档：`feature-mod-authoring-studio/`、`feature-pi-native-governance/`、`feature-workbench-hardening/`、`feature-composable-ui/`、`feature-ui-redesign/`、`feature-archive/`。

## 常用命令

```bash
# 开票（建立本地 .dev/lifecycle/ 账本条目，幂等）
bash /path/to/pi-dev-mode/gates/gate.sh open feature-composable-ui/T-001 "标题"

# D 类门：真实命令
bash /path/to/pi-dev-mode/gates/gate.sh run feature-composable-ui/T-001 tdd -d packages/app -- npx vitest run

# 关票
bash /path/to/pi-dev-mode/gates/gate.sh close feature-composable-ui/T-001 --note "原因"
```

账本存在与否只影响 D/A 类门，不影响其它技能行为。
