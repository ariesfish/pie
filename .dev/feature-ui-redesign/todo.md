# Todo — UI redesign

Triage: all tickets below are `(ready-for-agent)` unless marked otherwise.

## T-018 (ready-for-agent)
- [ ] token values equal DESIGN.md; contrast table recorded
- [ ] only allowlisted files carry hex/rgba
- [ ] typecheck 0 errors, vitest 0 failures
- [ ] one registered theme; no setTheme call, no dark token left unreachable

## T-019 (ready-for-agent)
- [ ] no "New session" tab; exactly one `+`; inspector has one toggle; no rail mode strip
- [ ] nav selected state = raise bg + ink text; no accent fill in nav
- [ ] typecheck 0 errors, vitest 0 failures
- [ ] desktop screenshots match DESIGN.md
- [ ] ui-walkthrough all steps green

## T-020 (ready-for-agent)
- [ ] no font size < 12; body is 15
- [ ] ≤ 2 chromatic events per viewport; ≤ 1 accent-filled primary action
- [ ] typecheck 0 errors, vitest 0 failures
- [ ] session screenshots (tool card + diff + pending permission)
- [ ] contrast table for every text token used

## T-021 (ready-for-agent)
- [ ] touch targets ≥ 44×44 in compact
- [ ] same selected-state vocabulary as desktop
- [ ] phone screenshots match DESIGN.md
- [ ] walkthrough 09/09b/10 green

## T-022 (ready-for-agent)
- [ ] daemon/protocol carry no user-visible display text
- [ ] en and zh-CN both render the placeholder; test asserts both
- [ ] typecheck 0 errors, vitest 0 failures

## T-024 (ready-for-agent)
- [ ] no user-visible string literal returned from the store layer
- [ ] en and zh-CN both cover every bucket; tests assert both
- [ ] `npm run check` green

## T-025 (ready-for-agent)
- [ ] no colour encoded as a bare number in the diff palette; tokens exist in `theme.ts`
- [ ] one width constant set; DESIGN §Grid and the code agree
- [ ] `clockOf` gone; right rail uses the shared formatter
- [ ] adding an `ExplorerMode` member fails typecheck until the map is updated
- [ ] `npm run check` green

## T-023 (ready-for-agent)
- [ ] `npm run check` green, `npm run ui-walkthrough` all steps green
- [ ] no assertion loosened; new assertions cover converged navigation
- [ ] screenshot set under `.dev/audit/evidence/ui-redesign/`
- [ ] review verdict recorded; CONSTRAINTS baseline reflects reality
