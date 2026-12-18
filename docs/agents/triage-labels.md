# Triage Labels

The skills speak in terms of five canonical triage roles. This repo applies them
directly as GitHub Issue labels on `ariesfish/pie`, paired with a per-feature label
`feature:<short-slug>`.

| Label in pi-dev-mode base skills | Label in GitHub Issues | Meaning                                  |
| -------------------------------- | ---------------------- | ---------------------------------------- |
| `needs-triage`                   | `needs-triage`         | Maintainer needs to evaluate this issue  |
| `needs-info`                     | `needs-info`           | Waiting on reporter for more information |
| `ready-for-agent`                | `ready-for-agent`      | Fully specified, ready for an AFK agent  |
| `ready-for-human`                | `ready-for-human`      | Requires human implementation / sign-off |
| `wontfix`                        | `wontfix`              | Will not be actioned                     |

Feature grouping label: `feature:<short-slug>` (e.g. `feature:web-agentic-v2`).
