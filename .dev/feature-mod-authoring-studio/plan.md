# Plan — AI-Driven Mod Authoring Studio & Clip Studio Showcase

> Feature dir: `.dev/feature-mod-authoring-studio/` · Spec: `spec.md` · Contract: `DESIGN.md` v1.8
> T-id scope: `feature-mod-authoring-studio/T-001` … `T-005` (per-feature numbering).
> Slice order is dependency order. Frontier = open tickets whose blockers are checked off.

## [T-001] Mod runtime diagnostics closed-loop (Mod SDK, ModFrame, daemon feed & file mirror, `AGENTS.md`)

- **Type**: AFK
- **Blocked by**: none
- **What to build**: Add `UiRuntimeDiagnosticKind`, `UiRuntimeDiagnostic`, `"diagnostics"` in `UiChangedKind`, and commands `ui.diagnostics.report`, `ui.diagnostics.list`, `ui.diagnostics.clear` additively in `@pie/protocol`. Upgrade `/pie-mod-sdk.js` (`packages/daemon/src/services/ui-http-service.ts`) to capture structured `window.onerror` (message/source/line:col/stack, stripping opaque ticket prefix), `unhandledrejection`, `securitypolicyviolation` (CSP directive + blocked URI), throttled `console.error`, and `window.pie.reportError(message, detail?)`. Implement bounded ring-buffer storage (`MAX_RUNTIME_DIAGNOSTICS = 50` per workspace), auto-clear on Mod file reload, atomic `<agentDir>/pie/runtime-diagnostics.json` (plus `<modDir>/mod.runtime.log` for writable Mods, ignored by FS watchers) in `UiService`, and register handlers in `packages/daemon/src/server/handlers/ui.ts`. Update `ModFrame` (`packages/app/src/layout/mod-frame.web.tsx`) to report runtime/CSP/console/Bridge/load errors to the daemon, keep non-fatal diagnostics from tearing down the Mod slot, add an "Ask Pi to fix" action on fatal crash cards (prefilling Composer via `useConnectionStore.prefillComposer`), and sync `runtimeDiagnostics` in `useDesktopLayoutStore`. Update `ui-docs-generator.ts` (`AGENTS.md` + `pie-mod.d.ts`) to document `pie.reportError` and the runtime diagnostics self-fix loop.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — daemon unit tests cover `ui.diagnostics.{report,list,clear}`, ring-buffer bounds, watcher reload auto-clear, `runtime-diagnostics.json` / `mod.runtime.log` writes without watcher loops; app tests cover `ModFrame` fatal vs non-fatal diagnostic routing, Bridge error reporting, and "Ask Pi to fix" Composer prefill
  - [x] [check: `npm run smoke`] — smoke verifies `ui.diagnostics.report/list/clear` and disk snapshot creation
  - [x] [evidence: `npm run ui-walkthrough`] — `A1` proves live browser CSP/Bridge/runtime error capture → Settings display → daemon query → Ask Pi prefill → clear
- **Resolution**: Closed 2026-12-13: upgraded `/pie-mod-sdk.js` (`window.onerror`, `unhandledrejection`, `securitypolicyviolation`, `console.error`, `pie.reportError`, ticket-path stripping + `vm.Script` compile guard), added `ui.diagnostics.{report,list,clear}` + bounded ring buffer + `runtime-diagnostics.json`/`mod.runtime.log` mirrors in `UiService`, wired `ModFrame` reporting + Composer prefill recovery, and updated generated `AGENTS.md`/`pie-mod.d.ts`. Verified via `ui-service.test.ts`, `ui-authoring.test.ts`, `mod-frame.test.tsx`, `pie-smoke`, and `ui-walkthrough` `A1` (`30-mod-runtime-diagnostics.png`).

## [T-002] In-app Layout & Mod scaffolding, `pie.listFiles` Bridge, live `FilesPanel` edit deep-link, and Settings Authoring UI

