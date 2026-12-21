# Feature005 implementation status

| Item | Status | Notes |
|---|---|---|
| Schema / migration | Done earlier | PR #41; no migration in GSX-29 |
| DTOs | Partial | intake and checklist only |
| Repositories | Partial | checklist, submitted intake |
| Services | Partial | submission, snapshot, checklist. Review, publish gate, corrections, tips: later stories |
| Controllers / routes | Partial | 4 of the §8 routes |
| Jobs / schedules | Partial | `intake.snapshot` |
| Frontend | Partial | `/admin/intake`, `/admin/checklist` |
| Unit tests | Passing | intake module and admin pages |
| Integration tests | Passing | `test/intake.int-spec.ts` |
| E2E tests | Not started | Playwright flow belongs to GSX-32 |
| Lint / typecheck / format | Passing | |
| Docs updated | Done | |
| Known gaps | Open | Phone confirmations have no model (needs a migration) and no story; tips inbox waits for Feature006 |
