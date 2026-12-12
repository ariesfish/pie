# Plan — Workbench Hardening (System Overlays, Discovery, Trust & Packaging)

> Feature dir: `.dev/feature-workbench-hardening/` · Spec: `spec.md` · ADR: `docs/adr/0009-composable-ui-layouts-and-mods.md` · Contract: `DESIGN.md` v1.8
> T-id scope: `feature-workbench-hardening/T-001` … `T-005` (per-feature numbering).
> Slice order is dependency order. Frontier = open tickets whose blockers are checked off.

## [T-001] Host system overlay for permissions and full Pi Extension UI

- **Type**: AFK
- **Blocked by**: none
- **What to build**: Add `session.ext.dialog.settled` additively in `@pie/protocol` and emit it from daemon `DialogRegistry` on user answer, timeout, and dispose (mirroring `session.permission.settled`). Wire `connection-store` in `@pie/app` to consume `session.ext.dialog`, `session.ext.dialog.settled`, `session.ext.notify`, `session.ext.status`, `session.ext.title`, and `session.ext.editorText` with strict active-session scoping plus optimistic `respondDialog`. Add a `HostSystemOverlay` mounted outside `LayoutAppearanceContext` that: (1) renders `PermissionBatchBar` + `PermissionCard` in a host floating dock whenever the active desktop layout has no visible `session` or `split_workspace` block (determined by pure helper `hasVisibleChatSurface`, keeping single-source rendering with zero duplicate cards when `ChatList` is visible); (2) renders blocking `ExtDialogModal` (`select` / `confirm` / `input` / `editor` with Escape-to-cancel and compact 44px touch targets); (3) routes `session.ext.notify` into `ToastProvider` and `session.ext.title` into web `document.title`. Wire `Composer` to accept `session.ext.editorText` and `WorkspaceHeaderBar` to display compact `session.ext.status` chips.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — five-package typecheck 0 errors; tests cover `DialogRegistry` settled broadcast, `connection-store` ext UI session scoping, `hasVisibleChatSurface` single-render invariant, and `ExtDialogModal` four kinds
  - [x] [check: `npm run smoke`] — smoke appends `session.ext.dialog` + `ext.dialog.respond` + `session.ext.dialog.settled` assertions and passes all green
  - [x] [evidence: `npm run ui-walkthrough`] — existing 45 assertions pass untouched plus new checks proving host permission overlay under a chatless layout and extension dialog/notify rendering in desktop and compact
- **Resolution**: Closed 2026-12-12: `session.ext.dialog.settled`, `hasVisibleChatSurface`, `HostSystemOverlay` (portaled to `getOverlayRoot()` at `OVERLAY_Z.floating`/`modal`), `ExtDialogModal`, and `Composer`/`WorkspaceHeaderBar` bridges verified by `npm run check` (112/112), `npm run smoke`, and walkthrough H4/H5 (`.dev/audit/evidence/feature-workbench-hardening/23-host-permission-dock.png`, `24-ext-dialog-modal.png`).

## [T-002] Workbench discovery, sidebar-less navigation, management UI, and package hot-push

- **Type**: AFK
- **Blocked by**: T-001
- **What to build**: Add a restrained desktop layout switcher control to `WorkspaceHeaderBar` (secondary hairline button showing active layout name, zero accent fill) opening a menu to list resolved layouts with tier badges, switch and bind workspace default, reset to `coding`, or jump to Workbench settings. When the active desktop layout has no visible `sidebar` block (e.g. `assistant`), render a compact workspace navigation button on the left of `WorkspaceHeaderBar` giving access to session switching, workspaces list, and settings (hidden on `coding` when `sidebar` is visible). Add a «Workbench UI» section inside `Settings → Extensions` (keeping the 3-tab structure of `DESIGN.md` v1.7) displaying resolved layouts (with switch, set-default, and `ui.layouts.clone` form), Mods (with permissions/allowlist), and readable `diagnostics`. Update inspector `Resources` (`explorer-pane.tsx`) to summarize Layouts/Mods and replace `tShim` with real `en`/`zh-CN` i18n keys. In daemon `handlers/resources.ts`, notify `uiService` after `packages.install`/`remove`/`update` so `ui.changed` hot-pushes newly installed package layouts and Mods.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — unit/component tests cover `packages.*` triggering `ui.changed`, header switcher and sidebar-less nav visibility rules, `Settings → Extensions` Workbench UI clone/diagnostics, and zero `tShim`/hardcoded English strings
  - [x] [evidence: `npm run ui-walkthrough` screenshots] — switch `coding` ↔ `assistant` via header switcher, navigate to Settings from sidebar-less `assistant`, clone a layout via UI, and confirm default `coding` visual baseline has zero regression