- **Type**: AFK
- **Blocked by**: T-001
- **What to build**: Add `UiModTemplateKind` (`"starter" | "canvas"`), `UiLayoutTemplateKind` (`"split-mod" | "studio"`), `ui.mods.scaffold`, and `ui.layouts.create` to `@pie/protocol`, `UiService`, and `packages/daemon/src/server/handlers/ui.ts` (validating safe ids, protecting shipped ids, atomic writes, auto-trust on explicit project scope creation, watcher attach, immediate `ui:check` compliance). Add `pie.listFiles(path?)` (`fs.list` gated by `read_fs`) to `/pie-mod-sdk.js`, `pie-mod.d.ts`, `AGENTS.md`, and `ModBridge`. Upgrade `Settings → Extensions → Workbench UI` (`packages/app/src/app/settings.tsx`, preserving 3 tabs and `DESIGN.md` tokens): add inline **New Layout** (`settings-new-layout-btn`) and **New Mod** (`settings-new-mod-btn`) creation forms, **Edit** buttons on writable project layouts and Mods that open `.pi/pie/...` directly in `FilesPanel` (ensuring a layout with `files` / `split_workspace` is active and navigating back to `/`), path display + **Ask Pi to edit** for global assets, and a **Runtime Diagnostics** panel (`settings-runtime-diagnostics`) with kind badges, **Ask Pi to fix**, and **Clear** controls. Add complete `en`/`zh-CN` i18n keys.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — daemon tests verify `ui.mods.scaffold` (`starter`/`canvas`, passing `validateUiPath`) and `ui.layouts.create` (`split-mod`/`studio`, passing `validateUiPath`), conflict/shipped-id rejection; app tests verify `pie.listFiles` permission gating (`read_fs`), New Layout, New Mod, Edit in Files navigation, and Runtime Diagnostics clear/Ask-Pi flows
  - [x] [check: `npm run smoke`] — smoke verifies `ui.mods.scaffold` and `ui.layouts.create` round-trip
  - [x] [evidence: `npm run ui-walkthrough`] — `A2` proves scaffolding a project Mod & Layout from Settings UI and opening it in `FilesPanel`
- **Resolution**: Closed 2026-12-13: added `ui-scaffolds.ts`, `ui.mods.scaffold` (`starter`/`canvas`), `ui.layouts.create` (`split-mod`/`studio`), `pie.listFiles` (`fs.list` gated by `read_fs`), and Settings → Extensions Workbench authoring controls (New Layout, New Mod, Edit in Files via persisted `switchAndBindLayout("coding")`, Ask Pi edit/fix, and live Runtime Diagnostics panel) with `en`/`zh-CN` i18n. Verified via `ui-service.test.ts`, `settings-workbench.test.tsx`, `pie-smoke`, and `ui-walkthrough` `A2` (`31-mod-scaffold-edit.png`).

## [T-003] Host surface grounding & dark-canvas `LayoutAppearanceOverrides` contrast hardening

- **Type**: AFK
- **Blocked by**: none
- **What to build**: Explicitly ground built-in host blocks (`SessionBlock` and `Explorer*Block`) in `packages/app/src/layout/register-blocks.tsx` with `theme.colors.surface0` / `surface1` so custom layouts with dark `appearance.surface0` never bleed dark backgrounds behind `DESIGN.md` ink text. Enhance `buildModThemeCssVars` (`packages/app/src/layout/mod-bridge.ts`) with WCAG relative luminance contrast computation (`contrastOnColor`) so overridden `appearance.accent` automatically emits a ≥ 4.5:1 `--pie-on-accent` (`#14161A` for light accents on dark canvases, `#FFFFFF` for dark accents). Extend `packages/daemon/src/services/ui-validator.ts` to check custom layout `appearance` foreground vs `surface0` contrast (warning < 4.5:1) and verify local `<script src="./...">` / `<link href="./...">` Mod assets exist inside the Mod directory.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — unit tests verify `buildModThemeCssVars` dark-canvas `--pie-on-accent` contrast, `SessionBlock` explicit `DESIGN.md` background grounding, and `ui-validator.ts` low-contrast `appearance` warning + missing local Mod asset error
  - [x] [check: `npm run ui:check`] — existing shipped layouts pass with 0 warnings
- **Resolution**: Closed 2026-12-13: grounded `SessionBlock` and `ExplorerHost` on `DESIGN.md` surfaces in `register-blocks.tsx`, added WCAG relative luminance `pickAccessibleForeground` in `utils/color.ts` + `buildModThemeCssVars` (`--pie-on-accent`), and added `< 4.5:1` appearance contrast warnings in `ui-validator.ts`. Verified via `mod-bridge.test.ts`, `ui-authoring.test.ts`, and `npm run ui:check`.

## [T-004] Second heavy vertical showcase: `clip-studio` (dark canvas, HTML5 Canvas timeline Mod, and `clip-studio` extension)

- **Type**: AFK
- **Blocked by**: T-001, T-002, T-003
- **What to build**: Ship the complete `clip-studio` vertical showcase under `packages/daemon/shipped-ui/`:
  1. `extensions/clip-studio.js`: sample Pi Extension persisting `.pi/clip-project.json` with deterministic Extension Actions `clip_project_get`, `clip_marker_add`, `clip_marker_remove`, and `clip_trim_set`.
  2. `mods/clip-timeline/{mod.json,index.html,app.js}`: zero-dependency dark-canvas Web Mod using `--pie-*` vars (`permissions: ["read_fs", "media", "actions"]`), featuring workspace media browser (`pie.listFiles`), media preview monitor (`pie.getMediaTicket` HTTP Range streaming + synthetic timecode monitor fallback), transport/trim/marker controls (`Space`, `M`, `[`, `]`, zoom), high-DPI HTML5 `<canvas>` multi-track timeline (`ResizeObserver`, ruler, waveform envelope, trim In/Out region, marker pins, pointer drag scrubbing syncing `clipPlayheadSec` via `pie.setShared`), one-click extension enable (`ui.sampleExtension.install`), and **"Ask Pi"** cut-list review prompt (`pie.run("session.prompt", ...)`).
  3. `layouts/clip-studio.json`: dark-canvas `appearance` (`#111318` / `#181B22` / `#222731` / `#EDF0F5` / `#9BA6B8`, all contrast ratios ≥ 5.7:1) combining `workspace_header`, full-height `clip-timeline` Mod, and resizable right-hand `session` copilot pane (`ctrl+shift+c` toggle).
