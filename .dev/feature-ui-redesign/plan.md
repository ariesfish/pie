# Plan — UI redesign (quiet-saas + navigation convergence)

> Feature dir: `.dev/feature-ui-redesign/` · Spec: `spec.md` · Contract: `DESIGN.md` v1
> Slice order is the dependency order. Frontier = open tickets whose blockers are checked off.

## [T-018] Design tokens land: theme.ts → DESIGN.md, one reachable theme

- **Type**: AFK
- **Blocked by**: none
- **What to build**: Rewrite `packages/app/src/styles/theme.ts` to the DESIGN.md v1 token set
  (canvas/sub/raise, ink 3 levels, single accent, semantic + diff tints, radius 4/6/10/14,
  type scale 12/13/14/15/20). Remove the unreachable dark theme and the `setTheme("light")`
  hard assertion in `_layout.tsx`; keep light as the only registered theme. Fix
  `accentBright === accent` and the `SIDEBAR_WIDTH=200` vs hardcoded 232 drift
  (`constants/layout.ts` vs `app-container.tsx`). Every existing token name keeps resolving so
  components still compile; new names are additive.
- **Acceptance criteria**:
  - [ ] [check] token values equal DESIGN.md; contrast table (fg on actual bg) recorded in the ticket reply
  - [ ] [check] only `theme.ts`, `syntax-palette.ts`, `material-file-icons.ts`, `*.platform.*` carry hex/rgba
  - [ ] [check] `npm run typecheck` 0 errors, `npx vitest run` 0 failures
  - [ ] [evidence] one registered theme; no `setTheme` call, no dark token left unreachable

## [T-019] Desktop shell + navigation convergence

- **Type**: AFK
- **Blocked by**: T-018
- **What to build**: Desktop chrome per DESIGN.md §Navigation — sidebar (workspaces + sessions,
  selected = raise + ink), main tabs (session/files/changes, selected = canvas on a sub strip),
  inspector as a context panel with a single toggle and a files/changes/usage segmented control.
  Delete the persistent `New session` tab (keep one `+` at the strip tail), delete the inspector
  rail mode strip, delete the duplicated `RailMode` implementation. Fix the duplicated `<Package>`
  icon in the usage tab and the white-icon-on-grey selected state. One selected-state vocabulary
  across sidebar, tabs and segmented controls.
- **Acceptance criteria**:
  - [ ] [check] no "New session" tab; exactly one `+`; inspector has one toggle; no rail mode strip
  - [ ] [check] every nav control's selected state = raise bg + ink text; no accent fill in nav
  - [ ] [check] `npm run typecheck` 0 errors, `npx vitest run` 0 failures
  - [ ] [evidence] desktop screenshots (list / files / changes / usage) match DESIGN.md
  - [ ] [evidence] `npm run ui-walkthrough` all steps green

## [T-020] Conversation surface: messages, tool cards, diff, permission, composer

- **Type**: AFK
- **Blocked by**: T-018
- **What to build**: Conversation column at 720px max width, 15px body / 1.62, mono 12.5 for code
  and diff. Tool cards on `surface-code` with a semantic status chip; diff container with
  `diff-add`/`diff-del` rows and `ink-3` line numbers; permission card on a raised layer with one
  shadow and exactly one accent-filled action; composer as the only other elevated surface with a
  single send affordance. No text below 12px anywhere in the surface.
- **Acceptance criteria**:
  - [ ] [check] no font size < 12 in the touched surface; body is 15
  - [ ] [check] ≤ 2 chromatic events per viewport; ≤ 1 accent-filled primary action per viewport
  - [ ] [check] `npm run typecheck` 0 errors, `npx vitest run` 0 failures
  - [ ] [evidence] screenshots of session with tool card + diff + pending permission
  - [ ] [evidence] contrast table for every text token used

## [T-021] Compact layout parity

- **Type**: AFK
- **Blocked by**: T-019
- **What to build**: Compact shell matches the desktop vocabulary: drawers for sessions and
  inspector, header with one search and one explorer toggle, tab strip on sub, composer at
  44px touch targets. Density comes from `density.ts`; no compact-only visual dialect.