- **Resolution**: Closed 2026-12-12: `HeaderPopover` + `WorkspaceHeaderBar` switcher/conditional sidebar-less nav, `Settings → Extensions` Workbench UI section, `explorer-pane.tsx` i18n/Layouts+Mods summary, and `packages.*` `ui.changed` hot-push verified by `npm run check` and walkthrough H1/H3 (`.dev/audit/evidence/feature-workbench-hardening/01-connect.png`, `21-header-switcher-nav.png`, `22-settings-workbench.png`).

## [T-003] Runtime hardening: sliding ticket renewal, parent-dir watching, and one-click sample extension

- **Type**: AFK
- **Blocked by**: T-002
- **What to build**: Add sliding-window TTL renewal with a hard absolute ceiling (default 2 hours) to `UiHttpService` for active media and Mod tickets without exposing the long-lived daemon token or breaking symlink/boundary checks; support graceful ticket re-issue in `ModFrame` before hard expiry. Enhance `UiService.ensureWatch` to watch parent UI directories (`<agentDir>/pie`, `<workspace>/.pi`, `<workspace>/.pi/pie` when present) so newly created `layouts/` or `mods/` folders automatically attach watchers and push `ui.changed` without a manual list call. Add an additive allowlisted command `ui.sampleExtension.install` copying a shipped sample extension (e.g. `assistant-todos.js`) into `<workspace>/.pi/extensions/` and reloading idle workspace sessions, expose a clean host action via `mod-bridge.ts`, and update the shipped `assistant-todos` Mod so users on a fresh workspace see an actionable one-click «Enable Todos extension» state instead of a raw `Action unavailable` error.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — daemon tests verify sliding renewal, hard-cap 401 expiry, parent-dir watch auto-attachment on newly created `mods/`/`layouts/`, and `ui.sampleExtension.install` allowlist + traversal protection
  - [x] [check: `npm run smoke`] — smoke verifies sliding ticket access and `ui.sampleExtension.install` end-to-end
  - [x] [evidence: `npm run ui-walkthrough`] — switching to `assistant` in a fresh workspace without pre-copying `assistant-todos.js` shows the guided enable button; clicking it installs the extension and enables todo CRUD live
- **Resolution**: Closed 2026-12-12: `UiHttpService` sliding TTL + 2h absolute cap, `ModFrame` 90m proactive refresh, `UiService.ensureWatch` parent-dir auto-attachment, and allowlisted `ui.sampleExtension.install` + guided `assistant-todos` Mod setup banner verified by `npm run check`, `npm run smoke`, and walkthrough H2.

## [T-004] Real project trust gating for workspace extensions and `.pi/pie/`

- **Type**: AFK
- **Blocked by**: T-001, T-002
- **What to build**: Implement `ProjectTrustService` in `@pie/daemon` persisting trusted workspace realpaths atomically in `<agentDir>/pie/trusted-workspaces.json` and inspecting workspaces for project-scoped executable/UI configs (`.pi/extensions/`, `.pi/pie/layouts/`, `.pi/pie/mods/`, or `.pi/settings.json` extensions/packages). Add `workspace.trust` (`{ workspaceId, trusted: boolean }`) and `pendingTrustReasons?: string[]` on `workspace.open` in `@pie/protocol`. When a workspace contains project configs and is untrusted (and `--trust-all-workspaces` is not passed): `UiService` skips the `project` tier, `HostSession` runs with `projectTrusted: false` and blocks untrusted project extension actions, and `HostSystemOverlay` surfaces a `DESIGN.md`-compliant non-blocking trust banner allowing the user to trust (persisting + broadcasting `ui.changed` + reloading idle sessions) or stay in safe mode. Plain workspaces without `.pi/` extensions/UI open without prompting.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — daemon and app tests verify untrusted project skipping of `.pi/pie/` and `.pi/extensions/`, safe pass-through for plain workspaces, explicit `workspace.trust` persistence + reload, and `--trust-all-workspaces` opt-in
  - [x] [check: `npm run smoke`] — smoke asserts untrusted project rejection followed by `workspace.trust` unlock
  - [x] [evidence: `npm run ui-walkthrough` screenshot] — opening an untrusted workspace with a project Mod override shows the trust banner, withholds the override until clicked, and hot-loads the override immediately after trusting
