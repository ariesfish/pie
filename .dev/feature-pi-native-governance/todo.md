# Todo — Pi Native Capabilities, Governance Plane & SDK 1.10 Upgrade

Triage: all tickets below are `(ready-for-agent)` unless marked otherwise.
Feature namespace: `feature-pi-native-governance/T-001` … `T-005`.

## T-001 (done)
- [x] Upgrade `@earendil-works/pi-coding-agent` `1.1.0` → `1.10.0` in `packages/daemon/package.json` and refresh `package-lock.json`
- [x] Adapt daemon SDK adapter/service files and desktop `pack.mjs` pinning for any `1.10.0` API/type changes
- [x] Forward `projectTrusted` in `SessionRegistry.forkSession` with unit test coverage
- [x] Verify `npm run check` and `npm run smoke` pass green on Pi SDK `1.10.0`

## T-002 (done)
- [x] Implement `SecurityPolicyService` (`<agentDir>/pie/policy.json`, CLI `--permission` override) and `PermissionGate.setMode` (always attach inline extension)
- [x] Add `daemon.security.get`, `daemon.security.set`, `daemon.security.changed` to `@pie/protocol` and `ProjectTrustService.listTrustedWithStatus()`
- [x] Ensure `workspace.trust` revoke (`trusted: false`) reloads idle sessions into safe mode and updates UI catalog
- [x] Mount **Security & Governance** section inside `Settings → General` (`settings-security-section`) with `en`/`zh-CN` i18n
- [x] Unit/component tests + `npm run check` + `npm run smoke`

## T-003 (done)
- [x] Extract pure `widget-model.ts` heuristic parser (bounded progress track, checklist, `Key: Value` metric chips, markdown fallback)
- [x] Polish `WidgetView` (design tokens, collapse/expand toggle, remove raw placement dump & dead code), fix `ChatList` reactive `sessionId`, honor `aboveEditor`/`belowEditor`
- [x] Register built-in layout block `"widgets"` and add non-duplicating `host-widget-dock` fallback in `HostSystemOverlay`
- [x] Unit/component tests + `npm run check`

## T-004 (done)
- [x] Clean up hardcoded colors in `attach.web.tsx` to `theme.ts` tokens (`CONSTRAINTS.md` C5)
- [x] Add clipboard image paste + drag-and-drop image attach on Composer with size/count guardrails (max 8 images, max 5 MB) and localized Toast feedback
- [x] Add workspace `@` file mention typeahead popover (`file-mention.tsx`) with keyboard navigation that does not trigger prompt send on Enter
- [x] Unit/component tests + `npm run check`

## T-005 (done)
- [x] Add walkthrough `G1`–`G4` coverage in `scripts/ui-walkthrough.mjs`
- [x] Run full `npm run check`, `npm run smoke`, `npm run ui:check`, `npm run ui-walkthrough -- --shots .dev/audit/evidence/feature-pi-native-governance`
- [x] Rebuild & verify Electron `Pie.app` with `npm run pack:smoke -w @pie/desktop` (`PIE_SMOKE=1` + `PIE_SMOKE_UI=1`) on Pi SDK `1.10.0`
- [x] Owner visual & ergonomic sign-off on captured screenshots (approved 2026-12-12)