- **Acceptance criteria**:
  - [ ] [check] touch targets ≥ 44×44 in compact
  - [ ] [check] same selected-state vocabulary as desktop
  - [ ] [evidence] phone screenshots (sessions drawer, explorer drawer, session) match DESIGN.md
  - [ ] [evidence] walkthrough steps 09/09b/10 green

## [T-022] Copy boundary: no display strings in daemon/protocol

- **Type**: AFK
- **Blocked by**: none
- **What to build**: Remove the hardcoded Chinese session placeholder from the daemon
  (`packages/daemon/src/core/daemon.ts`); the wire carries a structured marker (or no first-message
  fallback) and the app resolves it through i18n in both en and zh-CN. Audit for other
  user-visible strings crossing the boundary.
- **Acceptance criteria**:
  - [ ] [check] daemon/protocol carry no user-visible display text (grep + review)
  - [ ] [check] en and zh-CN both render the placeholder; test asserts both
  - [ ] [check] `npm run typecheck` 0 errors, `npx vitest run` 0 failures

## [T-024] i18n completeness for relative time

- **Type**: AFK
- **Blocked by**: none
- **What to build**: `relativeTime()` returns hardcoded English (`now`, `3m`, `2h`,
  `5d`, `1mo`). Move the copy into i18n keys with plural-safe forms in en and zh-CN
  (e.g. `agentList.time.now` / `minutesShort` / `hoursShort` / `daysShort` /
  `monthsShort`), and have the three call sites resolve them. This is the leftover
  half of C7 that T-022 scoped out (app-layer copy, not the daemon boundary).
- **Acceptance criteria**:
  - [ ] [check] no user-visible string literal returned from the store layer
  - [ ] [check] en and zh-CN both cover every bucket; tests assert both
  - [ ] [check] `npm run check` green

## [T-025] Review follow-ups: token truth and rail width source

- **Type**: AFK
- **Blocked by**: none
- **What to build**: the independent review's non-blocking notes —
  (a) `git/diff-document/palette.ts` encodes diff tints as `DIFF_ADD_ALPHA` /
  `DIFF_DEL_ALPHA` numbers that the C5 grep cannot see: add real `diffAdd` /
  `diffDel` tokens to `theme.ts` (DESIGN already names the values) and use them;
  (b) rail width lives in `stores/workspace-layout-record.ts` (200–520, default
  264) while DESIGN says 264–520 / 300: pick one owner and delete the other;
  (c) `workspace/right-rail.tsx` `clockOf()` builds a time string outside
  `lib/relative-time.ts`; route it through i18n;
  (d) `InspectorModeControl` icon map is keyed by object literal, so a new
  `ExplorerMode` value silently yields `t(undefined)`: make the map exhaustive
  with a `satisfies` check.
- **Acceptance criteria**:
  - [ ] [check] no colour encoded as a bare number in the diff palette; tokens exist in `theme.ts`
  - [ ] [check] one width constant set; DESIGN §Grid and the code agree
  - [ ] [check] `clockOf` gone; right rail uses the shared formatter
  - [ ] [check] adding an `ExplorerMode` member fails typecheck until the map is updated
  - [ ] [check] `npm run check` green

## [T-023] Verification + close-out

- **Type**: AFK
- **Blocked by**: T-019, T-020, T-021, T-022
- **What to build**: Extend the walkthrough assertions where navigation changed (no New session
  tab, one `+`, inspector toggle, segmented modes), refresh the screenshot set, update
  `docs/CONSTRAINTS.md`'s "current baseline" by deleting what got fixed, and run the review gate
  with an aggregated verdict.
- **Acceptance criteria**:
  - [ ] [check] `npm run check` green, `npm run ui-walkthrough` all steps green
  - [ ] [check] no assertion loosened; new assertions cover the converged navigation
  - [ ] [evidence] screenshot set under `.dev/audit/evidence/ui-redesign/`
  - [ ] [judgment] review verdict recorded; CONSTRAINTS baseline reflects reality