- **Resolution**: Closed 2026-12-12: `ProjectTrustService`, `workspace.trust` + `workspace.trust.changed`, `--trust-all-workspaces`, `UiService`/`HostSession` safe-mode gating, and `HostSystemOverlay` non-blocking trust banner verified by `npm run check`, `npm run smoke`, and walkthrough H6 (`.dev/audit/evidence/feature-workbench-hardening/25-project-trust-banner.png`).

## [T-005] Validator deepening (`ui:check`), Electron packaged Mod smoke, and final HITL sign-off

- **Type**: HITL
- **Blocked by**: T-001, T-002, T-003, T-004
- **What to build**: Deepen `packages/daemon/src/services/ui-validator.ts` and `scripts/ui-check.mts`: validate ES Module syntax in `.js`/`.mjs` files using Node's native syntax checker (zero new runtime dependencies) instead of skipping `import`/`export` files; add `--workspace <dir>` and `--agent-dir <dir>` flags to cross-check every `{ mod }` reference in a Layout against resolved Mods; warn when a Mod entry HTML omits `/pie-mod-sdk.js`. Extend `packages/desktop/electron/main.mjs` and `packages/desktop/scripts/pack-smoke.mjs` with an opt-in/integrated `PIE_SMOKE_UI=1` probe that boots the packaged Electron app on `pie-app://app/`, switches to `assistant`, and proves cross-origin `http://127.0.0.1:<port>/pie-mod/...` sandboxed iframe mount, `pie` Bridge `init` + `--pie-*` CSS variables, and HTTP Range `206` media playback with zero CSP/console errors. Run full `npm run check`, `npm run smoke`, `npm run ui-walkthrough`, and packaged smoke, capturing final review screenshots under `.dev/audit/evidence/feature-workbench-hardening/`.
- **Acceptance criteria**:
  - [x] [check: `npm run check` & `npm run ui:check`] — ESM syntax errors and missing Layout→Mod references exit non-zero with exact diagnostics; shipped layouts and Mods exit 0
  - [x] [evidence: `npm run smoke:packaged -w @pie/desktop` with `PIE_SMOKE_UI=1`] — packaged `.app` passes cross-origin `pie-app://` ↔ `http://127.0.0.1` Mod iframe, Bridge, and Range media checks (note: `Pie.app` built & `pack:smoke` passed both `PIE_SMOKE=1` and `PIE_SMOKE_UI=1`; macOS `.dmg` post-wrap hit `hdiutil convert` in headless subshell)
  - [x] [evidence: `npm run ui-walkthrough` full run] — all legacy 45 assertions + all new hardening assertions pass green (51/51); screenshots archived under `.dev/audit/evidence/feature-workbench-hardening/`
  - [x] [judgment: owner reviews screenshots of header layout switcher, sidebar-less navigation, ExtDialogModal, trust banner, and Settings Workbench UI section] — human sign-off on visual restraint and ergonomics
- **Resolution**: Closed 2026-12-12: `ui-validator.ts` ESM syntax + Layout→Mod cross-reference checks, Electron packaged `PIE_SMOKE_UI=1` (`pie-app://` ↔ `127.0.0.1` Mod iframe + Bridge + HTTP Range 206), full walkthrough 51/51, and owner visual & ergonomic sign-off on `.dev/audit/evidence/feature-workbench-hardening/` screenshots completed.
