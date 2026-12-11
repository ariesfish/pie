# Plan — Composable UI (layouts, built-in blocks, sandboxed Mods)

> Feature dir: `.dev/feature-composable-ui/` · Spec: `spec.md` · ADR: `docs/adr/0009-composable-ui-layouts-and-mods.md` · Contract: `DESIGN.md` v1.8
> T-id scope: `feature-composable-ui/T-001` … `T-007` (per-feature numbering).
> Slice order is dependency order. Frontier = open tickets whose blockers are checked off.

## [T-001] Default `coding` layout engine and built-in block migration

- **Type**: AFK
- **Blocked by**: none
- **What to build**: Define the declarative desktop Layout schema (`row` / `column` / `stack` / `block` / `floating`, sizes, visibility, local appearance overrides, keybindings, optional `sessionId` slot reserved on session blocks) with normalization and unit tests in `@pie/protocol`. Introduce a unified layout command bus (`layout.toggle`, `layout.resize`, `layout.select`, `layout.switch`, `layout.reset`) and an unbindable escape shortcut back to `coding`. Register all existing workspace surfaces (left sessions sidebar, split tab container, files tree/viewer, git changes/diff, session tree history, resources, usage, activity stream) as built-in blocks in the panel/block registry. Render the desktop workspace through the Layout engine using a shipped read-only `coding` layout, keeping user interaction state (resized widths, collapsed panels, active stack child, floating positions) persisted separately from the layout declaration. Keep compact (`<720px`) screens on the existing companion view untouched.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — five-package typecheck 0 errors; new Layout schema normalization, interaction-state merge, and built-in block registry tests pass alongside all existing tests
  - [x] [evidence: `npm run ui-walkthrough` screenshots on desktop and compact] — desktop default `coding` layout passes all 38 existing assertions without loosening any assertion, matches `DESIGN.md` v1.8, and compact keeps the companion view
  - [x] [check: unit/integration test for escape shortcut] — escape shortcut unconditionally restores the shipped `coding` layout even when the active layout hides chrome or holds invalid overrides

Closed 2026-12-11: shipped desktop Layout schema + validator (`@pie/protocol`), unified layout command bus & separated interaction persistence (`desktop-layout-store`), built-in block registry (all 12 blocks), `DesktopLayoutRenderer` with capture-phase escape recovery, and zero-regression migration of desktop `coding` workspace (`npm run check` 101/101 files, `npm run ui-walkthrough` 38/38 assertions green).

## [T-002] Daemon UI hosting, four-tier resolution, workspace binding, and hot reload

- **Type**: AFK
- **Blocked by**: T-001
- **What to build**: Extend the wire protocol additively with `ui.layouts.list`, `ui.layouts.get`, `ui.layouts.clone`, `ui.mods.list`, `ui.workspace.setLayout`, `ui.shared.get/set`, and `ui.changed` events (append in a dedicated `ui` section of `packages/protocol/src/commands.ts` and `events.ts`). Implement a daemon UI service that resolves layouts and Mods in four precedence tiers — project `<workspace>/.pi/pie/` > global `~/.pi/agent/pie/` > installed Pi Package UI assets > shipped read-only defaults — protects shipped files via clone-before-edit, watches files for live hot-reload pushes, and on invalid JSON/manifest retains the last known-good version while writing readable `*.error` diagnostics. Wire the desktop app to list/switch daemon-hosted layouts, remember each workspace's default layout, hot-reload on `ui.changed`, and surface non-blocking error banners without losing interactivity.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — daemon unit tests cover four-tier precedence overrides, shipped read-only clone protection, watcher hot push, and last-good fallback with `*.error` output
  - [x] [check: `npm run smoke`] — smoke script appends `ui.*` end-to-end steps (list, clone, workspace layout binding, hot reload event, invalid layout fallback) and passes all green
  - [x] [evidence: switch between `coding` and a custom built-in-only layout on desktop, reopen workspace, then trigger escape reset] — layout restructures the window, persists per workspace, hot-reloads on file edit, and recovers via escape

Closed 2026-12-11: added additive `ui.*` commands and `ui.changed` event (`@pie/protocol`), four-tier `UiService` with shipped clone guard, atomic workspace binding/shared state, watcher hot push, and last-good fallback + `*.error` diagnostics (`@pie/daemon`), wired `desktop-layout-store` + command center (`@pie/app`), and extended `pie-smoke` (`npm run check` 102/102, `npm run smoke` ALL GREEN).

## [T-003] Local HTTP Range media and Mod static asset service with short-lived tickets

