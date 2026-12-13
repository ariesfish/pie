# Spec — Multi-Session Concurrent Layouts (`feature-multi-session-layouts`)

- **Feature slug**: `feature-multi-session-layouts`
- **Status**: Closed (all tickets `T-001`..`T-005` implemented, verified, and signed off by owner on 2026-12-13)
- **Depends on**: `ADR-0009`, `feature-workbench-hardening`, `feature-pi-native-governance`, `feature-mod-authoring-studio`
- **Visual & quality contracts**: `DESIGN.md` v1.8, `docs/CONSTRAINTS.md` (C1–C8, D1–D7)

## 1. Problem & Goal

Pie's daemon (`packages/daemon`) already supports attaching one WebSocket client to multiple concurrent Pi sessions (`ctx.connection.subscribed: Set<string>`), holds independent per-session write locks, and tags every session wire command and event with `sessionId`. Likewise, `@pie/protocol` already reserves an optional `sessionId?: string` field on `{ builtin: "session" }` desktop layout blocks (ADR-0009).

However, `@pie/app` is still single-session:
- `useConnectionStore` holds a single module-level `SessionTreeStore`, drops all session events whose `sessionId !== activeSessionId`, and detaches the previous session on every `switchSession` / `startSession`.
- `SessionBlock`, `SessionPanel` (inside `SplitContainer`), `ChatList`, `Composer`, `PermissionCard`, `PermissionBatchBar`, and `WidgetsPanel` implicitly read the single global `sessionId` (and `Composer` uses hardcoded DOM IDs `pie-composer-input` / `pie-composer-card` that collide when two composers mount together).
- `HostSystemOverlay` checks only whether *any* chat surface is visible, rather than whether the specific session raising a permission card or widget is rendered inline.

**Goal**: Activate true concurrent multi-session execution in Pie Desktop/Web so users (and AI-authored layouts) can place two or more live Pi `session` blocks side-by-side—or split two chat tabs in `coding`—with independent transcripts, concurrent streaming deltas, isolated tool calls/widgets/permissions, independent composers, and zero regression to single-session layouts or mobile/compact views.

## 2. Core Contracts

### 2.1 Concurrent Multi-Session Client Pool (`@pie/app`)
- Replace the single module-level `SessionTreeStore` with a `Map<SessionId, SessionTreeStore>` pool and a `sessionsById: Record<string, SessionRuntimeSlice>` map in `useConnectionStore`.
- Each `SessionRuntimeSlice` isolates: `revision`, `olderHistory`, `streaming`, `deltaText`, `deltaKind`, `queue`, `usage`, `toolCalls`, `permissions`, `permissionSelection`, `dialogs`, `extStatuses`, `extTitle`, `lastNotify`, `pendingEditorText`, `timeline`, `widgets`, `refCount`, and `attached`.
- Keep top-level `sessionId` as the **focused session** and automatically project `sessionsById[focusedSessionId]` onto top-level flat fields (`revision`, `streaming`, `deltaText`, `permissions`, `toolCalls`, `queue`, `usage`, `timeline`, etc.) so all existing selectors, right-rail panels, and single-session unit tests keep working unchanged.
- **Event isolation**: `applyStoreEvent` accepts events for any session that is either focused (`sid === state.sessionId`) or actively held in the pool (`attached || refCount > 0`), updating only that session's tree & slice (and mirroring to top-level only when focused). Events for unsubscribed sessions continue to be dropped (except `LIST_LEVEL_EVENTS`).
- **Ref-counted lifecycle**:
  - `acquireSession(sessionId, sessionPath?)`: increments `refCount`; attaches via `session.attach` if not yet attached (deduplicating concurrent calls) without detaching other sessions.
  - `releaseSession(sessionId)`: decrements `refCount`; sends `session.detach` only when `refCount === 0` AND `sessionId !== focusedSessionId`.
  - `focusSession(sessionId, sessionPath?)`: shifts focus (and top-level projection) to `sessionId`, attaching it if needed, detaching the prior focused session only when its `refCount === 0`. Focusing an already-mounted slot is instantaneous (zero detach, zero re-attach).
  - `switchSession(sessionId, sessionPath?)`: preserves single-session semantics (`refCount === 0` detaches prior session before attaching next), while keeping any slot-pinned sessions (`refCount > 0`) alive.
  - `createSession(workspace, opts?)`: creates a new daemon session, applies model/thinking presets, attaches it without detaching pinned slots, and returns its `sessionId`.
  - Reconnect: `PieConnection` reconnect re-attaches the focused session plus all pool entries with `refCount > 0`.
