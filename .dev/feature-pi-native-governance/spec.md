# Spec — Pi Native Capabilities & Governance (`feature-pi-native-governance`)

> Feature dir: `.dev/feature-pi-native-governance/` · Plan: `plan.md` · Todo: `todo.md`
> Related ADRs: `docs/adr/0001-wire-protocol.md`, `docs/adr/0002-permission-layer.md`, `docs/adr/0007-visual-language-independence.md`, `docs/adr/0008-local-daemon-data-plane.md`, `docs/adr/0009-composable-ui-layouts-and-mods.md`
> Visual contract: `DESIGN.md` v1.8 · Quality constraints: `docs/CONSTRAINTS.md`

## 1. Objective

Close the remaining Pi-native capability and governance gaps across daemon, protocol, desktop, and companion UI before moving into AI-driven Mod authoring:

1. **Pi SDK Upgrade (`1.1.0` → `1.10.0`)**: Upgrade `@earendil-works/pi-coding-agent` to the latest stable release (`1.10.0`), reconcile any SDK API changes cleanly inside the daemon adapter boundary (`docs/architecture.md` §12/R1), fix `forkSession` missing `projectTrusted` propagation, and re-verify full smoke + packaged Electron bundling.
2. **Runtime Security & Trust Governance**: Give users full visibility and live control over permission policy (`off` / `annotations` / `ask`) and trusted workspaces inside `Settings → General`, persisted atomically under `<agentDir>/pie/policy.json` and `<agentDir>/pie/trusted-workspaces.json`, with CLI `--permission` override semantics and zero dead-end states after dismissing the trust banner.
3. **First-Class Extension Widgets**: Polish `WidgetView` (`progress`, `checklist`, key-value metrics/counters, compact markdown, collapse/expand), fix non-reactive `sessionId` reading in `ChatList`, respect widget placement, and provide a `host-widget-dock` fallback in `HostSystemOverlay` when a custom desktop layout has no visible chat surface (single-render invariant, never duplicating `ChatList`).
4. **Composer Multimodal & Workspace File Reference Ergonomics**: Enable clipboard image paste, drag-and-drop image/workspace-file handling with size/count validation and token-clean thumbnails, plus an `@` workspace file quick-reference picker in Composer — strictly without adding a heavy binary upload channel (`docs/architecture.md` §5.10).

## 2. Resolved Design Decisions

- **SDK upgrade included in this feature**: Upgrade `@earendil-works/pi-coding-agent` to `1.10.0` as an isolated first slice (`T-001`) so downstream slices build and test against the upgraded SDK, and keep its commit cleanly separated per `docs/architecture.md` §5.11.
- **Permission policy persistence**: Persist runtime permission mode in `<agentDir>/pie/policy.json` (never mutating Pi's `settings.json`). Explicit CLI `--permission <mode>` overrides the persisted value on startup (`cliOverride: true`), while an explicit user change via `daemon.security.set` updates active sessions immediately and persists to `policy.json` (`cliOverride: false`).
- **Composer input scope**: Images (`image/*`) are encoded as base64 `images` attachments (via file picker, clipboard paste, or drag-and-drop) with explicit limits (max 8 images per message, max 5 MiB per image). Workspace code/text/media references use `@relative/path` insertion via the `@` file mention typeahead backed by `fs.list`, keeping `architecture.md` §5.10 intact with no binary upload endpoint.
- **Visual contract**: Keep `Settings` strictly 3 tabs (`General` / `Models` / `Extensions`); mount Security & Governance inside `Settings → General`; use only `theme.ts` semantic tokens (and clean up legacy hex/rgba literals in `attach.web.tsx`); enforce ≥12px font size and ≥44px compact touch targets.

## 3. Protocol Additions (Additive Only, Wire v1)

- `PermissionPolicyMode = "off" | "annotations" | "ask"`
- `TrustedWorkspaceEntry = { path: string; exists: boolean; reasons: ProjectTrustReason[] }`
- `DaemonSecurityStatus = { permissionMode, persistedMode, cliOverride, trustAllWorkspaces, currentWorkspace?, trustedWorkspaces }`
- Built-in layout block kind `"widgets"` added to `BUILTIN_BLOCK_KINDS` + `hasVisibleWidgetSurface(layout, interaction)` helper.
- Commands:
  - `daemon.security.get`: `{ workspaceId?: WorkspaceId }` → `DaemonSecurityStatus`
  - `daemon.security.set`: `{ permissionMode: PermissionPolicyMode }` → `{ permissionMode, persistedMode, cliOverride, updatedSessions }`
  - `workspace.trust`: `{ workspaceId: WorkspaceId; trusted: boolean }` (extended to canonicalize macOS symlinks, reload idle sessions on revoke, and broadcast `workspace.trust.changed` + `ui.changed`)
- Events:
  - `daemon.security.changed`: `{ permissionMode: PermissionPolicyMode; persistedMode: PermissionPolicyMode; cliOverride: boolean }`

## 4. Non-Goals

- No binary file upload channel for arbitrary non-image files (`architecture.md` §5.10).
- No fourth main tab in `Settings` and no new color tokens outside `DESIGN.md` v1.8.
- No Mod runtime diagnostics or AI Mod authoring studio yet (reserved for the next feature).

## 5. Verification Gates

- `npm run typecheck` (all 5 packages, 0 errors)
- `npx vitest run` (all unit/integration/component tests, 0 failures)
- `npm run smoke` (real daemon + Pi SDK `1.10.0` end-to-end assertions)
- `npm run ui:check` (shipped layouts & Mods contract validation)
- `npm run ui-walkthrough -- --shots .dev/audit/evidence/feature-pi-native-governance` (all 51 prior assertions untouched + new `G1`–`G4` assertions = 55 total)
- Packaged Electron smoke (`pack` + `pack:smoke` with `PIE_SMOKE=1` and `PIE_SMOKE_UI=1`)
- Owner HITL visual sign-off on screenshots archived under `.dev/audit/evidence/feature-pi-native-governance/`