- **Type**: AFK
- **Blocked by**: T-002
- **What to build**: Add `ui.media.ticket` to the wire protocol so the host issues short-lived, single-path media tickets for a workspace file without ever exposing the long-lived daemon token to an iframe URL or DOM. Expose authenticated local HTTP endpoints on the daemon for serving Mod static assets (resolved through the same four-tier UI service, with dynamic CSP headers built from `mod.json` network allowlists) and workspace media streams (enforcing ticket validation, expiry, workspace root boundary, `../` and symlink escape rejection, and `206 Partial Content` HTTP Range streaming for audio/video/large files). Keep `auth.json` and paths outside the workspace unreachable.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — daemon HTTP tests verify missing/invalid/expired tickets return 401/403, `../` and symlink escapes are rejected, valid media returns `206 Partial Content` with exact byte ranges, and Mod asset responses emit strict default CSP unless allowlisted in `mod.json`
  - [x] [check: `npm run smoke`] — smoke appends media ticket + HTTP Range + traversal-rejection assertions and passes all green

Closed 2026-12-11: added `ui.media.ticket` and `ui.mod.ticket` wire commands (`@pie/protocol`), local HTTP `UiHttpService` serving Range-capable workspace media (`206 Partial Content`) and dynamic-CSP Mod static assets with realpath traversal/symlink/auth.json guards (`@pie/daemon`), client ticket URL helper (`@pie/app`), and extended `pie-smoke` (`npm run check` 103/103, `npm run smoke` ALL GREEN).

## [T-004] Sandboxed `iframe` Mod runtime, `pie` Bridge, theme CSS variables, and fault isolation

- **Type**: AFK
- **Blocked by**: T-002, T-003
- **What to build**: Build the desktop `ModFrame` host component rendering external Mods inside strictly sandboxed `iframe`s (no same-origin host storage sharing) loaded from daemon HTTP. Implement the versioned `pie` Bridge over `postMessage`/`MessagePort` exposing: live reactive state snapshots (workspace, active session summary/stream/tools/widgets, shared state), unified command bus `run(command, args)`, scoped workspace file read/write, short-lived media ticket exchange, and live theme/local-override CSS variables derived from `theme.ts` and the active Layout. Add a transparent pointer overlay across all `iframe`s during split-divider drags so resizing never drops mouse events. Support live Mod hot reload on `ui.changed`, single-Mod crash/load-timeout isolation (retaining last good state or scoped error card without crashing the main window), and strict CSP enforcement blocking undeclared external requests.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — Bridge contract tests cover state sync, `run()` dispatch, media ticket exchange, CSS variable injection/update, and drag-mask toggle
  - [x] [check: fault and security isolation tests] — an external Mod throwing an uncaught exception or failing to load leaves the host shell and sibling blocks interactive with visible diagnostics; undeclared external network calls are blocked by CSP
  - [x] [evidence: load a fixture external Mod in desktop walkthrough, update its file, and resize an adjacent split divider] — Mod renders with Pie theme CSS variables, hot-reloads on save, and split dragging stays smooth across the iframe boundary

Closed 2026-12-11: added versioned `pie` Bridge (`mod-bridge.ts`) with `mod.json` permission enforcement and theme/appearance CSS variable mapping, strictly sandboxed desktop `ModFrame` (`sandbox="allow-scripts"`, source-checked `postMessage`, cross-iframe split drag mask, slot-isolated error recovery, `modRevision` hot reload), native fallback stub, and daemon `/pie-mod-sdk.js` bootstrap (`npm run check` 105/105 green; browser fixture walkthrough verified jointly in T-006).

## [T-005] Deterministic Pi Extension Action invocation channel

- **Type**: AFK
- **Blocked by**: T-004
- **What to build**: First verify how `@earendil-works/pi-coding-agent@1.1.0` exposes loaded extensions and tool/action handlers (if an additional adapter export convention or SDK change is needed, pause and escalate per Spec Ask First before coding). Add `ext.action.list` and `ext.action.invoke` to the wire protocol and daemon `HostSession` so loaded Pi extensions can expose deterministic actions invocable without running an LLM turn, sharing the exact same implementation as agent tools and enforced by ADR-0002 permission policy and workspace trust boundaries (never opening raw arbitrary shell `exec` to Mods). Expose `invokeAction(action, args)` on the `pie` Bridge so external Mods can trigger extension actions directly.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — daemon tests verify untrusted workspace rejection, ADR-0002 deny/ask/allow gating, deterministic result return without starting an LLM turn, and unknown-action error handling
  - [x] [check: `npm run smoke`] — smoke appends `ext.action.list` and `ext.action.invoke` assertions and passes all green
  - [x] [evidence: external Mod calls `pie.invokeAction(...)` through Bridge] — action executes deterministically and updates Mod state while respecting permission gating

