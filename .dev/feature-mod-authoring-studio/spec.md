# Spec — AI-Driven Mod Authoring Studio & Clip Studio Showcase (`feature-mod-authoring-studio`)

> Feature dir: `.dev/feature-mod-authoring-studio/` · Plan: `plan.md` · Todo: `todo.md`
> Related ADRs: `docs/adr/0001-wire-protocol.md`, `docs/adr/0002-permission-layer.md`, `docs/adr/0006-fswrite-cas.md`, `docs/adr/0007-visual-language-independence.md`, `docs/adr/0008-local-daemon-data-plane.md`, `docs/adr/0009-composable-ui-layouts-and-mods.md`
> Visual contract: `DESIGN.md` v1.8 · Quality constraints: `docs/CONSTRAINTS.md`

## 1. Objective

Complete the AI-driven Mod authoring closed-loop and ship Pie's second heavy vertical workbench showcase (`clip-studio`) to prove ADR-0009 end-to-end across sandboxed graphics/media, dark-canvas appearance overrides, and self-healing Mod development:

1. **Mod Runtime Diagnostics Closed-Loop (Sandbox → Host → Daemon → UI & Pi Agent)**:
   - Capture structured browser-side Mod failures inside `/pie-mod-sdk.js` (`window.onerror`, `unhandledrejection`, `securitypolicyviolation` CSP blocks, throttled `console.error`, and explicit `pie.reportError`) plus host-side Bridge rejections (`bridge_error`) and ticket load failures (`load_error`) in `ModFrame`.
   - Report runtime diagnostics to the daemon (`ui.diagnostics.report`), maintain a bounded per-workspace ring buffer (`ui.diagnostics.list` / `ui.diagnostics.clear`), auto-clear stale runtime errors on Mod hot-reload, and mirror machine+agent-readable snapshots to `<agentDir>/pie/runtime-diagnostics.json` (plus `<modDir>/mod.runtime.log` for writable Mods, ignored by watchers to prevent reload loops).
   - Surface live runtime diagnostics in `Settings → Extensions → Workbench UI` alongside static validation errors, add one-click **"Ask Pi to fix"** actions on both `ModFrame`'s crash card and the diagnostics list (prefilling Composer via `pendingEditorText`), and update generated `<agentDir>/pie/AGENTS.md` & `pie-mod.d.ts` so Pi Agent follows the `edit → ui:check → hot-reload → read runtime diagnostics → self-fix` loop natively.
2. **In-App Layout & Mod Scaffolding + Live File Authoring Loop**:
   - Add daemon commands `ui.mods.scaffold` (`starter` / `canvas` templates) and `ui.layouts.create` (`split-mod` / `studio` templates) supporting both `project` (`.pi/pie/`) and `global` (`<agentDir>/pie/`) scopes with strict id validation, shipped-id protection, and automatic watcher attachment.
   - Add `pie.listFiles(path?)` (`fs.list`, gated by `read_fs`) to `/pie-mod-sdk.js`, `pie-mod.d.ts`, and `ModBridge` so Mods can browse workspace media/assets cleanly without arbitrary shell access.
   - Expose **New Layout**, **New Mod**, and **Edit** controls inside `Settings → Extensions → Workbench UI` (preserving the 3-tab Settings structure). For project-scoped layouts and Mods, clicking **Edit** opens the exact `.pi/pie/...` file in Pie's `FilesPanel` (CodeMirror + CAS `fs.write` autosave + hot-reload); for global-scoped assets, display source path + **"Ask Pi to edit"**.
3. **Host Surface & Dark-Canvas Appearance Contrast Hardening**:
   - Ground built-in host blocks (`SessionBlock`, `Explorer*Block`) in `register-blocks.tsx` with explicit `DESIGN.md` v1.8 surfaces (`theme.colors.surface0` / `surface1`) so dark custom layout `appearance` overrides can never bleed dark backgrounds behind light-paper ink text.
   - Compute WCAG-accessible `--pie-on-accent` in `buildModThemeCssVars` via relative luminance when `appearance.accent` is overridden (ensuring high-contrast button text on dark studio canvases).
   - Extend `ui-validator.ts` (`npm run ui:check`) with custom `appearance` foreground/surface contrast warnings (< 4.5:1) and local Mod asset existence checks.
4. **Second Heavy Vertical Showcase — `clip-studio` (Dark-Canvas Media & Clip Timeline Studio)**:
   - Ship `packages/daemon/shipped-ui/layouts/clip-studio.json`, `packages/daemon/shipped-ui/mods/clip-timeline/`, and `packages/daemon/shipped-ui/extensions/clip-studio.js`.
   - Proves high-DPI HTML5 `<canvas>` multi-track timeline scrubbing (`ResizeObserver` + `devicePixelRatio` + waveform envelope + ruler + trim In/Out window + marker pins + keyboard transport), workspace media asset picker (`pie.listFiles`) + HTTP Range media streaming (`pie.getMediaTicket`), deterministic Extension Actions (`clip_project_get`, `clip_marker_add`, `clip_marker_remove`, `clip_trim_set`) persisted in `.pi/clip-project.json`, dark-canvas `LayoutAppearanceOverrides` (all foreground/surface contrast ratios ≥ 5.7:1), and intact `DESIGN.md` v1.8 contrast on `workspace_header`, `session`, and `HostSystemOverlay`.

