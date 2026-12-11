# Todo — Composable UI

Triage: all tickets below are `(ready-for-agent)` unless marked otherwise.
Feature namespace: `feature-composable-ui/T-001` … `T-007`.

## T-001 (ready-for-agent)
- [x] Layout schema (`row`/`column`/`stack`/`block`/`floating`) + normalization tests in `@pie/protocol`
- [x] Unified layout command bus + unbindable escape shortcut back to `coding`
- [x] Built-in block registration for all existing workspace surfaces + separate interaction-state persistence
- [x] Desktop workspace rendered via shipped `coding` layout; compact keeps companion view
- [x] `npm run check` green and `npm run ui-walkthrough` 38 assertions green with zero regression

## T-002 (ready-for-agent)
- [x] Additive `ui.*` commands and `ui.changed` wire events
- [x] Four-tier resolution (`.pi/pie/` > `~/.pi/agent/pie/` > Pi Package > shipped) + read-only clone protection
- [x] File watcher hot push + last-good fallback with `*.error` diagnostics
- [x] Desktop layout switching, per-workspace default binding, and `npm run smoke` green

## T-003 (ready-for-agent)
- [x] `ui.media.ticket` short-lived single-path ticket issuance (no long-lived daemon token in iframe)
- [x] Daemon local HTTP endpoints for Mod assets (dynamic CSP) and workspace media (`206 Partial Content` Range)
- [x] Security tests: invalid/expired ticket, `../`, and symlink escape rejected; `npm run smoke` green

## T-004 (ready-for-agent)
- [x] Strictly sandboxed `ModFrame` iframe host + versioned `pie` Bridge (state, `run`, scoped fs, media ticket, shared state)
- [x] Theme and local layout override CSS variables injected live into Mod iframes
- [x] Transparent cross-iframe drag mask during split-divider resizing
- [x] Hot reload, CSP blocking of undeclared external hosts, and single-Mod crash isolation verified

## T-005 (ready-for-agent)
- [x] Pi SDK 1.1.0 extension action surface verified (escalate via Ask First if new adapter convention needed)
- [x] `ext.action.list` / `ext.action.invoke` wired through `HostSession` without LLM turn, gated by ADR-0002 & project trust
- [x] `pie.invokeAction(...)` exposed on `pie` Bridge; daemon tests and `npm run smoke` green

## T-006 (ready-for-human)
- [x] Shipped `assistant` sample layout (local appearance override) + external «Todos & Schedule» & «Media Preview» Mods + sample extension actions
- [x] `scripts/ui-walkthrough.mjs` extended (existing 38 assertions untouched) covering switching, system-surface contrast, action invocation, Range media, hot reload, error fallback, and compact companion view
- [ ] Screenshots captured under `.dev/audit/evidence/` and reviewed by owner (HITL sign-off — all 45 walkthrough assertions PASS; awaiting owner `[judgment]` review)

## T-007 (ready-for-human)
- [x] Daemon generates version-synced `AGENTS.md` and `pie-mod.d.ts` matching live Bridge, commands, and CSS tokens
- [x] Headless validator `npm run ui:check -- <path>` exits 0 / non-zero with exact diagnostics
- [ ] Drift tests pass in `npm run check` and generated docs reviewed by owner (machine checks PASS; awaiting owner `[judgment]` review)