- **Acceptance criteria**:
  - [x] [check: `npm run ui:check`] — `clip-studio.json` and `mods/clip-timeline` pass with 0 errors and 0 warnings
  - [x] [check: `npm run check`] — daemon tests verify `clip-studio` shipped layout/Mod discovery, `installSampleExtension(..., "clip-studio")`, and `clip_project_get` / `clip_marker_add` / `clip_trim_set` / `clip_marker_remove` persistence
  - [x] [evidence: `npm run ui-walkthrough`] — `A3` proves dark-canvas `clip-studio` rendering, non-empty HTML5 `<canvas>` timeline scrubbing, extension install + marker persistence, and crisp `DESIGN.md` host contrast on `workspace_header`, `session`, and `HostSystemOverlay`
- **Resolution**: Closed 2026-12-13: shipped `packages/daemon/shipped-ui/{layouts/clip-studio.json,mods/clip-timeline/*,extensions/clip-studio.js}` with dark obsidian canvas (`#111318/#181B22/#222731`), high-DPI HTML5 `<canvas>` timeline & waveform scrubbing, HTTP Range media monitor, deterministic `.pi/clip-project.json` actions, and crisp `DESIGN.md` host contrast. Verified via `ui:check`, `ui-service.test.ts`, `pie-smoke`, `ui-walkthrough` `A3`/`A4` (`32-clip-studio-desktop.png`, `33-clip-studio-host-contrast.png`), and packaged Electron `pack:smoke`.

## [T-005] Full end-to-end verification, Electron packaged smoke, and HITL visual sign-off

- **Type**: HITL
- **Blocked by**: T-001, T-002, T-003, T-004
- **What to build**: Extend `scripts/pie-smoke.mts` and `scripts/ui-walkthrough.mjs` with `A1`–`A4` assertions (preserving all 55 prior assertions = 59 total), run full `npm run typecheck`, `npx vitest run`, `npm run ui:check`, `npm run smoke`, `npm run ui-walkthrough -- --shots .dev/audit/evidence/feature-mod-authoring-studio`, rebuild Electron `Pie.app` (`node packages/desktop/scripts/pack.mjs`), and run `npm run pack:smoke -w @pie/desktop` (`PIE_SMOKE=1` + `PIE_SMOKE_UI=1`) verifying `clip-studio` works inside packaged Electron. Archive screenshots and seven-column audit TSVs under `.dev/audit/`.
- **Acceptance criteria**:
  - [x] [check: `npm run typecheck`, `npx vitest run`, `npm run ui:check`, `npm run smoke`] — all 5 packages 0 errors, all vitest suites 0 failures, `ui:check` exit 0, `pie-smoke` ALL GREEN
  - [x] [evidence: `npm run ui-walkthrough` full run] — all 59/59 assertions PASS; screenshots (`30-mod-runtime-diagnostics.png`, `31-mod-scaffold-edit.png`, `32-clip-studio-desktop.png`, `33-clip-studio-host-contrast.png`) archived under `.dev/audit/evidence/feature-mod-authoring-studio/`
  - [x] [evidence: Electron packaged smoke] — packaged `Pie.app` passes `PIE_SMOKE=1` and `PIE_SMOKE_UI=1` with `clip-studio` bundled
  - [x] [judgment: owner visual & ergonomic sign-off] — owner reviews captured screenshots for dark-canvas Clip Studio clarity, host chrome contrast, and Settings Workbench authoring ergonomics
- **Resolution**: Closed 2026-12-13: full typecheck (5/5), vitest (116/116, 844 passed | 1 skipped), `ui:check` (5/5 shipped assets, 0 errors/0 warnings), `pie-smoke` (ALL GREEN on Pi `1.10.0`), `ui-walkthrough` (59/59 including `A1`–`A4`), and packaged `Pie.app` `pack:smoke` (`PIE_SMOKE=1` + `PIE_SMOKE_UI=1` covering `assistant` + dark-canvas `clip-studio`) all green; owner visual & ergonomic HITL sign-off received 2026-12-13.
