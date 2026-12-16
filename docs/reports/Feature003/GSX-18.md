# GSX-18 — Source model and config sync

- Feature: Feature003
- Jira: GSX-18
- PR: #12 (the log recorded "#20"; the PR number above comes from the git history)
- Status: merged
- Date: 2026-12-16

## Implementation summary

`Source` model + enums and migration; `modules/collection` with `loadSourceConfigs` (shared + per-city `sources.yaml`, validated, duplicate keys refused), `SourcesService.syncFromConfig` on boot, `SourceRepository`; 14 adapter sources and 12 manual sources load

Spec coverage: Feature003 criterion 1 met; `FetchRun`, `Document`, adapters, scheduler and admin endpoints are later stories ([status](../features/Feature003_IMPLEMENTATION_STATUS.md))

## Verification and tests

12 unit, 1 integration added; lint/format clean for this story's files

## Independent review

pending

## Decisions and deviations

Decisions: the sync never writes `status` (so manual pause and `unavailable` survive), except pausing removed keys; a removed-then-returned key stays paused because the row cannot tell who paused it; manual sources get `method manual` (`offline` for category offline), priority from `frequency` (daily, weekly; monthly and on_change become `event_driven`), notes from `reason` + frequency; `needsJs` defaults to true only for `html_js`; added optional `extraUrls`, `stateCode` to the YAML shape (RBI second feed already used `extraUrls`); added `stateCode: UP` to the six UP shared sources; quoted three manual names that were invalid YAML

Deviations: scheduler does not sync yet (no DB module there); spec says "api and scheduler" on boot

## Unresolved findings

that a returning key staying paused is acceptable; the manual-source priority mapping

## Dependencies and follow-ups

none

## Execution metrics

Measured from local Claude Code transcripts, attributed by git branch or ticket mention (a slice can include side sessions):

| Sessions | Completed | Cut off by a limit | Main turns | Reviews | Output tokens | Cache write | Cache read | Subagent cache read |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 2 | 2 | 0 | 82 | 2 | 48k | 301k | 9.5M | 681k |

Token counts are measured. They are not charges and not subscription quota.

_Migrated from the former AUTOPILOT_LOG.md (kept in `archive/`). Wording is the original; only the layout changed._
