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
- [ ] Additive `ui.*` commands and `ui.changed` wire events
- [ ] Four-tier resolution (`.pi/pie/` > `~/.pi/agent/pie/` > Pi Package > shipped) + read-only clone protection
- [ ] File watcher hot push + last-good fallback with `*.error` diagnostics
- [ ] Desktop layout switching, per-workspace default binding, and `npm run smoke` green

## T-003 (ready-for-agent)
- [ ] `ui.media.ticket` short-lived single-path ticket issuance (no long-lived daemon token in iframe)
- [ ] Daemon local HTTP endpoints for Mod assets (dynamic CSP) and workspace media (`206 Partial Content` Range)
- [ ] Security tests: invalid/expired ticket, `../`, and symlink escape rejected; `npm run smoke` green

## T-004 (ready-for-agent)
- [ ] Strictly sandboxed `ModFrame` iframe host + versioned `pie` Bridge (state, `run`, scoped fs, media ticket, shared state)
- [ ] Theme and local layout override CSS variables injected live into Mod iframes
- [ ] Transparent cross-iframe drag mask during split-divider resizing
- [ ] Hot reload, CSP blocking of undeclared external hosts, and single-Mod crash isolation verified

## T-005 (ready-for-agent)
- [ ] Pi SDK 1.1.0 extension action surface verified (escalate via Ask First if new adapter convention needed)
- [ ] `ext.action.list` / `ext.action.invoke` wired through `HostSession` without LLM turn, gated by ADR-0002 & project trust
- [ ] `pie.invokeAction(...)` exposed on `pie` Bridge; daemon tests and `npm run smoke` green

## T-006 (ready-for-agent)
- [ ] Shipped `assistant` sample layout (local appearance override) + external «Todos & Schedule» & «Media Preview» Mods + sample extension actions
- [ ] `scripts/ui-walkthrough.mjs` extended (existing 38 assertions untouched) covering switching, system-surface contrast, action invocation, Range media, hot reload, error fallback, and compact companion view
- [ ] Screenshots captured under `.dev/audit/evidence/` and reviewed by owner (HITL sign-off)

## T-007 (ready-for-agent)
- [ ] Daemon generates version-synced `AGENTS.md` and `pie-mod.d.ts` matching live Bridge, commands, and CSS tokens
- [ ] Headless validator `npm run ui:check -- <path>` exits 0 / non-zero with exact diagnostics
- [ ] Drift tests pass in `npm run check` and generated docs reviewed by owner
