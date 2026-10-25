# Repo Map

## What this repo is

Pie（π·e）是 Pi coding agent 的跨设备客户端：Electron 桌面 + Expo（iOS/Android/Web）+
本地 daemon。daemon 内嵌 `@earendil-works/pi-coding-agent` SDK，把 Pi 的会话、事件、
权限、扩展和配置包装成 WebSocket wire 协议；客户端不直接读 Pi 文件，而是通过 daemon
使用同一份 `~/.pi/agent` 存储。项目不走 ACP，UI 以 Paseo 的结构为参照（ADR-0005），
视觉语言自立（ADR-0007）。

当前栈：Expo 58 / React Native 0.88 / React 19.3 / RNGH 3.3 / Reanimated 4.7 /
Skia 2.14 / vitest 5。只发布浅色 quiet-SaaS 主题（DESIGN.md v1.8）。

## Main development loop

前置：Node ≥ 22.19；本机需有可用的 Pi 模型配置（`~/.pi/agent`）。

```bash
npm install

npm run check                 # 五包 typecheck + 全部 vitest；合并前必跑
npm run smoke                 # 无 LLM 的 daemon/wire 端到端烟测（临时 agent dir）
npm run ui-walkthrough        # 真实 daemon + fixture + Chrome，38 项 UI 断言
npm run app:build:web         # Expo web 静态导出 → packages/app/dist
npm run smoke:packaged -w @pie/desktop   # Electron 打包 + 打包后启动烟测
```

日常跑：

```bash
npm run daemon                # daemon，默认 127.0.0.1:8760，打印浏览器入口
npm run app:web               # Expo web 开发服务器
npm run dev -w @pie/desktop   # Electron + 托管 sidecar
```

检查优先级：`check` → `smoke`（daemon 改动）→ `ui-walkthrough`（UI 改动）→
`smoke:packaged`（桌面/打包改动）。截图证据在 `ui-walkthrough-shots/`，过程证据在
`.dev/audit/evidence/`。

## Where to start

| Task | Start here | Then inspect |
|---|---|---|
| 加/改 wire 命令 | `packages/protocol/src/commands.ts` | `packages/daemon/src/server/handlers/*`、`packages/client/src/connection.ts`、协议/daemon 测试 |
| 改 daemon 启动/连接/重放 | `packages/daemon/src/server/server.ts`、`connection.ts` | `packages/client/src/ws-transport.ts`、`connection.ts` |
| 改会话生命周期/流式/权限 | `packages/daemon/src/core/host-session.ts` | `src/pi/events.ts`、`src/pi/adapter.ts`、`src/pi/permissions.ts` |
| 改聊天/流式渲染 | `packages/app/src/components/agent-stream/`、`components/chat/` | `stores/connection-store.ts`、`app/w/[workspaceId]/index.tsx` |
| 改 composer / steer / follow | `packages/app/src/components/composer/`、`components/chat/composer.tsx` | `connection-store.sendPrompt`、`protocol/commands.ts` |
| 改文件树/编辑器/markdown | `packages/app/src/file-explorer/`、`file-pane/` | `daemon/services/fs-service.ts`、`fs.list/read/write` |
| 改 git/diff | `packages/app/src/git/`、`git/diff-document/` | `daemon/services/git-service.ts`、`protocol` 的 `git.*` |
| 改会话树/历史 | `packages/app/src/components/workspace/session-tree-panel.tsx` | `protocol/src/tree.ts`、`client/src/tree-store.ts`、`session.*` handlers |
| 改设置/模型/扩展 | `packages/app/src/app/settings.tsx` | `daemon/server/handlers/config.ts`、`services/config-service.ts`、`services/package-service.ts` |
| 改视觉/组件 | `DESIGN.md`、`packages/app/src/styles/theme.ts` | `components/ui/`、`docs/CONSTRAINTS.md`、walkthrough 截图 |
| 改桌面壳/打包 | `packages/desktop/electron/main.mjs` | `packages/desktop/scripts/pack*.mjs`、`electron-builder.json5` |
| 理解 agent 流程/tracker | `AGENTS.md`、`.dev/README.md` | 当前 `.dev/feature-*/spec.md` + `plan.md` |

## Current feature surface

- **会话**：workspace/project 选择、会话 tabs、流式聊天、Steer/Follow 双队列、
  abort/retry、compaction、模型/thinking 选择、usage 统计。
- **权限**：`off|annotations|ask` 三档；权限卡支持拒绝 / 本次允许 / 本会话允许；
  `permission.respondMany` 批量结算。
- **工作区观察**：文件树懒加载、CodeMirror 编辑 + CAS 保存、markdown 预览、
  git 变更列表、Skia diff、文件搜索/查找。
- **会话树**：最近一页快照 + cursor 分页；History 检查器展示分支树；
  Navigate（rewind）/ Fork（at/before）；Fork 后打开新 tab。
- **检查器**：files / changes / history / resources / usage / activity 六段。
- **设置**：General / Models / Extensions。模型 provider/model 增删改、默认模型、
  API key、Advanced JSON；Pi schema 校验；revision CAS；写后 apply 到空闲会话。
  扩展包 install/remove/update。MCP 保留后端配置，不作为核心 UI tab。
- **跨端**：Expo Router 桌面三栏 / compact 双抽屉；中/英 i18n；浅色主题；
  Electron sidecar；web 静态导出。
- **开放性约束**：不做终端通道（ADR-0004）；不做通用 ACP；auth 密钥不出 daemon。

## Architecture map

