# Plan — Multi-Session Concurrent Layouts (`feature-multi-session-layouts`)

Index of ordered vertical slices (`T-001`..`T-005`). Each slice ends with a clean typecheck + targeted tests before moving on.

## [T-001] Concurrent Multi-Session Client Pool in `connection-store`

- **Type**: AFK
- **Blocked by**: none
- **What to build**: Refactor `packages/app/src/stores/connection-store.ts` from a single module-level `SessionTreeStore` into a ref-counted multi-session pool (`Map<string, SessionTreeStore>` + `sessionsById: Record<string, SessionRuntimeSlice>`) with focused-session projection onto top-level flat fields, concurrent event routing for all subscribed sessions (still dropping unsubscribed sessions), reconnect re-attach for all held sessions, `acquireSession` / `releaseSession` / `focusSession` / `createSession`, and optional `sessionId` parameters on selectors (`useSessionTimeline`, `useSessionTreeView`, `useSessionSlice`) and actions (`sendPrompt`, `abortRun`, `loadOlderEntries`, `navigateToEntry`, `forkAtEntry`, `respondPermission`, batch permissions, `clearPendingEditorText`).
- **Acceptance criteria**:
  - [check: `npm run typecheck` passes across all 5 packages]
  - [check: existing `session-scope.test.ts` and `permission-store.test.ts` pass unmodified]
  - [evidence: new `packages/app/src/stores/multi-session-pool.test.ts` verifies two concurrently attached sessions maintain isolated trees, deltas, tool calls, widgets, permissions, and dialogs; focus switching does not detach pinned sessions; releasing drops refcount and detaches only when unreferenced & unfocused]

Closed 2026-12-13: Implemented ref-counted multi-session pool + focused-session projection in `connection-store.ts`; verified with `multi-session-pool.test.ts` and unmodified `session-scope.test.ts` / `permission-store.test.ts`.

## [T-002] Protocol `sessionSlots`, `layout.bindSession`, & Multi-Session Overlay Routing

- **Type**: AFK
- **Blocked by**: T-001
- **What to build**: Add `sessionSlots: Record<string, string>` to `DesktopLayoutInteractionState` (and sanitizer/defaults) plus `countSessionBlocks`, `collectVisibleSessionSlots`, and `isSessionRenderedOnChatSurface` in `packages/protocol/src/layout.ts`; add `"dual-session"` to `UiLayoutTemplateKind` in `packages/protocol/src/ui.ts`; add `layout.bindSession` command (and keybinding dispatch) to `desktop-layout-store.ts`; forward `content.sessionId` through `BlockContentView` → `BuiltinBlockProps` in `desktop-layout-renderer.tsx` / `panel-registry.ts`; upgrade `HostSystemOverlay` to inspect per-session visibility so background/unmounted attached sessions surface fallback permissions, widgets, and blocking dialogs without duplicating cards already visible inline.
- **Acceptance criteria**:
  - [check: `npm run typecheck` passes]
  - [evidence: protocol tests cover `sessionSlots` sanitization & visibility helpers; `desktop-layout-store.test.ts` covers `layout.bindSession` validation & persistence; `host-system-overlay.test.tsx` verifies background-session fallback permissions/dialogs without duplicating visible inline cards]

Closed 2026-12-13: Added `sessionSlots` + per-session visibility helpers in `@pie/protocol`, `layout.bindSession` in `desktop-layout-store.ts`, `sessionId` block forwarding, and multi-session fallback routing in `HostSystemOverlay`.

## [T-003] Parameterized Chat/Composer/Widgets & Multi-Session Slot Ergonomics

