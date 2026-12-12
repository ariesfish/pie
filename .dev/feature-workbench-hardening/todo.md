# Todo — Workbench Hardening

Triage: all tickets below are `(ready-for-agent)` unless marked otherwise.
Feature namespace: `feature-workbench-hardening/T-001` … `T-005`.

## T-001 (done)
- [x] Add `session.ext.dialog.settled` event in `@pie/protocol` and emit from daemon `DialogRegistry`
- [x] Wire `connection-store` to consume `session.ext.dialog`, `settled`, `notify`, `status`, `title`, `editorText` with active-session scoping
- [x] Implement `HostSystemOverlay` (outside `LayoutAppearanceContext`): fallback permission dock when layout has no visible chat surface + `ExtDialogModal` (`select`/`confirm`/`input`/`editor`) + toast/title/editorText/status bridges
- [x] Unit tests + `npm run check` + `npm run smoke` + walkthrough coverage for chatless permission dock and ext dialog

## T-002 (done)
- [x] Add restrained desktop layout switcher and conditional sidebar-less navigation menu to `WorkspaceHeaderBar`
- [x] Add Workbench UI management section (Layouts + clone + default binding, Mods, Diagnostics) inside `Settings → Extensions`
- [x] Update inspector `Resources` (`explorer-pane.tsx`) with Layouts/Mods summary and replace `tShim` with `en`/`zh-CN` i18n
- [x] Broadcast `ui.changed` from daemon `packages.install`/`remove`/`update` handlers
- [x] Tests + `npm run check` + walkthrough coverage confirming `coding` zero visual regression

## T-003 (done)
- [x] Implement sliding-window TTL renewal with hard absolute cap in `UiHttpService` and ticket refresh support in `ModFrame`
- [x] Watch parent UI directories in `UiService.ensureWatch` so newly created `layouts/`/`mods/` auto-attach watchers
- [x] Add allowlisted `ui.sampleExtension.install` command + Bridge hook + one-click enable state in `assistant-todos` Mod
- [x] Tests + `npm run check` + `npm run smoke` + walkthrough fresh-workspace verification

## T-004 (done)
- [x] Implement `ProjectTrustService` with atomic persistence and `.pi/` config inspection
- [x] Add `workspace.trust` command and `pendingTrustReasons` on `workspace.open` in `@pie/protocol`
- [x] Enforce untrusted workspace gating in `UiService` (skip `project` tier) and `HostSession` (`projectTrusted: false`, block project actions) + `--trust-all-workspaces` flag
- [x] Render `DESIGN.md`-compliant non-blocking project trust banner in `HostSystemOverlay` with trust + reload flow
- [x] Tests + `npm run check` + `npm run smoke` + walkthrough trust flow verification

## T-005 (done)
- [x] Upgrade `ui-validator.ts` / `ui:check` with native Node ESM syntax validation, Layout↔Mod cross-reference check (`--workspace`/`--agent-dir`), and `/pie-mod-sdk.js` warning
- [x] Extend Electron `main.mjs` + `pack-smoke.mjs` with `PIE_SMOKE_UI=1` verifying `pie-app://` ↔ `http://127.0.0.1` Mod iframe, Bridge, and HTTP Range media
- [x] Run full `npm run check`, `npm run smoke`, `npm run ui-walkthrough`, and packaged smoke; archive evidence under `.dev/audit/evidence/feature-workbench-hardening/`
- [x] Owner visual & ergonomic sign-off on captured screenshots