| 边界 | 责任 | 关键路径 |
|---|---|---|
| `@pie/protocol` | wire 类型、命令/事件映射、树类型；无运行时依赖 | `src/commands.ts`、`src/events.ts`、`src/tree.ts`、`src/errors.ts` |
| `@pie/client` | WebSocket 连接、请求关联、事件 replay、会话树同步状态机 | `src/connection.ts`、`src/tree-store.ts`、`src/ws-transport.ts` |
| `@pie/daemon` | 内嵌 Pi SDK；会话注册表、wire server、handlers、服务层 | `core/host-session.ts`、`server/server.ts`、`server/handlers/*` |
| Pi adapter | 把 Pi SDK 的 session/event/model 类型收口到 Pie wire | `daemon/src/pi/{adapter,events,permissions,ui-context}.ts` |
| daemon services | 文件、git、配置、扩展包；所有磁盘/子进程访问在此 | `services/{fs,git,config,package}-service.ts` |
| `@pie/app` | Expo UI、zustand stores、聊天/面板/设置/移动抽屉 | `src/app/`、`src/stores/`、`src/components/` |
| `@pie/desktop` | Electron 窗口 + sidecar 生命周期 + 打包 | `electron/main.mjs`、`scripts/pack*.mjs` |
| 质量/设计契约 | 视觉 token、可判定质量门槛、ADR、agent 流程 | `DESIGN.md`、`docs/CONSTRAINTS.md`、`docs/adr/`、`AGENTS.md` |

数据面：桌面/移动/Web 都连同一个 daemon；桌面由 sidecar 启动 daemon（ADR-0008）。
daemon 与 `pi` TUI/CLI 共享 `~/.pi/agent`，会话 JSONL 是权威状态。

## Main flows

### 1. 一次命令请求

`app store` → `@pie/client` request envelope → daemon `CommandRouter.dispatch` →
`server/handlers/*` → `HostSession` / service → result envelope → app store 更新 UI。
协议新增字段是加法；错误码使用 `protocol/src/errors.ts` 的稳定值。

### 2. 一次会话流式回合

`session.prompt` → `HostSession.prompt` → Pi `AgentSession` → Pi 事件经
`pi/events.ts` 映射为 `session.*` wire 事件 → `HostSession` coalesce/delta →
`connection-store` 写入流式状态 → `agent-stream`/ChatList 渲染。回合结束发
`session.settled`；snapshot/tree 用于重连和分支同步。

### 3. 一次配置写入与生效

Settings UI → `config.write` 或 `config.models.*` → `ConfigService`（revision CAS、
`<file>.lock`、temp+rename、1 MiB cap、models.json Pi schema/runtime 校验）→
`config.apply {files}` → 空闲 HostSession 执行 `ModelRuntime.refresh`（models）或
`AgentSession.reload`（settings/mcp）；busy 会话跳过。

## Conventions that matter

- **daemon 是唯一数据面**：app 不直接 import Pi SDK、不直接读 `~/.pi/agent`；
  Pi 类型只出现在 daemon adapter 后面。
- **协议只做加法**：新命令/事件加到 `commands.ts`/`events.ts`；不要复用旧字段
  改变语义。命令名是 dotted namespace。
- **配置写入必须 CAS**：`expectedRevision`；文件锁 + 原子写；`auth.json` 只返回
  provider id，不返回密钥。
- **app 文案走 i18n**（`en` + `zh-CN`），daemon 不持有展示文案。
- **视觉只读 token**：颜色/字号/间距从 `styles/theme.ts` 取；改视觉先改
  `DESIGN.md` 并 bump version。当前只支持浅色。
- **测试层级**：纯逻辑 vitest；daemon wire `npm run smoke`；UI 行为
  `npm run ui-walkthrough`；打包 `smoke:packaged`。修 bug 不放宽断言。
- **Pi 依赖收口**：daemon package 固定 `@earendil-works/pi-coding-agent` 版本；
  desktop staging 用根 lockfile 固定全部 Pi 包，避免 npm 把传递依赖升到 1.4。
- **Native 注意**：iOS 字体用 `System`/`Menlo`，Android 用 `sans-serif`/`monospace`；
  CSS font stack 只给 web。react-native-gesture-handler 3 的
  `LegacyScrollView` 用于 diff 视口的 `waitFor` 关系（新 ScrollView 无此 prop）。

## Do not waste time on

- `node_modules/`、`dist/`、`packages/desktop/dist-out/`、`ui-walkthrough-shots/`：
  依赖/构建/截图证据，不是源码。
- `packages/desktop/dist/`：打包 staging，随时可重建。
- `docs/design/variants/`、`docs/paseo-ui-reuse.md`：历史方案/审计依据；当前视觉
  以 `DESIGN.md` 为准。
- `packages/daemon/public/`：保留给零依赖 daemon 演示页和 smoke 面板，不是正式 UI。
- `packages/app/android/` / `ios/`：当前 CNG 目录，通常由 `expo prebuild` 生成；
  不要手改生成的原生工程。
- 不要为 MCP 重新加主设置 tab：ADR/架构已决定它不是 Pi 核心 UI 面。

## Open questions

- 原生 iOS/Android 尚未在真机/模拟器编译验证（环境无 Java/Android SDK/Xcode）；
  safe area、Dynamic Type、RNGH 3 手势仍是发布前残余。
- P3 的 relay + 推送、CLI、语音、沙箱会话、凭证面尚未开始。
- 深色主题已明确延后；当前只有浅色 contract。
- `Text.defaultProps` 全局字体注入、haptics、Dynamic Type 全量回归仍是后续 polish。
- 静态 web 部署需要 SPA fallback；当前验证使用本地静态服务器根入口。
