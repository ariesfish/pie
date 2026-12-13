# Todo — AI-Driven Mod Authoring Studio & Clip Studio Showcase

Triage: T-001..T-004 are `(done)`; T-005 is `(ready-for-human)` awaiting owner visual sign-off.
Feature namespace: `feature-mod-authoring-studio/T-001` … `T-005`.

## T-001 (done)
- [x] Add `UiRuntimeDiagnostic*` types, `"diagnostics"` change kind, and `ui.diagnostics.{report,list,clear}` commands to `@pie/protocol`
- [x] Upgrade `/pie-mod-sdk.js` to capture structured `window.onerror`, `unhandledrejection`, `securitypolicyviolation`, throttled `console.error`, and `window.pie.reportError`
- [x] Implement bounded runtime diagnostics ring buffer, Mod-reload auto-clear, and `<agentDir>/pie/runtime-diagnostics.json` / `<modDir>/mod.runtime.log` mirror in `UiService` + handlers
- [x] Wire `ModFrame` & `useDesktopLayoutStore` to report runtime/CSP/console/Bridge/load errors, keep non-fatal diagnostics live, and offer "Ask Pi to fix" on fatal crashes
- [x] Update `ui-docs-generator.ts` (`AGENTS.md` + `pie-mod.d.ts`) with the runtime diagnostics self-fix loop
- [x] Unit/component tests + `npm run check`

## T-002 (done)
- [x] Add `ui.mods.scaffold` (`starter` / `canvas`) and `ui.layouts.create` (`split-mod` / `studio`) to `@pie/protocol`, `UiService`, and `handlers/ui.ts`
- [x] Upgrade `Settings → Extensions → Workbench UI` with New Layout, New Mod, Edit in Files (project scope) / Ask Pi to edit (global scope), and live Runtime Diagnostics card (Clear + Ask Pi to fix)
- [x] Add `en` and `zh-CN` i18n keys for authoring & runtime diagnostics
- [x] Unit/component tests (`settings-workbench.test.tsx`, `ui-service.test.ts`) + `npm run check`

## T-003 (done)
- [x] Ground `SessionBlock` and `Explorer*Block` in `register-blocks.tsx` with explicit `DESIGN.md` surface tokens
- [x] Compute WCAG-accessible `--pie-on-accent` in `buildModThemeCssVars` when `appearance.accent` is overridden
- [x] Add custom `appearance` foreground/surface contrast warning in `ui-validator.ts`
- [x] Unit tests + `npm run check` + `npm run ui:check`

## T-004 (done)
- [x] Add shipped `clip-studio` extension (`packages/daemon/shipped-ui/extensions/clip-studio.js`) with `clip_project_get`, `clip_marker_add`, `clip_marker_remove`, `clip_trim_set`
- [x] Add shipped `clip-timeline` Mod (`packages/daemon/shipped-ui/mods/clip-timeline/`) with dark-canvas `--pie-*` UI, media monitor, high-DPI HTML5 `<canvas>` timeline scrubbing, waveform, trim range, markers, and "Ask Pi" prompt
- [x] Add shipped `clip-studio` layout (`packages/daemon/shipped-ui/layouts/clip-studio.json`) with verified dark-canvas contrast and light-paper host chrome
- [x] Unit tests + `npm run ui:check` + `npm run check`

## T-005 (ready-for-human)
- [x] Extend `scripts/pie-smoke.mts` and `scripts/ui-walkthrough.mjs` with `A1`–`A4` assertions (59 total)
- [x] Run full `npm run typecheck`, `npx vitest run`, `npm run ui:check`, `npm run smoke`, `npm run ui-walkthrough -- --shots .dev/audit/evidence/feature-mod-authoring-studio`
- [x] Rebuild Electron `Pie.app` and verify `npm run pack:smoke -w @pie/desktop` (`PIE_SMOKE=1` + `PIE_SMOKE_UI=1`)
- [ ] Owner HITL visual & ergonomic sign-off on captured screenshots
