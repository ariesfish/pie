# Plan — Pi Native Capabilities & Governance

> Feature dir: `.dev/feature-pi-native-governance/` · Spec: `spec.md` · Contract: `DESIGN.md` v1.8
> T-id scope: `feature-pi-native-governance/T-001` … `T-005` (per-feature numbering).
> Slice order is dependency order. Frontier = open tickets whose blockers are checked off.

## [T-001] Upgrade `@earendil-works/pi-coding-agent` (`1.1.0` → `1.10.0`) and harden session trust propagation

- **Type**: AFK
- **Blocked by**: none
- **What to build**: Bump `@earendil-works/pi-coding-agent` in `packages/daemon/package.json` to exact `1.10.0`, update `package-lock.json`, and adapt any changed Pi SDK imports/types strictly inside `packages/daemon/src/{core,pi,services,server}/` (zero Pi imports outside daemon). Reconcile Pi SDK `1.8.0` `SessionManager.open(path)` breaking change by explicitly passing `opts.sessionDir ?? dirname(opts.sessionPath)` (and `dirname(info.path)` in `renameOnDisk`). Fix `SessionRegistry.forkSession` in `packages/daemon/src/core/daemon.ts` and `session.forkAt` so forked sessions inherit the workspace's `projectTrusted` evaluator instead of defaulting to `true`. Update `packages/desktop/scripts/pack.mjs` comments for `1.10.0`.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — all 5 packages typecheck cleanly and all existing vitest suites pass on Pi SDK `1.10.0`
  - [x] [check: `npm run smoke`] — smoke passes all green and reports `pi 1.10.0` in `daemon.status` / `helloAck`
  - [x] [check: unit test] — `forkSession` preserves untrusted workspace state (`projectTrusted: false`) and isolated `sessionDir` when forking a session in an untrusted workspace
- **Resolution**: Closed 2026-12-12: upgraded `@earendil-works/pi-coding-agent` to `1.10.0`, passed explicit `sessionDir` to `SessionManager.open(...)` in `host-session.ts`/`daemon.ts`, forwarded `projectTrusted` in `forkSession`/`session.forkAt`, verified with `packages/daemon/test/project-trust.test.ts` (3/3), `npm run typecheck`, `npx vitest run`, and `npm run smoke` (`pi 1.10.0`).

## [T-002] Runtime permission policy persistence and Security & Governance UI

- **Type**: AFK
- **Blocked by**: T-001
- **What to build**: Add `PermissionPolicyMode`, `TrustedWorkspaceEntry`, `DaemonSecurityStatus`, `daemon.security.get`, `daemon.security.set`, and `daemon.security.changed` additively in `@pie/protocol`. Add `SecurityPolicyService` (`packages/daemon/src/services/security-policy-service.ts`) persisting `<agentDir>/pie/policy.json` atomically; resolve startup mode with CLI `--permission` override (`cliOverride: true`). Update `PermissionGate` with `setMode(mode)`, convert `createPermissionExtension(gate)` to a hidden inline extension (`{ name: "pie-permission-gate", hidden: true }`), and always attach it in `HostSession.open` (fast-path no-op when `mode === "off"`, filtered from `extensionsOverview()`) so live policy changes immediately apply to already-open sessions. Expose `listTrustedWithStatus()` on `ProjectTrustService`, canonicalize macOS symlinks in `workspace.trust` revoke, reset `trustDismissed` on trust transitions in `workspace-store.ts`, and mount `SecurityGovernanceCard` (`testID="settings-security-section"`) inside `Settings → General` with `en`/`zh-CN` i18n.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — daemon tests (`security-policy.test.ts`, `permissions.test.ts`) cover atomic persistence, CLI override precedence, live `off → ask` switching on an open session, and `workspace.trust` revoke; app test (`settings-security.test.tsx`) covers `Settings → General` Security & Governance controls
  - [x] [check: `npm run smoke`] — smoke verifies `daemon.security.get/set` persistence and `workspace.trust` revoke
  - [x] [evidence: `npm run ui-walkthrough`] — `G1` proves live permission policy switching on an open session + trust revocation re-triggering safe mode
- **Resolution**: Closed 2026-12-12: implemented `SecurityPolicyService`, hidden `PermissionGate` live mode switching, canonicalized `workspace.trust` revoke, `daemon.security.{get,set,changed}`, and `SecurityGovernanceCard` in `Settings → General`; verified with unit/component tests, `npm run smoke`, and `ui-walkthrough` `G1` (`26-settings-security.png`).

## [T-003] First-class Extension Widgets (`WidgetView` heuristics, placement, built-in block, and chatless fallback dock)

- **Type**: AFK
- **Blocked by**: T-001
- **What to build**: Fix non-reactive `sessionId` access in `ChatList` (`useConnectionStore((s) => s.sessionId)`). Extract pure `packages/app/src/components/widgets/widget-model.ts` (`decomposeWidgetLines`, `splitWidgetsByPlacement`) and upgrade `packages/app/src/components/widgets/widget-view.tsx`: bounded progress track + clamped bar fill, remove dead code and raw `placement` string leak, key-value metric/counter chips (`tabular-nums`, CJK & code-fence safe), checklist, compact Markdown fallback, and accessible collapse/expand toggle (`ext-widget-toggle-<key>`). Respect `placement` (`aboveEditor` in `ChatList`, `belowEditor` in `Composer`). Register built-in `"widgets"` layout block (`WidgetsPanel`) and export `hasVisibleWidgetSurface` in `@pie/protocol`. Add non-duplicating `host-widget-dock` (`testID="host-widget-dock"`) in `HostSystemOverlay` when `!isCompact && !hasVisibleWidgetSurface(...) && liveWidgets.length > 0`. Add `en`/`zh-CN` i18n keys.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — unit/component tests (`widget-view.test.tsx`, `host-system-overlay.test.tsx`, `layout.test.ts`, `block-registry.test.ts`) verify progress clamping, checklist + metric-chip heuristics, collapse/expand, and `host-widget-dock` single-render invariant across `coding` vs chatless layouts
  - [x] [evidence: `npm run ui-walkthrough`] — `G2` proves widget card rendering (progress + metrics + checklist + `belowEditor` + collapse) in chat and fallback `host-widget-dock` in a chatless layout