- **Parameterized selectors & actions**:
  - `useSessionTimeline(sessionId?)`, `useSessionTreeView(sessionId?)`, `useSessionSlice(sessionId?)`.
  - `sendPrompt`, `abortRun`, `loadOlderEntries`, `navigateToEntry`, `forkAtEntry`, `clearPendingEditorText`, `togglePermissionSelection`, `clearPermissionSelection`, `respondPermissionsBatch` accept an optional `targetSessionId` (defaulting to focused `sessionId`).
  - `respondPermission(requestId, decision)` resolves the owning session automatically across all slices.

### 2.2 Layout Protocol & Interaction State (`@pie/protocol`, `desktop-layout-store.ts`)
- Extend `DesktopLayoutInteractionState` additively with:
  ```ts
  sessionSlots: Record<string, string>; // nodeId -> sessionId
  ```
  `emptyLayoutInteractionState()` initializes `sessionSlots: {}`; `sanitizeLayoutInteractionState()` safely preserves valid entries while staying backward compatible with persisted JSON lacking `sessionSlots`.
- Add layout command `layout.bindSession` (`{ id: string; sessionId: string | null }`):
  - Validates that `id` targets a `block` node with `content.builtin === "session"` (in tree or floating layer).
  - Sets or clears `interaction.sessionSlots[id]` and persists per workspace + layout (declaration JSON remains untouched per ADR-0009).
- Add pure layout inspection helpers in `@pie/protocol`:
  - `countSessionBlocks(layout)`
  - `collectVisibleSessionSlots(layout, interaction)`
  - `isSessionRenderedOnChatSurface(layout, interaction, sessionId, focusedSessionId, visibleSplitSessionIds?)`
- Forward `sessionId?: string` (from `content.builtin === "session" ? content.sessionId : undefined`) into `BuiltinBlockProps` in `DesktopLayoutRenderer`.
- Extend `UiLayoutTemplateKind` with `"dual-session"`.

### 2.3 Single-Source Parameterized Chat Surfaces & Slot Ergonomics (`CONSTRAINTS.md` C8, `DESIGN.md` v1.8)
- `ChatList`, `Composer`, `PermissionCard`, `PermissionBatchBar`, and `WidgetsPanel` accept optional `sessionId?: string` (and `Composer` accepts optional `slotId?: string` so web DOM `nativeID`s, Enter-send, paste, drag-and-drop, and `@` file mention focus never collide across side-by-side composers).
- **Slot header visibility rule** (zero regression on single-session layouts):
  - `SessionBlock` renders a compact slot header ONLY when the active layout contains ≥ 2 `session` blocks, OR the block has an explicit `declaredSessionId`, OR `interaction.sessionSlots[nodeId]` is set, OR `props.showSlotHeader === true`.
  - Single-session layouts (`coding`, `assistant`, `clip-studio`, `split-mod`, `studio`) remain visually identical with zero extra chrome.
