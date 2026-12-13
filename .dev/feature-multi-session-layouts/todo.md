# Todo — Multi-Session Concurrent Layouts

Triage: T-001..T-004 `(done)`; T-005 `(ready-for-human)` awaiting owner HITL visual sign-off.
Feature namespace: `feature-multi-session-layouts/T-001` … `T-005`.

## T-001 (done)
- [x] Replace single module-level `SessionTreeStore` with `Map<string, SessionTreeStore>` pool and `sessionsById` slices in `packages/app/src/stores/connection-store.ts`
- [x] Project focused `sessionId` slice onto top-level flat fields for 100% backward compatibility
- [x] Implement ref-counted `acquireSession`, `releaseSession`, `focusSession`, `createSession`, and reconnect re-attach across all held sessions
- [x] Route `applyStoreEvent` to any subscribed session while still dropping unsubscribed sessions
- [x] Parameterize `useSessionTimeline`, `useSessionTreeView`, `useSessionSlice`, and session actions with optional `sessionId`
- [x] Add `multi-session-pool.test.ts` and verify `session-scope.test.ts` + `npm run typecheck`

## T-002 (done)
- [x] Add `sessionSlots` to `DesktopLayoutInteractionState`, `emptyLayoutInteractionState`, and `sanitizeLayoutInteractionState` in `@pie/protocol`
- [x] Add `countSessionBlocks`, `collectVisibleSessionSlots`, and `isSessionRenderedOnChatSurface` helpers in `@pie/protocol`
- [x] Add `"dual-session"` to `UiLayoutTemplateKind` in `packages/protocol/src/ui.ts`
- [x] Add `layout.bindSession` command and keybinding dispatch to `desktop-layout-store.ts`
- [x] Forward `content.sessionId` through `BlockContentView` → `BuiltinBlockProps` in `desktop-layout-renderer.tsx` / `panel-registry.ts`
- [x] Upgrade `HostSystemOverlay` to surface fallback permissions, widgets, and blocking dialogs for unmounted/background attached sessions without duplicating visible inline cards
- [x] Unit/component tests + `npm run typecheck`

## T-003 (done)
- [x] Parameterize `ChatList`, `Composer`, `PermissionCard`, `PermissionBatchBar`, and `WidgetsPanel` with optional `sessionId` (and unique per-slot DOM IDs in `Composer`)
- [x] Upgrade `SessionBlock` with multi-session slot binding, restrained `DESIGN.md` slot header (zero extra chrome on single-session layouts), inline session switcher, "+ New session", and unbound secondary-slot picker
- [x] Wire `SessionPanel` (`SplitContainer`), `WorkspaceScreen`, and `LeftSidebar` to concurrent `acquireSession` / `releaseSession` / `focusSession`
- [x] Add localized `en` and `zh-CN` copy + `lucide-react-native` test stubs as needed
- [x] Component tests + token/fontSize audit + `npm run typecheck`

## T-004 (done)
- [x] Add shipped `packages/daemon/shipped-ui/layouts/dual-session.json`
- [x] Add `"dual-session"` template to `buildLayoutTemplateDocument` (`ui-scaffolds.ts`) and `Settings → Extensions → Workbench UI`
- [x] Upgrade `ModBridge` (`mod-bridge.ts`) and `/pie-mod-sdk.js` with `attachedSessions`, optional `sessionId` targeting on `session.prompt` / `action.invoke`, and `layout.bindSession`
- [x] Update `ui-docs-generator.ts` (`AGENTS.md` + `pie-mod.d.ts`)
- [x] Unit tests (`mod-bridge.test.ts`, `settings-workbench.test.tsx`, `ui-authoring.test.ts`) + `npm run ui:check` + `npm run typecheck`

## T-005 (ready-for-human)
- [x] Extend `scripts/pie-smoke.mts` with concurrent dual-session attach/routing & `dual-session` layout/template checks
- [x] Extend `scripts/ui-walkthrough.mjs` with `M1`–`M4` assertions (63 total) and capture screenshots to `.dev/audit/evidence/feature-multi-session-layouts/`
- [x] Run full `npm run typecheck`, `npx vitest run`, `npm run ui:check`, `npm run smoke`, `npm run ui-walkthrough`
- [x] Rebuild Electron `Pie.app` and verify `npm run pack:smoke -w @pie/desktop` (`PIE_SMOKE=1` + `PIE_SMOKE_UI=1`)
- [ ] Owner HITL visual & ergonomic sign-off on captured screenshots