- **Resolution**: Closed 2026-12-12: added `widget-model.ts`, polished `WidgetView` + `WidgetsPanel`, registered built-in `"widgets"` block, fixed `ChatList` reactive `sessionId`, honored `aboveEditor`/`belowEditor`, and added non-duplicating `host-widget-dock`; verified via unit/component tests and `ui-walkthrough` `G2` (`27-widgets-chat.png`, `28-widgets-chatless.png`).

## [T-004] Composer multimodal input (paste, drag-and-drop) and `@` workspace file mention

- **Type**: AFK
- **Blocked by**: T-001
- **What to build**: Raise daemon WS `maxPayload` to `16 MiB` for pasted/dropped image prompts. Extract validation helpers in `packages/app/src/components/chat/composer/attach.traits.ts` enforcing image limits (`MAX_COMPOSER_IMAGES = 8`, `MAX_COMPOSER_IMAGE_BYTES = 5 MiB`), clean up legacy literal colors in `attach.web.tsx` / `attach.native.tsx` to `theme.colors.*` tokens (`CONSTRAINTS.md` C5), and extract pure `@` mention parsing/filtering/insertion in `file-mention-model.ts` + `FileMentionPopover` (`file-mention.tsx`). Enhance `Composer` (`packages/app/src/components/chat/composer.tsx`): (1) web `paste` events on `#pie-composer-input` attach clipboard images directly into `AttachStrip`; (2) web drag-and-drop on `#pie-composer-card` attaches `image/*` files with highlight feedback and emits localized Toast feedback (`composer-attach-toast`) on non-image/oversized/over-limit drops; (3) `@` workspace file mention typeahead backed by lazy `fs.list` with keyboard Up/Down/Enter/Tab/Escape navigation that inserts `@relative/path ` without triggering prompt submit. Add complete `en`/`zh-CN` i18n keys.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — unit & component tests (`composer-multimodal.test.tsx`, `resources.test.ts`) cover image limit validation, paste/drop attachment flow, unsupported/oversized rejection feedback, `@` query matching/insertion, and zero literal hex/rgba in touched composer files
  - [x] [evidence: `npm run ui-walkthrough`] — `G3` proves clipboard image paste, non-image drop toast, and `@` file mention inserting `@src/hello.ts ` on Enter without sending
- **Resolution**: Closed 2026-12-12: implemented image guardrails + token-clean `AttachStrip`, clipboard paste + drag-and-drop with localized Toast feedback, `@` workspace file mention popover backed by `fs.list`, and `16 MiB` WS payload ceiling; verified via `composer-multimodal.test.tsx` (4/4) and `ui-walkthrough` `G3` (`29-composer-mention-attach.png`).

## [T-005] Full end-to-end verification, Electron packaged smoke on Pi SDK `1.10.0`, and HITL sign-off

- **Type**: HITL
- **Blocked by**: T-001, T-002, T-003, T-004
- **What to build**: Extend `scripts/pie-smoke.mts` and `scripts/ui-walkthrough.mjs` with `G1`–`G4` checks, run full `npm run typecheck`, `npx vitest run`, `npm run smoke`, `npm run ui:check`, `npm run ui-walkthrough -- --shots .dev/audit/evidence/feature-pi-native-governance`, and rebuild & smoke the packaged Electron `Pie.app` (`PIE_SMOKE=1` + `PIE_SMOKE_UI=1`) against Pi SDK `1.10.0`. Archive review screenshots and seven-column audit TSVs under `.dev/audit/`.
- **Acceptance criteria**:
  - [x] [check: `npm run typecheck`, `npx vitest run`, `npm run ui:check`, `npm run smoke`] — 5-package typecheck 0 errors, 116/116 test files (838 passed | 1 skipped), `ui:check` exit 0, `pie-smoke` ALL GREEN on Pi SDK `1.10.0`
  - [x] [evidence: `npm run ui-walkthrough` full run] — all 51 legacy/hardening assertions + `G1`–`G4` = 55/55 PASS; screenshots archived under `.dev/audit/evidence/feature-pi-native-governance/`
  - [x] [evidence: Electron packaged smoke] — packaged `Pie.app` boots Pi SDK `1.10.0` sidecar and passes `PIE_SMOKE=1` and `PIE_SMOKE_UI=1` (`[pack:smoke] OK`)
  - [x] [judgment: owner reviews screenshots of Security & Governance settings, WidgetView / host-widget-dock, and Composer paste + `@` file mention] — human sign-off on visual restraint and ergonomics
- **Resolution**: Closed 2026-12-12: full typecheck (5/5), vitest (116/116, 838 passed), `ui:check`, `pie-smoke` (`pi 1.10.0`), `ui-walkthrough` (55/55 including `G1`–`G4`), and packaged `Pie.app` `pack:smoke` (`PIE_SMOKE=1` + `PIE_SMOKE_UI=1`) all green; owner visual & ergonomic HITL sign-off received 2026-12-12.