- **Multi-session slot binding & UX**:
  - Slot precedence: `interaction.sessionSlots[nodeId] ?? declaredSessionId ?? (isPrimarySlot ? focusedSessionId : null)`.
  - Secondary unbound slots never silently mirror the primary slot's session; instead they render a calm `surface0` slot picker card offering **"+ New session"** (creates & binds a new session directly in that slot) or picking any existing workspace session in 1 click.
  - Compact slot header (`34–36px`, `surface1` idle / `surface2` + `borderAccent` focused): status dot (`foregroundExtraMuted` idle, `accent` while streaming), session switcher popover (workspace sessions + "+ New session" + unpin/clear), pending-permission warning chip if any, and quick `+` button.
  - Interacting with any slot (header, message list, composer focus) focuses that slot's session so right-rail inspector (`Usage` / `History` / `Activity`) and header `ext.status` track the active slot without detaching sibling slots.
  - Clicking a session in `LeftSidebar` while in a multi-session layout focuses the slot already showing that session, or binds it into the active/primary slot without detaching sibling slots.
- **Split-pane `coding` sessions**:
  - `SessionPanel` (`register-panels.tsx`) acquires/releases `target.sessionId`, passes `sessionId={target.sessionId}` and unique `slotId` to `ChatList` & `Composer`, and `WorkspaceScreen` uses `focusSession` on tab switch so two split chat tabs in `coding` also run concurrently.
- **HostSystemOverlay multi-session safety**:
  - Surfaces fallback permission cards for ANY attached session whose chat surface is NOT currently visible inline (and never duplicates cards already rendered inline in a visible `SessionBlock` or `SplitContainer` pane).
  - Surfaces blocking `session.ext.dialog` modals across all attached sessions (with a compact session badge when > 1 session is attached).
  - Surfaces fallback widgets for attached sessions without a visible widget/chat surface.

### 2.4 Shipped `dual-session` Layout, Template, ModBridge & Docs
- Ship read-only `packages/daemon/shipped-ui/layouts/dual-session.json` (`id: "dual-session"`, `name: "Dual Sessions"`):
  - `workspace_header` + collapsible `sidebar` (hidden by default, toggleable via header button or `ctrl+shift+b`) + two equal-weight (`weight: 1`) side-by-side `session` blocks (`session_left`, `session_right`) separated by a `1px` `border` divider.
- Add `"dual-session"` layout template to `buildLayoutTemplateDocument` (`ui.layouts.create`) and `Settings → Extensions → Workbench UI → New Layout`.
- Extend `ModBridge`:
  - `ModStateSnapshot` adds `attachedSessions: Array<{ sessionId: string; streaming: boolean; pendingPermissions: number; focused: boolean }>`.
  - `pie.run("session.prompt", { text, delivery?, sessionId? })` and `pie.invokeAction(action, args, sessionId?)` optionally target a specific attached session (defaulting to focused session).
  - Allow `"layout.bindSession"` through `ModBridge` `LAYOUT_COMMANDS`.
- Update generated `~/.pi/agent/pie/AGENTS.md` and `pie-mod.d.ts` (`ui-docs-generator.ts`).
- Add complete `en` and `zh-CN` i18n keys.

## 3. Non-Goals & Boundaries
- Mobile/compact screens (`< 720px`) remain single-focused companion view (ADR-0009); no desktop multi-column layouts on mobile.
- No changes to Pi wire protocol framing or daemon permission/trust semantics.
- No extra top-level Settings tabs (strictly `General` / `Models` / `Extensions`).
- Zero raw hex/rgba colors or `fontSize < 12` in `@pie/app`.

## 4. Verification Criteria
- `npm run typecheck` (5/5 packages, 0 errors).
- `npx vitest run` (all existing 116+ test files + new unit/component/integration suites green).
- `npm run ui:check` (all shipped layouts & Mods including `dual-session.json` exit 0, 0 warnings).
- `npm run smoke` (verifies concurrent dual-session attach, isolated event streams, `dual-session` shipped layout & template).
- `npm run ui-walkthrough` (`M1`–`M4` + all 59 prior assertions = **63/63 PASS**, screenshots archived under `.dev/audit/evidence/feature-multi-session-layouts/`).
- Electron `pack` + `pack:smoke` (`PIE_SMOKE=1` + `PIE_SMOKE_UI=1`) green.
- Owner HITL visual sign-off on multi-session screenshots.