## 2. Resolved Design Decisions

- **No shadow built-in Pi tool injection**: Keep `HostSession` free of extra synthetic agent tools so `ext.action.list` and Pi semantics stay untouched (ADR-0001). Instead, Pi Agent reads `<agentDir>/pie/runtime-diagnostics.json` (and per-Mod `mod.runtime.log`) via Pi's native file-reading tools, documented directly in generated `<agentDir>/pie/AGENTS.md`, while Pie App and scripts query `ui.diagnostics.{list,report,clear}` over the wire protocol (ADR-0008).
- **Non-fatal vs fatal Mod diagnostics**: `runtime_error`, `unhandled_rejection`, and `load_error` are fatal (isolate slot in `ModFrame` error card with Reload + Ask Pi to fix); `csp_violation`, `bridge_error`, and `console_error` are non-fatal (Mod stays interactive while the diagnostic is recorded in daemon + Settings UI).
- **Zero-trust boundaries preserved**: Project-scoped `ui.mods.scaffold` and `ui.layouts.create` mark the workspace trusted on explicit user action (matching `ui.layouts.clone` and `ui.sampleExtension.install`). Global assets never leak through workspace-scoped `fs.read`/`fs.write`. `pie.listFiles` requires `read_fs`. `auth.json` and raw shell `exec` remain completely inaccessible to Mods.
- **Ask Pi to fix ergonomics**: Clicking **"Ask Pi to fix"** prefills Composer via `useConnectionStore.prefillComposer(text)` (reusing `pendingEditorText`, CONSTRAINTS C8) so users can review or refine the prompt before sending without accidental LLM calls.
- **Dark canvas contrast math (`clip-studio.json`)**:
  - `surface0: "#111318"`, `surface1: "#181B22"`, `surface2: "#222731"`, `surfaceCode: "#0D0F14"`, `border: "#2E3646"`
  - `foreground: "#EDF0F5"` → 15.8:1 on `surface0`, 14.3:1 on `surface1`, 12.2:1 on `surface2`
  - `foregroundMuted: "#9BA6B8"` → 7.4:1 on `surface0`, 6.7:1 on `surface1`, 5.7:1 on `surface2`
  - `accent: "#EDF0F5"` with computed `--pie-on-accent: "#14161A"` → 15.5:1
- **Visual contract**: Keep `Settings` strictly 3 tabs (`General` / `Models` / `Extensions`); zero raw hex/rgba literals in app UI (`CONSTRAINTS.md` C5); font sizes ≥ 12px (`D2`); compact touch targets ≥ 44×44 (`D7`); complete `en` + `zh-CN` i18n (`C7`).

## 3. Protocol Additions (Additive Only, Wire v1)

- Types in `packages/protocol/src/ui.ts`:
  - `UiRuntimeDiagnosticKind = "runtime_error" | "unhandled_rejection" | "csp_violation" | "bridge_error" | "console_error" | "load_error"`
  - `UiRuntimeDiagnostic = { id, modId, nodeId?, layoutId?, kind, message, detail?, source?, fatal, timestamp }`
  - `UiModTemplateKind = "starter" | "canvas"`
  - `UiLayoutTemplateKind = "split-mod" | "studio"`
  - Extend `UiChangedKind` with `"diagnostics"`
- Commands in `packages/protocol/src/commands.ts`:
  - `ui.diagnostics.report`
  - `ui.diagnostics.list`
  - `ui.diagnostics.clear`
  - `ui.mods.scaffold`
  - `ui.layouts.create`

## 4. Non-Goals

- No arbitrary native mobile Mod runtime (compact screens remain companion view per ADR-0009).
- No global dark theme switch for Pie host chrome (`DESIGN.md` v1.8 stays light-clean near-white paper).
- No external npm/CDN build toolchain inside Mods; scaffolded and shipped Mods run directly as zero-build standard Web HTML/CSS/JS inside strict `sandbox="allow-scripts"`.

## 5. Verification Gates

- `npm run typecheck` (all 5 packages, 0 errors)
- `npx vitest run` (all unit/integration/component tests, 0 failures)
- `npm run ui:check` (all shipped layouts including `clip-studio.json` and Mods including `clip-timeline` exit 0 with 0 warnings)
- `npm run smoke` (real daemon + Pi SDK `1.10.0`, including diagnostics + scaffolding + `clip-studio` extension actions)
- `npm run ui-walkthrough -- --shots .dev/audit/evidence/feature-mod-authoring-studio` (all 55 prior assertions untouched + new `A1`–`A4` assertions = 59 total)
- Packaged Electron smoke (`node packages/desktop/scripts/pack.mjs` + `npm run pack:smoke -w @pie/desktop` with `PIE_SMOKE=1` + `PIE_SMOKE_UI=1`)
- Owner HITL visual sign-off on screenshots archived under `.dev/audit/evidence/feature-mod-authoring-studio/`
