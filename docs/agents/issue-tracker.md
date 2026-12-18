# Issue Tracker: GitHub Issues (`ariesfish/pie`)

Issues and implementation tickets for this repo live on **GitHub Issues** (`gh` CLI),
while durable feature specs live in `.dev/feature-<slug>/spec.md`.

## Naming & Grouping Contract

Because per-feature ticket numbers restart at `T-001` inside each feature, GitHub
Issues distinguish features by **both title prefix and label**:

- **Parent feature issue**: `[<short-slug>] <Feature title>` with label `feature:<short-slug>`
  (where `<short-slug>` drops the `feature-` directory prefix, e.g. `web-agentic-v2`
  for `.dev/feature-web-agentic-v2/`).
- **Child ticket issue**: `[<short-slug>/T-XXX] <Summary>` with labels
  `feature:<short-slug>` + one triage role label (`ready-for-agent` / `ready-for-human` /
  `needs-triage` / `needs-info` / `wontfix`).
- **Native hierarchy**: attach child tickets as GitHub sub-issues of the parent feature
  issue (`POST /repos/{owner}/{repo}/issues/{parent}/sub_issues`), and cite real `#N`
  numbers in `Parent` and `Blocked by`.
- **Local gate ledger**: `gates/gate.sh` continues to use the feature-qualified id
  `feature-<short-slug>/T-XXX` under `.dev/lifecycle/` (gitignored).

## Conventions (`gh` CLI)

- **Create an issue**: `gh issue create --title "[<short-slug>/T-XXX] ..." --label "feature:<short-slug>" --label "ready-for-agent" --body-file - <<'EOF' ... EOF`
- **Read an issue**: `gh issue view <number> --comments`
- **List open issues for a feature**:
  `gh issue list --state open --label "feature:<short-slug>" --json number,title,body,labels,comments`
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..." --remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."`

## Local `.dev/` Split

- `.dev/feature-<slug>/spec.md` — tracked living contract for new features (no duplicate `plan.md`/`todo.md` once tracked on GitHub Issues).
- Historical directories (`.dev/feature-composable-ui/`, `.dev/feature-ui-redesign/`, `.dev/feature-archive/`) remain read-only records of pre-migration work.
- `.dev/lifecycle/` and `.dev/audit/` remain local-only (gitignored) gate ledger and evidence artifacts.
