# Feature003 — Implementation status

Feature003 is built story by story. This file records what exists so far.

## GSX-18 — Source model and config sync (2026-12-16)

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done | `Source` + four enums, migration `20261216000000_sources`. `FetchRun` and `Document` are not part of this story |
| DTOs | Done | `SourcesFileDto`, `AdapterSourceConfigDto`, `ManualSourceConfigDto` (config only; no public DTO yet) |
| Repositories | Done | `SourceRepository` (sync plan applied in one transaction) |
| Services | Done | `SourcesService.syncFromConfig` on API boot, `loadSourceConfigs` |
| Controllers / routes | Not in this story | Admin sources endpoints (Feature003 §8) come in a later story |
| Jobs / schedules | Not in this story | |
| Frontend | Not in this story | Backend-only. No frontend changes |
| Unit tests | 12 | `modules/collection/tests/sources.service.spec.ts` |
| Integration tests | 1 | `test/sources.int-spec.ts`: boot fills the table, a manual pause survives a restart |
| E2E tests | 0 | |
| Lint / typecheck / format | Clean for the files of this story | |
| Docs updated | Done | DATA_MODEL, status, ARCHITECTURE, Feature003 criterion 1 |
| Known gaps | | The scheduler process does not run the sync yet (it has no database module; scheduler wiring is a later story). A key that returns after removal stays paused. Two config fixes: `stateCode: UP` on the six UP sources, quoted three manual names that broke the YAML. |

Acceptance criterion 1 (sync with the right `cityId`/`stateCode`, manual pause survives) is met; the rest of Feature003 is open.