- **Type**: AFK
- **Blocked by**: T-001, T-002
- **What to build**: Parameterize `ChatList`, `Composer` (including unique DOM `nativeID`s per slot so side-by-side Enter-send, paste, drag-drop, and `@` file mention never collide), `PermissionCard`, `PermissionBatchBar`, and `WidgetsPanel` with optional `sessionId?: string` (and `slotId?: string` on `Composer`); build multi-session slot binding, compact slot header (status dot, session switcher popover, "+ New session", permission chip, restrained focus highlight), and unbound secondary-slot picker inside `SessionBlock` (rendering zero extra chrome in single-session layouts); wire `SessionPanel` (`SplitContainer`) and `WorkspaceScreen` / `LeftSidebar` to use `acquireSession` / `releaseSession` / `focusSession` so both `dual-session` layouts and split `coding` chat panes run concurrently.
- **Acceptance criteria**:
  - [check: `npm run typecheck` and token/fontSize audit pass with zero violations]
  - [evidence: component tests cover dual `SessionBlock` isolation, slot header suppression on single-session layouts, independent dual `Composer` DOM ids/submits, and `en`/`zh-CN` i18n parity]
  - [judgment: visual chrome follows `DESIGN.md` v1.8 — near-white paper, hairline borders, accent reserved for live streaming/primary approval only]

Closed 2026-12-13: Parameterized `ChatList`, `Composer` (unique per-slot DOM IDs), `PermissionCard`, `PermissionBatchBar`, `WidgetsPanel`; built `SessionSlotView` with zero single-session chrome; wired split `SessionPanel` and `LeftSidebar` concurrency; zero token/fontSize violations.

## [T-004] Shipped `dual-session` Layout, Template, ModBridge Multi-Session API & Docs

- **Type**: AFK
- **Blocked by**: T-002, T-003
- **What to build**: Ship read-only `packages/daemon/shipped-ui/layouts/dual-session.json`; add `"dual-session"` template to `buildLayoutTemplateDocument` (`ui-scaffolds.ts`) and `Settings → Extensions → Workbench UI → New Layout`; upgrade `ModBridge` (`mod-bridge.ts`) and `/pie-mod-sdk.js` (`ui-http-service.ts`) to expose `attachedSessions` in `ModStateSnapshot`, accept optional `sessionId` in `session.prompt` and `action.invoke`, and allow `layout.bindSession`; update generated `AGENTS.md` and `pie-mod.d.ts` (`ui-docs-generator.ts`).
- **Acceptance criteria**:
  - [check: `npm run ui:check` passes for all shipped layouts & Mods including `dual-session.json`]
  - [evidence: unit tests in `mod-bridge.test.ts`, `settings-workbench.test.tsx`, and `ui-authoring.test.ts` cover `dual-session` layout/template, `attachedSessions`, `sessionId` targeting, and generated docs]

Closed 2026-12-13: Shipped `dual-session.json` layout and `"dual-session"` scaffold template, upgraded `ModBridge` + `/pie-mod-sdk.js` with `attachedSessions` and `sessionId` targeting, updated `AGENTS.md` / `pie-mod.d.ts`, verified 6/6 `ui:check`.

## [T-005] End-to-End Verification, Smoke, UI Walkthrough (`M1`–`M4`), Desktop Pack & HITL Sign-Off

- **Type**: HITL
- **Blocked by**: T-004
- **What to build**: Extend `scripts/pie-smoke.mts` to verify concurrent dual-session attach/event isolation and `dual-session` layout/template; extend `scripts/ui-walkthrough.mjs` with `M1`–`M4` assertions (63 total) capturing dual-session screenshots under `.dev/audit/evidence/feature-multi-session-layouts/`; run full `npm run typecheck`, `npx vitest run`, `npm run ui:check`, `npm run smoke`, `npm run ui-walkthrough`, and Electron `pack` + `pack:smoke`; present visual evidence for owner sign-off.
- **Acceptance criteria**:
  - [check: `npm run typecheck`, `npx vitest run`, `npm run ui:check`, `npm run smoke`, `npm run ui-walkthrough` (63/63), and `pack:smoke` all pass]
  - [evidence: screenshots `34`–`36` archived under `.dev/audit/evidence/feature-multi-session-layouts/`]
  - [judgment: owner confirms side-by-side dual-session ergonomics, visual hierarchy, and zero regression on `coding` / `assistant` / `clip-studio`]

Closed 2026-12-13: All verification gates passed (`typecheck` 5/5, `vitest` 118/118 / 857 passed, `ui:check` 6/6, `pie-smoke` ALL GREEN, `ui-walkthrough` 63/63 PASS, Electron `pack` + `pack:smoke` OK) and owner signed off on screenshots `34`–`36` under `.dev/audit/evidence/feature-multi-session-layouts/`.