Closed 2026-12-11: verified Pi SDK 1.1.0 natively exposes `extensionRunner.getAllRegisteredTools()`, `emitToolCall()`, and `createToolContext()` (no custom adapter protocol needed); added `ext.action.list` / `ext.action.invoke` through `HostSession` gated by ADR-0002 & project trust, wired `pie.invokeAction` in `mod-bridge.ts`, and extended daemon tests + `pie-smoke` (`npm run check` 106/106, `npm run smoke` ALL GREEN).

## [T-006] Personal assistant workbench sample (todos/schedule + chat + media preview) and companion verification

- **Type**: HITL
- **Blocked by**: T-004, T-005
- **What to build**: Ship one complete non-coding sample workbench — `assistant` (Personal Assistant: todos/schedule + session chat + media preview) — consisting of a shipped Layout with local appearance override, an external «Todos & Schedule» iframe Mod backed by a sample Pi extension exposing deterministic read/toggle/add actions, and an external «Media Preview» iframe Mod playing workspace media via short-lived HTTP Range tickets. Extend `scripts/ui-walkthrough.mjs` (append new composable-UI steps after the existing 38 steps without modifying or loosening existing assertions) to exercise: `coding` ↔ `assistant` switching, host system surfaces (permission card, settings, error banner) preserving `DESIGN.md` contrast under local layout overrides, Mod → extension action round-trip, HTTP Range media playback, live file-save hot reload, malformed layout/Mod fallback, and compact (`<720px`) opening a workspace bound to `assistant` cleanly in the companion view.
- **Acceptance criteria**:
  - [x] [check: `npm run check` and `npm run smoke`] — all checks green with sample assets and extension included
  - [x] [evidence: `npm run ui-walkthrough` full run + screenshots saved under `.dev/audit/evidence/`] — all 38 legacy assertions plus all new composable-UI desktop and compact assertions pass; screenshots prove layout restructuring, media playback, hot reload, system-surface contrast, and compact companion integrity
  - [x] [judgment: owner reviews desktop `assistant` vs `coding` screenshots, system-surface contrast under layout appearance override, and compact companion behavior] — human sign-off on product feel and visual contract compliance

Closed 2026-12-11: shipped `assistant` layout (local appearance override) with sandboxed `assistant-todos` and `media-preview` Mods plus sample `assistant-todos.js` Pi extension; extended `ui-walkthrough` (38 legacy assertions untouched, +C1–C7) to 45/45 green covering layout switching, `ext.action.invoke` round-trip, HTTP Range media, live Mod hot reload, broken-layout fallback, escape recovery, and compact companion isolation; owner signed off on screenshots (`.dev/audit/evidence/feature-composable-ui-T-006/`).

## [T-007] Agent self-authoring UI loop: generated `AGENTS.md` / `pie-mod.d.ts` and headless validator

- **Type**: AFK
- **Blocked by**: T-004, T-005
- **What to build**: Have the daemon generate and keep up to date `~/.pi/agent/pie/AGENTS.md` and `pie-mod.d.ts` from the live Bridge, command catalog, Layout schema, and `DESIGN.md` CSS variable table so Pi Agents always read the exact contract for the running version. Add a headless validation command (`npm run ui:check -- <path>`) that validates a Layout JSON or Mod directory (schema, `mod.json` manifest, CSP/allowlist, asset entry, and headless load/syntax check) returning exit 0 on valid input and non-zero with exact diagnostics on failure, plus clear guidance linking to the existing walkthrough/screenshot loop for visual verification.
- **Acceptance criteria**:
  - [x] [check: `npm run check`] — drift test verifies generated `AGENTS.md` command list, CSS variables, and `pie-mod.d.ts` signatures match the live runtime registries and Bridge definitions
  - [x] [check: headless validator tests / CLI invocations] — `npm run ui:check` exits 0 on shipped `coding`, `assistant`, and valid external Mods, and exits non-zero with exact field/file diagnostics on broken layouts and Mods
  - [x] [judgment: owner reviews generated `AGENTS.md` and `pie-mod.d.ts` for clarity when used by a Pi Agent authoring a new Mod] — human sign-off on authoring ergonomics

Closed 2026-12-11: daemon now refreshes version-synced `AGENTS.md` and `pie-mod.d.ts` on startup, drift tests bind them to `BUILTIN_BLOCK_KINDS` / `LAYOUT_COLOR_TOKENS` / `/pie-mod-sdk.js`, and `npm run ui:check` validates layouts and Mods headlessly; owner signed off on generated docs (`.dev/audit/evidence/feature-composable-ui-T-007/`).
